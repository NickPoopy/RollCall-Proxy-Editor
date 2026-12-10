import { useState } from 'react';
import { isValidSlot, unitAddr } from '../../model/address';
import type { NetAddr } from '../../model/types';
import { useStore } from '../../state/store';
import { useDetectUnits, useFileUnits } from '../../state/units';

/** IQ frame gateways (unit 10) hold cards, addressed by slot. */
const FRAME_UNIT = '10';

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    useStore.getState().showToast(`Copied ${text}.`, 'info');
  } catch {
    /* clipboard blocked; the address is still on screen */
  }
}

function AddrRow({ addr, label }: { addr: string; label: string }) {
  return (
    <div className="rc-row">
      <code className="mono">{addr}</code>
      <button className="small" onClick={() => copy(addr)}>Copy</button>
      <span className="hint">{label}</span>
    </div>
  );
}

/**
 * The device's RollCall address. The unit number comes from the prefab the
 * device was added with; for an IQ frame, a slot box gives a card's address.
 * Mount with key={net} so the slot resets per device.
 */
export function RollCallAddress({ net }: { net: NetAddr }) {
  const fileName = useStore((s) => s.fileName);
  const unit = useFileUnits(fileName)[net];
  const [slot, setSlot] = useState('');

  if (!unit) {
    return (
      <div className="details-section">
        <div className="section-title">RollCall address</div>
        <p className="muted small">
          Unit not known. Devices added from a prefab get theirs automatically; for an existing config, use{' '}
          <button className="small" onClick={() => useDetectUnits.getState().show(true)}>Detect units…</button>
        </p>
      </div>
    );
  }

  const isFrame = unit === FRAME_UNIT;
  const slotOk = slot.trim() === '' || isValidSlot(slot);
  const card = slot.trim() !== '' && slotOk ? unitAddr(net, unit, Number(slot.trim())) : null;

  return (
    <div className="details-section">
      <div className="section-title">RollCall address</div>
      <AddrRow addr={unitAddr(net, unit, 0)} label={isFrame ? 'Frame gateway' : 'This device'} />
      {isFrame && (
        <div className="rc-row">
          <input
            className={`mono rc-part${slotOk ? '' : ' invalid'}`}
            value={slot}
            maxLength={3}
            inputMode="numeric"
            placeholder="slot"
            aria-label="Card slot"
            title={slotOk ? 'Card slot as the Control Panel lists it, e.g. 19' : 'A whole number from 0 to 255'}
            onChange={(e) => setSlot(e.target.value)}
          />
          {card ? (
            <>
              <code className="mono">{card}</code>
              <button className="small" onClick={() => copy(card)}>Copy</button>
            </>
          ) : (
            <span className="hint">Type a card slot for its address.</span>
          )}
        </div>
      )}
    </div>
  );
}
