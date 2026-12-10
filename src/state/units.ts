import { create } from 'zustand';
import { copyUnits, dropUnits, isUnit, normUnit, remapUnits, type UnitMap } from '../model/units';
import type { NetAddr } from '../model/types';

/**
 * RollCall unit numbers of devices, kept per file name in the browser like the
 * IP schemes. Prefabs set them through "unit=XX" cells; the address helper
 * reads and edits them.
 */
const KEY = 'rpe.units';
type ByFile = Record<string, UnitMap>;

function load(): ByFile {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as ByFile;
    const out: ByFile = {};
    for (const [f, m] of Object.entries(raw ?? {})) {
      out[f] = Object.fromEntries(Object.entries(m ?? {}).filter(([, u]) => isUnit(u)).map(([a, u]) => [a, normUnit(u)]));
    }
    return out;
  } catch {
    return {};
  }
}

function persist(b: ByFile) {
  try {
    localStorage.setItem(KEY, JSON.stringify(b));
  } catch {
    /* storage blocked or full */
  }
}

interface UnitState {
  byFile: ByFile;
  /** Set (or with null, clear) the unit of a device net. */
  set: (file: string, addr: NetAddr, unit: string | null) => void;
  /** Record units for many nets at once (an outline/prefab plan, or detected units). */
  setMany: (file: string, rows: { addr: NetAddr; unit?: string }[]) => void;
  remap: (file: string, f: (a: NetAddr) => NetAddr) => void;
  copy: (file: string, src: NetAddr, roots: NetAddr[]) => void;
  drop: (file: string, root: NetAddr) => void;
  rename: (from: string, to: string) => void;
}

export const useUnits = create<UnitState>((set, get) => {
  const update = (file: string, next: UnitMap) => {
    const cur = get().byFile[file] ?? {};
    if (JSON.stringify(cur) === JSON.stringify(next)) return;
    const byFile = { ...get().byFile };
    if (Object.keys(next).length) byFile[file] = next;
    else delete byFile[file];
    persist(byFile);
    set({ byFile });
  };
  const cur = (file: string) => get().byFile[file] ?? {};
  return {
    byFile: load(),
    set: (file, addr, unit) => {
      const next = { ...cur(file) };
      if (unit && isUnit(unit)) next[addr] = normUnit(unit);
      else delete next[addr];
      update(file, next);
    },
    setMany: (file, rows) => {
      const withUnit = rows.filter((p) => p.unit);
      if (!withUnit.length) return;
      const next = { ...cur(file) };
      for (const p of withUnit) next[p.addr] = p.unit!;
      update(file, next);
    },
    remap: (file, f) => update(file, remapUnits(cur(file), f)),
    copy: (file, src, roots) => update(file, copyUnits(cur(file), src, roots)),
    drop: (file, root) => update(file, dropUnits(cur(file), root)),
    rename: (from, to) => {
      if (from === to || !get().byFile[from]) return;
      update(to, { ...get().byFile[from] });
    },
  };
});

const EMPTY: UnitMap = {};

/** Whether the Detect units dialog is open. */
export const useDetectUnits = create<{ open: boolean; show: (open: boolean) => void }>((set) => ({
  open: false,
  show: (open) => set({ open }),
}));

/** Hook: the unit map for the open file. */
export function useFileUnits(file: string): UnitMap {
  return useUnits((s) => s.byFile[file] ?? EMPTY);
}
