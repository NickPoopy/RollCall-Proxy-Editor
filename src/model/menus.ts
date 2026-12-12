import { DEFAULT_SHORTLISTS } from './defaultShortlists';
/**
 * Card menus from the RollCall Control Panel's menu cache
 * (C:\ProgramData\SAM\controlpanel\menucache\<type>_<cmdset>_<level>.mnu).
 *
 * A .mnu file is CSV: Partial (page), Index, Command, Style, Min, Max, Step,
 * Scale, Format, Cacheable, Hidden, Disabled, Wraps, Name. Styles:
 *   16 heading ("#SEL:" in Format names the choice list that follows)
 *   32 read-only display    48 choice (one row per option, value = Min)
 *   64 checkbox (sent as 0/1)   80/112 number (Min–Max)   128 text
 *   176 link to the page whose number is in Command
 *
 * Settings that repeat (Spigot 0…15 Control, HDR Spigot 9…16, sixteen
 * "Enable" rows on one page) become one setting with several instances, so
 * a script can pick "Ext Headers on spigots 0–15" without command numbers.
 */

export type SettingKind = 'choice' | 'onoff' | 'number' | 'text' | 'action';

export interface SettingOption {
  label: string;
  value: number;
}

export interface SettingInstance {
  /** What tells it apart: "0", "9", "0/2/1". Empty for a one-off setting. */
  label: string;
  /** The same, one value per dimension of the setting (see MenuSetting.dims). */
  parts: string[];
  cmd: number;
}

export interface MenuSetting {
  /** Stable within a menu: the template label plus kind. */
  key: string;
  /** Pages above it, numbers shown as n: "Spigot n Control". */
  page: string;
  /** Its own name, numbers shown as n when it repeats: "Ext Headers", "HDRn Auto Select". */
  name: string;
  kind: SettingKind;
  options?: SettingOption[];
  min?: number;
  max?: number;
  /** What each number of a repeated setting means: ["Spigot"], ["Spigot", "Primary", "#"]. */
  dims: string[];
  instances: SettingInstance[];
  /** Rarely wanted: only offered under "Show all". */
  extra?: boolean;
  /** Chips whose value can come from the device list CSV: chip label → CSV column letter (a-n). */
  fromList?: Record<string, string>;
}

export interface CardMenu {
  /** "878_134": device type and command set. */
  id: string;
  type: number;
  cmdset: number;
  /** Device name people know it by: "IQUCP25 SDI". */
  name: string;
  /** Firmware version as the Control Panel shows it ("17.3a.134"); its last number is cmdset. */
  version?: string;
  /** Device group it's for (see GROUPS in batch.ts): "ucp", "mvmain"…; undefined until set. */
  group?: string;
  settings: MenuSetting[];
  /** Keys of the settings people use: undefined takes the built-in default, null offers them all. */
  shortlist?: string[] | null;
}

/** Device type numbers seen so far, for naming imported menus. */
export const KNOWN_TYPES: Record<number, string> = {
  878: 'IQUCP25 SDI',
  949: 'IQUCP MADI',
  885: 'MV-820 IP main',
  429: 'IQH4UM4-S frame',
  833: 'IQH3UM4-S frame',
  // MV rear ports, same menu as the IQUCP25 SDI. 882 matches a full MV-820 rear's menu set;
  // 879 is likely an IQUCP running MV firmware (not yet confirmed), so it's named by its number.
  879: 'MV rear 879',
  882: 'MV-820 IP rear',
  // Kahuna IP fin cards; their menus are identical, input taken as 880 and output as 881.
  880: 'Kahuna IP card',
  881: 'Kahuna OP card',
};

/** Firmware versions seen in the Control Panel, by "<type>_<cmdset>". */
export const KNOWN_VERSIONS: Record<string, string> = {
  '878_134': '17.3a.134',
  '878_124': '17.0d.124',
  '949_135': '17.2b.135',
  '885_95': '4.1A.95',
  '429_24': '5.36.24',
  '879_134': '17.3a.134',
  '882_134': '17.3a.134',
};

/** How a menu is shown: "IQUCP25 SDI (17.3a.134)", or "Type 879 (134)" when the version isn't known. */
export function menuLabel(m: Pick<CardMenu, 'name' | 'version' | 'cmdset'>): string {
  return `${m.name} (${m.version || m.cmdset})`;
}

/** Fill in names and versions for menus imported before they were known. */
export function tidyMenu(m: CardMenu): CardMenu {
  // Names this editor gave menus before versions were shown: "IQUCP25_SDI (134)", "Type 879 (134)".
  const old = ['IQUCP25_SDI', 'IQUCP_MADI', 'MV-820-IP-MAIN', 'IQH4UM4-S frame', 'IQH3UM4-S frame', `Type ${m.type}`].map((n) => `${n} (${m.cmdset})`);
  // A placeholder name ("Type 879") takes the device's name once it's known.
  const placeholder = m.name === `Type ${m.type}` || (m.type === 882 && m.name === 'MV rear 882');
  const name = old.includes(m.name) || placeholder ? (KNOWN_TYPES[m.type] ?? `Type ${m.type}`) : m.name;
  return { ...m, name, version: m.version ?? KNOWN_VERSIONS[m.id], group: m.group ?? KNOWN_GROUPS[m.type] };
}

/** Device group of the device types seen so far. */
export const KNOWN_GROUPS: Record<number, string> = {
  878: 'ucp',
  949: 'ucp',
  885: 'mvmain',
  879: 'mvports',
  882: 'mvports',
  880: 'kahuna',
  881: 'kahuna',
  429: 'frames',
  833: 'frames',
};

/** "878_134_2.mnu" → type 878, command set 134. */
export function menuFileId(fileName: string): { type: number; cmdset: number } | null {
  const m = /(\d+)_(\d+)(?:_\d+)?\.mnu$/i.exec(fileName.trim());
  return m ? { type: Number(m[1]), cmdset: Number(m[2]) } : null;
}

interface Row {
  page: number;
  index: number;
  cmd: number;
  style: number;
  min: number;
  max: number;
  format: string;
  hidden: boolean;
  name: string;
}

function readRows(text: string): Row[] {
  const rows: Row[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!/^\d/.test(line)) continue;
    const f = line.split(',');
    if (f.length < 14) continue;
    rows.push({
      page: Number(f[0]),
      index: Number(f[1]),
      cmd: Number(f[2]),
      style: Number(f[3]),
      min: Number(f[4]),
      max: Number(f[5]),
      format: f[8],
      hidden: f[10] === '1',
      name: f.slice(13).join(',').trim(),
    });
  }
  return rows;
}

const NUM = /\d+/g;
const template = (s: string) => s.replace(NUM, 'n');
export const naturalCompare = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

interface Raw {
  path: string[];
  name: string;
  kind: SettingKind;
  options?: SettingOption[];
  min?: number;
  max?: number;
  cmd: number;
  /** 1, 2… when the same label appears several times on one page. */
  occurrence: number;
  /** How many times that label appears on its page. */
  ofTotal: number;
}

/** Read a .mnu file into a card menu. */
/**
 * Pages linked under one parent with the same title ("Spigot 10 Secondary" twice) take the numbers
 * their siblings carry ("Spigot 9 Secondary 0", "… 5"), in order, so they line up with them.
 */
function numberDuplicateTitles(title: Map<number, string>, parent: Map<number, number>): void {
  const byParent = new Map<number, number[]>();
  for (const [page, par] of parent) byParent.set(par, [...(byParent.get(par) ?? []), page]);
  for (const pages of byParent.values()) {
    const groups = new Map<string, number[]>();
    for (const pg of pages) {
      const t = title.get(pg)!;
      groups.set(t, [...(groups.get(t) ?? []), pg]);
    }
    for (const [t, same] of groups) {
      if (same.length < 2 || /\d$/.test(t)) continue;
      const escaped = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\d+/g, '\\d+');
      const shape = new RegExp(`^${escaped}\\s+(\\d+)$`);
      const nums: string[] = [];
      for (const pg of pages) {
        const m = title.get(pg)!.match(shape);
        if (m && !nums.includes(m[1])) nums.push(m[1]);
      }
      if (nums.length !== same.length) continue;
      same.sort((a, b) => a - b).forEach((pg, i) => title.set(pg, `${t} ${nums[i]}`));
    }
  }
}

/**
 * A page whose title only names a range ("TPG 0-2", "TPG 15") holds one numbered section per
 * output ("SDI 0", "SDI 1"…). The section is the better name, and it lines up across pages, so
 * the sixteen generators become one setting with a chip per SDI, each still its own command.
 */
function sectionPath(path: string[], section: string | null): string[] {
  if (!section || !path.length) return path;
  const sec = section.match(/^(.*?)\s*(\d+)$/);
  const title = path[path.length - 1].match(/^(.*?)\s*(\d+)(?:\s*-\s*(\d+))?$/);
  // Only a plain "Name n" or "Name n-n" title; one with more numbers in it already says where.
  if (!sec || !title || /\d/.test(title[1]) || section === path[path.length - 1]) return path;
  const n = Number(sec[2]);
  const lo = Number(title[2]);
  const hi = title[3] !== undefined ? Number(title[3]) : lo;
  if (n < lo || n > hi) return path;
  return [...path.slice(0, -1), ...(title[1] ? [title[1]] : []), section];
}

/**
 * Clearer names where the menu's own are confusing, keyed by "page › name" as parsed.
 * Keys stay as they were, so saved lists and scripts still match.
 */
/** UCP-type cards: IQUCP25 SDI, IQUCP MADI and the MV rears (same menu). */
const UCP = [878, 949, 879, 882];

/**
 * The card's network ports by the menu's block headings: "Ethernet1" is the 1G control port,
 * "Ethernet2" and "Ethernet3" are the media ports the card calls Ethernet 1 and 2 (the device
 * list's Media A and B: its command row sends IPADDR1 to 4101 and IPADDR2 to 4201).
 */
const MEDIA_A = 'Ethernet 1 (Media A)';
const MEDIA_B = 'Ethernet 2 (Media B)';
const ETH_PORTS: Record<string, string> = { '1': 'Gb', '2': MEDIA_A, '3': MEDIA_B, '4': 'Port 4' };
/** Device list CSV columns: d-f Media A address, mask, gateway; g-i Media B. */
const FROM_LIST = {
  ip: { [MEDIA_A]: 'd', [MEDIA_B]: 'g' },
  mask: { [MEDIA_A]: 'e', [MEDIA_B]: 'h' },
  gateway: { [MEDIA_A]: 'f', [MEDIA_B]: 'i' },
};

interface Tidy {
  page?: string;
  name?: string;
  /** New labels for options, by their label in the menu. */
  options?: Record<string, string>;
  /** Only these options (by their label in the menu) are offered. */
  onlyOptions?: string[];
  /** Rarely wanted: only offered under "Show all". */
  extra?: boolean;
  /** Drop chips whose highest number is above this. */
  maxNumber?: number;
  /** Number the chips from 1, under this name. */
  countFrom1?: string;
  /** New names for the chips and their row. */
  chips?: Record<string, string>;
  dim?: string;
  /** Chips whose value can come from the device list: chip label → CSV column letter. */
  fromList?: Record<string, string>;
  /** Only on these device types. */
  types?: number[];
}

/**
 * Clearer names where the menu's own are confusing, keyed by "page › name" as parsed ("name" alone
 * when there's no page). Keys stay as they were, so saved lists and scripts still match.
 */
const TIDY: Record<string, Tidy> = {
  // Stream options with no page of their own.
  'Audio Ext Headers': { page: 'Stream options', name: 'Audio Extended Headers', types: UCP },
  'Audio Nominal Delay': { page: 'Stream options', name: 'Audio Nominal Delay', types: UCP },
  'Audio Rtp Ptp': { page: 'Stream options', name: 'Audio RTP PTP Timestamps', types: UCP },
  'Exclude ST352 in -40': { page: 'Stream options', name: 'Exclude ST 352 in -40', types: UCP },
  'Meta Ext Headers': { page: 'Stream options', name: 'Metadata Extended Headers', types: UCP },
  'Meta Nominal Delay': { page: 'Stream options', name: 'Metadata Nominal Delay', types: UCP },
  'Meta Rtp': { page: 'Stream options', name: 'Metadata RTP', types: UCP },
  'Meta Rtp Ptp': { page: 'Stream options', name: 'Metadata RTP PTP Timestamps', types: UCP },
  'ST2110-31': { page: 'Stream options', name: 'Enable ST 2110-31', types: UCP },
  'Audio Shuffle › ShuffleControl › Mappings': { page: 'Audio Shuffle', name: 'Shuffle Mode', types: UCP },
  'Config › Configuration2 › Card Firmware': { page: 'Config', name: 'Card Firmware Image', types: UCP },
  'Config › Domain Set': { page: 'Config', name: 'RollCall Domain', types: UCP },
  // The reference: only these four are used; the 4-ref and external choices are hidden.
  'Config › Source': { name: 'Ref Source', options: { 'Chassis Reference A': 'Chassis Ref A', 'Chassis Reference B': 'Chassis Ref B' }, onlyOptions: ['Network', 'Chassis Reference A', 'Chassis Reference B', 'Freerun'], types: UCP },
  // Ethernet: one chip per port. Ports 1 and 4 call their DHCP/Static choice New Mode, 2 and 3 Source.
  'Ethernet › Ethernetn › IP Address': { page: 'Ethernet', name: 'IP Address', chips: ETH_PORTS, dim: 'Port', fromList: FROM_LIST.ip, types: UCP },
  'Ethernet › Ethernetn › Gateway': { page: 'Ethernet', name: 'Gateway', chips: ETH_PORTS, dim: 'Port', fromList: FROM_LIST.gateway, types: UCP },
  'Ethernet › Ethernetn › Subnet': { page: 'Ethernet', name: 'Subnet', chips: ETH_PORTS, dim: 'Port', fromList: FROM_LIST.mask, types: UCP },
  'Ethernet › Ethernetn › New Mode': { page: 'Ethernet', name: 'IP Mode (DHCP/Static)', chips: ETH_PORTS, dim: 'Port', types: UCP },
  'Ethernet › Ethernetn › Source': { page: 'Ethernet', name: 'IP Mode (DHCP/Static)', chips: ETH_PORTS, dim: 'Port', types: UCP },
  'Ethernet › Ethernetn › Restart': { page: 'Ethernet', name: 'Apply Network Settings', chips: ETH_PORTS, dim: 'Port', types: UCP },
  'Ethernet › Ethernetn › Stats Enable': { page: 'Ethernet', name: 'Network Stats', types: UCP },
  'Fec › FC-FEC Mode': { page: 'FEC', name: 'FC-FEC', types: UCP },
  'HDR Control › HDR Spigot n › HDRn Auto Select': { page: 'HDR', name: 'Auto Select', types: UCP },
  'HDR Control › HDR Spigot n › HDRn Bit Depth': { page: 'HDR', name: 'Bit Depth', types: UCP },
  'HDR Control › HDR Spigot n › HDRn Color Space': { page: 'HDR', name: 'Colour Space', types: UCP },
  'HDR Control › HDR Spigot n › HDRn Colorimetry': { page: 'HDR', name: 'Colorimetry', types: UCP },
  'HDR Control › HDR Spigot n › HDRn FPGA Value': { page: 'HDR', name: 'Raw FPGA Value (advanced)', types: UCP },
  'HDR Control › HDR Spigot n › HDRn Take': { page: 'HDR', name: 'Apply HDR Settings (Take)', types: UCP },
  'HDR Control › HDR Spigot n › HDRn Xfer Fnc': { page: 'HDR', name: 'Transfer Function', types: UCP },
  // The menu has link boxes up to "Spigot 21 - 24", but a UCP has 16 spigots.
  'Link Control › Spigot n - n': { name: 'UHD Linking', maxNumber: 16 },
  'Memories › Change Name': { page: 'Memories', name: 'Memory Name', types: UCP },
  'Multiviewer Configur › Multiviewer Interfac#SEL:': { page: 'Multiviewer', name: 'MV Interface', types: UCP },
  'Multiviewer Configur › Multiviewer Name': { page: 'Multiviewer', name: 'MV Name', types: UCP },
  'Multiviewer Configur › RollCall Logging Dom110': { page: 'Multiviewer', name: 'MV Logging Domain', types: UCP },
  'NMOS › DNS IP': { name: 'DNS Server', types: UCP },
  'NMOS › Interface': { name: 'NMOS Interface', types: UCP },
  'NMOS › Label': { name: 'Device Label', types: UCP },
  'NMOS › Mode': { name: 'Enable NMOS', types: UCP },
  'NMOS › HTTP Address': { name: 'Registry Address', types: UCP },
  'NMOS › RecvPattern': { name: 'Receiver Name Pattern', types: UCP },
  'NMOS › RecvVars': { name: 'Receiver Name Variables', types: UCP },
  'NMOS › RegMode': { name: 'Registry Discovery', types: UCP },
  'NMOS › SndPattern': { name: 'Sender Name Pattern', types: UCP },
  'NMOS › SndVars': { name: 'Sender Name Variables', types: UCP },
  'NMOS › Take': { name: 'Apply NMOS Settings (Take)', types: UCP },
  'SpigotX › Spigot n Control › Audio Delay': { page: 'Spigots', name: 'Audio Delay', types: UCP },
  'SpigotX › Spigot n Control › Ext Headers': { page: 'Spigots', name: 'Extended Headers', types: UCP },
  'SpigotX › Spigot n Control › Format': { page: 'Spigots', name: 'Video Standards', types: UCP },
  'SpigotX › Spigot n Control › MADI Format Out': { page: 'Spigots', name: 'MADI Output Channels', types: UCP },
  'SpigotX › Spigot n Control › Make Break Mode': { page: 'Spigots', name: 'Switch Mode', types: UCP },
  'SpigotX › Spigot n Control › Num Aud Flows': { page: 'Spigots', name: 'Number of Audio Flows', types: UCP },
  'SpigotX › Spigot n Control › Stream': { page: 'Spigots', name: 'Redundancy', types: UCP },
  'SpigotX › Spigot n Primary n › Audio Channels': { page: 'Spigot flows (primary)', name: 'Audio Channels', types: UCP },
  'SpigotX › Spigot n Primary n › Enable Flow Stats': { page: 'Spigot flows (primary)', name: 'Flow Stats', types: UCP },
  'SpigotX › Spigot n Primary n › Flow Types': { page: 'Spigot flows (primary)', name: 'Flow Type', types: UCP },
  'SpigotX › Spigot n Primary n › IP': { page: 'Spigot flows (primary)', name: 'Source IP', types: UCP },
  'SpigotX › Spigot n Primary n › Multicast IP': { page: 'Spigot flows (primary)', name: 'Multicast IP', types: UCP },
  'SpigotX › Spigot n Primary n › Multicast Port': { page: 'Spigot flows (primary)', name: 'Multicast Port', types: UCP },
  'SpigotX › Spigot n Primary n › Packet Time': { page: 'Spigot flows (primary)', name: 'Packet Time', types: UCP },
  'SpigotX › Spigot n Primary n › Port': { page: 'Spigot flows (primary)', name: 'Source Port', types: UCP },
  'SpigotX › Spigot n Secondary n › bit/s': { page: 'Spigot flows (secondary)', name: 'Bit Rate', types: UCP },
  'SpigotX › Spigot n Secondary n › Enable Flow Stats': { page: 'Spigot flows (secondary)', name: 'Flow Stats', types: UCP },
  'SpigotX › Spigot n Secondary n › Flow Types': { page: 'Spigot flows (secondary)', name: 'Flow Type', types: UCP },
  'SpigotX › Spigot n Secondary n › IP': { page: 'Spigot flows (secondary)', name: 'Source IP', types: UCP },
  'SpigotX › Spigot n Secondary n › Multicast IP': { page: 'Spigot flows (secondary)', name: 'Multicast IP', types: UCP },
  'SpigotX › Spigot n Secondary n › Multicast Port': { page: 'Spigot flows (secondary)', name: 'Multicast Port', types: UCP },
  'SpigotX › Spigot n Secondary n › Port': { page: 'Spigot flows (secondary)', name: 'Source Port', types: UCP },
  'TimeSync › Domain': { name: 'PTP Domain', types: UCP },
  'TimeSync › mitn': { name: 'PTP on Interface', dim: 'Interface', chips: { '0': 'Ethernet 1', '1': 'Ethernet 2' }, types: UCP },
  'TimeSync › Mode': { name: 'Time Sync Mode', types: UCP },
  'TimeSync › NTP Server n': { name: 'NTP Server', types: UCP },
  'TimeSync › NTP Server n Set': { name: 'NTP Server (set)', types: UCP },
  'TimeSync › Preference': { name: 'PTP Interface Preference', types: UCP },
  'TimeSync › PTP Delay': { name: 'PTP Delay Request Interval', types: UCP },
  'TimeSync › PTP Multicast Addresxxx.xxx.xxx.xxx': { name: 'PTP Multicast Address', types: UCP },
  // Test pattern generators: senders are one per SDI output, receivers one per receiver.
  // The card numbers the senders SDI 0-15; they're shown as spigots 1-16 like the receivers.
  'TPG › SDI n › TPG': { page: 'TPG senders', name: 'Enable TPG', options: { None: 'Off' }, countFrom1: 'Spigot' },
  'TPG › SDI n › Show': { page: 'TPG senders', name: 'Show Caption', countFrom1: 'Spigot' },
  'TPG › SDI n › Caption': { page: 'TPG senders', name: 'Caption', countFrom1: 'Spigot' },
  'TPG › SDI n › dB': { extra: true },
  'TPG › SDI n › Freq': { extra: true },
  'TPG › SDI n › Link': { extra: true },
  'TPG › SDI n › TPG_T': { extra: true },
  'TPG Receivers › Enable Tpg Receiver': { page: 'TPG receivers', name: 'Enable TPG' },
  'TPG Receivers › Show Receiver': { page: 'TPG receivers', name: 'Show Caption' },
  'TPG Receivers › Caption Receiver': { page: 'TPG receivers', name: 'Caption' },
};

/** Applies TIDY; returns whether the setting was renamed (renamed ones may merge, below). */
function tidySetting(s: MenuSetting, type: number): boolean {
  const t = TIDY[s.page ? `${s.page} › ${s.name}` : s.name];
  if (!t || (t.types && !t.types.includes(type))) return false;
  if (t.page !== undefined) s.page = t.page;
  if (t.name) s.name = t.name;
  if (t.onlyOptions && s.options) s.options = s.options.filter((o) => t.onlyOptions!.includes(o.label));
  if (t.options && s.options) s.options = s.options.map((o) => ({ ...o, label: t.options![o.label] ?? o.label }));
  if (t.extra) s.extra = true;
  if (t.countFrom1 && s.dims.length === 1) {
    s.dims = [t.countFrom1];
    s.instances = s.instances.map((i) => {
      const label = String(Number(i.label) + 1);
      return { ...i, label, parts: [label] };
    });
  }
  if (t.chips && s.dims.length === 1) {
    if (t.dim) s.dims = [t.dim];
    s.instances = s.instances
      .map((i) => {
        const label = t.chips![i.label] ?? i.label;
        return { ...i, label, parts: [label] };
      })
      .sort((x, y) => naturalCompare(x.label, y.label));
  }
  if (t.fromList) s.fromList = t.fromList;
  if (t.maxNumber !== undefined) {
    const max = t.maxNumber;
    s.instances = s.instances.filter((i) => Math.max(...(i.label.match(/\d+/g) ?? ['0']).map(Number)) <= max);
  }
  return true;
}

/**
 * Renamed settings that now have the same page, name, kind, options and chip row are one setting
 * spread over two menu spots (Ethernet ports 1 and 4 vs 2 and 3): their chips are joined.
 */
function mergeRenamed(settings: MenuSetting[], renamed: Set<MenuSetting>): MenuSetting[] {
  const out: MenuSetting[] = [];
  const seen = new Map<string, MenuSetting>();
  for (const s of settings) {
    const sig = `${s.page}|${s.name}|${s.kind}|${(s.options ?? []).map((o) => `${o.label}=${o.value}`).join(';')}|${s.dims.join('·')}`;
    const first = renamed.has(s) ? seen.get(sig) : undefined;
    const labels = new Set(first?.instances.map((i) => i.label));
    if (first && s.dims.length && s.instances.every((i) => i.label && !labels.has(i.label))) {
      first.instances = [...first.instances, ...s.instances].sort((a, b) => naturalCompare(a.label, b.label));
      continue;
    }
    if (renamed.has(s)) seen.set(sig, s);
    out.push(s);
  }
  return out;
}

export function parseMenu(text: string, id: { type: number; cmdset: number }, name?: string): CardMenu {
  const rows = readRows(text);
  const byPage = new Map<number, Row[]>();
  for (const r of rows) {
    const list = byPage.get(r.page) ?? [];
    list.push(r);
    byPage.set(r.page, list);
  }
  for (const list of byPage.values()) list.sort((a, b) => a.index - b.index);

  // Page titles and parents from the links (first link wins).
  const title = new Map<number, string>();
  const parent = new Map<number, number>();
  for (const r of rows) {
    if (r.style !== 176 || r.cmd === r.page || /^RETURN$/i.test(r.name) || title.has(r.cmd)) continue;
    title.set(r.cmd, r.name);
    parent.set(r.cmd, r.page);
  }
  numberDuplicateTitles(title, parent);
  const pathOf = (page: number): string[] => {
    const out: string[] = [];
    const seen = new Set<number>();
    for (let p: number | undefined = page; p !== undefined && p !== 0 && !seen.has(p); p = parent.get(p)) {
      seen.add(p);
      const t = title.get(p);
      if (t) out.unshift(t);
    }
    return out;
  };

  const raws: Raw[] = [];
  for (const [page, list] of byPage) {
    const path = pathOf(page);
    const seenLabel = new Map<string, number>();
    const onPage: Raw[] = [];
    const push = (r: Omit<Raw, 'path' | 'occurrence' | 'ofTotal'>) => {
      const where = block ? [...path, block] : sectionPath(path, section);
      const label = `${where.join('>')}|${r.kind}|${r.name}`;
      const occ = (seenLabel.get(label) ?? 0) + 1;
      seenLabel.set(label, occ);
      const raw: Raw = { ...r, path: where, occurrence: occ, ofTotal: 0 };
      onPage.push(raw);
      raws.push(raw);
    };
    let heading: string | null = null;
    let section: string | null = null;
    // A heading that is the page's own name plus a number ("Ethernet1" on Ethernet) starts one of
    // several identical blocks; it becomes a chip, like a numbered page.
    let block: string | null = null;
    const pageTitle = (title.get(page) ?? '').replace(/\s+/g, '').toLowerCase();
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      if (r.hidden) continue;
      if (r.style === 16) {
        if (/^#SEL/i.test(r.format)) heading = r.name;
        else {
          section = r.name;
          heading = null;
          const m = r.name.replace(/\s+/g, '').match(/^(.*?)(\d+)$/);
          if (pageTitle && m && m[1].toLowerCase() === pageTitle) block = r.name;
        }
        continue;
      }
      if (r.cmd <= 0) continue;
      if (r.style === 48) {
        const options: SettingOption[] = [];
        let j = i;
        while (j < list.length && list[j].style === 48 && list[j].cmd === r.cmd) {
          if (!list[j].hidden) options.push({ label: list[j].name, value: list[j].min });
          j++;
        }
        i = j - 1;
        if (heading) push({ name: heading, kind: 'choice', options, cmd: r.cmd });
        else if (options.length === 1) push({ name: options[0].label, kind: 'action', options, cmd: r.cmd });
        else push({ name: section ?? `Command ${r.cmd}`, kind: 'choice', options, cmd: r.cmd });
        heading = null;
        continue;
      }
      heading = null;
      if (r.style === 64) push({ name: r.name, kind: 'onoff', options: [{ label: 'Off', value: 0 }, { label: 'On', value: 1 }], cmd: r.cmd });
      else if (r.style === 80 || r.style === 112) push({ name: r.name, kind: 'number', min: r.min, max: r.max, cmd: r.cmd });
      // "New" fields are named by their heading: Ethernet's IP Address / Gateway / Subnet, NMOS's Reg Port.
      else if (r.style === 128) push({ name: /^New$/i.test(r.name) && section ? section : r.name, kind: 'text', cmd: r.cmd });
    }
    for (const r of onPage) r.ofTotal = seenLabel.get(`${r.path.join('>')}|${r.kind}|${r.name}`) ?? 1;
  }

  // Group repeats: same page and name once numbers are taken out, same kind and options.
  const groups = new Map<string, { raw: Raw; inst: { cmd: number; nums: string[]; words: string[] }[] }>();
  for (const r of raws) {
    const full = [...r.path, r.name].join(' › ');
    // Numbers only group with the same range: Payload Set 0 is fixed at 0, Sets 1-6 take 96-127.
    const range = r.kind === 'number' ? `${r.min}..${r.max}` : '';
    const key = `${template(full)}|${r.kind}|${(r.options ?? []).map((o) => `${template(o.label)}=${o.value}`).join(';')}${range}`;
    // Each number with the word in front of it: "Spigot 0 Primary 2" → Spigot=0, Primary=2.
    const found = [...full.matchAll(/([A-Za-z]*)\s*(\d+)/g)];
    const nums = found.map((m) => m[2]);
    const words = found.map((m) => m[1] || 'n');
    const g = groups.get(key) ?? { raw: r, inst: [] };
    // Several on one page (sixteen "Enable"s) get a last number: their order on the page.
    if (!g.inst.some((x) => x.cmd === r.cmd)) g.inst.push({ cmd: r.cmd, nums: [...nums, String(r.occurrence)], words: [...words, '#'] });
    groups.set(key, g);
  }

  const settings: MenuSetting[] = [];
  for (const [key, { raw, inst }] of groups) {
    const repeats = inst.length > 1;
    // Label each instance by the numbers that differ between them: "HDR Spigot 9 › HDR9 …" → "9",
    // "Spigot 0 Primary 1" → "0/1" only when both vary.
    const width = Math.max(0, ...inst.map((x) => x.nums.length));
    const at = (x: (typeof inst)[number], i: number) => x.nums[i] ?? '1';
    const varying = Array.from({ length: width }, (_, i) => i).filter((i) => new Set(inst.map((x) => at(x, i))).size > 1);
    // Numbers that always move together count once: HDR Spigot 9 › HDR9 → "9", Spigot 1 - 4 → "1–4".
    const follows = (i: number, j: number) => {
      const fwd = new Map<string, string>();
      const back = new Map<string, string>();
      for (const x of inst) {
        const a = at(x, j);
        const b = at(x, i);
        if ((fwd.has(a) && fwd.get(a) !== b) || (back.has(b) && back.get(b) !== a)) return false;
        fwd.set(a, b);
        back.set(b, a);
      }
      return true;
    };
    const dimsAt: { i: number; with: number[] }[] = [];
    for (const i of varying) {
      const lead = dimsAt.find((d) => follows(i, d.i));
      if (lead) lead.with.push(i);
      else dimsAt.push({ i, with: [] });
    }
    let dims = dimsAt.map((d) => inst[0].words[d.i] ?? 'n');
    let instances: SettingInstance[] = inst.map((x) => {
      const parts = dimsAt.map((d) => [...new Set([at(x, d.i), ...d.with.map((w) => at(x, w))])].join('–'));
      return { cmd: x.cmd, parts, label: parts.join('/') };
    });
    if (repeats) {
      // Labels must tell instances apart; if they don't, number them in menu order.
      if (new Set(instances.map((x) => x.label)).size < instances.length || instances.some((x) => !x.label)) {
        instances = instances.map((x, i) => ({ ...x, parts: [String(i + 1)], label: String(i + 1) }));
        dims = ['#'];
      }
      instances = [...instances].sort((a, b) => naturalCompare(a.label, b.label));
    } else {
      instances = instances.map((x) => ({ ...x, parts: [], label: '' }));
      dims = [];
    }
    settings.push({
      key,
      page: (repeats ? raw.path.map(template) : raw.path).join(' › '),
      name: repeats ? template(raw.name) : raw.name,
      kind: raw.kind,
      options: raw.options,
      min: raw.min,
      max: raw.max,
      dims,
      instances,
    });
  }
  const renamed = new Set(settings.filter((s) => tidySetting(s, id.type)));
  const merged = mergeRenamed(settings, renamed);
  settings.length = 0;
  settings.push(...merged);
  settings.sort((a, b) => naturalCompare(`${a.page} › ${a.name}`, `${b.page} › ${b.name}`));
  return {
    id: `${id.type}_${id.cmdset}`,
    type: id.type,
    cmdset: id.cmdset,
    name: name ?? KNOWN_TYPES[id.type] ?? `Type ${id.type}`,
    version: KNOWN_VERSIONS[`${id.type}_${id.cmdset}`],
    group: KNOWN_GROUPS[id.type],
    settings,
  };
}

/** Settings matching every word typed, best matches (name) first. */
export function searchSettings(menu: CardMenu, query: string, limit = 60): MenuSetting[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return menu.settings.slice(0, limit);
  const scored: { s: MenuSetting; score: number }[] = [];
  for (const s of menu.settings) {
    const name = s.name.toLowerCase();
    const hay = `${s.page} ${s.name} ${s.instances.map((i) => i.cmd).join(' ')}`.toLowerCase();
    if (!words.every((w) => hay.includes(w))) continue;
    const score = words.filter((w) => name.includes(w)).length * 2 + (name.startsWith(words[0]) ? 1 : 0);
    scored.push({ s, score });
  }
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.s);
}

/** The setting and instance a command number belongs to. */
export function findCommand(menu: CardMenu, cmd: number): { setting: MenuSetting; instance: SettingInstance } | null {
  for (const setting of menu.settings) {
    const instance = setting.instances.find((i) => i.cmd === cmd);
    if (instance) return { setting, instance };
  }
  return null;
}

/** Instance labels in short form: 0 1 2 3 5 → "0–3, 5". */
export function compactLabels(labels: string[]): string {
  const sorted = [...labels].sort(naturalCompare);
  const nums = sorted.map((l) => (/^\d+$/.test(l) ? Number(l) : null));
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    if (nums[i] !== null) while (j + 1 < sorted.length && nums[j + 1] === nums[j]! + 1) j++;
    parts.push(j > i + 1 ? `${sorted[i]}–${sorted[j]}` : j === i + 1 ? `${sorted[i]}, ${sorted[j]}` : sorted[i]);
    i = j + 1;
  }
  return parts.join(', ');
}

/* ---------- Shortlists: the settings a team actually uses ---------- */

/** A key without its options, so a list made on one firmware still finds the setting on another. */
const looseKey = (key: string) => key.split('|').slice(0, 2).join('|');

const csvQuote = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** One spreadsheet row per setting, Keep = Y for those on the shortlist (all of them without one). */
export function settingsCsv(menu: CardMenu): string {
  const list = shortlistOf(menu);
  const keep = list && new Set(list);
  const rows = [['Keep', 'Page', 'Setting', 'Type', 'Values', 'Repeats over', 'Which', 'Count', 'Command numbers', 'Key']];
  for (const s of menu.settings) {
    const values =
      s.kind === 'number'
        ? `${s.min} to ${s.max}`
        : s.kind === 'onoff'
          ? 'Off / On'
          : s.kind === 'text'
            ? 'text (19 chars max)'
            : (s.options ?? []).map((o) => o.label).join(' / ');
    const cmds = s.instances.map((i) => i.cmd);
    const which = s.dims.map((_, d) => compactLabels([...new Set(s.instances.map((i) => i.parts[d]))])).join(' · ');
    rows.push([
      !keep || keep.has(s.key) ? 'Y' : 'N',
      s.page,
      s.name,
      s.kind,
      values,
      s.dims.join(' · '),
      which,
      String(cmds.length),
      cmds.length > 6 ? `${cmds[0]}…${cmds[cmds.length - 1]}` : cmds.join(' '),
      s.key,
    ]);
  }
  return '\ufeff' + rows.map((r) => r.map(csvQuote).join(',')).join('\r\n') + '\r\n';
}

function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const src = text.replace(/^\ufeff/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows;
}

/**
 * The keys a settings spreadsheet keeps: rows whose Keep starts with Y. Deleted rows count as not kept.
 * Null when it isn't one of these spreadsheets (no Key column).
 */
export function readShortlist(text: string): string[] | null {
  const [head, ...rows] = csvRows(text);
  const col = (name: string) => (head ?? []).findIndex((h) => h.trim().toLowerCase() === name);
  const key = col('key');
  const keep = col('keep');
  if (key < 0) return null;
  return rows.filter((r) => r[key] && (keep < 0 || /^\s*y/i.test(r[keep] ?? ''))).map((r) => r[key]);
}

/** The settings a menu offers: its own list, else the built-in one for its device, else all (null). */
export function shortlistOf(menu: CardMenu): string[] | null {
  if (menu.shortlist !== undefined) return menu.shortlist;
  const builtIn = DEFAULT_SHORTLISTS[menu.type];
  return builtIn ? matchShortlist(menu, builtIn) : null;
}

/** Whether a menu is using the list built into the app. */
export const usesDefaultShortlist = (menu: CardMenu) => menu.shortlist === undefined && !!DEFAULT_SHORTLISTS[menu.type];
export const hasDefaultShortlist = (menu: CardMenu) => !!DEFAULT_SHORTLISTS[menu.type];

/** A shortlist as this menu's own keys: exact matches, else the same page, name and kind. */
export function matchShortlist(menu: CardMenu, keys: string[]): string[] {
  const exact = new Set(keys);
  const loose = new Set(keys.map(looseKey));
  return menu.settings.filter((s) => exact.has(s.key) || loose.has(looseKey(s.key))).map((s) => s.key);
}

/** The settings to offer: the shortlist when there is one and `all` isn't asked for. */
export function offeredSettings(menu: CardMenu, all = false): CardMenu {
  if (all) return menu;
  const list = shortlistOf(menu);
  const keep = list && new Set(list);
  return { ...menu, settings: menu.settings.filter((s) => (keep ? keep.has(s.key) : !s.extra)) };
}
