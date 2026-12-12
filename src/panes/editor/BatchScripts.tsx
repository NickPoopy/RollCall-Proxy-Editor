import { useEffect, useMemo, useRef, useState } from 'react';
import {
  describeChosen,
  describeValue,
  expandSteps,
  groupOf,
  GROUPS,
  MAX_TEXT,
  nameSteps,
  newRecipe,
  parseBat,
  recipeErrors,
  recipeToBat,
  stepFromSetting,
  type DeviceList,
  type Recipe,
  type RecipeStep,
  type StepSetting,
  NAME_AND_NUMBER,
  FROM_LIST_VALUE,
} from '../../model/batch';
import { hasDefaultShortlist, matchShortlist, menuLabel, offeredSettings, shortlistOf, usesDefaultShortlist, readShortlist, searchSettings, settingsCsv, type CardMenu, type MenuSetting, type SettingKind, type SettingOption } from '../../model/menus';
import { useRecipes, type BatchPrefs } from '../../state/batch';
import { useMenus } from '../../state/menus';
import { downloadText } from '../../state/prefabs';
import { useStore } from '../../state/store';

/**
 * Scripts: rolltrak .bat files built from named card settings. Settings come
 * from the Control Panel's menu files (imported once); a script is a list of
 * "setting = value on these spigots/channels" steps.
 */

const MENU_FOLDER = 'C:\\ProgramData\\SAM\\controlpanel\\menucache';
const newId = () => `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

function controlPort(): string {
  const sec = useStore.getState().doc.sections.find((s) => s.name === 'Combiner Services');
  const e = sec?.entries.find((x) => x.type === 'kv' && x.key.toLowerCase() === 'controlport');
  return e && e.type === 'kv' ? e.value.trim() : '2050';
}

/** A value to start a new step with. */
function defaultValue(kind: SettingKind, options?: SettingOption[]): string {
  if (kind === 'onoff') return '1';
  if (kind === 'choice' || kind === 'action') return options?.length ? String(options[0].value) : '';
  return '';
}

/** If a step is asked when run and the script has no question yet, ask with that setting's choices. */
function withAsk(r: Recipe, step: RecipeStep): Recipe {
  if (step.value.trim() !== '{ask}' || !step.setting?.options || r.ask?.options.length) return r;
  return { ...r, ask: { question: step.setting.name, options: step.setting.options.map((o) => ({ label: o.label, value: String(o.value) })) } };
}

export function ScriptsView({ list, prefs, setPrefs }: { list: DeviceList; prefs: BatchPrefs; setPrefs: (p: Partial<BatchPrefs>) => void }) {
  const recipes = useRecipes((s) => s.recipes);
  const menus = useMenus((s) => s.menus);
  const [selId, setSelId] = useState<string | null>(recipes[0]?.id ?? null);
  const [msg, setMsg] = useState<string | null>(null);
  const batRef = useRef<HTMLInputElement>(null);
  const recipe = recipes.find((r) => r.id === selId) ?? null;
  const save = (r: Recipe) => useRecipes.getState().save(r);

  useEffect(() => {
    void useMenus.getState().load();
  }, []);

  const create = () => {
    const r: Recipe = { ...newRecipe(newId()), steps: [], menu: menus[0]?.id };
    save(r);
    setSelId(r.id);
    setMsg(null);
  };

  const importBat = async (files: FileList | null) => {
    const f = files?.[0];
    if (!f) return;
    const r = parseBat(await f.text(), newId());
    if (!r) {
      setMsg(`No rolltrak commands found in ${f.name}.`);
      return;
    }
    const menu = menus.find((m) => m.id === recipe?.menu) ?? menus[0];
    const named: Recipe = menu ? { ...r, menu: menu.id, steps: nameSteps(r.steps, menu) } : r;
    save(named);
    setSelId(named.id);
    setMsg(`Imported ${f.name}${menu ? ` and named its steps from ${menuLabel(menu)}` : ''}.`);
  };

  return (
    <div className="batch-body batch-scroll">
      <div className="tree-tools">
        <select value={selId ?? ''} onChange={(e) => setSelId(e.target.value || null)} aria-label="Script">
          {recipes.length === 0 && <option value="">No scripts yet</option>}
          {recipes.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </select>
        <button className="small" onClick={create}>
          New
        </button>
        <button className="small" onClick={() => batRef.current?.click()} title="Read a .bat you already use into a script you can edit">
          Import .bat…
        </button>
        <input
          ref={batRef}
          type="file"
          accept=".bat,.cmd,.txt"
          hidden
          onChange={(e) => {
            void importBat(e.target.files);
            e.target.value = '';
          }}
        />
        {recipe && (
          <button
            className="small"
            onClick={() => {
              if (!confirm(`Delete “${recipe.name}”?`)) return;
              useRecipes.getState().remove(recipe.id);
              setSelId(recipes.find((r) => r.id !== recipe.id)?.id ?? null);
            }}
          >
            Delete
          </button>
        )}
        {msg && <span className="small muted">{msg}</span>}
      </div>

      {recipe ? (
        <RecipeEditor key={recipe.id} recipe={recipe} onChange={save} list={list} prefs={prefs} setPrefs={setPrefs} menus={menus} />
      ) : (
        <p className="small muted batch-empty">Make a script with New, or Import .bat… to bring in one you already use.</p>
      )}
      {menus.length > 0 && <MenuManager menus={menus} />}
    </div>
  );
}

/** Buttons to import menu files one by one or a whole menucache folder. */
function ImportMenus({ onDone, primary, reload }: { onDone?: (notes: string[]) => void; primary?: boolean; reload?: boolean }) {
  const files = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const pick = async (list: FileList | null, whole = false) => {
    if (!list?.length) return;
    const mnu = [...list].filter((f) => /\.mnu$/i.test(f.name));
    const notes = mnu.length && whole ? await useMenus.getState().reloadFiles(mnu) : await useMenus.getState().importFiles(mnu);
    onDone?.(notes.length ? notes : ['No .mnu files in what was picked']);
  };
  const folderAttrs = { webkitdirectory: '', directory: '' } as Record<string, string>;
  return (
    <>
      <button
        className={`small${primary || reload ? ' primary' : ''}`}
        onClick={() => folder.current?.click()}
        title={`Pick the folder ${MENU_FOLDER}. Browsers can't reach it without asking, so this opens the picker each time.`}
      >
        {reload ? '⟳ Reload menus…' : 'Choose the menucache folder…'}
      </button>
      <button className="small" onClick={() => files.current?.click()}>
        Pick menu files…
      </button>
      <input ref={folder} type="file" hidden {...folderAttrs} onChange={(e) => { void pick(e.target.files, true); e.target.value = ''; }} />
      <input ref={files} type="file" accept=".mnu" multiple hidden onChange={(e) => { void pick(e.target.files); e.target.value = ''; }} />
    </>
  );
}

/** How many settings a menu offers, with the spreadsheet round trip that trims them. */
function ShortlistCell({ menu: m, menus, onNote }: { menu: CardMenu; menus: CardMenu[]; onNote: (note: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const file = `${m.name} ${m.version ?? m.cmdset} settings`.replace(/[^\w .-]+/g, '').trim();
  const list = shortlistOf(m);
  const load = async (f: File) => {
    const keys = readShortlist(await f.text());
    if (!keys) return onNote(`${f.name}: not a settings list (it needs the Keep and Key columns from Export)`);
    const own = matchShortlist(m, keys);
    if (own.length === 0) return onNote(`${f.name}: none of its settings are in ${menuLabel(m)}`);
    await useMenus.getState().update(m.id, { shortlist: own });
    // Other firmware of the same device without a list of its own gets the same one.
    const others = menus.filter((o) => o.id !== m.id && o.type === m.type && !o.shortlist);
    for (const o of others) await useMenus.getState().update(o.id, { shortlist: matchShortlist(o, keys) });
    onNote(
      `${menuLabel(m)}: offers ${own.length} of ${m.settings.length} settings` +
        (others.length ? `; also set on ${others.map(menuLabel).join(', ')}` : ''),
    );
  };
  return (
    <span className="batch-row tight">
      <span
        className="small"
        title={usesDefaultShortlist(m) ? 'The list built into the app; Import your own to change it' : list ? 'Your list; Add setting can still show all' : 'Every setting is offered'}
      >
        {list ? `${list.length} of ${m.settings.length}` : `All ${m.settings.length}`}
        {usesDefaultShortlist(m) && <span className="muted"> (default)</span>}
      </span>
      <button className="small" onClick={() => downloadText(settingsCsv(m), `${file}.csv`, 'text/csv')} title="Download every setting as a spreadsheet, marked Y for those offered">
        Export
      </button>
      <button className="small" onClick={() => input.current?.click()} title="Read back an edited spreadsheet: rows marked Y are offered">
        Import
      </button>
      {list && (
        <button className="small" onClick={() => void useMenus.getState().update(m.id, { shortlist: null })} title="Offer every setting" aria-label={`Offer every setting of ${m.name}`}>
          All
        </button>
      )}
      {hasDefaultShortlist(m) && !usesDefaultShortlist(m) && (
        <button className="small" onClick={() => void useMenus.getState().update(m.id, { shortlist: undefined })} title="Go back to the list built into the app">
          Default
        </button>
      )}
      <input
        ref={input}
        type="file"
        accept=".csv,text/csv"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void load(f);
        }}
      />
    </span>
  );
}

function MenuManager({ menus }: { menus: CardMenu[] }) {
  const [notes, setNotes] = useState<string[]>([]);
  const unset = menus.filter((m) => !m.group).length;
  return (
    <details className="batch-more" open={unset > 0}>
      <summary>
        Card menus ({menus.length}){unset > 0 && <span className="sev-warning small"> · {unset} without a device</span>}
      </summary>
      <p className="small muted">
        From <span className="mono">{MENU_FOLDER}</span>. They stay in this browser.
      </p>
      <table className="devices batch-menus">
        <thead>
          <tr>
            <th>Device name</th>
            <th>Firmware</th>
            <th>Used for</th>
            <th title="The settings offered when adding a step. Export the list, delete or mark N the rows you don't need, then import it.">Settings offered</th>
            <th className="muted small">File</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {menus.map((m) => (
            <tr key={m.id}>
              <td>
                <CommitText value={m.name} size={18} label={`Name of ${m.id}`} onCommit={(name) => name && void useMenus.getState().update(m.id, { name })} />
              </td>
              <td>
                <CommitText
                  value={m.version ?? ''}
                  size={10}
                  placeholder={`e.g. 17.3a.${m.cmdset}`}
                  label={`Firmware of ${m.id}`}
                  onCommit={(version) => void useMenus.getState().update(m.id, { version: version || undefined })}
                />
                {m.version && !m.version.endsWith(String(m.cmdset)) && <span className="sev-warning small" title={`Its build is ${m.cmdset}`}> ⚠</span>}
              </td>
              <td>
                <select value={m.group ?? ''} onChange={(e) => void useMenus.getState().update(m.id, { group: e.target.value || undefined })} aria-label={`Device for ${m.name}`}>
                  <option value="">Which device?</option>
                  {GROUPS.filter((g) => g.id !== 'other').map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.label}
                    </option>
                  ))}
                </select>
              </td>
              <td>
                <ShortlistCell menu={m} menus={menus} onNote={(n) => setNotes([n])} />
              </td>
              <td className="muted small mono" title={`${m.settings.length} settings`}>
                {m.id}
              </td>
              <td>
                <button className="small" onClick={() => confirm(`Remove ${menuLabel(m)}?`) && void useMenus.getState().remove(m.id)} aria-label={`Remove ${m.name}`}>
                  ✕
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="batch-row">
        <ImportMenus onDone={setNotes} reload />
        {notes.length > 0 && <span className="small muted">{notes.join(' · ')}</span>}
      </div>
    </details>
  );
}

function RecipeEditor({
  recipe: r,
  onChange,
  list,
  prefs,
  setPrefs,
  menus,
}: {
  recipe: Recipe;
  onChange: (r: Recipe) => void;
  list: DeviceList;
  prefs: BatchPrefs;
  setPrefs: (p: Partial<BatchPrefs>) => void;
  menus: CardMenu[];
}) {
  const [adding, setAdding] = useState(false);
  const [importNotes, setImportNotes] = useState<string[]>([]);
  // The device the script is for: decides the CSV rows (column A) and which card menus are offered.
  const group = GROUPS.find((g) => g.id !== 'other' && g.types.some((t) => r.types.includes(t))) ?? null;
  // Best first: a menu with a settings list, then the newest firmware. UCP cards include the
  // IQUCP MADI too, which would otherwise come first by name and offer every setting.
  const groupMenus = group
    ? menus.filter((m) => m.group === group.id).sort((a, b) => Number(!!shortlistOf(b)) - Number(!!shortlistOf(a)) || b.cmdset - a.cmdset || menuLabel(a).localeCompare(menuLabel(b)))
    : [];
  const menu = groupMenus.find((m) => m.id === r.menu) ?? groupMenus[0] ?? null;
  const errors = recipeErrors(r);
  const port = controlPort();
  const bat = errors.length ? '' : recipeToBat(r, { csvName: prefs.csvName, proxyIp: prefs.proxyIp, port });
  const total = expandSteps(r.steps).length;
  const usesAsk = r.steps.some((s) => s.value.trim() === '{ask}');
  const usesName = r.steps.some((s) => s.value.trim().startsWith('{name}'));
  const unnamed = menu ? r.steps.filter((s) => !s.setting).length : 0;

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const d of list.devices) if (d.rollcall) m.set(groupOf(d.type), (m.get(groupOf(d.type)) ?? 0) + 1);
    return m;
  }, [list]);
  const pickGroup = (id: string) => {
    const g = GROUPS.find((x) => x.id === id)!;
    const first = menus.find((m) => m.group === id);
    onChange({ ...r, types: g.types, menu: menus.find((m) => m.id === r.menu)?.group === id ? r.menu : first?.id });
    setAdding(false);
  };
  const targets = list.devices.filter((d) => r.types.includes(d.type));
  const reachable = targets.filter((d) => d.rollcall);
  const longNames = usesName ? reachable.filter((d) => d.name.length > MAX_TEXT) : [];

  const setStep = (i: number, s: RecipeStep) => onChange(withAsk({ ...r, steps: r.steps.map((x, j) => (j === i ? s : x)) }, s));
  const move = (i: number, d: number) => {
    const steps = [...r.steps];
    const [s] = steps.splice(i, 1);
    steps.splice(i + d, 0, s);
    onChange({ ...r, steps });
  };
  const options = r.ask?.options ?? [];
  const setAsk = (ask: Recipe['ask']) => onChange({ ...r, ask });

  return (
    <div className="batch-recipe">
      <div className="batch-row">
        <label className="small">
          Name
          <input value={r.name} onChange={(e) => onChange({ ...r, name: e.target.value })} size={30} />
        </label>
      </div>

      <div className="batch-chips" role="group" aria-label="Device">
        <span className="batch-chips-label">Device</span>
        {GROUPS.filter((g) => g.id !== 'other' && (counts.get(g.id) || menus.some((m) => m.group === g.id) || g.id === group?.id)).map((g) => (
          <button
            key={g.id}
            className={`batch-chip${group?.id === g.id ? ' on' : ''}`}
            aria-pressed={group?.id === g.id}
            title={`Runs on the CSV rows whose column A is ${g.types.join(' or ')}`}
            onClick={() => pickGroup(g.id)}
          >
            {g.label} <span className="muted">{counts.get(g.id) ?? 0}</span>
          </button>
        ))}
      </div>

      {group && (
        <div className="batch-row">
          {groupMenus.length > 1 ? (
            <label className="small" title="Match the cards the script is for, and the firmware they run (the Control Panel shows it as the card’s version)">
              Card
              <select value={menu?.id ?? ''} onChange={(e) => onChange({ ...r, menu: e.target.value })}>
                {groupMenus.map((m) => (
                  <option key={m.id} value={m.id}>
                    {menuLabel(m)}
                  </option>
                ))}
              </select>
            </label>
          ) : menu ? (
            <span className="small muted">Settings from {menuLabel(menu)}</span>
          ) : (
            <span className="batch-callout small">
              No card menu for {group.label} yet. Import the Control Panel’s menu files once, from <span className="mono">{MENU_FOLDER}</span>
              {menus.length > 0 ? ', or set which device a menu is for under Card menus below' : ''}.
            </span>
          )}
          {!menu && <ImportMenus primary onDone={setImportNotes} />}
          {importNotes.length > 0 && <span className="small muted">{importNotes.join(' · ')}</span>}
        </div>
      )}

      <ol className="batch-steplist">
        {r.steps.map((s, i) => (
          <StepRow
            key={i}
            step={s}
            index={i}
            count={r.steps.length}
            onChange={(x) => setStep(i, x)}
            onMove={(d) => move(i, d)}
            onRemove={() => onChange({ ...r, steps: r.steps.filter((_, j) => j !== i) })}
          />
        ))}
        {r.steps.length === 0 && !adding && <li className="small muted">No steps yet.</li>}
      </ol>

      {adding && menu ? (
        <AddSetting
          menu={menu}
          onCancel={() => setAdding(false)}
          onAdd={(s) => {
            onChange(withAsk({ ...r, steps: [...r.steps, s] }, s));
            setAdding(false);
          }}
        />
      ) : (
        <div className="batch-row">
          {menu && (
            <button className="small primary" onClick={() => setAdding(true)}>
              + Add setting
            </button>
          )}
          <button className="small" onClick={() => onChange({ ...r, steps: [...r.steps, { cmd: 0, value: '', repeat: 1, stride: 1 }] })} title="For a setting that isn’t in the card menu">
            + By command number
          </button>
          {unnamed > 0 && (
            <button className="small" onClick={() => menu && onChange({ ...r, steps: nameSteps(r.steps, menu) })} title={`Look the command numbers up in ${menu ? menuLabel(menu) : ''}`}>
              Name {unnamed} step{unnamed === 1 ? '' : 's'} from the menu
            </button>
          )}
        </div>
      )}

      {usesAsk && (
        <div className="batch-ask">
          <div className="batch-row">
            <label className="small">
              When run, ask
              <input size={28} value={r.ask?.question ?? ''} placeholder="Choose a setting" onChange={(e) => setAsk({ question: e.target.value, options })} />
            </label>
          </div>
          {options.map((o, i) => (
            <div key={i} className="batch-row">
              <span className="muted small">{i + 1}.</span>
              <input size={18} value={o.label} aria-label={`Choice ${i + 1} label`} onChange={(e) => setAsk({ question: r.ask?.question ?? '', options: options.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} />
              <span className="muted small">sends {o.value}</span>
              <button className="small" aria-label="Remove choice" onClick={() => setAsk({ question: r.ask?.question ?? '', options: options.filter((_, j) => j !== i) })}>
                ✕
              </button>
            </div>
          ))}
        </div>
      )}

      {errors.length > 0 && (
        <ul className="small sev-warning batch-errors">
          {errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}
      {longNames.length > 0 && (
        <p className="small sev-warning batch-errors">
          ⚠ {longNames.length} name{longNames.length === 1 ? ' is' : 's are'} over {MAX_TEXT} characters, so rolltrak will refuse them: {longNames.slice(0, 5).map((d) => d.name).join(', ')}
          {longNames.length > 5 ? '…' : ''}
        </p>
      )}

      <div className="batch-row">
        <button className="primary" disabled={!bat} onClick={() => downloadText(bat, `${r.name.replace(/[^\w -]+/g, '').trim() || 'script'}.bat`, 'text/plain')}>
          Download .bat
        </button>
        <span className="small muted">
          {total} command{total === 1 ? '' : 's'} for each {group ? group.types.join('/') : ''} row of the CSV it’s run with ({reachable.length} in this file). Put it next to a{' '}
          <span className="mono">csv</span> folder holding lists from Device list.
        </span>
      </div>

      <details className="batch-more">
        <summary>More options</summary>
        <div className="batch-row">
          <label className="small" title="rolltrak -w: wait before each command">
            Delay
            <input className="mono" value={Number.isNaN(r.delay) ? '' : String(r.delay)} size={5} inputMode="numeric" onChange={(e) => onChange({ ...r, delay: e.target.value.trim() === '' ? NaN : Number(e.target.value) })} />
            ms
          </label>
          <label className="small">
            Proxy IP
            <input className="mono" value={prefs.proxyIp} placeholder="blank = run on the proxy PC" size={22} onChange={(e) => setPrefs({ proxyIp: e.target.value })} />
          </label>
          <span className="small muted">port {port} (from this file)</span>
        </div>
      </details>

      <details className="batch-more">
        <summary>Preview</summary>
        <textarea className="mono batch-script" readOnly value={bat || 'Fix the problems above to see the script.'} rows={14} aria-label="Script preview" />
      </details>
    </div>
  );
}

// ---------------------------------------------------------------- steps

function StepRow({
  step: s,
  index,
  count,
  onChange,
  onMove,
  onRemove,
}: {
  step: RecipeStep;
  index: number;
  count: number;
  onChange: (s: RecipeStep) => void;
  onMove: (d: number) => void;
  onRemove: () => void;
}) {
  const [open, setOpen] = useState(false);
  const st = s.setting;
  const num = (v: string) => (v.trim() === '' ? NaN : Number(v));
  const show = (n: number) => (Number.isNaN(n) || n === 0 ? '' : String(n));
  return (
    <li className="batch-stepitem">
      <div className="batch-stepline">
        {st ? (
          <>
            <span className="batch-stepname" title={st.page ? `${st.page} › ${st.name}` : st.name}>
              {st.page && <span className="muted">{st.page} › </span>}
              <strong>{st.name}</strong>
            </span>
            <ValueEditor setting={st} value={s.value} onChange={(value) => onChange({ ...s, value })} />
            {st.instances.length > 1 && (
              <button className={`small batch-instances${st.chosen.length ? '' : ' sev-warning'}`} onClick={() => setOpen(!open)} aria-expanded={open}>
                {describeChosen(st)} {open ? '▴' : '▾'}
              </button>
            )}
          </>
        ) : (
          <>
            <span className="batch-stepname">
              <span className="muted">Command</span>{' '}
              <input className="mono" size={6} inputMode="numeric" value={show(s.cmd)} placeholder="e.g. 4052" onChange={(e) => onChange({ ...s, cmd: num(e.target.value) })} aria-label={`Step ${index + 1} command`} />
            </span>
            <input size={14} value={s.value} placeholder="value" onChange={(e) => onChange({ ...s, value: e.target.value })} aria-label={`Step ${index + 1} value`} />
            <label className="small muted">
              ×
              <input className="mono" size={3} inputMode="numeric" value={show(s.repeat)} onChange={(e) => onChange({ ...s, repeat: num(e.target.value) })} aria-label={`Step ${index + 1} times`} />
            </label>
            {s.repeat > 1 && (
              <label className="small muted">
                every
                <input className="mono" size={4} inputMode="numeric" value={show(s.stride)} onChange={(e) => onChange({ ...s, stride: num(e.target.value) })} aria-label={`Step ${index + 1} gap`} />
              </label>
            )}
          </>
        )}
        <span className="batch-step-tools">
          <button className="small" disabled={index === 0} onClick={() => onMove(-1)} aria-label="Move up">
            ↑
          </button>
          <button className="small" disabled={index === count - 1} onClick={() => onMove(1)} aria-label="Move down">
            ↓
          </button>
          <button className="small" onClick={onRemove} aria-label="Remove step">
            ✕
          </button>
        </span>
      </div>
      {st && open && <InstancePicker setting={st} onChange={(chosen) => onChange({ ...s, setting: { ...st, chosen } })} />}
    </li>
  );
}

/** The value box for a setting: a dropdown of its choices, a number or text box, or nothing for a button. */
function ValueEditor({ setting: st, value, onChange }: { setting: Pick<StepSetting, 'kind' | 'options' | 'min' | 'max' | 'instances' | 'dims' | 'fromList'>; value: string; onChange: (v: string) => void }) {
  if (st.kind === 'action') return <span className="small muted">press</span>;
  if (st.kind === 'choice' || st.kind === 'onoff')
    return (
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="Value">
        {!st.options?.some((o) => String(o.value) === value) && value !== '{ask}' && <option value={value}>Choose…</option>}
        {st.options?.map((o) => (
          <option key={o.value} value={String(o.value)}>
            {o.label}
          </option>
        ))}
        <option value="{ask}">Ask when run</option>
      </select>
    );
  if (st.kind === 'number') return <input className="mono" size={7} inputMode="numeric" value={value} placeholder={`${st.min}–${st.max}`} onChange={(e) => onChange(e.target.value)} aria-label="Value" />;
  // Addresses the device list already has (Media A/B IP, mask, gateway) fill themselves in.
  if (st.fromList) {
    const fromList = value === FROM_LIST_VALUE;
    return (
      <>
        <input size={16} maxLength={MAX_TEXT} value={fromList ? '' : value} disabled={fromList} placeholder={fromList ? 'each device’s own address' : 'e.g. 10.0.0.1'} onChange={(e) => onChange(e.target.value)} aria-label="Value" />
        <label className="small inline" title={`Each device’s ${Object.keys(st.fromList).join(' / ')} address from the device list CSV the script runs with`}>
          <input type="checkbox" checked={fromList} onChange={(e) => onChange(e.target.checked ? FROM_LIST_VALUE : '')} /> from the device list
        </label>
      </>
    );
  }
  // A repeated setting (captions per spigot) can add each one's number after the name.
  const numbered = st.instances.length > 1;
  const auto = numbered ? NAME_AND_NUMBER : '{name}';
  const byName = value === '{name}' || value === NAME_AND_NUMBER;
  const what = numbered ? `device name + ${(st.dims[0] && !['#', 'n'].includes(st.dims[0]) ? st.dims[0] : 'number').toLowerCase()}` : 'device name';
  return (
    <>
      <input size={16} maxLength={MAX_TEXT} value={byName ? '' : value} disabled={byName} placeholder={byName ? (numbered ? 'e.g. F1 IQUCP25_03 2' : 'each device’s name') : 'text'} onChange={(e) => onChange(e.target.value)} aria-label="Value" />
      <label className="small inline" title={numbered ? 'Each device’s name from the CSV, then a space and the number of each one ticked' : 'Each device’s name from the CSV'}>
        <input type="checkbox" checked={byName} onChange={(e) => onChange(e.target.checked ? auto : '')} /> {what}
      </label>
    </>
  );
}

/** Chips for which spigots/channels a repeated setting covers; one row per number in its name. */
function InstancePicker({ setting: st, onChange }: { setting: Pick<StepSetting, 'dims' | 'instances' | 'chosen'>; onChange: (chosen: string[]) => void }) {
  const values = st.dims.map((_, k) => [...new Set(st.instances.map((i) => i.parts[k]))]);
  const picked = st.instances.filter((i) => st.chosen.includes(i.label));
  const selected = st.dims.map((_, k) => new Set(picked.map((i) => i.parts[k])));
  const apply = (sel: Set<string>[]) => onChange(st.instances.filter((i) => i.parts.every((p, k) => sel[k].has(p))).map((i) => i.label));
  return (
    <div className="batch-instancepicker">
      {st.dims.map((d, k) => {
        const all = values[k].every((v) => selected[k].has(v));
        return (
          <div key={k} className="batch-chips">
            <span className="batch-chips-label">{d === '#' || d === 'n' ? 'Which' : d}</span>
            <button
              className={`batch-chip${all ? ' on' : ''}`}
              aria-pressed={all}
              onClick={() => apply(selected.map((s, j) => (j === k ? new Set(all ? [] : values[k]) : s.size ? s : new Set(values[j]))))}
            >
              All
            </button>
            {values[k].map((v) => (
              <button
                key={v}
                className={`batch-chip${selected[k].has(v) ? ' on' : ''}`}
                aria-pressed={selected[k].has(v)}
                onClick={() =>
                  apply(
                    selected.map((s, j) => {
                      if (j !== k) return s.size ? s : new Set(values[j]);
                      const n = new Set(s);
                      if (n.has(v)) n.delete(v);
                      else n.add(v);
                      return n;
                    }),
                  )
                }
              >
                {v}
              </button>
            ))}
          </div>
        );
      })}
    </div>
  );
}

/** Search the card menu, pick a setting, set its value and instances, add it. */
/** Settings shown at once when every setting of a card is offered; a search narrows it. */
const SHOW_ALL_LIMIT = 60;

function AddSetting({ menu, onAdd, onCancel }: { menu: CardMenu; onAdd: (s: RecipeStep) => void; onCancel: () => void }) {
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<MenuSetting | null>(null);
  const [value, setValue] = useState('');
  const [chosen, setChosen] = useState<string[]>([]);
  const [all, setAll] = useState(false);
  const offered = useMemo(() => offeredSettings(menu, all), [menu, all]);
  const list = useMemo(() => shortlistOf(menu), [menu]);
  // A list is shown whole; every setting of a card (300+) is capped until a search narrows it.
  const limit = list && !all ? Infinity : SHOW_ALL_LIMIT;
  const matches = useMemo(() => searchSettings(offered, query, Infinity), [offered, query]);
  const results = useMemo(() => matches.slice(0, limit), [matches, limit]);
  // Under a heading per page, in the order the pages first appear.
  const groups = useMemo(() => {
    const byPage = new Map<string, MenuSetting[]>();
    for (const s of results) byPage.set(s.page, [...(byPage.get(s.page) ?? []), s]);
    return [...byPage];
  }, [results]);
  // Hits outside the list, so a search that finds nothing can say where to look.
  const elsewhere = useMemo(() => (list && !all && query.trim() ? searchSettings(menu, query, 999).length - results.length : 0), [menu, list, all, query, results]);
  const choose = (s: MenuSetting) => {
    setPicked(s);
    // Captions on several spigots start as each device's name plus the spigot number; addresses
    // the device list has start from it, on the ports it has them for (Media A and B).
    if (s.fromList) {
      setValue(FROM_LIST_VALUE);
      setChosen(s.instances.filter((i) => s.fromList![i.label]).map((i) => i.label));
      return;
    }
    setValue(s.kind === 'text' && s.instances.length > 1 && /caption/i.test(s.name) ? NAME_AND_NUMBER : defaultValue(s.kind, s.options));
    setChosen(s.instances.map((i) => i.label));
  };
  const KIND: Record<SettingKind, string> = { choice: 'pick one', onoff: 'on/off', number: 'number', text: 'text', action: 'button' };

  if (picked) {
    const st = stepFromSetting(menu.id, picked, chosen);
    return (
      <div className="batch-add">
        <div className="batch-stepline">
          <span className="batch-stepname">
            {picked.page && <span className="muted">{picked.page} › </span>}
            <strong>{picked.name}</strong>
          </span>
          <ValueEditor setting={picked} value={value} onChange={setValue} />
        </div>
        {picked.instances.length > 1 && <InstancePicker setting={{ dims: picked.dims, instances: picked.instances, chosen }} onChange={setChosen} />}
        <div className="batch-row">
          <button className="small primary" disabled={chosen.length === 0} onClick={() => onAdd({ cmd: picked.instances[0].cmd, value, repeat: 1, stride: 1, setting: st })}>
            Add{picked.instances.length > 1 ? ` (${describeChosen(st)})` : ''}
          </button>
          <button className="small" onClick={() => setPicked(null)}>
            ← Other setting
          </button>
          <button className="small" onClick={onCancel}>
            Cancel
          </button>
          <span className="small muted">Value now: {describeValue({ cmd: 0, value, repeat: 1, stride: 1, setting: st })}</span>
        </div>
      </div>
    );
  }
  return (
    <div className="batch-add">
      <div className="batch-row">
        <input type="search" autoFocus size={30} placeholder={`Search ${menuLabel(menu)}, e.g. ext headers, packet time`} value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search settings" />
        <button className="small" onClick={onCancel}>
          Cancel
        </button>
        {list && (
          <label className="small muted" title="Your list is set in Card menus, below">
            <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Show all {menu.settings.length}
            {!all && ` (list: ${list.length})`}
          </label>
        )}
      </div>
      {elsewhere > 0 && (
        <p className="small muted">
          {results.length ? `${elsewhere} more` : `Not in your list, but ${elsewhere}`} in all settings.{' '}
          <button className="small" onClick={() => setAll(true)}>
            Show them
          </button>
        </p>
      )}
      <ul className="batch-list">
        {groups.map(([page, items]) => (
          <li key={page || '-'}>
            <div className="batch-group">{page || 'General'}</div>
            <ul>
              {items.map((s) => (
                <li key={s.key}>
                  <button className="batch-item" onClick={() => choose(s)}>
                    <span>{s.name}</span>
                    <span className="muted small batch-kind">
                      {KIND[s.kind]}
                      {s.instances.length > 1 ? ` · ${s.instances.length}×` : ''}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </li>
        ))}
        {results.length === 0 && <li className="small muted">No settings match.</li>}
      </ul>
      <p className="small muted batch-listcount">
        {matches.length > results.length
          ? `Showing ${results.length} of ${matches.length}: type to narrow it down`
          : `${results.length} setting${results.length === 1 ? '' : 's'}${list && !all ? ' in your list' : ''}`}
      </p>
    </div>
  );
}

/** A text box that saves when you leave it or press Enter. */
function CommitText({ value, onCommit, size, placeholder, label }: { value: string; onCommit: (v: string) => void; size: number; placeholder?: string; label: string }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const commit = () => text.trim() !== value && onCommit(text.trim());
  return (
    <input
      value={text}
      size={size}
      placeholder={placeholder}
      aria-label={label}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') setText(value);
      }}
    />
  );
}
