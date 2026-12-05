import {Activity, CheckSquare, RotateCcw, Square} from 'lucide-react';
import {useEffect, useMemo, useRef, useState} from 'react';
import type {RenderKey} from '@/definitions/geometry';
import type {HeDepthSample, HeInfo, HeKeyPatch, HeKeyState} from '@/he';
import {applyKeyPatch, commonSettings, differsFromCommon, setHeKeys, startHeDepth, stopHeDepth, type HeCommon} from '@/state/he';
import {Button, Toggle} from '@/ui/components/ui';
import {KeyboardView} from '@/ui/keyboard/KeyboardView';
import {formatMm} from './MmSlider';
import {SettingsFields} from './SettingsFields';

const selectedTint = 'color-mix(in srgb, var(--accent) 55%, transparent)';
const MAX_BARS = 12;
/** Depth shown as a full bar / full heat; the boards travel about 4 mm. */
const FULL_TRAVEL_MM = 4;

/** The board's keys as something KeyboardView can draw; the key id doubles as "row" so tints and heat are keyed `id,0`. */
const toRenderKeys = (info: HeInfo): RenderKey[] =>
  info.keys.map(
    (k) =>
      ({id: `k${k.id}`, row: k.id, col: 0, x: k.x, y: k.y, w: k.w, h: k.h ?? 1, r: 0, rx: 0, ry: 0, color: 'alpha', isEncoder: false, hasMatrix: true}) as unknown as RenderKey,
  );

const mapKey = (k: number) => `${k},0`;

/** Streams key depths (mm) for the selection, or all keys when nothing is selected, while `on`. */
const useLiveDepth = (on: boolean, selected: number[]) => {
  const [depths, setDepths] = useState<Record<number, number>>({});
  const pending = useRef<Record<number, number>>({});
  const frame = useRef(0);
  const selectionKey = selected.join(',');
  useEffect(() => {
    if (!on) {
      setDepths({});
      return;
    }
    let active = true;
    const onDepth = (samples: HeDepthSample[]) => {
      if (!active) return;
      for (const s of samples) pending.current[s.key] = s.depth;
      if (frame.current) return;
      frame.current = requestAnimationFrame(() => {
        frame.current = 0;
        if (!active) return;
        const next = pending.current;
        pending.current = {};
        setDepths((prev) => ({...prev, ...next}));
      });
    };
    void startHeDepth(selected.length ? selected : 'all', onDepth);
    return () => {
      active = false;
      cancelAnimationFrame(frame.current);
      frame.current = 0;
      pending.current = {};
      void stopHeDepth();
    };
    // `selected` is covered by selectionKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, selectionKey]);
  return depths;
};

/** Editor for the selected keys: starts from the first key; only the fields touched are sent. */
const KeyEditor = ({info, keys, selected, common}: {info: HeInfo; keys: HeKeyState[]; selected: number[]; common: HeCommon}) => {
  const first = keys.find((k) => k.key === selected[0]);
  const selectionKey = selected.join(',');
  const [patch, setPatch] = useState<HeKeyPatch>({});
  useEffect(() => setPatch({}), [selectionKey]);
  if (!first) return <p className="text-sm text-faint">Ayarını değiştirmek istediğin tuşları klavyeden seç.</p>;

  const values = applyKeyPatch(first, patch);
  const dirty = Object.keys(patch).length > 0;
  const touch = (p: HeKeyPatch) =>
    setPatch((prev) => ({
      ...prev,
      ...(p.actuation !== undefined ? {actuation: p.actuation} : {}),
      ...(p.rapidTrigger ? {rapidTrigger: {...prev.rapidTrigger, ...p.rapidTrigger}} : {}),
      ...(p.deadband ? {deadband: {...prev.deadband, ...p.deadband}} : {}),
    }));
  const differing = selected.filter((id) => {
    const k = keys.find((x) => x.key === id);
    return k && differsFromCommon(k, common);
  });

  return (
    <div className="flex flex-col gap-3" data-testid="key-editor">
      <p className="text-sm font-medium">{selected.length} tuş seçili</p>
      <SettingsFields info={info} values={values} onChange={touch} scope="Tuş" perKey />
      <div className="flex flex-wrap gap-2">
        <Button
          variant="primary"
          size="sm"
          disabled={!dirty}
          onClick={() => {
            void setHeKeys(selected, patch);
            setPatch({});
          }}
        >
          Seçili tuşlara uygula
        </Button>
        <Button
          size="sm"
          icon={<RotateCcw size={13} />}
          disabled={!differing.length}
          onClick={() => {
            void setHeKeys(differing, {actuation: common.actuation, rapidTrigger: common.rapidTrigger, deadband: common.deadband});
            setPatch({});
          }}
        >
          Ortak ayara döndür
        </Button>
      </div>
    </div>
  );
};

export const KeySection = ({info, keys, selected, setSelected}: {info: HeInfo; keys: HeKeyState[]; selected: Set<number>; setSelected: (s: Set<number>) => void}) => {
  const [live, setLive] = useState(false);
  const renderKeys = useMemo(() => toRenderKeys(info), [info]);
  const labels = useMemo(() => new Map(info.keys.map((k) => [k.id, k.label])), [info]);
  const common = useMemo(() => commonSettings(keys), [keys]);
  // Keys the board no longer lists cannot stay selected (profile switch, reconnect).
  const selectedIds = useMemo(() => info.keys.filter((k) => selected.has(k.id)).map((k) => k.id), [info, selected]);
  const depths = useLiveDepth(live, selectedIds);
  if (!common) return null;

  const tints = new Map<string, string>();
  const heat = new Map<string, number>();
  let differing = 0;
  for (const key of keys) {
    const id = mapKey(key.key);
    if (selected.has(key.key)) tints.set(id, selectedTint);
    else if (differsFromCommon(key, common)) tints.set(id, 'var(--macro-soft)');
    if (differsFromCommon(key, common)) differing++;
    const depth = depths[key.key];
    if (live && depth) heat.set(id, Math.min(1, depth / FULL_TRAVEL_MM));
  }

  const onSelect = ({keyId}: {keyId: string}) => {
    const id = Number(keyId.slice(1));
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  };

  return (
    <section className="flex flex-col gap-3 border-t border-border pt-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-[12px] font-semibold tracking-wide text-faint uppercase">Tuşa özel ayar</h3>
        <span className="text-xs text-faint">{differing} tuş ortak ayardan farklı</span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Button size="sm" variant="ghost" icon={<CheckSquare size={13} />} onClick={() => setSelected(new Set(info.keys.map((k) => k.id)))}>
            Hepsini seç
          </Button>
          <Button size="sm" variant="ghost" icon={<Square size={13} />} disabled={!selected.size} onClick={() => setSelected(new Set())}>
            Temizle
          </Button>
          <label className="flex items-center gap-2 text-sm">
            <Activity size={14} className={live ? 'text-accent' : 'text-faint'} />
            Canlı basınç
            <Toggle checked={live} onChange={setLive} label="Canlı basınç" />
          </label>
        </div>
      </div>
      <p className="text-xs text-muted">
        Tuşlara tıklayarak seç (tekrar tıklarsan seçim kalkar). <span className="text-macro">Turuncu</span> tuşlar ortak ayardan farklı.
        {live && ' Canlı basınçta kırmızı dolgu tuşun ne kadar basıldığını gösterir.'}
      </p>
      <div className="mx-auto w-full max-w-[1000px]">
        <KeyboardView
          keys={renderKeys}
          labelFor={(key) => {
            const text = labels.get(key.row) ?? '';
            return {main: text, tone: 'normal', title: text, code: text};
          }}
          tints={tints}
          heat={live ? heat : undefined}
          onSelect={onSelect}
          className="w-full select-none"
          ariaLabel="Tuş ayarı seçimi"
        />
      </div>
      {live && (
        <div className="flex flex-col gap-1.5" data-testid="depth-list">
          {selectedIds.length === 0 && <p className="text-xs text-faint">Derinliği çubukla görmek için tuş seç; seçim yoksa tüm tuşlar klavyede renkle gösterilir.</p>}
          {selectedIds.slice(0, MAX_BARS).map((id) => {
            const value = depths[id];
            return (
              <div key={id} className="flex items-center gap-2 text-xs" data-testid={`depth-${id}`} data-depth={value ?? ''}>
                <span className="w-14 shrink-0 truncate font-medium">{labels.get(id)}</span>
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-3">
                  <div className="h-full rounded-full bg-accent" style={{width: `${Math.min(100, ((value ?? 0) / FULL_TRAVEL_MM) * 100)}%`}} />
                </div>
                <span className="w-16 shrink-0 text-right font-mono text-muted tabular-nums">{value === undefined ? '–' : formatMm(value)}</span>
              </div>
            );
          })}
          {selectedIds.length > MAX_BARS && <p className="text-xs text-faint">İlk {MAX_BARS} tuş gösteriliyor.</p>}
        </div>
      )}
      <div className="rounded-lg border border-border bg-surface-2 p-3">
        <KeyEditor info={info} keys={keys} selected={selectedIds} common={common} />
      </div>
    </section>
  );
};
