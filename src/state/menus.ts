import { create } from 'zustand';
import { matchShortlist, menuFileId, menuLabel, parseMenu, tidyMenu, type CardMenu } from '../model/menus';

/**
 * Card menus imported from the Control Panel's menu cache, kept in the
 * browser's IndexedDB (each is a few hundred KB, too big for localStorage).
 */
const DB = 'rpe';
const STORE = 'menus';
/** Version 2 added a store for a remembered folder; browsers refuse ProgramData, so it stays unused. */
const HANDLES = 'handles';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 2);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'id' });
      if (!req.result.objectStoreNames.contains(HANDLES)) req.result.createObjectStore(HANDLES);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>, store = STORE): Promise<T> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const req = run(db.transaction(store, mode).objectStore(store));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

interface MenuState {
  menus: CardMenu[];
  loaded: boolean;
  /** Import a whole folder of menus and say what's new or changed since last time. */
  reloadFiles: (files: File[]) => Promise<string[]>;
  load: () => Promise<void>;
  /** Read .mnu files; returns what happened to each, in words. */
  importFiles: (files: File[]) => Promise<string[]>;
  remove: (id: string) => Promise<void>;
  /** Change a menu's device group, name or version. */
  update: (id: string, patch: Partial<Pick<CardMenu, 'group' | 'name' | 'version' | 'shortlist'>>) => Promise<void>;
}

const byName = (a: CardMenu, b: CardMenu) => menuLabel(a).localeCompare(menuLabel(b), undefined, { numeric: true });

export const useMenus = create<MenuState>((set, get) => ({
  menus: [],
  loaded: false,
  load: async () => {
    if (get().loaded || typeof indexedDB === 'undefined') return;
    try {
      const all = await tx<CardMenu[]>('readonly', (s) => s.getAll());
      set({ menus: all.map(tidyMenu).sort(byName), loaded: true });
    } catch {
      set({ loaded: true });
    }
  },
  reloadFiles: async (files) => {
    const before = new Map(get().menus.map((m) => [m.id, m.settings.length]));
    const notes = await get().importFiles(files);
    const now = get().menus;
    const read = now.filter((m) => files.some((f) => menuFileId(f.name) && `${menuFileId(f.name)!.type}_${menuFileId(f.name)!.cmdset}` === m.id));
    const added = read.filter((m) => !before.has(m.id));
    const changed = read.filter((m) => before.has(m.id) && before.get(m.id) !== m.settings.length);
    return [
      `Read ${read.length} menus` +
        (added.length ? `; new: ${added.map(menuLabel).join(', ')}` : '') +
        (changed.length ? `; changed: ${changed.map(menuLabel).join(', ')}` : '') +
        (!added.length && !changed.length ? '; nothing new' : ''),
      ...notes.filter((n) => !/: \d+ settings$/.test(n)),
    ];
  },
  importFiles: async (files) => {
    const notes: string[] = [];
    const added: CardMenu[] = [];
    for (const f of files) {
      const id = menuFileId(f.name);
      if (!id) {
        if (files.length === 1) notes.push(`${f.name}: not a menu file (expected a name like 878_134_2.mnu)`);
        continue;
      }
      const prev = get().menus.find((m) => m.id === `${id.type}_${id.cmdset}`);
      const menu = parseMenu(await f.text(), id);
      // Keep what was set by hand on an earlier import.
      if (prev) Object.assign(menu, { group: prev.group ?? menu.group, name: prev.name, version: prev.version ?? menu.version });
      // A shortlist carries over to the new read, and to new firmware of the same device.
      // null (offer all) is kept too; undefined falls back to the built-in list.
      const list = prev && prev.shortlist !== undefined ? prev.shortlist : get().menus.find((m) => m.type === id.type && m.shortlist)?.shortlist;
      if (list === null) menu.shortlist = null;
      else if (list) menu.shortlist = matchShortlist(menu, list);
      if (menu.settings.length === 0) {
        notes.push(`${f.name}: no settings found`);
        continue;
      }
      try {
        await tx('readwrite', (s) => s.put(menu));
      } catch {
        notes.push(`${f.name}: couldn’t be saved in this browser, so it’s only kept until you reload`);
      }
      added.push(menu);
      notes.push(`${menuLabel(menu)}: ${menu.settings.length} settings`);
    }
    const ids = new Set(added.map((m) => m.id));
    set({ menus: [...get().menus.filter((m) => !ids.has(m.id)), ...added].sort(byName) });
    return notes;
  },
  update: async (id, patch) => {
    const menu = get().menus.find((m) => m.id === id);
    if (!menu) return;
    const next = { ...menu, ...patch };
    try {
      await tx('readwrite', (s) => s.put(next));
    } catch {
      /* kept in memory */
    }
    set({ menus: get().menus.map((m) => (m.id === id ? next : m)) });
  },
  remove: async (id) => {
    try {
      await tx('readwrite', (s) => s.delete(id));
    } catch {
      /* not stored */
    }
    set({ menus: get().menus.filter((m) => m.id !== id) });
  },
}));
