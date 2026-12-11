import { useMemo, useState } from 'react';
import { ScriptsView } from './BatchScripts';
import {
  buildDeviceList,
  describeFilter,
  deviceListCsv,
  filterDeviceList,
  filterFileName,
  groupOf,
  GROUPS,
  frameChoices,
  NO_FILTER,
  resolveFrames,
  segmentChoices,
  type DeviceList,
  type DeviceRow,
  type ListFilter,
} from '../../model/batch';
import { prefsFor, useBatchPrefs, useSelections, type BatchPrefs } from '../../state/batch';
import { downloadText } from '../../state/prefabs';
import { useStore } from '../../state/store';
import { useDetectUnits, useFileUnits } from '../../state/units';
import { useFileSchemes } from '../../state/schemes';
import { maskPrefix } from '../../model/ipscheme';

/**
 * Batch: the device list CSV and rolltrak scripts that work like the
 * hand-made ones (a .bat that loops over the CSV and runs rolltrak for every
 * device of a type).
 */

type View = 'list' | 'scripts';

export function BatchTab() {
  const doc = useStore((s) => s.doc);
  const fileName = useStore((s) => s.fileName);
  const units = useFileUnits(fileName);
  const filePrefs = useBatchPrefs((s) => s.byFile[fileName]);
  const prefs = useMemo(() => prefsFor({ [fileName]: filePrefs ?? {} }, fileName), [fileName, filePrefs]);
  const setPrefs = (patch: Partial<BatchPrefs>) => useBatchPrefs.getState().update(fileName, patch);

  const [view, setView] = useState<View>('list');
  const [filter, setFilter] = useState<ListFilter>(NO_FILTER);
  const schemes = useFileSchemes(fileName);
  const list = useMemo(() => buildDeviceList(doc, units, prefs, schemes), [doc, units, prefs, schemes]);

  return (
    <div className="batch-tab">
      <div className="batch-steps" role="tablist" aria-label="Batch">
        {(
          [
            ['list', 'Device list'],
            ['scripts', 'Scripts'],
          ] as [View, string][]
        ).map(([id, label]) => (
          <button key={id} role="tab" aria-selected={view === id} className={`batch-step${view === id ? ' active' : ''}`} onClick={() => setView(id)}>
            {label}
          </button>
        ))}
      </div>
      {view === 'list' ? <DeviceListView list={list} prefs={prefs} setPrefs={setPrefs} filter={filter} setFilter={setFilter} /> : <ScriptsView list={list} prefs={prefs} setPrefs={setPrefs} />}
    </div>
  );
}

// ---------------------------------------------------------------- device list

function DeviceListView({
  list,
  prefs,
  setPrefs,
  filter,
  setFilter,
}: {
  list: DeviceList;
  prefs: BatchPrefs;
  setPrefs: (p: Partial<BatchPrefs>) => void;
  filter: ListFilter;
  setFilter: (f: ListFilter) => void;
}) {
  const doc = useStore((s) => s.doc);
  const fileName = useStore((s) => s.fileName);
  const saved = useSelections((s) => s.saved);
  const choices = useMemo(() => frameChoices(doc), [doc]);
  const resolved = useMemo(() => resolveFrames(doc, prefs.frames), [doc, prefs.frames]);
  const unlinked = choices.filter((c) => !resolved[c.frame]);
  const base = fileName.replace(/\.[^.]+$/, '');

  // Group counts follow the words typed; the segments on offer follow the groups chosen.
  const groupCounts = useMemo(() => {
    const words = filterDeviceList(list, { ...NO_FILTER, text: filter.text });
    const m = new Map<string, number>();
    for (const d of words.devices) m.set(groupOf(d.type), (m.get(groupOf(d.type)) ?? 0) + 1);
    return m;
  }, [list, filter.text]);
  const segChoices = useMemo(() => (filter.groups.length ? segmentChoices(list, filter.groups) : []), [list, filter.groups]);
  const effective: ListFilter = useMemo(
    () => ({ ...filter, segments: filter.segments.filter((x) => segChoices.some((c) => c.segment === x)) }),
    [filter, segChoices],
  );
  const segments = effective.segments;
  const picked = useMemo(() => filterDeviceList(list, effective), [list, effective]);
  const noAddr = picked.devices.filter((d) => !d.rollcall).length;
  const filtered = filter.groups.length > 0 || filter.text.trim() !== '';

  const same = (a: ListFilter, b: ListFilter) =>
    [...a.groups].sort().join() === [...b.groups].sort().join() && [...a.segments].sort().join() === [...b.segments].sort().join() && a.text.trim() === b.text.trim();
  const active = saved.find((s) => same(s.filter, effective)) ?? null;

  // File name follows the selection until it's typed over.
  const suggested = active ? `${base}_${active.name}`.replace(/[^\w+-]+/g, '_') : filterFileName(base, effective);
  const [typedName, setTypedName] = useState<{ for: string; name: string } | null>(null);
  const csvName = typedName && typedName.for === suggested ? typedName.name : suggested;
  const [naming, setNaming] = useState<string | null>(null);

  const toggle = (arr: string[], v: string) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
  const download = (l: DeviceList, name: string) => {
    downloadText(deviceListCsv(l), `${name.trim() || 'devices'}.csv`, 'text/csv');
    setPrefs({ csvName: name.trim() || 'devices' });
  };
  const downloadAll = () => {
    saved.forEach((s, i) => {
      const l = filterDeviceList(list, s.filter);
      if (l.devices.length) setTimeout(() => download(l, `${base}_${s.name}`.replace(/[^\w+-]+/g, '_')), i * 400);
    });
  };
  const saveAs = (name: string) => {
    const n = name.trim();
    if (!n) return;
    const existing = saved.find((s) => s.name.toLowerCase() === n.toLowerCase());
    useSelections.getState().save({ id: existing?.id ?? newId(), name: n, filter: { groups: effective.groups, segments: effective.segments, text: effective.text.trim() } });
    setNaming(null);
  };

  return (
    <div className="batch-body">
      <div className="tree-tools">
        <select
          value={active?.id ?? ''}
          aria-label="Saved selections"
          onChange={(e) => {
            const s = saved.find((x) => x.id === e.target.value);
            setFilter(s ? { ...s.filter } : NO_FILTER);
          }}
        >
          <option value="">{saved.length ? (active ? 'Saved selections' : 'Saved selections…') : 'No saved selections'}</option>
          {saved.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        {naming === null ? (
          <>
            {filtered && !active && (
              <button className="small" onClick={() => setNaming('')}>
                Save selection
              </button>
            )}
            {active && (
              <button className="small" onClick={() => confirm(`Forget the saved selection “${active.name}”?`) && useSelections.getState().remove(active.id)} title="Forget this saved selection">
                Forget
              </button>
            )}
            {saved.length > 1 && (
              <button className="small" onClick={downloadAll} title="One CSV per saved selection">
                Download all {saved.length}
              </button>
            )}
          </>
        ) : (
          <form
            className="batch-inline"
            onSubmit={(e) => {
              e.preventDefault();
              saveAs(naming);
            }}
          >
            <input autoFocus value={naming} placeholder="Name, e.g. Video UCPs" size={18} onChange={(e) => setNaming(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setNaming(null)} aria-label="Selection name" />
            <button className="small primary" type="submit" disabled={!naming.trim()}>
              Save
            </button>
            <button className="small" type="button" onClick={() => setNaming(null)}>
              Cancel
            </button>
          </form>
        )}
        <input type="search" placeholder="Search…" value={filter.text} onChange={(e) => setFilter({ ...filter, text: e.target.value })} aria-label="Search devices" size={14} />
        <span className="batch-export">
          <input className="mono" value={csvName} onChange={(e) => setTypedName({ for: suggested, name: e.target.value })} aria-label="Device list file name" size={24} />
          <span className="muted small">.csv</span>
          <button className="primary" disabled={picked.devices.length === 0} onClick={() => download(picked, csvName)}>
            Download {picked.devices.length}
          </button>
        </span>
      </div>

      <div className="batch-chips" role="group" aria-label="Devices">
        <span className="batch-chips-label">Devices</span>
        <button className={`batch-chip${filter.groups.length === 0 ? ' on' : ''}`} aria-pressed={filter.groups.length === 0} onClick={() => setFilter({ ...filter, groups: [], segments: [] })}>
          All
        </button>
        {GROUPS.filter((g) => groupCounts.get(g.id) || filter.groups.includes(g.id)).map((g) => (
          <button
            key={g.id}
            className={`batch-chip${filter.groups.includes(g.id) ? ' on' : ''}`}
            aria-pressed={filter.groups.includes(g.id)}
            onClick={() => setFilter({ ...filter, groups: toggle(filter.groups, g.id) })}
            title={`Column A: ${g.types.join(', ')}`}
          >
            {g.label} <span className="muted">{groupCounts.get(g.id) ?? 0}</span>
          </button>
        ))}
      </div>

      {segChoices.length > 1 && (
        <div className="batch-chips" role="group" aria-label="Which">
          <span className="batch-chips-label">Which</span>
          <button className={`batch-chip${segments.length === 0 ? ' on' : ''}`} aria-pressed={segments.length === 0} onClick={() => setFilter({ ...filter, segments: [] })}>
            All
          </button>
          {segChoices.map((c) => (
            <button key={c.segment} className={`batch-chip${segments.includes(c.segment) ? ' on' : ''}`} aria-pressed={segments.includes(c.segment)} onClick={() => setFilter({ ...filter, segments: toggle(segments, c.segment) })} title={`${c.count} device${c.count === 1 ? '' : 's'}`}>
              {c.segment}
            </button>
          ))}
        </div>
      )}

      <p className="small batch-summary">
        <strong>{describeFilter(effective, picked.devices.length)}</strong>
        {active && <span className="muted"> · saved as “{active.name}”</span>}
        {filtered && (
          <>
            {' '}
            <button className="small" onClick={() => setFilter(NO_FILTER)}>
              Clear
            </button>
          </>
        )}
        {noAddr > 0 && (
          <>
            {' '}· <span className="sev-warning">{noAddr} without a unit, so scripts skip them</span>{' '}
            <button className="small" onClick={() => useDetectUnits.getState().show(true)}>
              Detect units…
            </button>
          </>
        )}
      </p>

      {(choices.length > 0 || list.devices.some((d) => d.type === 'MVIP')) && (
        <details className="batch-more" open={prefs.route === 'frame' && unlinked.length > 0}>
          <summary>
            Cards and MV ports: {prefs.route === 'frame' ? 'through the frame or IP Control Port' : 'on their own media net'}{' '}
            {prefs.route === 'frame' && unlinked.length > 0 && <span className="sev-warning small">({unlinked.length} frame{unlinked.length === 1 ? '' : 's'} to choose)</span>}
          </summary>
          <div className="batch-frames">
            <label className="small">
              Address them
              <select value={prefs.route} onChange={(e) => setPrefs({ route: e.target.value as BatchPrefs['route'] })}>
                <option value="frame">through the frame or IP Control Port (reliable)</option>
                <option value="direct">on their own media net (faster)</option>
              </select>
            </label>
          </div>
          {prefs.route === 'frame' && choices.length > 0 && (
            <>
              <div className="batch-frames">
                {choices.map((c) => (
                  <label key={c.frame} className="small">
                    <span className="mono">F{c.frame}</span>
                    <select value={resolved[c.frame] ?? ''} onChange={(e) => setPrefs({ frames: { ...prefs.frames, [c.frame]: e.target.value } })}>
                      <option value="">{c.candidates.length ? 'Choose…' : 'No frame found'}</option>
                      {c.candidates.map((g) => (
                        <option key={g.net} value={g.net}>
                          {g.name} ({g.net})
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
              <p className="small muted">Card n sits in slot 2n−1, e.g. F1 IQUCP25_03 → slot 5. A card with no frame chosen uses its own address.</p>
            </>
          )}
        </details>
      )}

      <details className="batch-more">
        <summary>
          Masks and gateways{' '}
          <span className="muted small">
            {list.devices.some((d) => d.scheme !== 'flat') ? '· media ports on /31 and /30 branches are worked out for you' : '· for media ports'}
          </span>
        </summary>
        <p className="small muted">
          Only media ports get these: cards in IQ frames, MV ports and Kahuna IP fins. On branches set to L3 /31 or /30 (IP scheme in the tree) they’re worked out from each
          address: /31 uses the other address of the pair, /30 uses .1 of the block. On flat branches these fields are used.
        </p>
        <div className="batch-frames">
          {(
            [
              ['maskA', 'Media A mask'],
              ['gwA', 'Media A gateway'],
              ['maskB', 'Media B mask'],
              ['gwB', 'Media B gateway'],
            ] as const
          ).map(([k, label]) => (
            <label key={k} className="small">
              {label}
              <input className="mono" value={prefs[k]} placeholder="N/A" size={15} onChange={(e) => setPrefs({ [k]: e.target.value })} />
            </label>
          ))}
        </div>
      </details>

      <div className="table-wrap">
        <table className="devices">
          <thead>
            <tr>
              <th>Type</th>
              <th>Name</th>
              <th>RollCall address</th>
              <th title="The device’s own control IP; for cards the frame’s, for MV ports the MV Control’s">Control</th>
              <th>Media A</th>
              <th>Media B</th>
              <th>Slot</th>
            </tr>
          </thead>
          <tbody>
            {picked.devices.map((d) => (
              <tr key={d.net} title={d.note}>
                <td className="mono">{d.type}</td>
                <td>
                  {d.segment && d.segment !== d.name && <span className="muted">{d.segment} · </span>}
                  {d.name}
                </td>
                <td className={`mono${d.note ? ' sev-warning' : ''}`}>
                  {d.rollcall ?? 'unit unknown'}
                  {d.note && d.rollcall ? ' ⚠' : ''}
                </td>
                <IpCells d={d} />
                <td className="mono">{d.slot ?? ''}</td>
              </tr>
            ))}
            {picked.devices.length === 0 && (
              <tr>
                <td colSpan={7} className="muted small">
                  Nothing matches.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Control, Media A and Media B cells. Devices whose own IP is their control IP show it under Control only. */
function IpCells({ d }: { d: DeviceRow }) {
  const ownControl = !!d.ip1 && d.ip1 === d.gwIp;
  const media = (ipAddr: string, mask: string, gw: string) => {
    if (!ipAddr) return <td className="mono muted" />;
    const bits = mask ? maskPrefix(mask) : null;
    const prefix = bits !== null ? `/${bits}` : '';
    const title = mask || gw ? `Mask ${mask || 'N/A'} · gateway ${gw || 'N/A'}` : 'No mask or gateway set';
    return (
      <td className="mono" title={title}>
        {ipAddr}
        {prefix && <span className="muted">{prefix}</span>}
      </td>
    );
  };
  if (ownControl)
    return (
      <>
        <td className="mono" title={d.gw1 ? `Mask ${d.mask1} · gateway ${d.gw1}` : undefined}>
          {d.ip1}
          {d.mask1 && maskPrefix(d.mask1) !== null && <span className="muted">/{maskPrefix(d.mask1)}</span>}
          {d.ip2 && <span className="muted">, {d.ip2}</span>}
        </td>
        <td className="mono muted" />
        <td className="mono muted" />
      </>
    );
  return (
    <>
      <td className={`mono${d.gwIp ? '' : ' muted'}`}>{d.gwIp || '—'}</td>
      {media(d.ip1, d.mask1, d.gw1)}
      {media(d.ip2, d.mask2, d.gw2)}
    </>
  );
}

const newId = () => `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
