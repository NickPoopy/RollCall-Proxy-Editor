import { describe, expect, it } from 'vitest';
import { chosenCommands, describeChosen, describeValue, expandSteps, nameSteps, recipeErrors, recipeToBat, stepFromSetting, type Recipe } from './batch';
import { compactLabels, findCommand, matchShortlist, menuFileId, menuLabel, offeredSettings, parseMenu, readShortlist, searchSettings, settingsCsv, tidyMenu } from './menus';

/** A small menu in the Control Panel's .mnu layout (made up, same shape as the real ones). */
const MNU = [
  'Version=1',
  '#Partial,Index,Command,Style,Min,Max,Step,Scale,Format,Cacheable,Hidden,Disabled,Wraps,Name',
  '0,0,0,16,0,0,178,1,,1,0,0,0,Menu',
  '0,1,100,176,0,0,1,1,,1,0,0,0,Setup',
  '0,2,200,176,0,0,1,1,,1,0,0,0,Spigots',
  '0,3,300,176,0,0,1,1,,1,0,0,0,Rate Adaption',
  // Setup: a choice, a button, text, a number and a hidden row.
  '100,100,0,176,0,0,1,1,,1,1,0,0,RETURN',
  '100,101,0,16,0,0,2,1,#SEL:,1,0,0,0,Mode',
  '100,102,4052,48,0,0,1,1,,1,0,0,0,OFF',
  '100,103,4052,48,2,0,1,1,,1,0,0,0,ON',
  '100,104,4051,48,1,0,1,1,,1,0,0,0,Take',
  '100,105,4055,128,0,0,3,1,,1,0,0,0,Label',
  '100,106,59971,80,96,127,1,1,%d,1,0,0,0,Payload',
  '100,107,9999,128,0,0,3,1,,1,1,0,0,Secret',
  '100,108,4060,32,0,0,1,1,,1,0,0,0,Status',
  // Spigots: three pages with the same settings.
  '200,201,210,176,0,0,1,1,,1,0,0,0,Spigot 0 Control',
  '200,202,220,176,0,0,1,1,,1,0,0,0,Spigot 1 Control',
  '200,203,230,176,0,0,1,1,,1,0,0,0,Spigot 2 Control',
  ...[0, 1, 2].flatMap((n) => [
    `${210 + n * 10},1,0,16,0,0,3,1,#SEL:,1,0,0,0,Ext Headers`,
    `${210 + n * 10},2,${50007 + n * 300},48,1,0,1,1,,1,0,0,0,Off`,
    `${210 + n * 10},3,${50007 + n * 300},48,2,0,1,1,,1,0,0,0,On`,
    `${210 + n * 10},4,${19100 + n},48,0,0,1,1,,1,0,0,0,Single`,
  ]),
  // Rate adaption: the same checkbox four times on one page.
  ...[0, 1, 2, 3].map((n) => `300,${301 + n},${11600 + n},64,1,2,1,1,,1,0,0,0,Enable`),
].join('\r\n');

const menu = parseMenu(MNU, { type: 878, cmdset: 134 });
const byName = (name: string) => menu.settings.find((s) => s.name === name)!;

/** Generator pages as on the card: "TPG 0-1" holds SDI 0 and SDI 1, "TPG 2" holds SDI 2 alone. */
const TPG = parseMenu(
  [
    'Version=1',
    '#Partial,Index,Command,Style,Min,Max,Step,Scale,Format,Cacheable,Hidden,Disabled,Wraps,Name',
    '0,0,0,16,0,0,3,1,,1,0,0,0,Menu',
    '0,1,400,176,0,0,1,1,,1,0,0,0,TPG 0-1',
    '0,2,500,176,0,0,1,1,,1,0,0,0,TPG 2',
    ...[
      [400, 0],
      [400, 1],
      [500, 2],
    ].flatMap(([page, n], i) => [
      `${page},${10 + i * 5},0,16,0,0,4,1,,1,0,0,0,SDI ${n}`,
      `${page},${11 + i * 5},0,16,0,0,3,1,#SEL:,1,0,0,0,TPG`,
      `${page},${12 + i * 5},${13204 + n * 10},48,0,0,1,1,,1,0,0,0,None`,
      `${page},${13 + i * 5},${13204 + n * 10},48,7,0,1,1,,1,0,0,0,1080/50p`,
    ]),
  ].join('\r\n'),
  { type: 878, cmdset: 134 },
);

describe('clearer names', () => {
  const cfg = (type: number) =>
    parseMenu(['Version=1', '#h', '0,0,0,16,0,0,2,1,,1,0,0,0,Menu', '0,1,200,176,0,0,1,1,,1,0,0,0,Config', '200,1,0,16,0,0,3,1,#SEL:,1,0,0,0,Source', '200,2,4501,48,0,0,1,1,,1,0,0,0,Network', '200,3,4501,48,7,0,1,1,,1,0,0,0,Freerun'].join('\r\n'), { type, cmdset: 134 }).settings[0];
  it('calls the UCP reference source Ref Source, on UCP-type cards only', () => {
    expect(`${cfg(878).page} › ${cfg(878).name}`).toBe('Config › Ref Source');
    expect(cfg(882).name).toBe('Ref Source');
    expect(cfg(429).name).toBe('Source');
  });
});

describe('UCP menu layout', () => {
  const hdr = ['Version=1', '#h', '0,0,0,16,0,0,3,1,,1,0,0,0,Menu'];
  const port = (page: number, n: number, ip: number, mode: string, modeCmd: number) => [
    `${page},${ip},0,16,0,0,9,1,,1,0,0,0,Ethernet${n}`,
    `${page},${ip + 1},0,16,0,0,2,1,,1,0,0,0,IP Address`,
    `${page},${ip + 2},${ip},128,0,0,3,1,,1,0,0,0,New`,
    `${page},${ip + 3},0,16,0,0,2,1,,1,0,0,0,Gateway`,
    `${page},${ip + 4},${ip + 2},128,0,0,3,1,,1,0,0,0,New`,
    `${page},${ip + 5},0,16,0,0,3,1,#SEL:,1,0,0,0,${mode}`,
    `${page},${ip + 6},${modeCmd},48,0,0,1,1,,1,0,0,0,DHCP`,
    `${page},${ip + 7},${modeCmd},48,1,0,1,1,,1,0,0,0,Static`,
  ];
  const eth = parseMenu(
    [...hdr, '0,1,1800,176,0,0,1,1,,1,0,0,0,Ethernet', ...port(1800, 1, 4001, 'New Mode', 4008), ...port(1800, 4, 29801, 'New Mode', 29808), ...port(1800, 2, 4101, 'Source', 4108), ...port(1800, 3, 4201, 'Source', 4208)].join('\r\n'),
    { type: 878, cmdset: 134 },
  );
  const find = (name: string) => eth.settings.find((x) => x.name === name)!;
  it('splits Ethernet "New" fields by heading, with a chip per port', () => {
    expect(find('IP Address')).toMatchObject({ page: 'Ethernet', dims: ['Port'] });
    expect(find('IP Address').instances.map((i) => `${i.label}=${i.cmd}`)).toEqual(['Ethernet 1 (Media A)=4101', 'Ethernet 2 (Media B)=4201', 'Gb=4001', 'Port 4=29801']);
    expect(find('Gateway').instances.map((i) => i.cmd)).toEqual([4103, 4203, 4003, 29803]);
  });
  it('fills Media A and B addresses from the device list, skipping empty cells', () => {
    const ip = find('IP Address');
    expect(ip.instances.map((i) => i.label)).toEqual(['Ethernet 1 (Media A)', 'Ethernet 2 (Media B)', 'Gb', 'Port 4']);
    const st = stepFromSetting('878_134', ip, ['Ethernet 1 (Media A)', 'Ethernet 2 (Media B)']);
    const r: Recipe = { id: 'ip', name: 'Media IPs', types: ['UCP'], delay: 20, ask: null, steps: [{ cmd: 0, value: '{list}', repeat: 1, stride: 1, setting: st }] };
    expect(recipeErrors(r)).toEqual([]);
    const bat = recipeToBat(r, { csvName: 'x' });
    expect(bat).toContain('if /I not "%%d"=="N/A" rolltrak.exe %rtArgs% 4101@%%c="%%d"');
    expect(bat).toContain('if /I not "%%g"=="N/A" rolltrak.exe %rtArgs% 4201@%%c="%%g"');
    // The control port has no column in the device list.
    expect(recipeErrors({ ...r, steps: [{ ...r.steps[0], setting: { ...st, chosen: ['Gb'] } }] })[0]).toMatch(/only .*Media A.* come from the device list/);
  });
  it('joins the two DHCP/Static choices (ports 1 and 4, ports 2 and 3) into one IP Mode', () => {
    expect(eth.settings.filter((x) => /Mode|Source/.test(x.name)).map((x) => x.name)).toEqual(['IP Mode (DHCP/Static)']);
    expect(find('IP Mode (DHCP/Static)').instances.map((i) => `${i.label}=${i.cmd}`)).toEqual(['Ethernet 1 (Media A)=4108', 'Ethernet 2 (Media B)=4208', 'Gb=4008', 'Port 4=29808']);
  });
  it('numbers pages that share a title like their siblings', () => {
    const sec = parseMenu(
      [
        ...hdr,
        '0,1,3400,176,0,0,1,1,,1,0,0,0,SpigotX',
        '3400,1,100,176,0,0,1,1,,1,0,0,0,Spigot 9 Secondary 0',
        '3400,2,200,176,0,0,1,1,,1,0,0,0,Spigot 9 Secondary 5',
        '3400,3,300,176,0,0,1,1,,1,0,0,0,Spigot 10 Secondary',
        '3400,4,400,176,0,0,1,1,,1,0,0,0,Spigot 10 Secondary',
        '100,1,50065,128,0,0,3,1,,1,0,0,0,IP',
        '200,1,54825,128,0,0,3,1,,1,0,0,0,IP',
        '300,1,53065,128,0,0,3,1,,1,0,0,0,IP',
        '400,1,53105,128,0,0,3,1,,1,0,0,0,IP',
      ].join('\r\n'),
      { type: 878, cmdset: 134 },
    ).settings[0];
    expect(sec.dims).toEqual(['Spigot', 'Secondary']);
    expect(sec.instances.map((i) => `${i.label}=${i.cmd}`)).toEqual(['9/0=50065', '9/5=54825', '10/0=53065', '10/5=53105']);
  });
});

describe('numbered sections', () => {
  it('shows the generators as one setting with a chip per SDI, each its own command', () => {
    const gen = TPG.settings.find((s) => s.name === 'Enable TPG')!;
    expect(gen.page).toBe('TPG senders');
    expect(gen.options?.map((o) => o.label)).toEqual(['Off', '1080/50p']);
    // SDI 0-2 on the card, spigots 1-3 on screen.
    expect(gen.dims).toEqual(['Spigot']);
    expect(gen.instances.map((i) => `${i.label}=${i.cmd}`)).toEqual(['1=13204', '2=13214', '3=13224']);
    const st = stepFromSetting(TPG.id, gen, ['1', '3']);
    expect(chosenCommands(st)).toEqual([13204, 13224]);
  });
  it('captions each ticked output with the device name and its number', () => {
    const cap = parseMenu(
      ['Version=1', '#h', '0,0,0,16,0,0,3,1,,1,0,0,0,Menu', '0,1,400,176,0,0,1,1,,1,0,0,0,TPG 0-1', '400,10,0,16,0,0,2,1,,1,0,0,0,SDI 0', '400,11,13200,128,0,0,3,1,,1,0,0,0,Caption', '400,12,0,16,0,0,2,1,,1,0,0,0,SDI 1', '400,13,13210,128,0,0,3,1,,1,0,0,0,Caption'].join('\r\n'),
      { type: 878, cmdset: 134 },
    ).settings[0];
    expect(`${cap.page} › ${cap.name}`).toBe('TPG senders › Caption');
    const st = stepFromSetting('878_134', cap, ['1', '2']);
    expect(expandSteps([{ cmd: 13200, value: '{name} {n}', repeat: 1, stride: 1, setting: st }])).toEqual([
      { cmd: 13200, value: '{name} 1' },
      { cmd: 13210, value: '{name} 2' },
    ]);
    const r: Recipe = { id: 'c', name: 'Captions', types: ['UCP'], delay: 20, ask: null, steps: [{ cmd: 13200, value: '{name} {n}', repeat: 1, stride: 1, setting: st }] };
    expect(recipeErrors(r)).toEqual([]);
    expect(recipeToBat(r, { csvName: 'x' })).toContain('13210@%%c="%%k 2"');
  });
});

describe('card menus', () => {
  it('reads the type and command set from the file name', () => {
    expect(menuFileId('878_134_2.mnu')).toEqual({ type: 878, cmdset: 134 });
    expect(menuFileId('C:\\x\\949_135_2.MNU')).toEqual({ type: 949, cmdset: 135 });
    expect(menuFileId('notes.txt')).toBeNull();
    expect(menu).toMatchObject({ id: '878_134', name: 'IQUCP25 SDI', version: '17.3a.134', group: 'ucp' });
    expect(menuLabel(menu)).toBe('IQUCP25 SDI (17.3a.134)');
    const unknown = parseMenu(MNU, { type: 990, cmdset: 134 });
    expect(menuLabel(unknown)).toBe('Type 990 (134)');
    expect(unknown.group).toBeUndefined();
    // Menus imported before versions were shown get tidied; names set by hand are kept.
    expect(tidyMenu({ ...menu, name: 'IQUCP25_SDI (134)', version: undefined })).toMatchObject({ name: 'IQUCP25 SDI', version: '17.3a.134' });
    expect(tidyMenu({ ...unknown, name: 'Type 990 (134)' }).name).toBe('Type 990');
    expect(tidyMenu({ ...unknown, name: 'My card' }).name).toBe('My card');
    // MV rear ports share the IQUCP25 SDI menu; a placeholder name picks up theirs.
    const rear = tidyMenu({ ...parseMenu(MNU, { type: 882, cmdset: 134 }), name: 'Type 882', group: undefined });
    expect(rear).toMatchObject({ name: 'MV-820 IP rear', version: '17.3a.134', group: 'mvports' });
    expect(tidyMenu({ ...rear, name: 'MV rear 882' }).name).toBe('MV-820 IP rear');
  });

  it('turns rows into named settings', () => {
    expect(byName('Mode')).toMatchObject({ page: 'Setup', kind: 'choice', options: [{ label: 'OFF', value: 0 }, { label: 'ON', value: 2 }], instances: [{ cmd: 4052, label: '' }] });
    expect(byName('Take')).toMatchObject({ kind: 'action', options: [{ label: 'Take', value: 1 }] });
    expect(byName('Label')).toMatchObject({ kind: 'text' });
    expect(byName('Payload')).toMatchObject({ kind: 'number', min: 96, max: 127 });
    // Hidden rows and read-only displays are left out.
    expect(menu.settings.find((s) => s.name === 'Secret')).toBeUndefined();
    expect(menu.settings.find((s) => s.name === 'Status')).toBeUndefined();
  });

  it('makes one setting of repeated pages, whatever the gap between commands', () => {
    const ext = byName('Ext Headers');
    expect(ext).toMatchObject({ page: 'Spigots › Spigot n Control', dims: ['Spigot'] });
    expect(ext.instances.map((i) => [i.label, i.cmd])).toEqual([
      ['0', 50007],
      ['1', 50307],
      ['2', 50607],
    ]);
    // A choice without a heading is named after its option.
    expect(byName('Single').instances.map((i) => i.cmd)).toEqual([19100, 19101, 19102]);
  });

  it('numbers a setting that repeats on one page', () => {
    const en = byName('Enable');
    expect(en).toMatchObject({ kind: 'onoff', page: 'Rate Adaption', dims: ['#'] });
    expect(en.instances.map((i) => [i.label, i.cmd])).toEqual([
      ['1', 11600],
      ['2', 11601],
      ['3', 11602],
      ['4', 11603],
    ]);
    expect(en.options).toEqual([{ label: 'Off', value: 0 }, { label: 'On', value: 1 }]);
  });

  it('finds settings by words and by command number', () => {
    expect(searchSettings(menu, 'ext head')[0].name).toBe('Ext Headers');
    expect(searchSettings(menu, '50307')[0].name).toBe('Ext Headers');
    expect(findCommand(menu, 50607)).toMatchObject({ setting: { name: 'Ext Headers' }, instance: { label: '2' } });
    expect(compactLabels(['3', '0', '1', '2', '7'])).toBe('0–3, 7');
  });
});

describe('script steps from card menus', () => {
  const ext = byName('Ext Headers');
  const recipe = (steps: Recipe['steps'], ask: Recipe['ask'] = null): Recipe => ({ id: 'r', name: 'Test', types: ['UCP'], delay: 20, ask, steps, menu: menu.id });

  it('sends each chosen instance its own command', () => {
    const st = stepFromSetting(menu.id, ext, ['0', '2']);
    expect(chosenCommands(st)).toEqual([50007, 50607]);
    expect(describeChosen(st)).toBe('Spigot 0, 2');
    expect(describeChosen(stepFromSetting(menu.id, ext))).toBe('all 3');
    const steps = [{ cmd: 0, value: '1', repeat: 1, stride: 1, setting: st }];
    expect(describeValue(steps[0])).toBe('Off');
    expect(expandSteps(steps)).toEqual([
      { cmd: 50007, value: '1' },
      { cmd: 50607, value: '1' },
    ]);
    expect(recipeErrors(recipe(steps))).toEqual([]);
    expect(recipeToBat(recipe(steps), { csvName: 'x' })).toContain('rolltrak.exe %rtArgs% 50607@%%c=1');
  });

  it('checks values against the setting', () => {
    const st = stepFromSetting(menu.id, ext);
    expect(recipeErrors(recipe([{ cmd: 0, value: '7', repeat: 1, stride: 1, setting: st }]))[0]).toMatch(/choose a value/);
    expect(recipeErrors(recipe([{ cmd: 0, value: '1', repeat: 1, stride: 1, setting: { ...st, chosen: [] } }]))[0]).toMatch(/choose at least one/);
    const pay = stepFromSetting(menu.id, byName('Payload'));
    expect(recipeErrors(recipe([{ cmd: 0, value: '90', repeat: 1, stride: 1, setting: pay }]))[0]).toMatch(/96–127/);
    expect(recipeErrors(recipe([{ cmd: 0, value: '{ask}', repeat: 1, stride: 1, setting: pay }]))[0]).toMatch(/only choices/);
    expect(recipeErrors(recipe([{ cmd: 0, value: '{ask}', repeat: 1, stride: 1, setting: st }], { question: 'Headers?', options: [{ label: 'On', value: '2' }] }))).toEqual([]);
  });

  it('names imported command-number steps from the menu', () => {
    const named = nameSteps(
      [
        { cmd: 4052, value: '2', repeat: 1, stride: 1 },
        { cmd: 50007, value: '{ask}', repeat: 3, stride: 300 },
        { cmd: 12345, value: '1', repeat: 1, stride: 1 },
        { cmd: 4051, value: '1', repeat: 1, stride: 1 },
      ],
      menu,
    );
    expect(named.map((s) => (s.setting ? `${s.setting.name} [${describeChosen(s.setting)}] = ${describeValue(s)}` : `#${s.cmd}=${s.value}`))).toEqual([
      'Mode [] = ON',
      'Ext Headers [all 3] = asked when run',
      '#12345=1',
      'Take [] = press',
    ]);
    // Same commands either way.
    expect(expandSteps(named).map((c) => c.cmd)).toEqual([4052, 50007, 50307, 50607, 12345, 4051]);
  });
});

describe('shortlists', () => {
  it('round-trips through the spreadsheet, keeping Y rows and dropping N and deleted ones', () => {
    const csv = settingsCsv({ ...menu, shortlist: null });
    const [head, ...rows] = csv.replace(/^\ufeff/, '').trim().split('\r\n');
    expect(head.startsWith('Keep,Page,Setting')).toBe(true);
    expect(rows.every((r) => r.startsWith('Y,'))).toBe(true);
    const label = rows.find((r) => r.includes(',Label,'))!;
    const mode = rows.find((r) => r.includes(',Mode,'))!;
    const edited = [head, label, 'N' + mode.slice(1)].join('\r\n');
    const keys = readShortlist(edited)!;
    expect(keys).toEqual([byName('Label').key]);
    const short = { ...menu, shortlist: matchShortlist(menu, keys) };
    expect(offeredSettings(short).settings.map((s) => s.name)).toEqual(['Label']);
    expect(offeredSettings(short, true).settings.length).toBe(menu.settings.length);
    expect(settingsCsv(short).split('\r\n').filter((r) => r.startsWith('Y,')).length).toBe(1);
  });
  it('offers the built-in IQUCP25 SDI list until a list is imported or All is chosen', () => {
    // Laid out like the card: SpigotX › Spigot n Control › Ext Headers is on the built-in list, Label isn't.
    const ucp = parseMenu(
      [
        'Version=1',
        '#h',
        '0,0,0,16,0,0,3,1,,1,0,0,0,Menu',
        '0,1,3400,176,0,0,1,1,,1,0,0,0,SpigotX',
        '0,2,100,176,0,0,1,1,,1,0,0,0,Setup',
        '100,101,4055,128,0,0,3,1,,1,0,0,0,Label',
        '3400,3401,3600,176,0,0,1,1,,1,0,0,0,Spigot 0 Control',
        '3600,3601,0,16,0,0,3,1,#SEL:,1,0,0,0,Ext Headers',
        '3600,3602,50007,48,0,0,1,1,,1,0,0,0,Off',
        '3600,3603,50007,48,1,0,1,1,,1,0,0,0,On',
      ].join('\r\n'),
      { type: 878, cmdset: 134 },
    );
    expect(offeredSettings(ucp).settings.map((s) => s.name)).toEqual(['Ext Headers']);
    expect(offeredSettings({ ...ucp, shortlist: null }).settings.length).toBe(2);
    expect(offeredSettings({ ...menu, shortlist: null }).settings.length).toBe(menu.settings.length);
    expect(offeredSettings({ ...menu, type: 999 }).settings.length).toBe(menu.settings.length);
  });
  it('ignores a spreadsheet without a Key column', () => {
    expect(readShortlist('Name,Value\r\nA,1\r\n')).toBeNull();
  });
  it('finds a setting on other firmware when only its options changed', () => {
    const mode = byName('Mode');
    expect(matchShortlist(menu, [mode.key.split('|').slice(0, 2).join('|') + '|Other=9'])).toEqual([mode.key]);
  });
});
