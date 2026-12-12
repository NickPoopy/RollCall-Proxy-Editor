import { compareAddr, parentOf, unitAddr } from './address';
import { buildTree } from './tree';
import type { NetAddr, ProxyDoc } from './types';
import { isFrameName, MV_NUM, type UnitMap } from './units';
import { hostProblem, l3Gateway, l3Mask, schemeFor, type Scheme, type SchemeMap } from './ipscheme';
import { compactLabels, findCommand, type CardMenu, type MenuSetting, type SettingInstance, type SettingKind, type SettingOption } from './menus';

/**
 * Batch scripts for rolltrak, in the same shape as the hand-made ones used on
 * site: a device list CSV (one row per device, column A its type, column C its
 * RollCall address) and a .bat that loops over the CSV and runs
 *   rolltrak.exe -w 20 PRETTY REPORTSUCCESS REPORTFAILURE <cmd>@%%c=<value>
 * for every row of the chosen type(s).
 */

// ---------------------------------------------------------------- device list

/** The device list's columns, as the existing scripts read them (a = 1st … n = 14th). */
export const CSV_HEADER = ['HEADER', 'RCGWIP', 'ROLLCALL', 'IPADDR1', 'IPMASK1', 'IPGW1', 'IPADDR2', 'IPMASK2', 'IPGW2', 'MODE', 'UNITNAME', 'PROXYADD', 'INFORMATION', 'SLOT'];
/** Command numbers of the IP columns (UCP card media A/B address, mask, gateway; mode). */
export const CSV_CMD = ['CMD', 'N/A', 'N/A', '4101', '4105', '4103', '4201', '4205', '4203', '100', 'N/A', 'N/A', 'N/A', 'N/A'];
const NA = 'N/A';

/**
 * Devices with media addresses (Media A/B): cards in IQ frames, MV rear ports
 * and Kahuna IP fins. Only these get masks and gateways, typed in for flat
 * branches or worked out on /31 and /30 ones.
 */
export const MEDIA_TYPES = new Set(['UCP', 'AMD', 'IQCARD', 'MVIP', 'MVCP', 'KIP']);

/** How cards in IQ frames are addressed: through the frame gateway (net:10:slot) or on their own net. */
export type Route = 'frame' | 'direct';

export interface DeviceListOptions {
  route: Route;
  /** Frame number as written in card names ("F1 …" → "1") → the gateway net chosen for it. */
  frames: Record<string, NetAddr>;
  /** Subnet mask and gateway written for cards' media A and B addresses ('' = N/A). */
  maskA: string;
  gwA: string;
  maskB: string;
  gwB: string;
}

export const DEFAULT_LIST_OPTIONS: DeviceListOptions = { route: 'frame', frames: {}, maskA: '', gwA: '', maskB: '', gwB: '' };

export interface DeviceRow {
  type: string;
  net: NetAddr;
  name: string;
  /** Control IP: the device's own, or for cards the frame's and for MV ports the MV Control's ('' if not known). */
  gwIp: string;
  /** RollCall address, or null when its unit isn't known. */
  rollcall: string | null;
  ip1: string;
  ip2: string;
  mask1: string;
  gw1: string;
  mask2: string;
  gw2: string;
  slot: number | null;
  /** IP scheme used for its media addresses (always flat for devices without media). */
  scheme: Scheme;
  /** The other net this row goes through: a card's frame gateway, or an MV port's IP Control Port. */
  via?: NetAddr;
  /** Which one it is within its group, for picking parts of a system: "F3", "MV2", "Video 01"… */
  segment: string | null;
  /** Something to check, in words. */
  note?: string;
}

export interface FolderRow {
  net: NetAddr;
  name: string;
}

export interface DeviceList {
  devices: DeviceRow[];
  folders: FolderRow[];
}

/** A card in an IQ frame, named like "F1 IQUCP25_03" (frame 1, card 3). */
const CARD_RE = /^F(\d+)\s+(IQ[A-Z0-9-]*)_(\d+)$/i;

export interface CardRef {
  frame: number;
  model: string;
  card: number;
}

export function cardRef(name: string): CardRef | null {
  const m = CARD_RE.exec(name.trim());
  return m ? { frame: Number(m[1]), model: m[2].toUpperCase(), card: Number(m[3]) } : null;
}

/** IQUCP25s are double width: card n sits in slot 2n−1 (card 3 → slot 5, card 10 → slot 19). */
export function cardSlot(card: number): number {
  return 2 * card - 1;
}

/** The device type written in column A, matching the names used in existing device lists. */
export function deviceType(name: string, ancestors: string[]): string {
  const n = name.trim();
  const card = cardRef(n);
  if (card) return card.model.startsWith('IQUCP') ? 'UCP' : card.model.startsWith('IQAMD') ? 'AMD' : 'IQCARD';
  if (/\bIQUCP/i.test(n)) return 'UCP';
  // Mercury MVs are typed like the others; only their unit numbers are still unknown.
  if (/\bMV Control\b/i.test(n)) return 'MVIEW';
  if (/\bIP Control Port\b/i.test(n)) return 'MVCP';
  if (/^Port\s*\d+$/i.test(n) && ancestors.some((a) => MV_NUM.test(a) || /\bMV\b/i.test(a))) return 'MVIP';
  if (/^(Input|Output)\s+Fin\b/i.test(n)) return 'KIP';
  if (/\bDevice Proxy\b/i.test(n)) return 'DPROXY';
  if (/\bIPRA\b/i.test(n)) return 'IPRA';
  if (/\bCont\.|\bController\b|\bVega\b|\bPyxis\b/i.test(n)) return 'RCTRL';
  if (/\bAudio Live\b/i.test(n)) return 'AUDIOXS';
  if (/^Kahuna\b.*\bFrame\s*\d+$/i.test(n)) return 'KAHUNA';
  if (/^MAV\d+_\d+$/i.test(n)) return 'KMAV';
  if (/^Kudos\b/i.test(n)) return 'KUDOS';
  if (isFrameName(n, ancestors)) return 'GATE';
  return 'DEVICE';
}

/** Trailing number of a frame gateway's name: "Video 01" → 1, "Frame 101" → 101. */
function frameNumber(name: string): number | null {
  const m = /(\d+)\s*$/.exec(name);
  return m ? Number(m[1]) : null;
}

interface Scanned {
  net: NetAddr;
  name: string;
  ancestors: string[];
  ip1: string;
  ip2: string;
  type: string;
}

function scan(doc: ProxyDoc): { devices: Scanned[]; folders: FolderRow[] } {
  const tree = buildTree(doc);
  const devices: Scanned[] = [];
  const folders: FolderRow[] = [];
  const nodes = [...tree.byAddr.values()].filter((n) => n.named).sort((a, b) => compareAddr(a.addr, b.addr));
  for (const node of nodes) {
    if (node.devices.length === 0) {
      if (parentOf(node.addr) !== null) folders.push({ net: node.addr, name: node.name });
      continue;
    }
    const ancestors: string[] = [];
    for (let p = parentOf(node.addr); p; p = parentOf(p)) {
      const a = tree.byAddr.get(p);
      if (a?.named) ancestors.push(a.name);
    }
    const share = doc.ipShares[node.devices[0]];
    devices.push({ net: node.addr, name: node.name, ancestors, ip1: share.ip1, ip2: share.ip2, type: deviceType(node.name, ancestors) });
  }
  return { devices, folders };
}

/**
 * For each frame number used in card names, the frame gateways it could mean.
 * "F1" matches every gateway whose name ends in 1 (Video 01, Audio 01…).
 */
export function frameChoices(doc: ProxyDoc): { frame: string; candidates: { net: NetAddr; name: string }[] }[] {
  const { devices } = scan(doc);
  const gates = devices.filter((d) => d.type === 'GATE');
  const frames = [...new Set(devices.map((d) => cardRef(d.name)?.frame).filter((f): f is number => f !== undefined))].sort((a, b) => a - b);
  return frames.map((f) => ({
    frame: String(f),
    candidates: gates.filter((g) => frameNumber(g.name) === f).map((g) => ({ net: g.net, name: g.name })),
  }));
}

/** Frame links to use: the ones chosen, plus any frame with exactly one possible gateway. */
export function resolveFrames(doc: ProxyDoc, chosen: Record<string, NetAddr>): Record<string, NetAddr> {
  const out: Record<string, NetAddr> = {};
  for (const { frame, candidates } of frameChoices(doc)) {
    const pick = chosen[frame];
    if (pick && candidates.some((c) => c.net === pick)) out[frame] = pick;
    else if (candidates.length === 1) out[frame] = candidates[0].net;
  }
  return out;
}

const ip = (s: string) => (s && s.trim() !== '-' ? s.trim() : '');

/** Which one a device is within its group: its frame, MV, router or own name. */
function segmentOf(d: Scanned): string | null {
  const card = cardRef(d.name);
  if (card) return `F${card.frame}`;
  switch (d.type) {
    case 'MVIEW':
    case 'MVCP':
    case 'MVIP': {
      const mv = mvNumber(d);
      return mv !== null ? `MV${mv}` : null;
    }
    case 'IPRA':
    case 'DPROXY':
      return 'IP router';
    case 'RCTRL':
      return /\bVega\b/i.test(d.name) ? 'Vega' : /\bPyxis\b/i.test(d.name) ? 'Pyxis' : 'IP router';
    case 'KAHUNA':
    case 'KMAV': {
      const k = /^Kahuna\b.*?(\d+)\s*$/i.exec(d.name) ?? /^MAV(\d+)_/i.exec(d.name);
      return k ? `Kahuna ${Number(k[1])}` : null;
    }
    case 'KIP':
      return /^Output/i.test(d.name) ? 'Output fins' : 'Input fins';
    default:
      return d.name;
  }
}

/** "MV1 … Port 2" → "1:2", from the MV number in a parent's name and the port number in its own. */
function mvPortKey(d: Scanned): string | null {
  const mv = d.ancestors.map((a) => MV_NUM.exec(a)).find(Boolean);
  const port = /(\d+)\s*$/.exec(d.name);
  return mv && port ? `${Number(mv[1])}:${Number(port[1])}` : null;
}

function mvNumber(d: Scanned): number | null {
  const mv = d.ancestors.map((a) => MV_NUM.exec(a)).find(Boolean);
  return mv ? Number(mv[1]) : null;
}

/**
 * One row per device. Two kinds of device are reached through another net, as
 * in the hand-made lists:
 *   - a card in an IQ frame ("F1 IQUCP25_03"): through its frame, <frame net>:10:<slot>
 *   - an MV-820 IP rear port: its media "Port n" (IPs, net, name) is joined with
 *     the same MV's "IP Control Port n" (RollCall address) and "MV Control" (gateway IP).
 * With route 'direct', both use their own net instead.
 */
export function buildDeviceList(doc: ProxyDoc, units: UnitMap, opts: DeviceListOptions, schemes: SchemeMap = {}): DeviceList {
  const { devices, folders } = scan(doc);
  const byNet = new Map(devices.map((d) => [d.net, d]));
  const frames = resolveFrames(doc, opts.frames);

  const controlPorts = new Map<string, Scanned>();
  const mvMains = new Map<number, Scanned>();
  for (const d of devices) {
    const key = d.type === 'MVCP' ? mvPortKey(d) : null;
    if (key && !controlPorts.has(key)) controlPorts.set(key, d);
    const mv = d.type === 'MVIEW' ? mvNumber(d) : null;
    if (mv !== null && !mvMains.has(mv)) mvMains.set(mv, d);
  }
  const paired = new Set<NetAddr>();
  for (const d of devices) {
    const key = d.type === 'MVIP' ? mvPortKey(d) : null;
    const cp = key ? controlPorts.get(key) : undefined;
    if (cp) paired.add(cp.net);
  }

  const rows: DeviceRow[] = [];
  for (const d of devices) {
    if (paired.has(d.net)) continue; // shown on its media port's row
    const unit = units[d.net];
    const own = unit ? unitAddr(d.net, unit, 0) : null;
    const card = cardRef(d.name);
    const isMvPort = d.type === 'MVIP' || d.type === 'MVCP';
    const withMask = MEDIA_TYPES.has(d.type);
    const scheme = withMask ? schemeFor(schemes, d.net) : 'flat';
    const mask = l3Mask(scheme);
    const row: DeviceRow = {
      type: isMvPort ? 'MVIP' : d.type,
      net: d.net,
      name: d.name,
      gwIp: ip(d.ip1),
      rollcall: own,
      ip1: ip(d.ip1),
      ip2: ip(d.ip2),
      mask1: withMask ? opts.maskA.trim() : '',
      gw1: withMask ? opts.gwA.trim() : '',
      mask2: withMask && ip(d.ip2) ? opts.maskB.trim() : '',
      gw2: withMask && ip(d.ip2) ? opts.gwB.trim() : '',
      slot: card ? cardSlot(card.card) : null,
      scheme,
      segment: segmentOf(d),
    };
    // Media ports on point-to-point branches: mask and gateway follow from each address.
    if (mask) {
      const a = row.ip1 ? l3Gateway(row.ip1, scheme) : null;
      const b = row.ip2 ? l3Gateway(row.ip2, scheme) : null;
      row.mask1 = a ? mask : '';
      row.gw1 = a ?? '';
      row.mask2 = b ? mask : '';
      row.gw2 = b ?? '';
      const bad = [row.ip1, row.ip2].map((x) => (x ? hostProblem(x, scheme) : null)).find(Boolean);
      if (bad) row.note = bad;
    }
    if (card) {
      // The frame is the card's control path, whichever address the scripts use.
      const gate = frames[String(card.frame)];
      const gateUnit = gate ? units[gate] : undefined;
      row.gwIp = gate ? ip(byNet.get(gate)?.ip1 ?? '') : '';
      if (gate) row.via = gate;
      if (opts.route === 'frame') {
        if (gate && gateUnit) row.rollcall = unitAddr(gate, gateUnit, cardSlot(card.card));
        else row.note = gate ? 'Its frame’s unit isn’t known, so its own address is used' : `No frame chosen for F${card.frame}, so its own address is used`;
      } else if (!gate) row.note = `No frame chosen for F${card.frame}, so its control IP isn’t known`;
    }
    if (isMvPort) {
      const mv = mvNumber(d);
      const main = mv !== null ? mvMains.get(mv) : undefined;
      if (main) row.gwIp = ip(main.ip1);
      if (d.type === 'MVIP') {
        const key = mvPortKey(d);
        const cp = key ? controlPorts.get(key) : undefined;
        if (cp) row.via = cp.net;
        if (opts.route === 'frame') {
          const cpUnit = cp ? units[cp.net] : undefined;
          if (cp && cpUnit) row.rollcall = unitAddr(cp.net, cpUnit, 0);
          else row.note = cp ? 'Its IP Control Port’s unit isn’t known, so its own address is used' : `No IP Control Port found for MV${mv ?? '?'} ${d.name}, so its own address is used`;
        }
      } else {
        row.note = 'No media port found for this IP Control Port, so its own IPs are listed';
      }
    }
    if (!row.rollcall) row.note = 'Unit not known: scripts skip it (use Detect units…)';
    rows.push(row);
  }
  return { devices: rows, folders };
}

/** Device groups for picking what goes in a list. Each covers one or more column-A types. */
export const GROUPS: { id: string; label: string; types: string[] }[] = [
  { id: 'frames', label: 'IQ frames', types: ['GATE'] },
  { id: 'ucp', label: 'UCP cards', types: ['UCP'] },
  { id: 'amd', label: 'AMD cards', types: ['AMD'] },
  { id: 'cards', label: 'Other IQ cards', types: ['IQCARD'] },
  { id: 'mvmain', label: 'MV mains', types: ['MVIEW'] },
  { id: 'mvports', label: 'MV ports', types: ['MVIP'] },
  { id: 'routers', label: 'Routers', types: ['IPRA', 'DPROXY', 'RCTRL'] },
  { id: 'audiolive', label: 'Audio Live', types: ['AUDIOXS'] },
  { id: 'kahuna', label: 'Kahuna', types: ['KAHUNA', 'KMAV', 'KIP'] },
  { id: 'kudos', label: 'KudosPro', types: ['KUDOS'] },
  { id: 'other', label: 'Other', types: ['DEVICE'] },
];

export function groupOf(type: string): string {
  return GROUPS.find((g) => g.types.includes(type))?.id ?? 'other';
}

export interface ListFilter {
  /** Group ids to keep; empty keeps all. */
  groups: string[];
  /** Segments to keep ("F3", "MV2"…); empty keeps all. */
  segments: string[];
  /** Words that must all appear in the type, name, net, address or IPs. */
  text: string;
}

export const NO_FILTER: ListFilter = { groups: [], segments: [], text: '' };

/** Natural order: F2 before F10, MV9 before MV11. */
export const naturalCompare = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

/** The segments the chosen groups offer, with how many devices each has. */
export function segmentChoices(list: DeviceList, groups: string[]): { segment: string; count: number }[] {
  const m = new Map<string, number>();
  for (const d of list.devices) {
    if (groups.length && !groups.includes(groupOf(d.type))) continue;
    if (d.segment) m.set(d.segment, (m.get(d.segment) ?? 0) + 1);
  }
  return [...m.entries()].map(([segment, count]) => ({ segment, count })).sort((a, b) => naturalCompare(a.segment, b.segment));
}

/** The devices a filter keeps, with only the folders above them. Segments not on offer are ignored. */
export function filterDeviceList(list: DeviceList, f: ListFilter): DeviceList {
  const offered = new Set(segmentChoices(list, f.groups).map((c) => c.segment));
  const segments = new Set(f.segments.filter((x) => offered.has(x)));
  const words = f.text.toLowerCase().split(/\s+/).filter(Boolean);
  const devices = list.devices.filter((d) => {
    if (f.groups.length && !f.groups.includes(groupOf(d.type))) return false;
    if (segments.size && !(d.segment && segments.has(d.segment))) return false;
    const hay = `${d.type} ${d.name} ${d.net} ${d.via ?? ''} ${d.rollcall ?? ''} ${d.ip1} ${d.ip2}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
  const above = new Set<NetAddr>();
  for (const d of devices) for (let p = parentOf(d.net); p; p = parentOf(p)) above.add(p);
  return { devices, folders: list.folders.filter((x) => above.has(x.net)) };
}

/** Segments in short form: F1 F2 F3 F5 → "F1-F3, F5". */
export function compactSegments(segs: string[]): string {
  const sorted = [...segs].sort(naturalCompare);
  const parts: string[] = [];
  let i = 0;
  while (i < sorted.length) {
    const m = /^(.*?)(\d+)$/.exec(sorted[i]);
    let j = i;
    if (m) {
      while (j + 1 < sorted.length) {
        const n = /^(.*?)(\d+)$/.exec(sorted[j + 1]);
        const prev = /^(.*?)(\d+)$/.exec(sorted[j])!;
        if (!n || n[1] !== m[1] || Number(n[2]) !== Number(prev[2]) + 1) break;
        j++;
      }
    }
    parts.push(j > i + 1 ? `${sorted[i]}-${sorted[j]}` : j === i + 1 ? `${sorted[i]}, ${sorted[j]}` : sorted[i]);
    i = j + 1;
  }
  return parts.join(', ');
}

/** A short description of a selection: "24 UCP cards in F1-F3". */
export function describeFilter(f: ListFilter, count: number): string {
  const groups = f.groups.length ? GROUPS.filter((g) => f.groups.includes(g.id)).map((g) => g.label).join(' + ') : 'devices';
  const segs = f.segments.length ? ` in ${compactSegments(f.segments)}` : '';
  const words = f.text.trim() ? ` matching “${f.text.trim()}”` : '';
  return `${count} ${groups}${segs}${words}`;
}

/** A file name for a selection: "show_UCP_cards_F1-F3". */
export function filterFileName(base: string, f: ListFilter): string {
  const groups = GROUPS.filter((g) => f.groups.includes(g.id)).map((g) => g.label);
  return (
    [base, ...groups, f.segments.length ? compactSegments(f.segments).replace(/, /g, '+') : '', f.text.trim()]
      .filter(Boolean)
      .join('_')
      .replace(/[^\w+-]+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '') || 'devices'
  );
}

/** A CSV cell the .bat loop can read: no commas, quotes or '=', never empty. */
export function csvCell(s: string | number | null | undefined): string {
  const t = String(s ?? '').replace(/[,"=\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  return t === '' ? NA : t;
}

/** The device list as CSV, in the same layout as the hand-made ones (CRLF, N/A in empty cells). */
export function deviceListCsv(list: DeviceList): string {
  type Line = { net: NetAddr; cells: (string | number | null)[] };
  const lines: Line[] = [
    ...list.folders.map((f) => ({ net: f.net, cells: ['PROXY', NA, NA, NA, NA, NA, NA, NA, NA, NA, f.name, f.net, NA, NA] })),
    ...list.devices.map((d) => ({
      net: d.net,
      cells: [d.type, d.gwIp, d.rollcall, d.ip1, d.mask1, d.gw1, d.ip2, d.mask2, d.gw2, NA, d.name, d.net, NA, d.slot],
    })),
  ].sort((a, b) => compareAddr(a.net, b.net));
  return [CSV_HEADER, CSV_CMD, ...lines.map((l) => l.cells)].map((cells) => cells.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

// ---------------------------------------------------------------- recipes

/** One command, optionally repeated on a run of command numbers (e.g. 16 spigots, 300 apart). */
export interface RecipeStep {
  cmd: number;
  /** A number, text, {name} (each device's name) or {ask} (chosen when the script runs). */
  value: string;
  repeat: number;
  stride: number;
  /** Set when the step was picked from a card menu: then its commands come from here, not cmd/repeat/stride. */
  setting?: StepSetting;
}

/** A card-menu setting as a step keeps it, so a script still reads without the menu loaded. */
export interface StepSetting {
  /** Card menu it came from, e.g. "878_134". */
  menu: string;
  key: string;
  page: string;
  name: string;
  kind: SettingKind;
  options?: SettingOption[];
  min?: number;
  max?: number;
  dims: string[];
  instances: SettingInstance[];
  /** Labels of the instances the step sets (all of them for a one-off setting). */
  chosen: string[];
  /** Chips whose value can come from the device list CSV: chip label → column letter. */
  fromList?: Record<string, string>;
}

export function stepFromSetting(menu: string, s: MenuSetting, chosen = s.instances.map((i) => i.label)): StepSetting {
  return { menu, key: s.key, page: s.page, name: s.name, kind: s.kind, options: s.options, min: s.min, max: s.max, dims: s.dims, instances: s.instances, chosen, fromList: s.fromList };
}

/** Commands a setting step sends, in menu order. */
export function chosenCommands(st: StepSetting): number[] {
  const chosen = new Set(st.chosen);
  return st.instances.filter((i) => chosen.has(i.label)).map((i) => i.cmd);
}

/** "Spigot 0–7 · Primary 2" or "all 16"; empty for a one-off setting. */
export function describeChosen(st: StepSetting): string {
  if (st.instances.length <= 1) return '';
  if (st.chosen.length === st.instances.length) return `all ${st.instances.length}`;
  if (st.chosen.length === 0) return 'none';
  const picked = st.instances.filter((i) => st.chosen.includes(i.label));
  return st.dims
    .map((d, k) => {
      const vals = [...new Set(picked.map((i) => i.parts[k]))];
      const all = new Set(st.instances.map((i) => i.parts[k])).size;
      return vals.length === all && st.dims.length > 1 ? null : d === '#' ? `#${compactLabels(vals)}` : `${d === 'n' ? '' : `${d} `}${compactLabels(vals)}`;
    })
    .filter(Boolean)
    .join(' · ');
}

/** The value in words: "Off", "125us", "each device’s name", "asked when run". */
export function describeValue(step: RecipeStep): string {
  const v = step.value.trim();
  if (v === '{ask}') return 'asked when run';
  if (v === '{name}') return 'each device’s name';
  if (v === NAME_AND_NUMBER) return 'device name + number';
  if (v === FROM_LIST_VALUE) return 'from the device list';
  const opt = step.setting?.options?.find((o) => String(o.value) === v);
  if (opt && step.setting?.kind !== 'action') return opt.label;
  if (step.setting?.kind === 'action') return 'press';
  return step.setting?.kind === 'text' ? `“${v}”` : v;
}

export interface AskOption {
  label: string;
  value: string;
}

export interface Recipe {
  id: string;
  name: string;
  /** Device types (column A) the script acts on, e.g. ["UCP"]. */
  types: string[];
  /** rolltrak -w delay before each command, in ms. */
  delay: number;
  /** A menu shown when the script runs; its choice replaces {ask}. */
  ask: { question: string; options: AskOption[] } | null;
  steps: RecipeStep[];
  /** Card menu used to pick settings, e.g. "878_134". */
  menu?: string;
}

export const MAX_TEXT = 19;

export function newRecipe(id: string): Recipe {
  return { id, name: 'New script', types: ['UCP'], delay: 20, ask: null, steps: [{ cmd: 0, value: '', repeat: 1, stride: 1 }] };
}

/** The value as rolltrak gets it inside the .bat, or an error. */
export function encodeValue(v: string, where = 'Value'): { text: string } | { error: string } {
  const s = v.trim();
  if (s === '') return { error: `${where} is empty` };
  if (s === '{ask}') return { text: '%ask%' };
  const col = /^\{col:([a-n])\}$/.exec(s);
  if (col) return { text: `"%%${col[1]}"` };
  if (s === '{col:?}') return { error: `${where}: only Media A and Media B come from the device list` };
  if (s.startsWith('{name}')) {
    // The name comes from the CSV when the script runs; anything after it is sent as typed.
    const rest = s.slice('{name}'.length);
    if (/[{}"%]/.test(rest)) return { error: `${where}: after {name} only plain text can follow` };
    return { text: `"%%k${rest}"` };
  }
  if (/^-?\d+$/.test(s)) return { text: s };
  if (/[{}]/.test(s)) return { error: `${where}: use {name} or {ask} on their own` };
  if (/["%]/.test(s)) return { error: `${where} can’t contain " or %` };
  if (s.length > MAX_TEXT) return { error: `${where} is over ${MAX_TEXT} characters (rolltrak’s limit)` };
  return { text: `"${s}"` };
}

/** Every command a recipe sends to each device, in order. */
export function expandSteps(steps: RecipeStep[]): { cmd: number; value: string }[] {
  return steps.flatMap((s) => {
    if (!s.setting) return Array.from({ length: Math.max(1, s.repeat) }, (_, i) => ({ cmd: s.cmd + i * s.stride, value: s.value }));
    const chosen = new Set(s.setting.chosen);
    const fromList = s.setting.fromList;
    // {n} is each instance's own number: "{name} {n}" captions SDI 3 as "F1 IQUCP25_03 3".
    // {list} takes each chip's own column of the device list: Media A's IP, Media B's gateway…
    return s.setting.instances
      .filter((i) => chosen.has(i.label))
      .map((i) => ({ cmd: i.cmd, value: s.value.trim() === FROM_LIST_VALUE ? `{col:${fromList?.[i.label] ?? '?'}}` : s.value.split('{n}').join(i.label) }));
  });
}

/** Each chip's value from its own column of the device list CSV (Media A/B addresses). */
export const FROM_LIST_VALUE = '{list}';

/** Each device's name followed by the spigot (or other) number of each command. */
export const NAME_AND_NUMBER = '{name} {n}';

export function recipeErrors(r: Recipe): string[] {
  const errs: string[] = [];
  if (!cleanText(r.name)) errs.push('Give the script a name');
  if (r.types.length === 0) errs.push('Choose at least one device type');
  for (const t of r.types) if (!/^[A-Za-z0-9_]+$/.test(t)) errs.push(`Device type “${t}” can only use letters, numbers and _`);
  if (!Number.isInteger(r.delay) || r.delay < 0 || r.delay > 10000) errs.push('Delay must be 0–10000 ms');
  if (r.steps.length === 0) errs.push('Add at least one step');
  r.steps.forEach((s, i) => {
    const n = `Step ${i + 1}`;
    if (s.setting) {
      const st = s.setting;
      const label = `${n} (${st.name})`;
      if (chosenCommands(st).length === 0) errs.push(`${label}: choose at least one`);
      const v = s.value.trim();
      if (v === '{ask}') {
        if (st.kind === 'text' || st.kind === 'number' || st.kind === 'action') errs.push(`${label}: only choices can be asked when run`);
        else if (!r.ask?.options.length) errs.push(`${label} is asked when run: add the choices to ask for`);
      } else if (st.kind === 'choice' || st.kind === 'onoff' || st.kind === 'action') {
        if (!st.options?.some((o) => String(o.value) === v)) errs.push(`${label}: choose a value`);
      } else if (st.kind === 'number') {
        const num = Number(v);
        if (v === '' || !Number.isInteger(num)) errs.push(`${label}: enter a whole number`);
        else if ((st.min !== undefined && num < st.min) || (st.max !== undefined && num > st.max)) errs.push(`${label}: must be ${st.min}–${st.max}`);
      } else {
        if (v === FROM_LIST_VALUE) {
          const missing = st.instances.filter((i) => st.chosen.includes(i.label) && !st.fromList?.[i.label]);
          if (missing.length) errs.push(`${label}: only ${Object.keys(st.fromList ?? {}).join(' and ') || 'some ports'} come from the device list; untick ${missing.map((i) => i.label).join(', ')}`);
        } else {
          const e = encodeValue(s.value.split('{n}').join('0'), label);
          if ('error' in e) errs.push(e.error);
        }
      }
      return;
    }
    if (!Number.isInteger(s.repeat) || s.repeat < 1 || s.repeat > 256) errs.push(`${n}: repeat must be 1–256`);
    if (!Number.isInteger(s.stride)) errs.push(`${n}: the gap between commands must be a whole number`);
    const last = s.cmd + (Math.max(1, s.repeat) - 1) * s.stride;
    if (!Number.isInteger(s.cmd) || s.cmd < 1 || s.cmd > 65535 || last < 1 || last > 65535) errs.push(`${n}: command numbers must be 1–65535`);
    const e = encodeValue(s.value, `${n} value`);
    if ('error' in e) errs.push(e.error);
    if (s.value.trim() === '{ask}' && !r.ask?.options.length) errs.push(`${n} uses {ask}: add the choices to ask for`);
  });
  r.ask?.options.forEach((o, i) => {
    if (!cleanText(o.label)) errs.push(`Choice ${i + 1} needs a label`);
    const v = o.value.trim();
    if (v === '{ask}' || v === '{name}') errs.push(`Choice ${i + 1}: the value must be a number or text`);
    else {
      const e = encodeValue(o.value, `Choice ${i + 1} value`);
      if ('error' in e) errs.push(e.error);
    }
  });
  return errs;
}

/** Text safe to echo or use as a title in a .bat. */
function cleanText(s: string): string {
  return s.replace(/[&|<>^%"!()\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export interface BatOptions {
  /** Device list name, without .csv. */
  csvName: string;
  /** Proxy to send through; empty runs on the proxy PC itself (rolltrak's default 127.0.0.1). */
  proxyIp?: string;
  port?: string;
}

/** The recipe as a .bat that works like the hand-made ones. Call only when recipeErrors is empty. */
export function recipeToBat(r: Recipe, o: BatOptions): string {
  const title = cleanText(r.name);
  const csvName = cleanText(o.csvName).replace(/\.csv$/i, '') || 'devices';
  const ipArgs = o.proxyIp?.trim() ? `-a ${o.proxyIp.trim()} -p ${(o.port ?? '2050').trim() || '2050'} ` : '';
  const types = r.types.map((t) => t.toUpperCase());
  const enc = (v: string) => {
    const e = encodeValue(v);
    return 'text' in e ? e.text : '';
  };
  const ask = r.ask && r.steps.some((s) => s.value.trim() === '{ask}') ? r.ask : null;
  const lines = [
    '@echo off',
    `title ${title}`,
    'color 0D',
    `rem ${title}`,
    'rem Made with RollCall Proxy Editor. Sends rolltrak commands to every',
    `rem ${types.join('/')} device in a device list CSV (export one from the editor's Batch tab).`,
    'rem Keep the CSV in a folder called csv next to this file, and run this on the RollCall proxy PC.',
    '',
    'set "exePath=%ProgramFiles(x86)%\\SAM\\RollCallSuite"',
    'set "csvPath=%~dp0csv"',
    `set "csvName=${csvName}"`,
    `set "rtArgs=${ipArgs}-w ${r.delay} PRETTY REPORTSUCCESS REPORTFAILURE"`,
    '',
    'if exist "%csvPath%\\%csvName%.csv" goto CONFIRM',
    ':PICKCSV',
    'echo.',
    'echo Device lists in %csvPath%:',
    'for %%f in ("%csvPath%\\*.csv") do echo   %%~nf',
    'set "csvName="',
    'set /p csvName=Type the name of the list to use, without .csv, and press ENTER: ',
    'if not defined csvName goto PICKCSV',
    'if not exist "%csvPath%\\%csvName%.csv" (',
    '\techo %csvName%.csv was not found.',
    '\tgoto PICKCSV',
    ')',
    ':CONFIRM',
    'echo.',
    'echo Using %csvName%.csv',
    'set "ok="',
    'set /p ok=Continue, Y/N? ',
    'if /I not "%ok%"=="Y" goto PICKCSV',
  ];
  if (ask) {
    lines.push(':ASK', 'echo.', `echo ${cleanText(ask.question) || 'Choose a setting'}`);
    ask.options.forEach((opt, i) => lines.push(`echo ${i + 1}. ${cleanText(opt.label)}`));
    lines.push('set "pick="', 'set "ask="', 'set /p pick=Choose a number and press ENTER: ');
    ask.options.forEach((opt, i) => lines.push(`if "%pick%"=="${i + 1}" set ask=${enc(opt.value)}`));
    lines.push('if not defined ask goto ASK');
  }
  lines.push(
    '',
    'if not exist "%exePath%\\rolltrak.exe" (',
    '\techo rolltrak.exe was not found in %exePath%',
    '\tpause',
    '\texit /b 1',
    ')',
    'cd /d "%exePath%"',
    'echo.',
    'for /F "usebackq tokens=1-14 delims=," %%a in ("%csvPath%\\%csvName%.csv") do (',
    '\tset "hit="',
    ...types.map((t) => `\tif /I "%%a"=="${t}" set "hit=1"`),
    '\tif /I "%%c"=="N/A" set "hit="',
    '\tif defined hit (',
    '\t\techo %%k  %%c',
    // A value from the device list is skipped when that cell is empty (N/A) for a device.
    ...expandSteps(r.steps).map((c) => {
      const col = /^\{col:([a-n])\}$/.exec(c.value);
      const send = `rolltrak.exe %rtArgs% ${c.cmd}@%%c=${enc(c.value)}`;
      return col ? `\t\tif /I not "%%${col[1]}"=="N/A" ${send}` : `\t\t${send}`;
    }),
    '\t)',
    ')',
    '',
    'echo.',
    'echo Finished.',
    'pause',
  );
  return lines.join('\r\n') + '\r\n';
}

/** Merge runs of 3+ steps with the same value and evenly spaced commands into one repeated step. */
export function compressSteps(cmds: { cmd: number; value: string }[]): RecipeStep[] {
  const out: RecipeStep[] = [];
  let i = 0;
  while (i < cmds.length) {
    let j = i + 1;
    const stride = j < cmds.length ? cmds[j].cmd - cmds[i].cmd : 0;
    if (stride > 0) while (j < cmds.length && cmds[j].value === cmds[i].value && cmds[j].cmd - cmds[j - 1].cmd === stride) j++;
    if (stride > 0 && j - i >= 3) {
      out.push({ cmd: cmds[i].cmd, value: cmds[i].value, repeat: j - i, stride });
      i = j;
    } else {
      out.push({ cmd: cmds[i].cmd, value: cmds[i].value, repeat: 1, stride: 1 });
      i++;
    }
  }
  return out;
}

/**
 * Name a recipe's command-number steps from a card menu: consecutive commands
 * of the same setting with the same value become one setting step. Commands
 * the menu doesn't know stay as they are.
 */
export function nameSteps(steps: RecipeStep[], menu: CardMenu): RecipeStep[] {
  const out: RecipeStep[] = [];
  const raw: { cmd: number; value: string }[] = [];
  const flushRaw = () => {
    if (raw.length) out.push(...compressSteps(raw.splice(0)));
  };
  for (const step of steps) {
    if (step.setting) {
      flushRaw();
      out.push(step);
      continue;
    }
    for (const c of expandSteps([step])) {
      const hit = findCommand(menu, c.cmd);
      const last = out[out.length - 1];
      if (!hit) {
        raw.push(c);
        continue;
      }
      flushRaw();
      if (last?.setting && last.setting.menu === menu.id && last.setting.key === hit.setting.key && last.value === c.value && !last.setting.chosen.includes(hit.instance.label)) {
        last.setting.chosen.push(hit.instance.label);
        continue;
      }
      out.push({ cmd: c.cmd, value: c.value, repeat: 1, stride: 1, setting: stepFromSetting(menu.id, hit.setting, [hit.instance.label]) });
    }
  }
  flushRaw();
  return out;
}

/**
 * Read a hand-made rolltrak .bat back into a recipe: its title, the type(s) it
 * filters on, its rolltrak lines and any numbered menu. Null when it has no
 * rolltrak commands.
 */
export function parseBat(text: string, id: string): Recipe | null {
  const cmds: { cmd: number; value: string }[] = [];
  let delay = 20;
  let sawDelay = false;
  const vars = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const m = /rolltrak(?:\.exe)?\b([^\r\n]*?)\s(\d{1,5})@%%c=(\S+)/i.exec(line);
    if (!m) continue;
    const w = /-w\s+(\d+)|\bWAIT\s+(\d+)/i.exec(m[1]);
    if (w && !sawDelay) {
      delay = Number(w[1] ?? w[2]);
      sawDelay = true;
    }
    let v = m[3];
    const varRef = /^%(\w+)%$/.exec(v);
    if (/^"?%%k"?$/i.test(v)) v = '{name}';
    else if (varRef) {
      vars.add(varRef[1].toLowerCase());
      v = '{ask}';
    } else v = v.replace(/^"(.*)"$/, '$1');
    cmds.push({ cmd: Number(m[2]), value: v });
  }
  if (cmds.length === 0) return null;

  const name = (/^\s*set\s+"?window=([^"\r\n]*)/im.exec(text)?.[1] ?? /^\s*title\s+([^%\r\n]+)$/im.exec(text)?.[1] ?? 'Imported script').trim();
  const types = [...new Set([...text.matchAll(/if\s+\/I\s+"?%%a"?\s*==\s*"?([A-Za-z0-9_]+)"?/gi)].map((m) => m[1].toUpperCase()))];

  let ask: Recipe['ask'] = null;
  if (vars.size) {
    const labels = new Map<string, string>();
    for (const m of text.matchAll(/^\s*echo\s+(\d+)\.\s*(.+?)\s*$/gim)) labels.set(m[1], m[2]);
    const options: AskOption[] = [];
    for (const m of text.matchAll(/if\s+"?%\w+%"?\s*==\s*"?(\d+)"?\s+set\s+"?(\w+)=([^"\r\n]*)"?/gi)) {
      if (!vars.has(m[2].toLowerCase())) continue;
      options.push({ label: labels.get(m[1]) ?? `Choice ${m[1]}`, value: m[3].trim().replace(/^"(.*)"$/, '$1') });
    }
    ask = { question: 'Choose a setting', options };
  }
  return { id, name, types: types.length ? types : ['UCP'], delay, ask, steps: compressSteps(cmds) };
}
