import { create } from 'zustand';
import { DEFAULT_LIST_OPTIONS, type DeviceListOptions, type ListFilter, type Recipe } from '../model/batch';

/**
 * Batch tab state kept in the browser: saved scripts (shared by all files) and
 * each file's device list settings (frame links, card route, masks, names).
 */
const RECIPES_KEY = 'rpe.recipes';
const PREFS_KEY = 'rpe.batch';

export interface BatchPrefs extends DeviceListOptions {
  /** Device list name, without .csv. */
  csvName: string;
  /** Proxy to send through when not running on the proxy PC. */
  proxyIp: string;
}

function read<T>(key: string, fallback: T): T {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? 'null');
    return v ?? fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* storage blocked or full */
  }
}

function isRecipe(r: unknown): r is Recipe {
  const x = r as Recipe;
  return !!x && typeof x.id === 'string' && typeof x.name === 'string' && Array.isArray(x.types) && Array.isArray(x.steps);
}

interface RecipeState {
  recipes: Recipe[];
  save: (r: Recipe) => void;
  remove: (id: string) => void;
}

export const useRecipes = create<RecipeState>((set, get) => ({
  recipes: read<unknown[]>(RECIPES_KEY, []).filter(isRecipe),
  save: (r) => {
    const list = [...get().recipes];
    const i = list.findIndex((x) => x.id === r.id);
    if (i >= 0) list[i] = r;
    else list.push(r);
    write(RECIPES_KEY, list);
    set({ recipes: list });
  },
  remove: (id) => {
    const list = get().recipes.filter((r) => r.id !== id);
    write(RECIPES_KEY, list);
    set({ recipes: list });
  },
}));

interface PrefsState {
  byFile: Record<string, Partial<BatchPrefs>>;
  update: (file: string, patch: Partial<BatchPrefs>) => void;
  rename: (from: string, to: string) => void;
}

export const useBatchPrefs = create<PrefsState>((set, get) => ({
  byFile: read<Record<string, Partial<BatchPrefs>>>(PREFS_KEY, {}),
  update: (file, patch) => {
    const byFile = { ...get().byFile, [file]: { ...get().byFile[file], ...patch } };
    write(PREFS_KEY, byFile);
    set({ byFile });
  },
  rename: (from, to) => {
    const cur = get().byFile[from];
    if (from === to || !cur) return;
    get().update(to, cur);
  },
}));

/** A file's device list settings, with defaults filled in. */
export function prefsFor(byFile: Record<string, Partial<BatchPrefs>>, file: string): BatchPrefs {
  const base = file.replace(/\.[^.]+$/, '').replace(/[^\w-]+/g, '_') || 'devices';
  return { ...DEFAULT_LIST_OPTIONS, csvName: base, proxyIp: '', ...byFile[file] };
}

/** Named device list selections ("Video UCPs", "MV rears"…), shared by all files. */
const SELECTIONS_KEY = 'rpe.listSelections';

export interface SavedSelection {
  id: string;
  name: string;
  filter: ListFilter;
}

function isSelection(x: unknown): x is SavedSelection {
  const s = x as SavedSelection;
  return !!s && typeof s.id === 'string' && typeof s.name === 'string' && !!s.filter && Array.isArray(s.filter.groups) && Array.isArray(s.filter.segments);
}

interface SelectionState {
  saved: SavedSelection[];
  save: (s: SavedSelection) => void;
  remove: (id: string) => void;
}

export const useSelections = create<SelectionState>((set, get) => ({
  saved: read<unknown[]>(SELECTIONS_KEY, []).filter(isSelection),
  save: (s) => {
    const list = [...get().saved.filter((x) => x.id !== s.id && x.name !== s.name), s];
    write(SELECTIONS_KEY, list);
    set({ saved: list });
  },
  remove: (id) => {
    const list = get().saved.filter((x) => x.id !== id);
    write(SELECTIONS_KEY, list);
    set({ saved: list });
  },
}));
