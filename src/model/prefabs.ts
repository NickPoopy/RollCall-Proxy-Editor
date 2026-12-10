import { childDigit } from './address';
import { suggestRename } from './bulk';
import { renderTemplate, type Value, type Vars } from './template';
import { buildTree, labelOf, type TreeNode } from './tree';
import type { NetAddr, ProxyDoc } from './types';
import { isValidIp } from './validate';
import { isScheme, resolveCidr, type Scheme } from './ipscheme';
import type { UnitMap } from './units';

const SCHEME_PARAM: PrefabParam = {
  key: 'scheme',
  label: 'IP scheme',
  type: 'scheme',
  default: 'flat',
  hint: 'L3: each device gets its own /31 or /30',
};

export type ParamType = 'int' | 'text' | 'ip' | 'bool' | 'scheme' | 'choice';

export interface PrefabParam {
  key: string;
  label: string;
  type: ParamType;
  default: Value;
  min?: number;
  max?: number;
  hint?: string;
  /** For 'choice': the options to pick from; the template sees the chosen text. */
  options?: string[];
}

export interface Prefab {
  id: string;
  name: string;
  description: string;
  params: PrefabParam[];
  /** Outline template; see template.ts for the syntax. */
  body: string;
  builtin?: boolean;
  /** Toolbox folder to show it in, e.g. "My team". */
  group?: string;
}

export function defaultValues(p: Prefab): Vars {
  return Object.fromEntries(p.params.map((x) => [x.key, x.default]));
}

/** Check one setting value. Returns an error message or null. */
export function checkParam(p: PrefabParam, v: Value): string | null {
  if (p.type === 'int') {
    const n = Number(v);
    if (!Number.isInteger(n)) return `${p.label}: enter a whole number`;
    if (p.min !== undefined && n < p.min) return `${p.label}: at least ${p.min}`;
    if (p.max !== undefined && n > p.max) return `${p.label}: at most ${p.max}`;
  }
  if (p.type === 'ip') {
    const s = String(v).trim();
    const resolved = s.includes('/') ? resolveCidr(s) : s;
    if (s !== '' && s !== '-' && (typeof resolved !== 'string' || !isValidIp(resolved))) {
      return `${p.label}: enter an IPv4 address (or a /30 or /31 subnet), or "-" for none`;
    }
  }
  if (p.type === 'scheme' && !isScheme(String(v))) return `${p.label}: choose flat, /31 or /30`;
  if (p.type === 'choice') {
    if (!p.options?.length) return `${p.label}: has no options to choose from`;
    if (!p.options.includes(String(v))) return `${p.label}: choose one of ${p.options.join(', ')}`;
  }
  return null;
}

/** Render a prefab with the given settings to outline text. Throws TemplateError. */
export function renderPrefab(p: Prefab, values: Vars): string {
  const vars: Vars = {};
  for (const param of p.params) {
    const v = values[param.key] ?? param.default;
    let val: Value = param.type === 'int' ? Number(v) : param.type === 'bool' ? Boolean(v) : String(v).trim();
    // Let IP settings be typed as a subnet: "10.20.0.8/30" -> device address.
    if (param.type === 'ip' && String(val).includes('/')) {
      const r = resolveCidr(String(val));
      if (typeof r === 'string') val = r;
    }
    vars[param.key] = val;
  }
  // Drop trailing unused-address cells (before any unit=… cell) so the outline stays readable.
  return renderTemplate(p.body, vars)
    .split('\n')
    .map((l) => l.replace(/(\t-)+(\tunit=\S*)?$/i, '$2'))
    .join('\n');
}

// =====================================================================
// Built-in prefabs, modelled on a typical truck proxy
// =====================================================================

export const BUILTIN_PREFABS: Prefab[] = [
  {
    id: 'builtin-iq-frames',
    builtin: true,
    name: 'IQ frames + cards',
    description: 'Frames (Frame 01…) each holding cards (F1 IQUCP25_03…). Each card sits in the slot matching its card number. Add under a folder like “UCP25”.',
    params: [
      { key: 'frames', label: 'Frames', type: 'int', default: 2, min: 1, max: 15 },
      { key: 'firstFrame', label: 'First frame number', type: 'int', default: 1, min: 1, max: 15, hint: 'Also the frame’s slot' },
      { key: 'firstCard', label: 'First card', type: 'int', default: 1, min: 1, max: 15 },
      { key: 'lastCard', label: 'Last card', type: 'int', default: 10, min: 1, max: 15 },
      { key: 'cardType', label: 'Card name', type: 'text', default: 'IQUCP25' },
      SCHEME_PARAM,
      { key: 'ipA', label: 'Address 1 of card 1', type: 'ip', default: '1.1.1.10', hint: 'Card n is n−1 devices on' },
      { key: 'ipB', label: 'Address 2 of card 1', type: 'ip', default: '1.1.1.130', hint: '“-” for none' },
      { key: 'frameStep', label: 'Devices per frame (IP step)', type: 'int', default: 10 },
    ],
    body: [
      '@repeat f 0..frames-1',
      '[{{hex(firstFrame+f)}}] Frame {{pad(firstFrame+f, 2)}}',
      '@repeat c firstCard..lastCard',
      // RollCall unit 30: a UCP25 reached on its own IP shows as <net>:30:00.
      '\t[{{hex(c)}}] F{{firstFrame+f}} {{cardType}}_{{pad(c, 2)}}\t{{addr(ipA, f*frameStep + c-1, scheme)}}\t{{addr(ipB, f*frameStep + c-1, scheme)}}\tunit=30',
      '@end',
      '@end',
    ].join('\n'),
  },
  {
    id: 'builtin-iq-frame-control',
    builtin: true,
    name: 'IQ frames (control)',
    description: 'One device per IQ frame for its gateway (Frame 01, Frame 02…), each on the next IP. Its cards show in RollCall as <net>:10:<slot>. Add under a folder like “Video Frames”.',
    params: [
      { key: 'frames', label: 'Frames', type: 'int', default: 2, min: 1, max: 15 },
      { key: 'first', label: 'First frame number', type: 'int', default: 1, min: 0 },
      { key: 'prefix', label: 'Name', type: 'text', default: 'Frame', hint: 'Number is added after it' },
      SCHEME_PARAM,
      { key: 'ip', label: 'Control IP of frame 1', type: 'ip', default: '1.1.1.10', hint: 'Frame n is n−1 devices on' },
      { key: 'ip2', label: 'Address 2 of frame 1', type: 'ip', default: '-', hint: '“-” for none' },
    ],
    body: [
      '@repeat f 0..frames-1',
      // RollCall unit 10: the frame gateway, with its cards by slot.
      '{{prefix}} {{pad(first+f, 2)}}\t{{addr(ip, f, scheme)}}\t{{addr(ip2, f, scheme)}}\tunit=10',
      '@end',
    ].join('\n'),
  },
  {
    id: 'builtin-multiviewer',
    builtin: true,
    name: 'Multiviewers',
    description: 'MV1, MV2… each with “MV Control” and IP Control Port 1–n. Add under a folder like “IP MVs”.',
    params: [
      { key: 'count', label: 'Multiviewers', type: 'int', default: 4, min: 1, max: 15 },
      { key: 'first', label: 'First number', type: 'int', default: 1, min: 0 },
      { key: 'prefix', label: 'Name', type: 'text', default: 'MV', hint: 'Number is added after it' },
      { key: 'ports', label: 'IP control ports each', type: 'int', default: 4, min: 0, max: 14 },
      SCHEME_PARAM,
      { key: 'ip', label: 'MV Control IP (first MV)', type: 'ip', default: '1.1.1.10', hint: 'Ports are the next devices' },
      { key: 'ip2', label: 'Address 2 (first MV)', type: 'ip', default: '-', hint: '“-” for none' },
      { key: 'step', label: 'Devices per MV (IP step)', type: 'int', default: 10, hint: 'Use ports+1 for no gaps' },
    ],
    body: [
      '@repeat m 0..count-1',
      '{{prefix}}{{first+m}}',
      // RollCall units: the MV-820 IP main is its MV number in hex (MV12 = 0C), the rear ports are 30.
      '\tMV Control\t{{addr(ip, m*step, scheme)}}\t{{addr(ip2, m*step, scheme)}}\tunit={{hex2(first+m)}}',
      '@repeat p 1..ports',
      '\tIP Control Port {{p}}\t{{addr(ip, m*step + p, scheme)}}\t{{addr(ip2, m*step + p, scheme)}}\tunit=30',
      '@end',
      '@end',
    ].join('\n'),
  },
  {
    id: 'builtin-mv-media-ports',
    builtin: true,
    name: 'MV media ports',
    description: 'MV1, MV2… each with Port 1–n and two addresses per port. Add under a folder like “MV Media Ports”.',
    params: [
      { key: 'count', label: 'Multiviewers', type: 'int', default: 4, min: 1, max: 15 },
      { key: 'first', label: 'First number', type: 'int', default: 1, min: 0 },
      { key: 'prefix', label: 'Name', type: 'text', default: 'MV' },
      { key: 'ports', label: 'Ports each', type: 'int', default: 4, min: 1, max: 15 },
      SCHEME_PARAM,
      { key: 'ipA', label: 'Address 1 of Port 1 (first MV)', type: 'ip', default: '1.1.1.10' },
      { key: 'ipB', label: 'Address 2 of Port 1 (first MV)', type: 'ip', default: '1.1.1.130', hint: '“-” for none' },
      { key: 'step', label: 'Devices per MV (IP step)', type: 'int', default: 10, hint: 'Use ports for no gaps' },
    ],
    body: [
      '@repeat m 0..count-1',
      '{{prefix}}{{first+m}}',
      '@repeat p 1..ports',
      // RollCall unit 30: each media port is an MV-820-IP-REAR at <net>:30:00.
      '\t[{{hex(p)}}] Port {{p}}\t{{addr(ipA, m*step + p-1, scheme)}}\t{{addr(ipB, m*step + p-1, scheme)}}\tunit=30',
      '@end',
      '@end',
    ].join('\n'),
  },
  {
    id: 'builtin-ip-router',
    builtin: true,
    name: 'IP router (A/B pair)',
    description: 'An IP router with its A and B sides, plus optional Controllers and Device Proxy folders. Add under a folder like “Routers”.',
    params: [
      { key: 'title', label: 'Folder name', type: 'text', default: 'IP Router' },
      { key: 'name', label: 'Router name', type: 'text', default: 'IPRA', hint: 'Sides are “<name> A” and “<name> B”' },
      { key: 'media', label: 'Address 1 of side A', type: 'ip', default: '1.1.1.10' },
      { key: 'media2', label: 'Address 2 of side A', type: 'ip', default: '1.1.1.10', hint: '“-” for none' },
      { key: 'ctl', label: 'Control IP of side A', type: 'ip', default: '1.1.1.50', hint: 'Address 3 of the side is the next IP up' },
      { key: 'step', label: 'Side B is this many IPs on', type: 'int', default: 10, min: 1 },
      { key: 'controllers', label: 'Add Controllers', type: 'bool', default: true },
      { key: 'contName', label: 'Controller name', type: 'text', default: 'IPR Cont.' },
      { key: 'ctlPort', label: 'Controller port', type: 'text', default: '2051' },
      { key: 'proxy', label: 'Add Device Proxy', type: 'bool', default: true },
      { key: 'proxyPort', label: 'Device Proxy port', type: 'text', default: '2055' },
    ],
    body: [
      '{{title}}',
      '\t[1] {{name}}s',
      // RollCall units: router sides (IP Adaptor) and device proxies are 30, controllers (HyperControl) are 08.
      '\t\t[1] {{name}} A\t{{media}}\t{{media2}}\t{{ip(ctl, 1)}}\tunit=30',
      '\t\t[2] {{name}} B\t{{ip(media, step)}}\t{{ip(media2, step)}}\t{{ip(ctl, step + 1)}}\tunit=30',
      '@if controllers',
      '\t[2] Controllers',
      '\t\t[1] {{contName}} A\t{{ctl}}:{{ctlPort}}\t{{ctl}}\tunit=08',
      '\t\t[2] {{contName}} B\t{{ip(ctl, step)}}:{{ctlPort}}\t{{ip(ctl, step)}}\tunit=08',
      '@end',
      '@if proxy',
      '\t[3] {{name}} Device Proxy',
      '\t\t[1] {{name}} A Device Proxy\t{{media}}:{{proxyPort}}\t{{ip(ctl, 1)}}:{{proxyPort}}\tunit=30',
      '\t\t[2] {{name}} B Device Proxy\t{{ip(media, step)}}:{{proxyPort}}\t{{ip(ctl, step + 1)}}:{{proxyPort}}\tunit=30',
      '@end',
    ].join('\n'),
  },
  numbered({ id: 'builtin-sdi-router', name: 'SDI router', folder: 'SDI Routers', defName: 'Vega', kind: 'Router', unit: 'frame', ip: '1.1.1.10', port: '2051', ip2: '1.1.1.10', rcUnit: '08' }),
  numbered({ id: 'builtin-control-router', name: 'Control router', folder: 'Control Routers', defName: 'Pyxis', kind: 'Router', unit: 'frame', ip: '1.1.1.20', port: '2051', ip2: '1.1.1.20' }),
  numbered({ id: 'builtin-audio-live', name: 'Audio Live', folder: 'Audio Processing', defName: 'Audio Live', kind: 'Name', unit: 'unit', ip: '1.1.1.30', port: '2050', ip2: '-', rcUnit: '01' }),
];

/**
 * Numbered devices in a folder of the same name (Vega → Vega 1, Vega 2…), each
 * on the next IP. Address 2 is on port 2050.
 */
function numbered(o: { id: string; name: string; folder: string; defName: string; kind: string; unit: string; ip: string; port: string; ip2: string; rcUnit?: string }): Prefab {
  const Unit = o.unit[0].toUpperCase() + o.unit.slice(1);
  return {
    id: o.id,
    builtin: true,
    name: o.name,
    description: `${o.defName} 1, ${o.defName} 2… under a “${o.defName}” folder, each on the next IP. Add under a folder like “${o.folder}”.`,
    params: [
      { key: 'name', label: o.kind === 'Name' ? 'Name' : `${o.kind} name`, type: 'text', default: o.defName, hint: `${Unit}s are “<name> 1”, “<name> 2”…` },
      { key: 'count', label: `${Unit}s`, type: 'int', default: 2, min: 1, max: 15 },
      SCHEME_PARAM,
      { key: 'ip', label: `Address 1 of ${o.unit} 1`, type: 'ip', default: o.ip, hint: `${Unit} n is n−1 devices on` },
      { key: 'port', label: 'Address 1 port', type: 'text', default: o.port },
      { key: 'ip2', label: `Address 2 of ${o.unit} 1`, type: 'ip', default: o.ip2, hint: 'On port 2050. “-” for none' },
    ],
    body: [
      '{{name}}',
      '@repeat i 1..count',
      `\t[{{hex(i)}}] {{name}} {{i}}\t{{addr(ip, i-1, scheme)}}:{{port}}\t{{addr(ip2, i-1, scheme)}}${o.rcUnit ? `\tunit=${o.rcUnit}` : ''}`,
      '@end',
    ].join('\n'),
  };
}

// =====================================================================
// Make a prefab from an existing branch
// =====================================================================

/**
 * Turn a branch into a reusable prefab:
 * - a number at the end of the branch name becomes "how many" + "first number"
 * - each distinct first-three-octets network becomes a setting
 * - every copy shifts its IPs by a step
 * - children keep their exact slots
 */
export function prefabFromBranch(doc: ProxyDoc, addr: NetAddr, defaultPort = '2050', scheme: Scheme = 'flat', units: UnitMap = {}): Prefab {
  const tree = buildTree(doc);
  const root = tree.byAddr.get(addr);
  if (!root) throw new Error(`No net at ${addr}`);
  const rootName = labelOf(root);
  const sug = suggestRename(rootName);
  const m = /^(.*?)(\d+)(\D*)$/.exec(rootName);

  // Collect networks (first three octets) and the spread of last octets.
  const nets: string[] = [];
  const lastOctets: number[] = [];
  const walkIps = (n: TreeNode) => {
    for (const i of n.devices) {
      const s = doc.ipShares[i];
      for (const ip of [s.ip1, s.ip2, s.ip3]) {
        if (!isValidIp(ip)) continue;
        const pre = ip.split('.').slice(0, 3).join('.');
        if (!nets.includes(pre)) nets.push(pre);
        lastOctets.push(Number(ip.split('.')[3]));
      }
    }
    n.children.forEach(walkIps);
  };
  walkIps(root);
  const range = lastOctets.length ? Math.max(...lastOctets) - Math.min(...lastOctets) : 0;
  // Flat: round up to a tidy step. L3: copies sit back to back, so the block size.
  const size = scheme === '/30' ? 4 : scheme === '/31' ? 2 : 1;
  const step = scheme === 'flat' ? ([10, 20, 50, 100].find((s) => s > range) ?? 0) : range - (range % size) + size;

  const params: PrefabParam[] = [];
  let nameExpr = rootName;
  if (sug && m) {
    const [, pre, num, post] = m;
    const width = num.length > 1 && num.startsWith('0') ? num.length : 0;
    params.push({ key: 'count', label: 'How many', type: 'int', default: 1, min: 1, max: 15 });
    params.push({ key: 'first', label: 'First number', type: 'int', default: Number(num), min: 0 });
    params.push({ key: 'prefix', label: 'Name', type: 'text', default: pre, hint: 'Number is added after it' });
    nameExpr = `{{prefix}}{{${width ? `pad(first+k, ${width})` : 'first+k'}}}${post}`;
  } else {
    params.push({ key: 'name', label: 'Name', type: 'text', default: rootName });
    nameExpr = '{{name}}';
  }
  nets.forEach((n, i) =>
    params.push({ key: `net${i + 1}`, label: `Network ${i + 1}`, type: 'text', default: n, hint: 'First three octets, e.g. 10.10.82' }),
  );
  const offset = sug ? 'k*step' : '0';
  if (sug && nets.length) {
    params.push({
      key: 'step',
      label: 'IP step per copy (addresses)',
      type: 'int',
      default: step,
      hint: scheme === 'flat' ? undefined : `Branch is ${scheme}: ${step} = next free block`,
    });
  }

  const ipExpr = (ip: string, port: string) => {
    if (!isValidIp(ip)) return '-';
    const parts = ip.split('.');
    const i = nets.indexOf(parts.slice(0, 3).join('.'));
    return `{{ip(net${i + 1} + '.${parts[3]}', ${offset})}}${port === defaultPort ? '' : `:${port}`}`;
  };
  const escapeName = (s: string) => s.split(rootName).join(nameExpr);

  const lines: string[] = [];
  const walk = (n: TreeNode, depth: number) => {
    const slot = depth > 0 ? `[${childDigit(n.addr).toString(16).toUpperCase()}] ` : '';
    const name = depth === 0 ? nameExpr : escapeName(labelOf(n));
    const head = '\t'.repeat(depth) + slot + name;
    if (n.devices.length === 0) lines.push(head);
    for (const i of n.devices) {
      const s = doc.ipShares[i];
      const cells = [ipExpr(s.ip1, s.port1), ipExpr(s.ip2, s.port2), ipExpr(s.ip3, s.port3)];
      while (cells.length && cells[cells.length - 1] === '-') cells.pop();
      if (units[n.addr]) cells.push(`unit=${units[n.addr]}`);
      lines.push([head, ...cells].join('\t'));
    }
    n.children.forEach((c) => walk(c, depth + 1));
  };
  walk(root, 0);

  const body = sug ? ['@repeat k 0..count-1', ...lines, '@end'].join('\n') : lines.join('\n');
  return {
    id: `custom-${Date.now().toString(36)}`,
    name: sug ? `${m![1].trim() || rootName} block` : rootName,
    description: `Made from “${rootName}” (${addr}).`,
    params,
    body,
  };
}

/** Basic shape check for imported prefabs. */
export function isPrefab(x: unknown): x is Prefab {
  const p = x as Prefab;
  return (
    !!p &&
    typeof p.id === 'string' &&
    typeof p.name === 'string' &&
    typeof p.body === 'string' &&
    (p.group === undefined || typeof p.group === 'string') &&
    Array.isArray(p.params) &&
    p.params.every((q) => typeof q.key === 'string' && typeof q.label === 'string' && ['int', 'text', 'ip', 'bool', 'scheme', 'choice'].includes(q.type) &&
      (q.options === undefined || (Array.isArray(q.options) && q.options.every((o) => typeof o === 'string'))))
  );
}
