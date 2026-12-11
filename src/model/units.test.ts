import { describe, expect, it } from 'vitest';
import { applyOutline, parseOutline } from './bulk';
import { parse } from './parse';
import { BUILTIN_PREFABS, defaultValues, prefabFromBranch, renderPrefab } from './prefabs';
import { readFileSync } from 'node:fs';
import { copyUnits, detectUnits, dropUnits, swapRemap } from './units';

const EMPTY = '[Combiner Services]\r\n[NetNames]\r\n0000=Test\r\n';

describe('unit numbers', () => {
  it('reads unit=XX cells from outlines (tabs and spaces)', () => {
    const { rows, errors } = parseOutline('MV1\n\tMV Control\t10.0.0.1\t-\tunit=1\n\tIP Control Port 1 10.0.0.2 unit=30');
    expect(errors).toEqual([]);
    expect(rows.map((r) => [r.name, r.unit, r.addrs[0]?.ip])).toEqual([
      ['MV1', undefined, undefined],
      ['MV Control', '01', '10.0.0.1'],
      ['IP Control Port 1', '30', '10.0.0.2'],
    ]);
  });

  it('rejects a bad unit', () => {
    const { errors } = parseOutline('Frame 01\t10.0.0.1\tunit=XYZ');
    expect(errors[0].message).toMatch(/unit must be/);
  });

  it('applyOutline reports the unit of each added net', () => {
    const doc = parse(EMPTY).doc;
    const { rows } = parseOutline('Video 01\t10.0.0.1\tunit=10');
    const { plan } = applyOutline(doc, '0000', rows, { defaultPort: '2050', merge: true });
    expect(plan).toMatchObject([{ addr: '1000', unit: '10' }]);
  });

  it('the Multiviewers prefab gives MV Control its MV number and ports unit 30', () => {
    const p = BUILTIN_PREFABS.find((x) => x.id === 'builtin-multiviewer')!;
    const text = renderPrefab(p, { ...defaultValues(p), count: 2, first: 1, ports: 2 });
    const { rows, errors } = parseOutline(text);
    expect(errors).toEqual([]);
    const { plan } = applyOutline(parse(EMPTY).doc, '0000', rows, { defaultPort: '2050', merge: true });
    expect(plan.map((r) => `${r.name}:${r.unit ?? ''}`)).toEqual([
      'MV1:',
      'MV Control:01',
      'IP Control Port 1:30',
      'IP Control Port 2:30',
      'MV2:',
      'MV Control:02',
      'IP Control Port 1:30',
      'IP Control Port 2:30',
    ]);
  });

  it('MV numbers above 9 become hex units', () => {
    const p = BUILTIN_PREFABS.find((x) => x.id === 'builtin-multiviewer')!;
    const text = renderPrefab(p, { ...defaultValues(p), count: 2, first: 11, ports: 0 });
    const { rows } = parseOutline(text);
    expect(rows.filter((r) => r.name === 'MV Control').map((r) => r.unit)).toEqual(['0B', '0C']);
  });

  it('IQ prefabs: UCP25 media-port cards are unit 30, frame control devices are unit 10', () => {
    const cards = BUILTIN_PREFABS.find((x) => x.id === 'builtin-iq-frames')!;
    const cardRows = parseOutline(renderPrefab(cards, { ...defaultValues(cards), frames: 1, firstCard: 3, lastCard: 4 })).rows;
    expect(cardRows.map((r) => `${r.name}:${r.unit ?? ''}`)).toEqual(['Frame 01:', 'F1 IQUCP25_03:30', 'F1 IQUCP25_04:30']);

    const ctl = BUILTIN_PREFABS.find((x) => x.id === 'builtin-iq-frame-control')!;
    const r = parseOutline(renderPrefab(ctl, { ...defaultValues(ctl), frames: 2, ip: '10.20.83.10' }));
    expect(r.errors).toEqual([]);
    expect(r.rows.map((x) => `${x.name} ${x.addrs[0]?.ip}:${x.unit}`)).toEqual(['Frame 01 10.20.83.10:10', 'Frame 02 10.20.83.11:10']);
  });

  it('router, MV media port and Audio Live prefabs carry the units seen in RollCall', () => {
    const units = (id: string, values: Record<string, string | number | boolean> = {}) => {
      const p = BUILTIN_PREFABS.find((x) => x.id === id)!;
      const { rows, errors } = parseOutline(renderPrefab(p, { ...defaultValues(p), ...values }));
      expect(errors).toEqual([]);
      return rows.filter((r) => r.addrs[0]).map((r) => `${r.name}:${r.unit ?? ''}`);
    };
    expect(units('builtin-ip-router')).toEqual([
      'IPRA A:30',
      'IPRA B:30',
      'IPR Cont. A:08',
      'IPR Cont. B:08',
      'IPRA A Device Proxy:30',
      'IPRA B Device Proxy:30',
    ]);
    expect(units('builtin-sdi-router', { count: 2 })).toEqual(['Vega 1:08', 'Vega 2:08']);
    expect(units('builtin-audio-live', { count: 1 })).toEqual(['Audio Live 1:01']);
    expect(units('builtin-mv-media-ports', { count: 1, ports: 2 })).toEqual(['Port 1:30', 'Port 2:30']);
    // Not seen yet, so left unset.
    expect(units('builtin-control-router', { count: 1 })).toEqual(['Pyxis 1:']);
  });

  it('detects units by name in a real-style config', () => {
    const doc = parse(readFileSync(new URL('../../samples/example-proxy.txt', import.meta.url), 'latin1')).doc;
    const found = Object.fromEntries(detectUnits(doc).map((d) => [d.addr, d.unit]));
    expect(found).toMatchObject({
      '1211': '10', // Video 01 under Video Frames
      '1111': '10', // Audio 01 under Audio Frames
      A113: '30', // F1 IQUCP25_03
      '2111': '01', // MV Control under MV1
      '2171': '07', // MV Control under MV7
      '2112': '30', // IP Control Port 1
      A411: '30', // MV1 media Port 1
      '3111': '30', // IPRA A
      '3121': '08', // IPR Cont. A
      '3131': '30', // IPRA A Device Proxy
      '3211': '08', // Vega 1
      '4111': '01', // Audio Live 1
      '5111': '10', // Kahuna Frame 1
      '6111': '10', // Kudos 01
      A311: '30', // Input Fin 01 (Kahuna IP fin)
    });
    // Not seen in RollCall yet, so left alone.
    for (const a of ['3311', 'A211', '2211', '2212', 'A511']) expect(found[a]).toBeUndefined();
  });

  it('Save as prefab keeps units', () => {
    const doc = parse(EMPTY).doc;
    const { rows } = parseOutline('MV1\n\tMV Control\t10.0.0.1\n\tIP Control Port 1\t10.0.0.2');
    const r = applyOutline(doc, '0000', rows, { defaultPort: '2050', merge: true });
    const p = prefabFromBranch(r.doc, '1000', '2050', 'flat', { '1100': '01', '1200': '30' });
    expect(p.body).toContain('MV Control');
    expect(p.body).toMatch(/MV Control\t[^\n]*\tunit=01/);
    expect(p.body).toMatch(/IP Control Port 1\t[^\n]*\tunit=30/);
  });

  it('follows copies, deletes and swaps', () => {
    const map = { '2111': '01', '2112': '30', '2121': '02' };
    expect(copyUnits(map, '2110', ['2130'])).toMatchObject({ '2131': '01', '2132': '30' });
    expect(dropUnits(map, '2110')).toEqual({ '2121': '02' });
    const f = swapRemap('2110', '2120');
    expect([f('2111'), f('2121'), f('3000')]).toEqual(['2121', '2111', '3000']);
  });
});
