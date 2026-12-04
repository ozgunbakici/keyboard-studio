import {describe, expect, it} from 'vitest';
import type {StoredBackup} from '@/storage/db';
import type {BackupFile} from './backup';
import {
  activeProfile,
  findProfile,
  freshCreatedAt,
  matchesCurrent,
  normalizeProfileName,
  profileNameError,
  profilesFor,
  replacedProfiles,
  sameProfileName,
} from './profiles';

const VPID = 0x4b4b0475;

const file = (patch: Partial<BackupFile> = {}): BackupFile => ({
  format: 'klavye-studio-backup',
  version: 1,
  createdAt: '2026-12-01T10:00:00.000Z',
  keyboard: {name: 'Demo', vendorId: 0x4b4b, productId: 0x0475, vendorProductId: VPID},
  protocol: 12,
  matrix: {rows: 1, cols: 3},
  layers: [
    ['KC_A', 'KC_B', 'KC_C'],
    ['KC_TRNS', 'KC_TRNS', 'MO(2)'],
  ],
  rawLayers: [
    [4, 5, 6],
    [1, 1, 0x5222],
  ],
  encoders: [[['KC_VOLD', 'KC_VOLU']], [['KC_TRNS', 'KC_TRNS']]],
  layoutOptions: 0,
  macros: {count: 2, bufferSize: 64, bytes: [104, 105, 0, 0], expressions: ['hi', '']},
  menuValues: {brightness: {command: [3, 1, 1], value: [120]}},
  ...patch,
});

let nextId = 1;
const record = (label: string, patch: Partial<StoredBackup> = {}): StoredBackup => ({
  id: nextId++,
  vendorProductId: VPID,
  deviceName: 'Demo',
  label,
  createdAt: 1000 + nextId,
  automatic: false,
  profile: true,
  data: file(),
  ...patch,
});

describe('profile names', () => {
  it('trims and validates names', () => {
    expect(normalizeProfileName('  Oyun   modu ')).toBe('Oyun modu');
    expect(profileNameError('   ')).toMatch(/ad ver/);
    expect(profileNameError('x'.repeat(41))).toMatch(/40/);
    expect(profileNameError(` ${'x'.repeat(40)} `)).toBeNull();
    expect(profileNameError('Python')).toBeNull();
  });

  it('compares names without case, the Turkish way', () => {
    expect(sameProfileName('İş', 'iş')).toBe(true);
    expect(sameProfileName('IŞIK', 'ışık')).toBe(true);
    expect(sameProfileName('Isik', 'ışık')).toBe(false);
    expect(sameProfileName(' Python ', 'python')).toBe(true);
  });
});

describe('profile lists', () => {
  const backups = [
    record('Java'),
    record('Çizim'),
    record('python'),
    record('Oyun', {vendorProductId: 1}),
    record('Elle alınan yedek', {profile: undefined}),
    record('Otomatik', {profile: undefined, automatic: true}),
  ];

  it('lists only the keyboard’s profiles, by name', () => {
    expect(profilesFor(backups, VPID).map((b) => b.label)).toEqual(['Çizim', 'Java', 'python']);
    expect(profilesFor(backups, 1).map((b) => b.label)).toEqual(['Oyun']);
    expect(profilesFor(backups, undefined)).toEqual([]);
  });

  it('finds the profiles a save of the same name replaces', () => {
    expect(findProfile(backups, VPID, 'PYTHON')?.label).toBe('python');
    expect(findProfile(backups, VPID, 'Oyun')).toBeUndefined();
    expect(replacedProfiles(backups, VPID, ' Python').map((b) => b.label)).toEqual(['python']);
    const python = findProfile(backups, VPID, 'python')!;
    expect(replacedProfiles(backups, VPID, 'Python', python.id)).toEqual([]);
    // A plain backup of the same name is never replaced.
    expect(replacedProfiles(backups, VPID, 'Elle alınan yedek')).toEqual([]);
  });

  it('picks a creation time no other backup of the keyboard has, after the replaced one', () => {
    const rows = [
      {vendorProductId: VPID, createdAt: 500},
      {vendorProductId: VPID, createdAt: 501},
      {vendorProductId: 1, createdAt: 600},
    ];
    expect(freshCreatedAt(rows, VPID, 500)).toBe(502);
    expect(freshCreatedAt(rows, VPID, 600)).toBe(600);
    expect(freshCreatedAt(rows, VPID, 400, 700)).toBe(701);
  });
});

describe('matching the keyboard', () => {
  it('matches the same state, whatever the dates and names', () => {
    expect(matchesCurrent(file(), file({createdAt: '2027-01-01T00:00:00.000Z', keyboard: {...file().keyboard, name: 'Başka ad'}}))).toBe(true);
  });

  it('notices a changed key, encoder, layout option, macro or lighting value', () => {
    const base = file();
    expect(matchesCurrent(base, file({layers: [['KC_A', 'KC_X', 'KC_C'], base.layers[1]]}))).toBe(false);
    expect(matchesCurrent(base, file({encoders: [[['KC_VOLD', 'KC_MUTE']], [['KC_TRNS', 'KC_TRNS']]]}))).toBe(false);
    expect(matchesCurrent(base, file({layoutOptions: 1}))).toBe(false);
    expect(matchesCurrent(base, file({macros: {...base.macros!, expressions: ['hey', '']}}))).toBe(false);
    expect(matchesCurrent(base, file({menuValues: {brightness: {command: [3, 1, 1], value: [60]}}}))).toBe(false);
  });

  it('compares only what a restore writes', () => {
    const base = file();
    // Raw values and padding of the macro buffer are not compared.
    expect(matchesCurrent(base, file({rawLayers: [[9, 9, 9], [9, 9, 9]], macros: {...base.macros!, bytes: [104, 105, 0, 7]}}))).toBe(true);
    // A keyboard layer the profile doesn't have is left alone by a restore.
    expect(matchesCurrent(file({layers: [base.layers[0]]}), base)).toBe(true);
    // Lighting values the keyboard doesn't have are skipped; so is a profile without lighting.
    expect(matchesCurrent(file({menuValues: {other: {command: [3, 2, 1], value: [1]}}}), base)).toBe(true);
    expect(matchesCurrent(file({menuValues: undefined, layoutOptions: undefined}), file({layoutOptions: 3}))).toBe(true);
    // Missing macros count as empty ones.
    expect(matchesCurrent(file({macros: {...base.macros!, expressions: ['hi']}}), base)).toBe(true);
    expect(matchesCurrent(file({macros: {...base.macros!, expressions: ['hi']}}), file({macros: {...base.macros!, expressions: ['hi', 'x']}}))).toBe(
      false,
    );
  });

  it('never matches another keyboard', () => {
    expect(matchesCurrent(file({keyboard: {...file().keyboard, vendorProductId: 1}}), file())).toBe(false);
  });
});

describe('the active profile', () => {
  const changed = file({layers: [['KC_Q', 'KC_B', 'KC_C'], file().layers[1]]});
  const python = record('Python');
  const java = record('Java', {data: changed});
  const twin = record('İkiz');

  it('is a matching profile, the last used one first', () => {
    expect(activeProfile([java, python], file(), undefined)).toEqual({profile: python, changed: false});
    expect(activeProfile([twin, python], file(), 'python')).toEqual({profile: python, changed: false});
    expect(activeProfile([java, python], changed, 'Python')).toEqual({profile: java, changed: false});
  });

  it('is the last used one, marked changed, when nothing matches', () => {
    const other = file({layoutOptions: 5});
    expect(activeProfile([java, python], other, 'Python')).toEqual({profile: python, changed: true});
    expect(activeProfile([java, python], other, undefined)).toBeNull();
    expect(activeProfile([java, python], other, 'Silinmiş')).toBeNull();
    expect(activeProfile([java, python], null, 'Python')).toBeNull();
  });
});
