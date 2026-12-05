import {Activity, CheckSquare, RotateCcw, Save, Square} from 'lucide-react';
import {useEffect, useMemo, useRef, useState} from 'react';
import {visibleKeys, type RenderKey} from '@/definitions/geometry';
import {keyLabel} from '@/keycodes/labels';
import {
  effectiveKeyConfig,
  HE_ACTUATION_MAX,
  HE_ACTUATION_MIN,
  HE_FULL_TRAVEL,
  HE_SENSITIVITY_MAX,
  HE_SENSITIVITY_MIN,
  HeMode,
  type HeProfile,
  type HeTravelSettings,
  type MatrixPosition,
} from '@/keychron/protocol';
import {
  flushKeychronSaves,
  hasPendingKeychronSave,
  loadHeProfile,
  readHeTravels,
  renameHeProfile,
  selectHeProfile,
  setHeGlobalTravel,
  setHeKeyTravel,
} from '@/state/keychron';
import {toast, useSelectedData, type KeychronData} from '@/state/store';
import {Button, cx, Panel, Select, Toggle} from '@/ui/components/ui';
import {useLabelContext} from '@/ui/hooks';
import {KeyboardView} from '@/ui/keyboard/KeyboardView';
import {CommitSlider} from './CommitSlider';
import {effectiveGlobal, formatMm, keyMark, profileNameError, toKeyOverride} from './format';
import {Hint} from './MiscSections';

const modeOptions = [
  {value: HeMode.Regular, label: 'Normal (sabit eşik)'},
  {value: HeMode.Rapid, label: 'Rapid Trigger'},
];

const posKey = (k: MatrixPosition) => `${k.row},${k.col}`;

/** True while a profile save is waiting; polled because the store keeps it outside React state. */
const usePendingSave = (id: string) => {
  const [pending, setPending] = useState(false);
  useEffect(() => {
    const tick = () => setPending(hasPendingKeychronSave(id));
    tick();
    const timer = setInterval(tick, 200);
    return () => clearInterval(timer);
  }, [id]);
  return pending;
};

const SaveIndicator = ({id}: {id: string}) => {
  const pending = usePendingSave(id);
  if (!pending) return null;
  return (
    <div className="flex items-center gap-2" data-testid="saving">
      <span className="animate-pulse text-xs text-muted">kaydediliyor…</span>
      <Button size="sm" variant="ghost" icon={<Save size={13} />} onClick={() => void flushKeychronSaves(id)}>
        Şimdi kaydet
      </Button>
    </div>
  );
};

const ProfileBar = ({id, he, profile}: {id: string; he: NonNullable<KeychronData['he']>; profile: HeProfile}) => {
  const current = he.info.current;
  const [name, setName] = useState(profile.name);
  useEffect(() => setName(profile.name), [profile.name, current]);
  const error = profileNameError(name);
  const changed = name.trim() !== profile.name;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Profiller">
        {Array.from({length: he.info.count}, (_, i) => {
          const label = he.profiles[i]?.name || `Profil ${i + 1}`;
          return (
            <Button key={i} size="sm" variant={i === current ? 'primary' : 'secondary'} aria-pressed={i === current} onClick={() => i !== current && void selectHeProfile(id, i)}>
              {i + 1}. {label}
            </Button>
          );
        })}
      </div>
      <form
        className="flex flex-wrap items-start gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!error && changed) void renameHeProfile(id, current, name);
        }}
      >
        <div className="flex min-w-0 flex-1 basis-48 flex-col gap-1">
          <input
            aria-label="Profil adı"
            placeholder={`Profil ${current + 1}`}
            value={name}
            onChange={(event) => setName(event.target.value)}
            className={cx('h-9 rounded-lg border bg-surface-2 px-2.5 text-sm text-fg outline-none focus:border-accent', changed && error ? 'border-danger' : 'border-border')}
          />
          {changed && error && <span className="text-xs text-danger">{error}</span>}
        </div>
        <Button type="submit" size="sm" className="h-9" disabled={!changed || !!error}>
          Adı değiştir
        </Button>
      </form>
    </div>
  );
};

const GlobalSettings = ({id, profile}: {id: string; profile: HeProfile}) => {
  const g = effectiveGlobal(profile);
  const apply = (patch: Partial<HeTravelSettings>) => void setHeGlobalTravel(id, profile.index, {...g, ...patch});
  const rapid = g.mode === HeMode.Rapid;
  return (
    <div className="flex flex-col gap-3">
      <div className="grid items-center gap-2 sm:grid-cols-[200px_1fr]">
        <span className="text-sm font-medium">Çalışma biçimi</span>
        <Select value={g.mode} label="Genel çalışma biçimi" className="w-full max-w-xs" options={modeOptions} onChange={(mode) => apply({mode})} />
      </div>
      <p className="text-xs text-muted">
        {rapid
          ? 'Rapid Trigger: tuş yukarı çıkarken hemen bırakılmış, aşağı inerken hemen basılmış sayılır. Hızlı art arda basış için idealdir.'
          : 'Normal: tuş, seçtiğin basış noktasını geçince basılmış, geri dönünce bırakılmış sayılır.'}
      </p>
      <div className="grid items-center gap-2 sm:grid-cols-[200px_1fr]">
        <span className="text-sm font-medium">Basış noktası</span>
        <CommitSlider value={g.actuation} min={HE_ACTUATION_MIN} max={HE_ACTUATION_MAX} label="Genel basış noktası" format={formatMm} onCommit={(actuation) => apply({actuation})} />
      </div>
      {rapid && (
        <>
          <div className="grid items-center gap-2 sm:grid-cols-[200px_1fr]">
            <span className="text-sm font-medium">Rapid Trigger basış hassasiyeti</span>
            <CommitSlider value={g.sensitivity} min={HE_SENSITIVITY_MIN} max={HE_SENSITIVITY_MAX} label="Rapid Trigger basış hassasiyeti" format={formatMm} onCommit={(sensitivity) => apply({sensitivity})} />
          </div>
          <div className="grid items-center gap-2 sm:grid-cols-[200px_1fr]">
            <span className="text-sm font-medium">Rapid Trigger bırakış hassasiyeti</span>
            <CommitSlider value={g.releaseSensitivity} min={HE_SENSITIVITY_MIN} max={HE_SENSITIVITY_MAX} label="Rapid Trigger bırakış hassasiyeti" format={formatMm} onCommit={(releaseSensitivity) => apply({releaseSensitivity})} />
          </div>
        </>
      )}
    </div>
  );
};

const keyModeOptions = [{value: HeMode.Global, label: 'Genel ayarı kullan'}, ...modeOptions];

/** Editor for the selected keys: values start from the first key's effective settings. */
const KeyEditor = ({id, profile, selected, onReset}: {id: string; profile: HeProfile; selected: MatrixPosition[]; onReset: () => void}) => {
  const first = selected[0];
  const selectionId = selected.map(posKey).join(';');
  const [draft, setDraft] = useState<HeTravelSettings>(() => effectiveGlobal(profile));
  useEffect(() => {
    if (!first) return;
    const e = effectiveKeyConfig(profile, first.row, first.col);
    const key = profile.keys[first.row][first.col];
    setDraft({mode: key.mode, actuation: e.actuation, sensitivity: e.sensitivity, releaseSensitivity: e.releaseSensitivity});
    // Re-read when the selection or the profile changes, not on every store update of the same keys.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectionId, profile.index]);

  const g = effectiveGlobal(profile);
  const mode = draft.mode || g.mode;
  const normal = selected.filter((k) => !profile.keys[k.row][k.col].advMode);
  const skipped = selected.length - normal.length;
  const overridden = selected.filter((k) => keyMark(profile, k.row, k.col) === 'override');
  if (!first) return <p className="text-sm text-faint">Ayarını değiştirmek istediğin tuşları klavyeden seç.</p>;

  return (
    <div className="flex flex-col gap-3" data-testid="key-editor">
      <p className="text-sm font-medium">{selected.length} tuş seçili</p>
      <div className="grid items-center gap-2 sm:grid-cols-[200px_1fr]">
        <span className="text-sm">Çalışma biçimi</span>
        <Select value={draft.mode} label="Tuş çalışma biçimi" className="w-full max-w-xs" options={keyModeOptions} onChange={(m) => setDraft({...draft, mode: m})} />
      </div>
      <div className="grid items-center gap-2 sm:grid-cols-[200px_1fr]">
        <span className="text-sm">Basış noktası</span>
        <CommitSlider value={draft.actuation} min={HE_ACTUATION_MIN} max={HE_ACTUATION_MAX} label="Tuş basış noktası" format={formatMm} onCommit={(actuation) => setDraft((d) => ({...d, actuation}))} />
      </div>
      {mode === HeMode.Rapid && (
        <>
          <div className="grid items-center gap-2 sm:grid-cols-[200px_1fr]">
            <span className="text-sm">Basış hassasiyeti</span>
            <CommitSlider value={draft.sensitivity} min={HE_SENSITIVITY_MIN} max={HE_SENSITIVITY_MAX} label="Tuş basış hassasiyeti" format={formatMm} onCommit={(sensitivity) => setDraft((d) => ({...d, sensitivity}))} />
          </div>
          <div className="grid items-center gap-2 sm:grid-cols-[200px_1fr]">
            <span className="text-sm">Bırakış hassasiyeti</span>
            <CommitSlider value={draft.releaseSensitivity} min={HE_SENSITIVITY_MIN} max={HE_SENSITIVITY_MAX} label="Tuş bırakış hassasiyeti" format={formatMm} onCommit={(releaseSensitivity) => setDraft((d) => ({...d, releaseSensitivity}))} />
          </div>
        </>
      )}
      {skipped > 0 && <p className="text-xs text-faint">{skipped} tuş özel modda (ör. oyun kumandası); bu ayar onlara uygulanmaz.</p>}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="primary"
          size="sm"
          disabled={!normal.length}
          onClick={() => void setHeKeyTravel(id, profile.index, normal, toKeyOverride(draft, profile))}
        >
          Seçili tuşlara uygula
        </Button>
        <Button size="sm" icon={<RotateCcw size={13} />} disabled={!overridden.length} onClick={onReset}>
          Genel ayara döndür
        </Button>
      </div>
    </div>
  );
};

const POLL_GAP_MS = 70;

/** Polls key depths one request at a time (never overlapping) until stopped. */
const useLiveTravel = (id: string, on: boolean, keys: MatrixPosition[]) => {
  const [travels, setTravels] = useState<Record<string, number>>({});
  const keysRef = useRef(keys);
  keysRef.current = keys;
  useEffect(() => {
    if (!on) {
      setTravels({});
      return;
    }
    let stop = false;
    void (async () => {
      while (!stop) {
        const result = await readHeTravels(id, keysRef.current);
        if (stop) break;
        setTravels((prev) => ({...prev, ...Object.fromEntries(Object.entries(result).map(([k, v]) => [k, v.travel]))}));
        await new Promise((resolve) => setTimeout(resolve, POLL_GAP_MS));
      }
    })();
    return () => {
      stop = true;
    };
  }, [id, on]);
  return travels;
};

const selectedTint = 'color-mix(in srgb, var(--accent) 55%, transparent)';

export const HeSection = ({id, k}: {id: string; k: KeychronData}) => {
  const data = useSelectedData();
  const ctx = useLabelContext();
  const he = k.he;
  const profile = he?.profiles[he.info.current];
  const allKeys = useMemo(() => (data ? visibleKeys(data.definition, data.layoutOptions).filter((key) => key.hasMatrix) : []), [data]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [live, setLive] = useState(false);
  const current = he?.info.current;

  // A different board or profile starts with a clean selection and no live polling.
  useEffect(() => {
    setSelected(new Set());
  }, [id, current]);
  useEffect(() => () => void flushKeychronSaves(id), [id]);

  const selectedKeys = useMemo(() => allKeys.filter((key) => selected.has(`${key.row},${key.col}`)).map((key) => ({row: key.row, col: key.col})), [allKeys, selected]);
  const polled = useMemo(() => (selectedKeys.length ? selectedKeys : allKeys.map((key) => ({row: key.row, col: key.col}))), [selectedKeys, allKeys]);
  const travels = useLiveTravel(id, live && !!profile, polled);

  if (!he || !data) return null;

  const labelFor = (key: RenderKey) => (key.hasMatrix ? keyLabel(data.keymap[0][key.row * data.matrix.cols + key.col] ?? 0, ctx) : undefined);
  const labelText = (row: number, col: number) => {
    const l = keyLabel(data.keymap[0][row * data.matrix.cols + col] ?? 0, ctx);
    return l.main || l.code;
  };

  const tints = new Map<string, string>();
  const heat = new Map<string, number>();
  if (profile) {
    for (const key of allKeys) {
      const mark = keyMark(profile, key.row, key.col);
      const pos = `${key.row},${key.col}`;
      if (selected.has(pos)) tints.set(pos, selectedTint);
      else if (mark === 'override') tints.set(pos, 'var(--macro-soft)');
      else if (mark === 'advanced') tints.set(pos, 'var(--mod-soft)');
      if (live && travels[pos]) heat.set(pos, Math.min(1, travels[pos] / HE_FULL_TRAVEL));
    }
  }
  const overrideCount = profile ? allKeys.filter((key) => keyMark(profile, key.row, key.col) === 'override').length : 0;

  const onSelect = ({keyId}: {keyId: string}) => {
    const key = allKeys.find((x) => x.id === keyId);
    if (!key) return;
    const pos = `${key.row},${key.col}`;
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(pos)) next.delete(pos);
      else next.add(pos);
      return next;
    });
  };

  const reset = () => {
    if (!profile) return;
    const targets = selectedKeys.filter((key) => keyMark(profile, key.row, key.col) === 'override');
    if (!targets.length) return;
    void setHeKeyTravel(id, profile.index, targets, {mode: 0, actuation: 0, sensitivity: 0, releaseSensitivity: 0});
    toast(`${targets.length} tuş genel ayara döndürüldü.`, 'info');
  };

  return (
    <Panel title="Manyetik tuşlar (Hall effect)" actions={<SaveIndicator id={id} />}>
      <Hint>Tuşların basış noktasını ve Rapid Trigger hassasiyetini profil bazında ayarla. Değişiklikler hemen etkili olur, kısa süre sonra klavyeye kaydedilir.</Hint>
      {he.error && <p className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{he.error}</p>}
      {!profile ? (
        <div className="flex items-center gap-3 py-2 text-sm text-muted">
          Profil {(current ?? 0) + 1} okunamadı.
          <Button size="sm" onClick={() => void loadHeProfile(id, current ?? 0)}>
            Yeniden dene
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          <ProfileBar id={id} he={he} profile={profile} />
          <section className="flex flex-col gap-3 border-t border-border pt-4">
            <h3 className="text-[12px] font-semibold tracking-wide text-faint uppercase">Genel ayarlar</h3>
            <GlobalSettings id={id} profile={profile} />
          </section>
          <section className="flex flex-col gap-3 border-t border-border pt-4">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[12px] font-semibold tracking-wide text-faint uppercase">Tuşa özel ayar</h3>
              <span className="text-xs text-faint">{overrideCount} tuş genelden farklı</span>
              <div className="ml-auto flex flex-wrap items-center gap-2">
                <Button size="sm" variant="ghost" icon={<CheckSquare size={13} />} onClick={() => setSelected(new Set(allKeys.map((key) => `${key.row},${key.col}`)))}>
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
              Tuşlara tıklayarak seç (tekrar tıklarsan seçim kalkar). <span className="text-macro">Turuncu</span> tuşlar genel ayardan farklı, <span className="text-mod">mor</span> tuşlar özel modda.
              {live && ' Canlı basınçta kırmızı dolgu tuşun ne kadar basıldığını gösterir.'}
            </p>
            <div className="mx-auto w-full max-w-[1000px]">
              <KeyboardView keys={allKeys} labelFor={labelFor} tints={tints} heat={live ? heat : undefined} onSelect={onSelect} className="w-full select-none" ariaLabel="Tuş ayarı seçimi" />
            </div>
            {live && (
              <div className="flex flex-col gap-1.5" data-testid="depth-list">
                {selectedKeys.length === 0 && <p className="text-xs text-faint">Derinliği çubukla görmek için tuş seç; seçim yoksa tüm tuşlar klavyede renkle gösterilir.</p>}
                {selectedKeys.slice(0, 12).map((key) => {
                  const value = travels[posKey(key)];
                  return (
                    <div key={posKey(key)} className="flex items-center gap-2 text-xs" data-testid={`depth-${posKey(key)}`} data-travel={value ?? ''}>
                      <span className="w-14 shrink-0 truncate font-medium">{labelText(key.row, key.col)}</span>
                      <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-3">
                        <div className="h-full rounded-full bg-accent" style={{width: `${Math.min(100, ((value ?? 0) / HE_FULL_TRAVEL) * 100)}%`}} />
                      </div>
                      <span className="w-14 shrink-0 text-right font-mono text-muted tabular-nums">{value === undefined ? '–' : formatMm(value)}</span>
                    </div>
                  );
                })}
                {selectedKeys.length > 12 && <p className="text-xs text-faint">İlk 12 tuş gösteriliyor.</p>}
              </div>
            )}
            <div className="rounded-lg border border-border bg-surface-2 p-3">
              <KeyEditor id={id} profile={profile} selected={selectedKeys} onReset={reset} />
            </div>
          </section>
        </div>
      )}
    </Panel>
  );
};
