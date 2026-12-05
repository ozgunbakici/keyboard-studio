// QMK settings ("Vial QMK settings") shown in the Vial pane: ids, groups, bit
// positions and ranges. Re-expressed from vial-gui's qmk_settings.json
// (vial-gui, src/main/resources/base/qmk_settings.json, GPL-2.0-or-later) and
// vial-qmk quantum/qmk_settings.c; the Turkish labels are our own. Byte widths
// live in QSID_WIDTHS (protocol.ts).

export type QmkBoolField = {kind: 'bool'; qsid: number; /** Bit in the setting's value; omitted for settings that are a single 0/1 byte. */ bit?: number; label: string; hint?: string};
export type QmkNumberField = {kind: 'number'; qsid: number; label: string; min: number; max: number; unit?: string; hint?: string};
export type QmkField = QmkBoolField | QmkNumberField;

export type QmkGroup = {id: string; label: string; fields: QmkField[]};

const bool = (qsid: number, label: string, bit?: number, hint?: string): QmkBoolField => ({kind: 'bool', qsid, bit, label, hint});
const num = (qsid: number, label: string, min: number, max: number, unit?: string, hint?: string): QmkNumberField => ({kind: 'number', qsid, label, min, max, unit, hint});

export const QMK_GROUPS: QmkGroup[] = [
  {
    id: 'tap-hold',
    label: 'Tap-Hold (dokun / basılı tut)',
    fields: [
      num(7, 'Tapping term', 0, 10000, 'ms', 'Bir tuşun “dokunma” mı “basılı tutma” mı sayılacağını belirleyen süre.'),
      bool(22, 'Permissive hold', undefined, 'Başka bir tuş basılıp bırakılırsa tuş hemen “basılı tutma” sayılır.'),
      bool(23, 'Hold on other key press', undefined, 'Başka bir tuşa basılır basılmaz “basılı tutma” sayılır.'),
      bool(24, 'Retro tapping', undefined, 'Tek başına basılı tutulup bırakılan tuş, süre dolmuş olsa da dokunma sayılır.'),
      bool(26, 'Chordal hold', undefined, 'Aynı elin tuşlarında basılı tutma yerine dokunma sayılır.'),
      num(25, 'Quick tap term', 0, 10000, 'ms', 'Dokunduktan hemen sonra tekrar basılınca tuş tekrarlanır.'),
      num(27, 'Flow tap', 0, 10000, 'ms', 'Hızlı yazarken tuşlar basılı tutma sayılmaz.'),
      num(18, 'Tap code delay', 0, 1000, 'ms'),
      num(19, 'Tap hold caps delay', 0, 1000, 'ms'),
      num(20, 'Tapping toggle (dokunma sayısı)', 0, 100, undefined, 'TT() tuşunun katmanı kalıcı açması için gereken dokunma sayısı.'),
      // Older firmware: the same options as bits of one byte.
      bool(8, 'Permissive hold (eski sürüm)', 0),
      bool(8, 'Ignore mod tap interrupt', 1),
      bool(8, 'Tapping force hold', 2),
      bool(8, 'Retro tapping (eski sürüm)', 3),
    ],
  },
  {
    id: 'auto-shift',
    label: 'Auto Shift',
    fields: [
      bool(3, 'Auto Shift açık', 0),
      bool(3, 'Modifier tuşlarda da çalışsın', 1),
      num(4, 'Zaman aşımı', 0, 1000, 'ms'),
      bool(3, 'Özel karakterlerde çalışmasın', 2),
      bool(3, 'Rakamlarda çalışmasın', 3),
      bool(3, 'Harflerde çalışmasın', 4),
      bool(3, 'Tuş tekrarı açık', 5),
      bool(3, 'Süre aşılınca tuş tekrarı kapansın', 6),
    ],
  },
  {
    id: 'combo',
    label: 'Kombo',
    fields: [num(2, 'Kombo süresi', 0, 10000, 'ms', 'Kombonun tuşlarına bu süre içinde basılmalı.')],
  },
  {
    id: 'one-shot',
    label: 'One Shot',
    fields: [
      num(5, 'Kalıcı olması için dokunma sayısı', 0, 50, undefined, 'One shot tuşa bu kadar dokunulursa, bir kez daha dokunana dek basılı kalır.'),
      num(6, 'Bırakılma süresi', 0, 60000, 'ms'),
    ],
  },
  {
    id: 'mouse',
    label: 'Fare tuşları',
    fields: [
      num(9, 'Hareket tuşundan imleç kımıldamasına gecikme', 0, 10000, 'ms'),
      num(10, 'İmleç adımları arası süre', 0, 10000, 'ms'),
      num(11, 'Adım büyüklüğü', 0, 1000),
      num(12, 'İvmelenmenin durduğu azami hız', 0, 1000),
      num(13, 'Azami hıza çıkma süresi', 0, 1000),
      num(14, 'Tekerlek tuşundan hareketine gecikme', 0, 10000, 'ms'),
      num(15, 'Tekerlek adımları arası süre', 0, 10000, 'ms'),
      num(16, 'Tek kaydırmada azami adım', 0, 1000),
      num(17, 'Azami kaydırma hızına çıkma süresi', 0, 1000),
    ],
  },
  {
    id: 'grave-escape',
    label: 'Grave Escape',
    fields: [
      bool(1, 'Alt basılıyken her zaman Esc gönder', 0),
      bool(1, 'Ctrl basılıyken her zaman Esc gönder', 1),
      bool(1, 'GUI basılıyken her zaman Esc gönder', 2),
      bool(1, 'Shift basılıyken her zaman Esc gönder', 3),
    ],
  },
  {
    id: 'magic',
    label: 'Magic (tuş değiş tokuşu)',
    fields: [
      bool(21, 'Caps Lock ile Sol Ctrl yer değiştirsin', 0),
      bool(21, 'Caps Lock, Ctrl gibi çalışsın', 1),
      bool(21, 'Sol Alt ile GUI yer değiştirsin', 2),
      bool(21, 'Sağ Alt ile GUI yer değiştirsin', 3),
      bool(21, 'GUI tuşlarını devre dışı bırak', 4),
      bool(21, '` ile Esc yer değiştirsin', 5),
      bool(21, '\\ ile Backspace yer değiştirsin', 6),
      bool(21, 'N-tuş rollover (NKRO)', 7),
      bool(21, 'Sol Ctrl ile GUI yer değiştirsin', 8),
      bool(21, 'Sağ Ctrl ile GUI yer değiştirsin', 9),
    ],
  },
];

/** Reads a bool field out of a setting value. */
export const readBoolField = (field: QmkBoolField, value: number): boolean =>
  field.bit === undefined ? value !== 0 : Math.floor(value / 2 ** field.bit) % 2 === 1;

/** New setting value after flipping a bool field. */
export const writeBoolField = (field: QmkBoolField, value: number, on: boolean): number => {
  if (field.bit === undefined) return on ? 1 : 0;
  const mask = 2 ** field.bit;
  const has = Math.floor(value / mask) % 2 === 1;
  return has === on ? value : on ? value + mask : value - mask;
};

/** Groups with only the fields the board lists as supported (and whose value is known). */
export const visibleQmkGroups = (supported: number[], values: Record<number, number>): QmkGroup[] =>
  QMK_GROUPS.map((group) => ({...group, fields: group.fields.filter((f) => supported.includes(f.qsid) && values[f.qsid] !== undefined)})).filter((g) => g.fields.length);
