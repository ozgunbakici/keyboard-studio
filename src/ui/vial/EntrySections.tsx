import {Fragment, useEffect, useMemo, useState, type ReactNode} from 'react';
import {ChevronDown, ChevronRight, Plus, Save, Undo2} from 'lucide-react';
import {AltRepeatKeyOption, KeyOverrideOption, type VialAltRepeatKey, type VialCombo, type VialKeyOverride, type VialTapDance} from '@/vial/protocol';
import {setVialAltRepeatKey, setVialCombo, setVialKeyOverride, setVialTapDance} from '@/state/vial';
import type {VialData} from '@/state/store';
import {keyLabel} from '@/keycodes/labels';
import {Button, Panel, Toggle, cx} from '@/ui/components/ui';
import {useLabelContext} from '@/ui/hooks';
import {KeycodeField} from './KeycodeField';

// ---------------------------------------------------------------------------
// Shared pieces

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const Labeled = ({label, children}: {label: string; children: ReactNode}) => (
  <div className="flex min-w-0 flex-col gap-1">
    <span className="text-[12px] font-medium text-muted">{label}</span>
    {children}
  </div>
);

const Check = ({checked, onChange, children}: {checked: boolean; onChange: (value: boolean) => void; children: ReactNode}) => (
  <label className="flex cursor-pointer items-center gap-2 text-[13px] text-fg">
    <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} className="h-4 w-4 accent-[var(--accent)]" />
    {children}
  </label>
);

const MODS = [
  {bit: 0, label: 'L Ctrl'},
  {bit: 1, label: 'L Shift'},
  {bit: 2, label: 'L Alt'},
  {bit: 3, label: 'L GUI'},
  {bit: 4, label: 'R Ctrl'},
  {bit: 5, label: 'R Shift'},
  {bit: 6, label: 'R Alt'},
  {bit: 7, label: 'R GUI'},
] as const;

/** 8-bit modifier mask (QMK MOD_BIT order). */
const ModMask = ({label, value, onChange}: {label: string; value: number; onChange: (value: number) => void}) => (
  <Labeled label={label}>
    <div className="flex flex-wrap gap-1" role="group" aria-label={label}>
      {MODS.map((mod) => {
        const on = (value & (1 << mod.bit)) !== 0;
        return (
          <button
            key={mod.bit}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? value & ~(1 << mod.bit) : value | (1 << mod.bit))}
            className={cx('h-7 rounded-md border px-2 text-[12px] font-medium', on ? 'border-accent bg-accent-soft text-fg' : 'border-border text-muted hover:text-fg')}
          >
            {mod.label}
          </button>
        );
      })}
    </div>
  </Labeled>
);

/** One slot: a summary line that opens an editor with a draft and an explicit save button. */
const Slot = <T,>({
  title,
  summary,
  entry,
  used,
  open,
  onToggle,
  onSave,
  children,
}: {
  title: string;
  summary: ReactNode;
  entry: T;
  used: boolean;
  open: boolean;
  onToggle: () => void;
  onSave: (draft: T) => Promise<boolean>;
  children: (draft: T, set: (patch: Partial<T>) => void) => ReactNode;
}) => {
  const [draft, setDraft] = useState(entry);
  const [saving, setSaving] = useState(false);
  // Follow the board when the stored entry changes (write, re-read after a failure).
  useEffect(() => setDraft(entry), [entry]);
  const dirty = !same(draft, entry);
  return (
    <li className="rounded-lg border border-border bg-surface-2">
      <button type="button" onClick={onToggle} aria-expanded={open} aria-label={`${title}${open ? ' (açık)' : ''}`} className="flex w-full items-center gap-2 px-3 py-2 text-left">
        {open ? <ChevronDown size={15} className="shrink-0 text-faint" /> : <ChevronRight size={15} className="shrink-0 text-faint" />}
        <span className="w-24 shrink-0 font-mono text-[13px] font-semibold">{title}</span>
        <span className={cx('min-w-0 flex-1 truncate text-[13px]', used ? 'text-muted' : 'text-faint')}>{used ? summary : 'boş'}</span>
        {dirty && <span className="h-2 w-2 shrink-0 rounded-full bg-macro" title="Kaydedilmedi" />}
      </button>
      {open && (
        <div className="flex flex-col gap-4 border-t border-border px-3 py-3">
          {children(draft, (patch) => setDraft((d) => ({...d, ...patch})))}
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" icon={<Undo2 size={14} />} disabled={!dirty || saving} onClick={() => setDraft(entry)}>
              Geri al
            </Button>
            <Button
              size="sm"
              variant="primary"
              icon={<Save size={14} />}
              disabled={!dirty || saving}
              onClick={async () => {
                setSaving(true);
                await onSave(draft);
                setSaving(false);
              }}
            >
              {saving ? 'Yazılıyor…' : 'Kaydet'}
            </Button>
          </div>
        </div>
      )}
    </li>
  );
};

/** Slot list with the "only used" filter and a way to open the next empty slot. */
const SlotList = <T,>({
  entries,
  isUsed,
  render,
  noun,
}: {
  entries: T[];
  isUsed: (entry: T) => boolean;
  render: (entry: T, index: number, open: boolean, toggle: () => void) => ReactNode;
  noun: string;
}) => {
  const [onlyUsed, setOnlyUsed] = useState(true);
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const usedCount = entries.filter(isUsed).length;
  const firstEmpty = entries.findIndex((e) => !isUsed(e));
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <label className="flex cursor-pointer items-center gap-2 text-[13px] text-muted">
          <Toggle checked={onlyUsed} onChange={setOnlyUsed} label="Yalnızca kullanılanlar" />
          Yalnızca kullanılanlar
        </label>
        <span className="text-xs text-faint">
          {usedCount} / {entries.length} dolu
        </span>
        {onlyUsed && firstEmpty >= 0 && (
          <Button size="sm" variant="ghost" icon={<Plus size={14} />} onClick={() => setOpenIndex(firstEmpty)}>
            Boş {noun} aç
          </Button>
        )}
      </div>
      <ul className="flex flex-col gap-1.5">
        {entries.map((entry, index) =>
          !onlyUsed || isUsed(entry) || openIndex === index ? <Fragment key={index}>{render(entry, index, openIndex === index, () => setOpenIndex(openIndex === index ? null : index))}</Fragment> : null,
        )}
      </ul>
    </div>
  );
};

const KeySummary = ({codes}: {codes: number[]}) => {
  const ctx = useLabelContext();
  return <>{codes.map((c) => (c ? keyLabel(c, ctx).main.replace(/\n/g, ' ') : '·')).join('  ')}</>;
};

// ---------------------------------------------------------------------------
// Tap dance

const tdUsed = (td: VialTapDance) => !!(td.onTap || td.onHold || td.onDoubleTap || td.onTapHold);

export const TapDanceSection = ({id, vial}: {id: string; vial: VialData}) => {
  if (!vial.counts.tapDance) return null;
  return (
    <Panel title="Tap dance">
      <p className="mb-3 text-xs text-muted">Aynı tuşa dokunma, basılı tutma, çift dokunma ve dokun + basılı tutma ayrı eylemler yapar. Tuş haritasında TD(n) tuşunu atayarak kullan.</p>
      <SlotList
        entries={vial.tapDances}
        isUsed={tdUsed}
        noun="slot"
        render={(td, i, open, toggle) => (
          <Slot
            title={`TD(${i})`}
            summary={<KeySummary codes={[td.onTap, td.onHold, td.onDoubleTap, td.onTapHold]} />}
            entry={td}
            used={tdUsed(td)}
            open={open}
            onToggle={toggle}
            onSave={(draft) => setVialTapDance(id, i, draft)}
          >
            {(draft, set) => (
              <div className="grid gap-3 sm:grid-cols-2">
                <Labeled label="Dokunma">
                  <KeycodeField label={`TD(${i}) dokunma`} value={draft.onTap} onChange={(onTap) => set({onTap})} />
                </Labeled>
                <Labeled label="Basılı tutma">
                  <KeycodeField label={`TD(${i}) basılı tutma`} value={draft.onHold} onChange={(onHold) => set({onHold})} />
                </Labeled>
                <Labeled label="Çift dokunma">
                  <KeycodeField label={`TD(${i}) çift dokunma`} value={draft.onDoubleTap} onChange={(onDoubleTap) => set({onDoubleTap})} />
                </Labeled>
                <Labeled label="Dokun + basılı tut">
                  <KeycodeField label={`TD(${i}) dokun ve basılı tut`} value={draft.onTapHold} onChange={(onTapHold) => set({onTapHold})} />
                </Labeled>
                <Labeled label="Tapping term (ms)">
                  <input
                    type="number"
                    min={0}
                    max={10000}
                    aria-label={`TD(${i}) tapping term`}
                    value={draft.tappingTerm}
                    onChange={(event) => set({tappingTerm: Math.max(0, Math.min(10000, Math.round(Number(event.target.value) || 0)))})}
                    className="h-9 w-32 rounded-lg border border-border bg-surface px-2.5 text-sm outline-none focus:border-accent"
                  />
                </Labeled>
              </div>
            )}
          </Slot>
        )}
      />
    </Panel>
  );
};

// ---------------------------------------------------------------------------
// Combos

const comboUsed = (c: VialCombo) => !!(c.output || c.keys.some(Boolean));

export const ComboSection = ({id, vial}: {id: string; vial: VialData}) => {
  if (!vial.counts.combo) return null;
  return (
    <Panel title="Kombolar">
      <p className="mb-3 text-xs text-muted">Seçtiğin tuşlara (en fazla 4) birlikte basınca çıkış tuşu çalışır. Süre, QMK ayarlarındaki kombo süresidir.</p>
      <SlotList
        entries={vial.combos}
        isUsed={comboUsed}
        noun="kombo"
        render={(combo, i, open, toggle) => (
          <Slot
            title={`Kombo ${i}`}
            summary={
              <>
                <KeySummary codes={combo.keys} /> → <KeySummary codes={[combo.output]} />
              </>
            }
            entry={combo}
            used={comboUsed(combo)}
            open={open}
            onToggle={toggle}
            onSave={(draft) => setVialCombo(id, i, draft)}
          >
            {(draft, set) => (
              <div className="grid gap-3 sm:grid-cols-2">
                {draft.keys.map((key, k) => (
                  <Labeled key={k} label={`Giriş tuşu ${k + 1}`}>
                    <KeycodeField
                      label={`Kombo ${i} giriş ${k + 1}`}
                      value={key}
                      onChange={(value) => set({keys: draft.keys.map((old, j) => (j === k ? value : old)) as VialCombo['keys']})}
                    />
                  </Labeled>
                ))}
                <Labeled label="Çıkış tuşu">
                  <KeycodeField label={`Kombo ${i} çıkış`} value={draft.output} onChange={(output) => set({output})} />
                </Labeled>
              </div>
            )}
          </Slot>
        )}
      />
    </Panel>
  );
};

// ---------------------------------------------------------------------------
// Key overrides

const KO_OPTIONS: {bit: number; label: string}[] = [
  {bit: KeyOverrideOption.ActivationTriggerDown, label: 'Tetik tuşuna basılınca etkinleş'},
  {bit: KeyOverrideOption.ActivationRequiredModDown, label: 'Gerekli mod basılınca etkinleş'},
  {bit: KeyOverrideOption.ActivationNegativeModUp, label: 'Yasaklı mod bırakılınca etkinleş'},
  {bit: KeyOverrideOption.OneMod, label: 'Modlardan biri yeter'},
  {bit: KeyOverrideOption.NoReregisterTrigger, label: 'Bırakınca tetik tuşunu yeniden basma'},
  {bit: KeyOverrideOption.NoUnregisterOnOtherKeyDown, label: 'Başka tuşa basılınca iptal etme'},
];

const koUsed = (ko: VialKeyOverride) => !!(ko.trigger || ko.replacement);

/** New overrides start enabled, on all layers, with the usual activation options (as vial-gui does). */
const koStart = (ko: VialKeyOverride): VialKeyOverride =>
  koUsed(ko) || ko.options ? ko : {...ko, layers: 0xffff, options: KeyOverrideOption.Enabled | KeyOverrideOption.ActivationTriggerDown | KeyOverrideOption.ActivationRequiredModDown | KeyOverrideOption.ActivationNegativeModUp};

export const KeyOverrideSection = ({id, vial, layerCount}: {id: string; vial: VialData; layerCount: number}) => {
  const entries = useMemo(() => vial.keyOverrides.map(koStart), [vial.keyOverrides]);
  if (!vial.counts.keyOverride) return null;
  return (
    <Panel title="Tuş değiştirme (key override)">
      <p className="mb-3 text-xs text-muted">Belirli modifier’larla basılan bir tuşu başka bir tuşla değiştirir (ör. Shift + Backspace → Delete).</p>
      <SlotList
        entries={entries}
        isUsed={(ko) => koUsed(ko)}
        noun="slot"
        render={(ko, i, open, toggle) => (
          <Slot
            title={`Override ${i}`}
            summary={
              <>
                <KeySummary codes={[ko.trigger]} /> → <KeySummary codes={[ko.replacement]} />
                {ko.options & KeyOverrideOption.Enabled ? '' : ' (kapalı)'}
              </>
            }
            entry={ko}
            used={koUsed(ko)}
            open={open}
            onToggle={toggle}
            onSave={(draft) => setVialKeyOverride(id, i, draft)}
          >
            {(draft, set) => (
              <>
                <div className="flex items-center gap-3">
                  <Toggle checked={(draft.options & KeyOverrideOption.Enabled) !== 0} onChange={(on) => set({options: on ? draft.options | KeyOverrideOption.Enabled : draft.options & ~KeyOverrideOption.Enabled})} label={`Override ${i} etkin`} />
                  <span className="text-sm">Etkin</span>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Labeled label="Tetik tuşu">
                    <KeycodeField label={`Override ${i} tetik tuşu`} value={draft.trigger} onChange={(trigger) => set({trigger})} />
                  </Labeled>
                  <Labeled label="Yerine çıkacak tuş">
                    <KeycodeField label={`Override ${i} yerine çıkan`} value={draft.replacement} onChange={(replacement) => set({replacement})} />
                  </Labeled>
                </div>
                <ModMask label="Tetik modifier’ları (basılı olmalı)" value={draft.triggerMods} onChange={(triggerMods) => set({triggerMods})} />
                <ModMask label="Yasaklı modifier’lar (basılı olmamalı)" value={draft.negativeModMask} onChange={(negativeModMask) => set({negativeModMask})} />
                <ModMask label="Gizlenecek modifier’lar (yerine çıkan tuşa eklenmez)" value={draft.suppressedMods} onChange={(suppressedMods) => set({suppressedMods})} />
                <Labeled label="Katmanlar">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5" role="group" aria-label={`Override ${i} katmanları`}>
                    {Array.from({length: Math.min(16, layerCount)}, (_, layer) => (
                      <Check key={layer} checked={(draft.layers & (1 << layer)) !== 0} onChange={(on) => set({layers: on ? draft.layers | (1 << layer) : draft.layers & ~(1 << layer)})}>
                        {layer}
                      </Check>
                    ))}
                    <Button size="sm" variant="ghost" onClick={() => set({layers: 0xffff})}>
                      Tümü
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => set({layers: 0})}>
                      Hiçbiri
                    </Button>
                  </div>
                </Labeled>
                <Labeled label="Seçenekler">
                  <div className="grid gap-1.5 sm:grid-cols-2">
                    {KO_OPTIONS.map((opt) => (
                      <Check key={opt.bit} checked={(draft.options & opt.bit) !== 0} onChange={(on) => set({options: on ? draft.options | opt.bit : draft.options & ~opt.bit})}>
                        {opt.label}
                      </Check>
                    ))}
                  </div>
                </Labeled>
              </>
            )}
          </Slot>
        )}
      />
    </Panel>
  );
};

// ---------------------------------------------------------------------------
// Alt repeat key

const AR_OPTIONS: {bit: number; label: string}[] = [
  {bit: AltRepeatKeyOption.DefaultToThisAltKey, label: 'Varsayılan olarak bu alternatif tuşu kullan'},
  {bit: AltRepeatKeyOption.Bidirectional, label: 'İki yönlü (alternatif de ilkini tekrarlasın)'},
  {bit: AltRepeatKeyOption.IgnoreModHandedness, label: 'Modifier’ların sol/sağ ayrımını yok say'},
];

const arUsed = (e: VialAltRepeatKey) => !!(e.keycode || e.altKeycode);

export const AltRepeatSection = ({id, vial}: {id: string; vial: VialData}) => {
  if (!vial.counts.altRepeatKey) return null;
  return (
    <Panel title="Alt repeat key">
      <p className="mb-3 text-xs text-muted">Repeat tuşuna basınca, son basılan tuşa göre tekrar yerine alternatif bir tuş çıkar (ör. Ctrl+Z → Ctrl+Y).</p>
      <SlotList
        entries={vial.altRepeatKeys}
        isUsed={arUsed}
        noun="slot"
        render={(entry, i, open, toggle) => (
          <Slot
            title={`Alt repeat ${i}`}
            summary={
              <>
                <KeySummary codes={[entry.keycode]} /> → <KeySummary codes={[entry.altKeycode]} />
                {entry.options & AltRepeatKeyOption.Enabled ? '' : ' (kapalı)'}
              </>
            }
            entry={entry}
            used={arUsed(entry)}
            open={open}
            onToggle={toggle}
            onSave={(draft) => setVialAltRepeatKey(id, i, draft)}
          >
            {(draft, set) => (
              <>
                <div className="flex items-center gap-3">
                  <Toggle checked={(draft.options & AltRepeatKeyOption.Enabled) !== 0} onChange={(on) => set({options: on ? draft.options | AltRepeatKeyOption.Enabled : draft.options & ~AltRepeatKeyOption.Enabled})} label={`Alt repeat ${i} etkin`} />
                  <span className="text-sm">Etkin</span>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Labeled label="Son basılan tuş">
                    <KeycodeField label={`Alt repeat ${i} tuş`} value={draft.keycode} onChange={(keycode) => set({keycode})} />
                  </Labeled>
                  <Labeled label="Alternatif tuş">
                    <KeycodeField label={`Alt repeat ${i} alternatif`} value={draft.altKeycode} onChange={(altKeycode) => set({altKeycode})} />
                  </Labeled>
                </div>
                <ModMask label="İzin verilen modifier’lar" value={draft.allowedMods} onChange={(allowedMods) => set({allowedMods})} />
                <Labeled label="Seçenekler">
                  <div className="grid gap-1.5">
                    {AR_OPTIONS.map((opt) => (
                      <Check key={opt.bit} checked={(draft.options & opt.bit) !== 0} onChange={(on) => set({options: on ? draft.options | opt.bit : draft.options & ~opt.bit})}>
                        {opt.label}
                      </Check>
                    ))}
                  </div>
                </Labeled>
              </>
            )}
          </Slot>
        )}
      />
    </Panel>
  );
};
