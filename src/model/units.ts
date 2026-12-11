import { hex2, inSubtree, normAddrPart, parentOf, rebase } from './address';
import { buildTree } from './tree';
import type { NetAddr, ProxyDoc } from './types';

/**
 * RollCall unit numbers of devices, by device net, e.g. { "1211": "10", "2112": "30" }.
 * The proxy file has nowhere to keep them; the address helper and later
 * RollTrack tools read them. Values are two hex digits, as in the address.
 *
 * Known units (checked against a live Control Panel tree):
 *   IQ frame gateway        10 (cards are by slot under it)
 *   MV-820 IP main          its MV number: MV1 = 01, MV2 = 02
 *   MV-820 IP rear (ports)  30
 *   Kahuna, Kahuna MAV, KudosPro  10 (from a show's device list CSV)
 */
export type UnitMap = Record<NetAddr, string>;

const UNIT_RE = /^[0-9A-Fa-f]{1,2}$/;

export function isUnit(s: unknown): s is string {
  return typeof s === 'string' && UNIT_RE.test(s.trim());
}

export function normUnit(s: string): string {
  return normAddrPart(s);
}

export function remapUnits(map: UnitMap, f: (a: NetAddr) => NetAddr): UnitMap {
  const out: UnitMap = {};
  for (const [a, u] of Object.entries(map)) out[f(a)] = u;
  return out;
}

/** Copy the units set inside `src`'s subtree onto each copy root (same depth as src). */
export function copyUnits(map: UnitMap, src: NetAddr, roots: NetAddr[]): UnitMap {
  const out = { ...map };
  for (const [a, u] of Object.entries(map)) {
    if (!inSubtree(a, src)) continue;
    for (const r of roots) out[rebase(a, src, r)] = u;
  }
  return out;
}

/** Forget the units of a deleted subtree. */
export function dropUnits(map: UnitMap, root: NetAddr): UnitMap {
  return Object.fromEntries(Object.entries(map).filter(([a]) => !inSubtree(a, root)));
}

export interface DetectedUnit {
  addr: NetAddr;
  name: string;
  unit: string;
  /** Which rule matched, in words. */
  rule: string;
}

interface Rule {
  rule: string;
  /** Returns the unit, or null when the rule doesn't apply. */
  match: (name: string, ancestors: string[]) => string | null;
}

/** An IQ frame's gateway device: "Frame 01", "Video Frame 01", or "Video 01" under a "…Frames" folder. */
export function isFrameName(name: string, ancestors: string[]): boolean {
  return /^((Video|Audio)\s+)?Frame\s*\d+$/i.test(name) || (/^(Video|Audio)\s*\d+$/i.test(name) && ancestors.some((a) => /\bFrames\b/i.test(a)));
}

export const MV_NUM = /\bMV\s*(\d+)\b/i;
/** Mercury MVs are a different product; their units haven't been seen yet. */
export const notMercury = (anc: string[]) => !anc.some((a) => /\bMercury\b/i.test(a));

/** Name rules for the device types seen in a live Control Panel tree. First match wins. */
const RULES: Rule[] = [
  {
    rule: 'MV Control → its MV number',
    match: (n, anc) => {
      if (!/\bMV Control\b/i.test(n) || !notMercury(anc)) return null;
      const mv = anc.map((a) => MV_NUM.exec(a)).find(Boolean);
      const num = mv ? Number(mv[1]) : NaN;
      return Number.isInteger(num) && num <= 255 ? hex2(num) : null;
    },
  },
  { rule: 'IP Control Port (MV-820 IP rear) → 30', match: (n, anc) => (/\bIP Control Port\b/i.test(n) && notMercury(anc) ? '30' : null) },
  { rule: 'IQUCP card (media port) → 30', match: (n) => (/\bIQUCP/i.test(n) ? '30' : null) },
  { rule: 'MV media port → 30', match: (n, anc) => (/^Port\s*\d+$/i.test(n) && anc.some((a) => MV_NUM.test(a) || /\bMV\b/i.test(a)) && notMercury(anc) ? '30' : null) },
  { rule: 'Device Proxy → 30', match: (n) => (/\bDevice Proxy\b/i.test(n) ? '30' : null) },
  { rule: 'IP router controller (Cont.) → 08', match: (n) => (/\bCont\.|\bController\b/i.test(n) ? '08' : null) },
  { rule: 'IPRA side (IP Adaptor) → 30', match: (n) => (/\bIPRA\b/i.test(n) ? '30' : null) },
  { rule: 'Vega router → 08', match: (n) => (/\bVega\b/i.test(n) ? '08' : null) },
  { rule: 'Audio Live → 01', match: (n) => (/\bAudio Live\b/i.test(n) ? '01' : null) },
  { rule: 'Kahuna frame → 10', match: (n) => (/^Kahuna\b.*\bFrame\s*\d+$/i.test(n) ? '10' : null) },
  { rule: 'Kahuna MAV → 10', match: (n) => (/^MAV\d+_\d+$/i.test(n) ? '10' : null) },
  { rule: 'Kahuna IP fin → 30', match: (n) => (/^(Input|Output)\s+Fin\b/i.test(n) ? '30' : null) },
  { rule: 'KudosPro → 10', match: (n) => (/^Kudos\b/i.test(n) ? '10' : null) },
  { rule: 'IQ frame (gateway) → 10', match: (n, anc) => (isFrameName(n, anc) ? '10' : null) },
];

/** Guess the unit of every device net from its name and its parents' names. */
export function detectUnits(doc: ProxyDoc): DetectedUnit[] {
  const tree = buildTree(doc);
  const out: DetectedUnit[] = [];
  for (const node of tree.byAddr.values()) {
    if (node.devices.length === 0 || !node.named) continue;
    const ancestors: string[] = [];
    for (let p = parentOf(node.addr); p; p = parentOf(p)) {
      const a = tree.byAddr.get(p);
      if (a?.named) ancestors.push(a.name);
    }
    for (const r of RULES) {
      const unit = r.match(node.name.trim(), ancestors);
      if (unit) {
        out.push({ addr: node.addr, name: node.name, unit, rule: r.rule });
        break;
      }
    }
  }
  return out.sort((a, b) => (a.addr < b.addr ? -1 : 1));
}

/** Address remap for swapping two sibling subtrees (the ↑/↓ buttons). */
export function swapRemap(a: NetAddr, b: NetAddr): (x: NetAddr) => NetAddr {
  return (x) => (inSubtree(x, a) ? rebase(x, a, b) : inSubtree(x, b) ? rebase(x, b, a) : x);
}
