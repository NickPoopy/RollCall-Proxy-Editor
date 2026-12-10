import { useMemo } from 'react';
import { detectUnits } from '../../model/units';
import { useStore } from '../../state/store';
import { useDetectUnits, useFileUnits, useUnits } from '../../state/units';

/**
 * Guess RollCall unit numbers for a pasted or opened config from device names,
 * show them for review, and set the ones that aren't known yet.
 */
export function DetectUnitsDialog() {
  const open = useDetectUnits((s) => s.open);
  if (!open) return null;
  return <DetectUnitsBody />;
}

function DetectUnitsBody() {
  const close = () => useDetectUnits.getState().show(false);
  const doc = useStore((s) => s.doc);
  const fileName = useStore((s) => s.fileName);
  const known = useFileUnits(fileName);

  const { found, fresh, differ, devices } = useMemo(() => {
    const found = detectUnits(doc);
    const devices = new Set(doc.ipShares.map((s) => s.net)).size;
    return {
      found,
      devices,
      fresh: found.filter((d) => !known[d.addr]),
      differ: found.filter((d) => known[d.addr] && known[d.addr] !== d.unit),
    };
  }, [doc, known]);
  const unrecognised = devices - found.length;

  const apply = () => {
    useUnits.getState().setMany(fileName, fresh);
    useStore.getState().showToast(`Set unit numbers on ${fresh.length} device${fresh.length === 1 ? '' : 's'}.`, 'info');
    close();
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal wide" role="dialog" aria-modal="true" aria-labelledby="du-title" onKeyDown={(e) => e.key === 'Escape' && close()}>
        <h3 id="du-title">Detect unit numbers</h3>
        <p className="muted small" style={{ marginTop: -6 }}>
          Unit numbers guessed from device names. Devices that already have a unit keep it.
          {unrecognised > 0 && ` ${unrecognised} device${unrecognised === 1 ? ' isn’t' : 's aren’t'} recognised and stay unset.`}
        </p>

        {fresh.length === 0 ? (
          <p className="small">Nothing new to set{found.length ? ': every recognised device already has its unit.' : ': no device names were recognised.'}</p>
        ) : (
          <table className="bulk-preview">
            <thead>
              <tr>
                <th>Net</th>
                <th>Name</th>
                <th>Unit</th>
                <th>Address</th>
                <th>Because</th>
              </tr>
            </thead>
            <tbody>
              {fresh.map((d) => (
                <tr key={d.addr}>
                  <td className="mono">{d.addr}</td>
                  <td>{d.name}</td>
                  <td className="mono">{d.unit}</td>
                  <td className="mono">{`${d.addr}:${d.unit}:00`}</td>
                  <td className="muted">{d.rule}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {differ.length > 0 && (
          <p className="small sev-warning" style={{ marginTop: 10 }}>
            ⚠ {differ.length} device{differ.length === 1 ? ' has' : 's have'} a different unit already and {differ.length === 1 ? 'keeps it' : 'keep theirs'}:{' '}
            {differ.map((d) => `${d.name} (${d.addr}) ${known[d.addr]}, name suggests ${d.unit}`).join('; ')}.
          </p>
        )}

        <div className="modal-actions">
          <button onClick={close}>Cancel</button>
          <button className="primary" disabled={fresh.length === 0} onClick={apply}>
            Set {fresh.length} unit{fresh.length === 1 ? '' : 's'}
          </button>
        </div>
      </div>
    </div>
  );
}
