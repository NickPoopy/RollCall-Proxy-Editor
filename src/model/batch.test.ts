import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  buildDeviceList,
  cardRef,
  compressSteps,
  csvCell,
  DEFAULT_LIST_OPTIONS,
  compactSegments,
  describeFilter,
  deviceListCsv,
  filterDeviceList,
  filterFileName,
  segmentChoices,
  NO_FILTER,
  deviceType,
  encodeValue,
  expandSteps,
  frameChoices,
  newRecipe,
  parseBat,
  recipeErrors,
  recipeToBat,
  type Recipe,
} from './batch';
import { parse } from './parse';
import { detectUnits } from './units';

const doc = parse(readFileSync(new URL('../../samples/example-proxy.txt', import.meta.url), 'utf8')).doc;
const units = Object.fromEntries(detectUnits(doc).map((d) => [d.addr, d.unit]));

describe('device list', () => {
  it('reads cards in frames', () => {
    expect(cardRef('F1 IQUCP25_03')).toEqual({ frame: 1, model: 'IQUCP25', card: 3 });
    expect(cardRef('F11 IQAMD_1')).toEqual({ frame: 11, model: 'IQAMD', card: 1 });
    expect(cardRef('Video 01')).toBeNull();
  });

  it('types devices like the existing lists', () => {
    expect(deviceType('F1 IQUCP25_03', ['Frame 01', 'UCP25'])).toBe('UCP');
    expect(deviceType('F3 IQAMD_1', [])).toBe('AMD');
    expect(deviceType('Video 01', ['Video Frames'])).toBe('GATE');
    expect(deviceType('MV Control', ['MV1'])).toBe('MVIEW');
    expect(deviceType('IP Control Port 1', ['MV1'])).toBe('MVCP');
    expect(deviceType('Port 1', ['MV1', 'MV Media Ports'])).toBe('MVIP');
    expect(deviceType('IPR Cont. A', [])).toBe('RCTRL');
    expect(deviceType('Pyxis 1', [])).toBe('RCTRL');
    expect(deviceType('IPRA A Device Proxy', [])).toBe('DPROXY');
    expect(deviceType('Kahuna Frame 1', [])).toBe('KAHUNA');
    expect(deviceType('MAV1_1', [])).toBe('KMAV');
    expect(deviceType('Kudos 01', [])).toBe('KUDOS');
    expect(deviceType('Audio Live 1', [])).toBe('AUDIOXS');
    expect(deviceType('MV Control', ['MV11', 'Mercury MVs'])).toBe('MVIEW');
    expect(deviceType('Port 1', ['MV11', 'Mercury MV Media Ports'])).toBe('MVIP');
    expect(deviceType('Input Fin 01', ['Input Fins', 'Kahuna IP Fins'])).toBe('KIP');
    expect(deviceType('Output Fin 04', [])).toBe('KIP');
    expect(deviceType('Something else', [])).toBe('DEVICE');
  });

  it('F1 could be Audio 01 or Video 01, so it has to be chosen', () => {
    const f1 = frameChoices(doc).find((f) => f.frame === '1')!;
    expect(f1.candidates.map((c) => c.net).sort()).toEqual(['1111', '1211']);
  });

  it('addresses cards through their frame (slot 2n−1) or directly', () => {
    const viaFrame = buildDeviceList(doc, units, { ...DEFAULT_LIST_OPTIONS, frames: { '1': '1211' } });
    const card = viaFrame.devices.find((d) => d.net === 'A113')!;
    expect(card).toMatchObject({ type: 'UCP', rollcall: '1211:10:05', slot: 5, gwIp: '10.20.83.10', ip1: '10.200.82.12', ip2: '10.200.83.12' });
    expect(card.note).toBeUndefined();

    // Direct: its own net for RollCall, but Control is still the frame's IP.
    const direct = buildDeviceList(doc, units, { ...DEFAULT_LIST_OPTIONS, route: 'direct', frames: { '1': '1211' } });
    expect(direct.devices.find((d) => d.net === 'A113')).toMatchObject({ rollcall: 'A113:30:00', gwIp: '10.20.83.10' });
    // No frame chosen: Control isn't known.
    const unknown = buildDeviceList(doc, units, { ...DEFAULT_LIST_OPTIONS, route: 'direct' }).devices.find((d) => d.net === 'A113')!;
    expect(unknown.gwIp).toBe('');
    expect(unknown.note).toMatch(/control IP isn’t known/);
  });

  it('only unrecognised names end up as DEVICE', () => {
    const list = buildDeviceList(doc, units, DEFAULT_LIST_OPTIONS);
    expect(list.devices.filter((d) => d.type === 'DEVICE').map((d) => d.name)).toEqual([]);
    // Mercury MV ports pair up too; their units aren't known yet, so scripts skip them.
    const mercury = list.devices.find((d) => d.net === 'A511')!;
    expect(mercury).toMatchObject({ type: 'MVIP', via: '2212', rollcall: null });
  });

  it('joins each MV media port with its IP Control Port and MV Control, like the MV device list', () => {
    const list = buildDeviceList(doc, units, DEFAULT_LIST_OPTIONS);
    // MV1 Port 1: RollCall through IP Control Port 1 (2112), IPs and net of media Port 1 (A411), gateway IP of MV1's MV Control.
    expect(list.devices.find((d) => d.net === 'A411')).toMatchObject({
      type: 'MVIP',
      name: 'Port 1',
      rollcall: '2112:30:00',
      via: '2112',
      gwIp: '10.20.82.10',
      ip1: '10.200.80.11',
      ip2: '10.200.81.10',
    });
    expect(list.devices.find((d) => d.net === 'A424')).toMatchObject({ rollcall: '2125:30:00', gwIp: '10.20.82.20' });
    // The control ports don't get rows of their own, and nothing is typed MVCP.
    expect(list.devices.find((d) => d.net === '2112')).toBeUndefined();
    expect(list.devices.some((d) => d.type === 'MVCP')).toBe(false);
    // MV Control stays its own row.
    expect(list.devices.find((d) => d.net === '2111')).toMatchObject({ type: 'MVIEW', rollcall: '2111:01:00' });

    const direct = buildDeviceList(doc, units, { ...DEFAULT_LIST_OPTIONS, route: 'direct' });
    expect(direct.devices.find((d) => d.net === 'A411')).toMatchObject({ rollcall: 'A411:30:00', gwIp: '10.20.82.10' });

    // MV1 covers its MV Control and its joined ports.
    const mv1 = filterDeviceList(list, { ...NO_FILTER, segments: ['MV1'] });
    expect(mv1.devices.map((d) => d.name)).toEqual(['MV Control', 'Port 1', 'Port 2', 'Port 3', 'Port 4']);
  });

  it('falls back to the card’s own address when its frame isn’t chosen', () => {
    const list = buildDeviceList(doc, units, DEFAULT_LIST_OPTIONS);
    const card = list.devices.find((d) => d.net === 'A113')!;
    expect(card.rollcall).toBe('A113:30:00');
    expect(card.note).toMatch(/No frame chosen for F1/);
  });

  it('writes the CSV in the same layout, with N/A in empty cells', () => {
    const list = buildDeviceList(doc, units, { ...DEFAULT_LIST_OPTIONS, frames: { '1': '1211' }, maskA: '255.255.252.0', gwA: '10.200.80.254' });
    const lines = deviceListCsv(list).split('\r\n');
    expect(lines[0]).toBe('HEADER,RCGWIP,ROLLCALL,IPADDR1,IPMASK1,IPGW1,IPADDR2,IPMASK2,IPGW2,MODE,UNITNAME,PROXYADD,INFORMATION,SLOT');
    expect(lines[1]).toBe('CMD,N/A,N/A,4101,4105,4103,4201,4205,4203,100,N/A,N/A,N/A,N/A');
    expect(lines).toContain('UCP,10.20.83.10,1211:10:05,10.200.82.12,255.255.252.0,10.200.80.254,10.200.83.12,N/A,N/A,N/A,F1 IQUCP25_03,A113,N/A,5');
    expect(lines).toContain('GATE,10.20.83.10,1211:10:00,10.20.83.10,N/A,N/A,N/A,N/A,N/A,N/A,Video 01,1211,N/A,N/A');
    expect(lines).toContain('PROXY,N/A,N/A,N/A,N/A,N/A,N/A,N/A,N/A,N/A,Video Frames,1200,N/A,N/A');
    for (const l of lines.filter(Boolean)) expect(l.split(',')).toHaveLength(14);
  });

  it('filters by group, segment and words, keeping only the folders above', () => {
    const list = buildDeviceList(doc, units, { ...DEFAULT_LIST_OPTIONS, frames: { '1': '1211' } });
    const ucp = filterDeviceList(list, { ...NO_FILTER, groups: ['ucp'] });
    expect(ucp.devices.length).toBe(76);
    expect(ucp.devices.every((d) => d.type === 'UCP')).toBe(true);
    expect(ucp.folders.map((f) => f.name)).toContain('UCP25');
    expect(ucp.folders.map((f) => f.name)).not.toContain('Video Frames');

    expect(segmentChoices(list, ['ucp']).map((c) => c.segment)).toEqual(['F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F9', 'F10', 'F11']);
    const f1to3 = filterDeviceList(list, { ...NO_FILTER, groups: ['ucp'], segments: ['F1', 'F2', 'F3'] });
    expect(new Set(f1to3.devices.map((d) => d.segment))).toEqual(new Set(['F1', 'F2', 'F3']));
    expect(f1to3.devices.find((d) => d.net === 'A113')?.rollcall).toBe('1211:10:05');

    // Segments the chosen groups don't offer are ignored rather than emptying the list.
    expect(filterDeviceList(list, { ...NO_FILTER, groups: ['frames'], segments: ['F1'] }).devices.length).toBe(16);
    expect(segmentChoices(list, ['routers']).map((c) => c.segment)).toEqual(['IP router', 'Pyxis', 'Vega']);
    expect(segmentChoices(list, ['kahuna']).map((c) => c.segment)).toEqual(['Input fins', 'Kahuna 1', 'Kahuna 2', 'Output fins']);

    expect(filterDeviceList(list, { ...NO_FILTER, text: 'f11 _03' }).devices.map((d) => d.name)).toEqual(['F11 IQUCP25_03']);
  });

  it('names and describes selections', () => {
    expect(compactSegments(['F3', 'F1', 'F2', 'F5', 'MV2', 'MV3'])).toBe('F1-F3, F5, MV2, MV3');
    const f = { groups: ['ucp'], segments: ['F1', 'F2', 'F3'], text: '' };
    expect(describeFilter(f, 24)).toBe('24 UCP cards in F1-F3');
    expect(filterFileName('show', f)).toBe('show_UCP_cards_F1-F3');
    expect(filterFileName('show', { groups: [], segments: ['F1', 'F3'], text: '' })).toBe('show_F1+F3');
  });

  it('works out masks and gateways on /31 and /30 branches, and uses the typed ones on flat', () => {
    const opts = { ...DEFAULT_LIST_OPTIONS, frames: { '1': '1211' }, maskA: '255.255.252.0', gwA: '10.200.80.254', maskB: '255.255.252.0', gwB: '10.200.81.254' };
    // A113 is 10.200.82.12 / 10.200.83.12.
    const flat = buildDeviceList(doc, units, opts).devices.find((d) => d.net === 'A113')!;
    expect(flat).toMatchObject({ scheme: 'flat', mask1: '255.255.252.0', gw1: '10.200.80.254', mask2: '255.255.252.0', gw2: '10.200.81.254' });

    const s30 = buildDeviceList(doc, units, opts, { A100: '/30' }).devices.find((d) => d.net === 'A113')!;
    expect(s30).toMatchObject({ scheme: '/30', mask1: '255.255.255.252', gw1: '10.200.82.13', mask2: '255.255.255.252', gw2: '10.200.83.13' });
    // .12 is the network address of its /30, so it's flagged.
    expect(s30.note).toMatch(/network address/);

    const s31 = buildDeviceList(doc, units, opts, { A100: '/31' }).devices.find((d) => d.net === 'A114')!; // 10.200.82.13
    expect(s31).toMatchObject({ scheme: '/31', mask1: '255.255.255.254', gw1: '10.200.82.12' });
    expect(s31.note).toBeUndefined();

    // Only media ports: a frame on a /31 branch gets nothing.
    const gate = buildDeviceList(doc, units, opts, { '1200': '/31' }).devices.find((d) => d.net === '1211')!;
    expect(gate).toMatchObject({ scheme: 'flat', mask1: '', gw1: '' });
    // MV ports and Kahuna IP fins are media ports too.
    const mv = buildDeviceList(doc, units, opts, { A400: '/31' }).devices.find((d) => d.net === 'A411')!; // 10.200.80.11
    expect(mv).toMatchObject({ scheme: '/31', mask1: '255.255.255.254', gw1: '10.200.80.10' });
  });

  it('keeps cells readable by the .bat loop', () => {
    expect(csvCell('A, B="c"')).toBe('A B c');
    expect(csvCell('')).toBe('N/A');
    expect(csvCell(null)).toBe('N/A');
  });
});

describe('recipes', () => {
  const recipe: Recipe = {
    id: 'r1',
    name: 'Headers & more',
    types: ['UCP'],
    delay: 20,
    ask: { question: 'Extended headers?', options: [{ label: 'On', value: '2' }, { label: 'Off', value: '1' }] },
    steps: [
      { cmd: 49700, value: '0', repeat: 1, stride: 1 },
      { cmd: 50007, value: '{ask}', repeat: 4, stride: 300 },
      { cmd: 4055, value: '{name}', repeat: 1, stride: 1 },
      { cmd: 17140, value: 'Information One', repeat: 1, stride: 1 },
    ],
  };

  it('encodes values', () => {
    expect(encodeValue('2')).toEqual({ text: '2' });
    expect(encodeValue('-1')).toEqual({ text: '-1' });
    expect(encodeValue('{name}')).toEqual({ text: '"%%k"' });
    expect(encodeValue('{ask}')).toEqual({ text: '%ask%' });
    expect(encodeValue('Information One')).toEqual({ text: '"Information One"' });
    expect(encodeValue('x'.repeat(20))).toHaveProperty('error');
    expect(encodeValue('50%')).toHaveProperty('error');
  });

  it('expands repeated steps', () => {
    expect(expandSteps(recipe.steps).map((c) => c.cmd)).toEqual([49700, 50007, 50307, 50607, 50907, 4055, 17140]);
  });

  it('checks recipes', () => {
    expect(recipeErrors(recipe)).toEqual([]);
    expect(recipeErrors(newRecipe('x'))).toEqual(expect.arrayContaining([expect.stringMatching(/command numbers/), expect.stringMatching(/empty/)]));
    expect(recipeErrors({ ...recipe, ask: null })).toContain('Step 2 uses {ask}: add the choices to ask for');
    expect(recipeErrors({ ...recipe, steps: [{ cmd: 65535, value: '1', repeat: 2, stride: 1 }] })[0]).toMatch(/1–65535/);
  });

  it('writes a .bat that loops over the device list like the hand-made ones', () => {
    const bat = recipeToBat(recipe, { csvName: 'Show.csv' });
    expect(bat).toContain('\r\n');
    expect(bat).toContain('title Headers more');
    expect(bat).toContain('set "csvName=Show"');
    expect(bat).toContain('set "rtArgs=-w 20 PRETTY REPORTSUCCESS REPORTFAILURE"');
    expect(bat).toContain('for /F "usebackq tokens=1-14 delims=," %%a in ("%csvPath%\\%csvName%.csv") do (');
    expect(bat).toContain('\tif /I "%%a"=="UCP" set "hit=1"');
    expect(bat).toContain('\t\trolltrak.exe %rtArgs% 49700@%%c=0');
    expect(bat).toContain('\t\trolltrak.exe %rtArgs% 50907@%%c=%ask%');
    expect(bat).toContain('\t\trolltrak.exe %rtArgs% 4055@%%c="%%k"');
    expect(bat).toContain('\t\trolltrak.exe %rtArgs% 17140@%%c="Information One"');
    expect(bat).toContain('echo 1. On');
    expect(bat).toContain('if "%pick%"=="2" set ask=1');
  });

  it('adds the proxy address only when given', () => {
    const bat = recipeToBat(recipe, { csvName: 'Show', proxyIp: '192.0.2.10', port: '2050' });
    expect(bat).toContain('set "rtArgs=-a 192.0.2.10 -p 2050 -w 20 PRETTY REPORTSUCCESS REPORTFAILURE"');
  });

  it('leaves out the menu when no step asks', () => {
    const bat = recipeToBat({ ...recipe, steps: [{ cmd: 4052, value: '2', repeat: 1, stride: 1 }] }, { csvName: 'Show' });
    expect(bat).not.toContain(':ASK');
  });

  it('merges evenly spaced commands with the same value', () => {
    const cmds = [0, 1, 2, 3].map((i) => ({ cmd: 39008 + i, value: '0' })).concat([{ cmd: 35636, value: '1' }]);
    expect(compressSteps(cmds)).toEqual([
      { cmd: 39008, value: '0', repeat: 4, stride: 1 },
      { cmd: 35636, value: '1', repeat: 1, stride: 1 },
    ]);
  });

  it('imports a hand-made .bat, menu included', () => {
    const bat = [
      ':START',
      '@echo off',
      'set window=Venue - Header Toggle',
      'title %window%',
      'echo 1. Headers On',
      'echo 2. Headers Off',
      'set /p choice=Choose a number and press enter:',
      'if %choice%==1 set setting=2',
      'if %choice%==2 set setting=1',
      'for /F "tokens=1-16 delims=,=" %%a in (%csvPath%\\%csvAction%.csv) do (',
      '\tif /I %%a==UCP (',
      '\t\trolltrak.exe -w 20 PRETTY REPORTSUCCESS REPORTFAILURE 49700@%%c=0',
      ...[0, 1, 2, 3].map((i) => `\t\trolltrak.exe -w 20 PRETTY REPORTSUCCESS REPORTFAILURE ${50007 + i * 300}@%%c=%setting%`),
      '\t\trolltrak.exe -w 20 PRETTY REPORTSUCCESS REPORTFAILURE 17140@%%c="Info"',
      '\t)',
      ')',
    ].join('\r\n');
    const r = parseBat(bat, 'imp')!;
    expect(r).toMatchObject({ id: 'imp', name: 'Venue - Header Toggle', types: ['UCP'], delay: 20 });
    expect(r.steps).toEqual([
      { cmd: 49700, value: '0', repeat: 1, stride: 1 },
      { cmd: 50007, value: '{ask}', repeat: 4, stride: 300 },
      { cmd: 17140, value: 'Info', repeat: 1, stride: 1 },
    ]);
    expect(r.ask?.options).toEqual([
      { label: 'Headers On', value: '2' },
      { label: 'Headers Off', value: '1' },
    ]);
    expect(recipeErrors(r)).toEqual([]);
    expect(parseBat('@echo off\r\necho hi', 'x')).toBeNull();
  });
});
