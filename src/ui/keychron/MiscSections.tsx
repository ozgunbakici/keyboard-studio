import {Plus, Trash2} from 'lucide-react';
import {useEffect, useMemo, useState} from 'react';
import {visibleKeys, type RenderKey} from '@/definitions/geometry';
import {keyLabel} from '@/keycodes/labels';
import {
  DEBOUNCE_ASYM_MAX_MS,
  DEBOUNCE_MAX_MS,
  DEBOUNCE_TYPES,
  DebounceType,
  LPM_MIN_BACKLIGHT_SECONDS,
  LPM_MIN_IDLE_SECONDS,
  REPORT_RATE_MAX_DIVIDER,
  reportRateHz,
  SNAP_CLICK_TYPES,
  SnapClickType,
} from '@/keychron/protocol';
import {setKeychronDebounce, setKeychronNkro, setKeychronReportRate, setKeychronSnapClicks, setKeychronWirelessLpm} from '@/state/keychron';
import {toast, useSelectedData, type KeychronData} from '@/state/store';
import {Button, IconButton, Panel, Select, Toggle} from '@/ui/components/ui';
import {useLabelContext} from '@/ui/hooks';
import {KeyboardView} from '@/ui/keyboard/KeyboardView';
import {CommitSlider} from './CommitSlider';
import {formatDuration} from './format';

export const Hint = ({children}: {children: string}) => <p className="mb-3 text-xs text-muted">{children}</p>;

const Row = ({label, children}: {label: string; children: React.ReactNode}) => (
  <div className="grid items-center gap-2 border-b border-border py-3 last:border-0 sm:grid-cols-[200px_1fr]">
    <span className="text-sm font-medium text-fg">{label}</span>
    <div className="flex min-w-0 items-center gap-3">{children}</div>
  </div>
);

export const DebounceSection = ({id, k}: {id: string; k: KeychronData}) => {
  const debounce = k.debounce;
  if (!debounce) return null;
  const max = debounce.type === DebounceType.AsymEagerDeferPerKey ? DEBOUNCE_ASYM_MAX_MS : DEBOUNCE_MAX_MS;
  return (
    <Panel title="Debounce">
      <div>
        <Hint>Debounce, anahtarın basılıp bırakılırken yaptığı titreşimi (çift basış gibi görünen sinyalleri) süzer. Süre kısaldıkça tepki hızlanır ama çift basış görülebilir.</Hint>
        <Row label="Tür">
          <Select
            value={debounce.type}
            label="Debounce türü"
            className="w-full max-w-md"
            options={DEBOUNCE_TYPES.map((t) => ({value: t.value, label: t.label}))}
            onChange={(type) => void setKeychronDebounce(id, {type, ms: Math.min(debounce.ms, type === DebounceType.AsymEagerDeferPerKey ? DEBOUNCE_ASYM_MAX_MS : DEBOUNCE_MAX_MS)})}
          />
        </Row>
        {debounce.type !== DebounceType.None && (
          <Row label="Süre">
            <CommitSlider value={debounce.ms} min={0} max={max} label="Debounce süresi" format={(v) => `${v} ms`} onCommit={(ms) => void setKeychronDebounce(id, {type: debounce.type, ms})} />
          </Row>
        )}
      </div>
    </Panel>
  );
};

type Slot = {type: number; key1: number; key2: number};
const emptySlot = (): Slot => ({type: SnapClickType.Regular, key1: 0, key2: 0});
const complete = (s: Slot) => s.type !== 0 && s.key1 > 0 && s.key2 > 0;

export const SnapClickSection = ({id, k}: {id: string; k: KeychronData}) => {
  const data = useSelectedData();
  const ctx = useLabelContext();
  const stored = k.snapClick;
  const keys = useMemo(() => (data ? visibleKeys(data.definition, data.layoutOptions) : []), [data]);
  const [rows, setRows] = useState<Slot[]>([]);
  const [picking, setPicking] = useState<{row: number; which: 'key1' | 'key2'} | null>(null);
  const storedKey = stored?.map((e) => `${e.type}:${e.key1}:${e.key2}`).join(',');
  // Rows follow the board's slots; drafts that are not complete yet stay local.
  useEffect(() => {
    setRows((current) => [...(stored ?? []).filter((e) => e.type !== 0), ...current.filter((s) => !complete(s))]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storedKey]);
  if (!stored || !data) return null;
  const capacity = stored.length;
  const keyName = (code: number) => (code ? keyLabel(code, ctx).main || keyLabel(code, ctx).code : 'Tuş seç');

  const commit = (next: Slot[]) => {
    setRows(next);
    void setKeychronSnapClicks(id, next.filter(complete));
  };
  const update = (index: number, patch: Partial<Slot>) => commit(rows.map((r, i) => (i === index ? {...r, ...patch} : r)));
  const onPick = ({keyId}: {keyId: string}) => {
    const key = keys.find((x) => x.id === keyId);
    if (!key || !picking) return;
    const code = data.keymap[0][key.row * data.matrix.cols + key.col] ?? 0;
    if (code < 1 || code > 0xff) {
      toast('Snap Click yalnızca temel tuşlarla (harf, rakam, ok tuşları gibi) çalışır.', 'info');
      return;
    }
    update(picking.row, {[picking.which]: code});
    setPicking(null);
  };
  const labelFor = (key: RenderKey) => (key.hasMatrix ? keyLabel(data.keymap[0][key.row * data.matrix.cols + key.col] ?? 0, ctx) : undefined);

  return (
    <Panel title="Snap Click (SOCD)">
      <div>
        <Hint>İki karşıt tuş (ör. A ve D) aynı anda basılınca hangisinin geçerli olacağını seçer. Oyunlarda yön tuşlarının takılmasını önler.</Hint>
        {rows.length === 0 && <p className="py-2 text-sm text-faint">Henüz çift tanımlı değil.</p>}
        <div className="flex flex-col gap-2">
          {rows.map((row, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface-2 p-2" data-testid="snap-row">
              <Select value={row.type} label={`Çift ${i + 1} türü`} className="min-w-0 flex-1 basis-56" options={SNAP_CLICK_TYPES.filter((t) => t.value !== 0).map((t) => ({value: t.value, label: t.label}))} onChange={(type) => update(i, {type})} />
              {(['key1', 'key2'] as const).map((which, n) => (
                <Button key={which} size="sm" variant={picking?.row === i && picking.which === which ? 'primary' : 'secondary'} onClick={() => setPicking({row: i, which})} aria-label={`Çift ${i + 1}, ${n + 1}. tuş`}>
                  {n + 1}. tuş: {keyName(row[which])}
                </Button>
              ))}
              <IconButton
                label={`Çift ${i + 1} sil`}
                onClick={() => {
                  setPicking(null);
                  commit(rows.filter((_, j) => j !== i));
                }}
              >
                <Trash2 size={15} />
              </IconButton>
            </div>
          ))}
        </div>
        <div className="mt-3 flex items-center gap-3">
          <Button size="sm" icon={<Plus size={14} />} disabled={rows.length >= capacity} onClick={() => setRows([...rows, emptySlot()])}>
            Çift ekle
          </Button>
          <span className="text-xs text-faint">
            {rows.length}/{capacity} yuva
          </span>
        </div>
        {picking && (
          <div className="mt-3">
            <p className="mb-1 text-xs font-medium text-accent">Klavyeden {picking.which === 'key1' ? '1.' : '2.'} tuşu seç (temel katmandaki tuş kullanılır).</p>
            <KeyboardView keys={keys} labelFor={labelFor} onSelect={onPick} className="w-full max-w-[900px] select-none" ariaLabel="Snap Click tuş seçimi" />
          </div>
        )}
      </div>
    </Panel>
  );
};

const BACKLIGHT_PRESETS = [5, 10, 30, 60, 120, 300, 600, 1800];
const SLEEP_PRESETS = [60, 120, 300, 600, 1800, 3600, 7200, 14400];

const durationOptions = (presets: number[], current: number) =>
  [...new Set([...presets, current])].sort((a, b) => a - b).map((value) => ({value, label: formatDuration(value)}));

export const SystemSection = ({id, k}: {id: string; k: KeychronData}) => {
  const {nkro, reportRate, wirelessLpm} = k;
  if (!nkro && !reportRate && !wirelessLpm) return null;
  return (
    <Panel title="Bağlantı ve güç">
      <div>
        <Hint>USB ve kablosuz davranışı. Değişiklikler anında klavyeye kaydedilir.</Hint>
        {nkro && (
          <Row label="NKRO (tüm tuşlar aynı anda)">
            <Toggle checked={nkro.enabled} disabled={!nkro.toggleable} label="NKRO" onChange={(on) => void setKeychronNkro(id, on)} />
            {!nkro.toggleable && <span className="text-xs text-faint">Bu klavyede uyarlamalı çalışır, elle değiştirilemez.</span>}
          </Row>
        )}
        {reportRate && (
          <Row label="USB rapor hızı">
            <Select
              value={reportRate.divider}
              label="USB rapor hızı"
              options={Array.from({length: REPORT_RATE_MAX_DIVIDER + 1}, (_, d) => ({value: d, label: `${reportRateHz(d)} Hz`}))}
              onChange={(divider) => void setKeychronReportRate(id, divider)}
            />
            <span className="text-xs text-faint">Yüksek değer daha düşük gecikme demektir.</span>
          </Row>
        )}
        {wirelessLpm && (
          <>
            <Row label="Kablosuzda ışığı kapat">
              <Select
                value={wirelessLpm.backlightOffSeconds}
                label="Işığı kapatma süresi"
                options={durationOptions(BACKLIGHT_PRESETS, wirelessLpm.backlightOffSeconds)}
                onChange={(s) => void setKeychronWirelessLpm(id, {...wirelessLpm, backlightOffSeconds: Math.max(LPM_MIN_BACKLIGHT_SECONDS, s)})}
              />
              <span className="text-xs text-faint">Boşta kalınca</span>
            </Row>
            <Row label="Kablosuzda uyku">
              <Select
                value={wirelessLpm.idleSleepSeconds}
                label="Uyku süresi"
                options={durationOptions(SLEEP_PRESETS, wirelessLpm.idleSleepSeconds)}
                onChange={(s) => void setKeychronWirelessLpm(id, {...wirelessLpm, idleSleepSeconds: Math.max(LPM_MIN_IDLE_SECONDS, s)})}
              />
              <span className="text-xs text-faint">Boşta kalınca</span>
            </Row>
          </>
        )}
      </div>
    </Panel>
  );
};
