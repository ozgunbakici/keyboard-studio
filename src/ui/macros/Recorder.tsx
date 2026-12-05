import {useEffect, useRef, useState} from 'react';
import {Circle, Square} from 'lucide-react';
import {domCodeToMacroKeycode, recordToSteps, type RecordedEvent} from '@/macros/record';
import type {MacroStep} from '@/macros/steps';
import {Button, Toggle, cx} from '@/ui/components/ui';

const shortCode = (code: string) => code.replace(/^(Key|Digit)/, '').replace(/(Left|Right)$/, (m) => (m === 'Left' ? ' sol' : ' sağ'));

/** Records real key presses on this computer and turns them into macro steps. */
export const Recorder = ({onDone, canDelay}: {onDone: (steps: MacroStep[], mode: 'append' | 'replace') => void; canDelay: boolean}) => {
  const [recording, setRecording] = useState(false);
  const [events, setEvents] = useState<RecordedEvent[]>([]);
  const [withDelays, setWithDelays] = useState(false);
  const [mode, setMode] = useState<'append' | 'replace'>('append');
  const eventsRef = useRef<RecordedEvent[]>([]);

  useEffect(() => {
    if (!recording) return;
    (document.activeElement as HTMLElement | null)?.blur?.();
    const handle = (type: 'down' | 'up') => (event: KeyboardEvent) => {
      // Swallow everything (Tab, F-keys, Alt, Esc...) so the page does not react while recording.
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat || domCodeToMacroKeycode(event.code) === null) return;
      eventsRef.current = [...eventsRef.current, {type, code: event.code, t: event.timeStamp}];
      setEvents(eventsRef.current);
    };
    const down = handle('down');
    const up = handle('up');
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    return () => {
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
    };
  }, [recording]);

  const start = () => {
    eventsRef.current = [];
    setEvents([]);
    setRecording(true);
  };
  const stop = () => {
    setRecording(false);
    const steps = recordToSteps(eventsRef.current, {delays: withDelays && canDelay, endT: performance.now()});
    if (steps.length) onDone(steps, mode);
  };

  const preview = recordToSteps(events, {delays: false}).length;

  return (
    <div className={cx('flex flex-col gap-2 rounded-xl border p-3', recording ? 'border-danger bg-danger-soft' : 'border-dashed border-border')}>
      <div className="flex flex-wrap items-center gap-2">
        {recording ? (
          <>
            <span className="flex items-center gap-2 text-sm font-medium text-danger" role="status">
              <Circle size={12} className="animate-pulse fill-current" />
              Kaydediliyor… tuşlara bas
            </span>
            <Button size="sm" variant="primary" icon={<Square size={13} />} onClick={stop} className="ml-auto">
              Durdur
            </Button>
          </>
        ) : (
          <>
            <Button size="sm" icon={<Circle size={13} className="fill-current text-danger" />} onClick={start}>
              Kaydı başlat
            </Button>
            <div className="flex rounded-lg border border-border p-0.5" role="group" aria-label="Kayıt nereye eklensin">
              {(['append', 'replace'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={mode === m}
                  onClick={() => setMode(m)}
                  className={cx('rounded-md px-2.5 py-0.5 text-[12px] font-medium', mode === m ? 'bg-surface-3 text-fg' : 'text-muted')}
                >
                  {m === 'append' ? 'Ekle' : 'Değiştir'}
                </button>
              ))}
            </div>
            {canDelay && (
              <div className="flex items-center gap-2 text-[13px] text-muted">
                <Toggle checked={withDelays} onChange={setWithDelays} label="Beklemeleri kaydet" />
                Beklemeleri kaydet
              </div>
            )}
          </>
        )}
      </div>
      {recording && (
        <div className="flex flex-wrap gap-1.5" aria-live="polite">
          {events.length === 0 && <span className="text-[13px] text-muted">Henüz tuş yok.</span>}
          {events.map((ev, i) => (
            <span key={i} className={cx('rounded-md border px-1.5 py-0.5 font-mono text-[12px]', ev.type === 'down' ? 'border-border bg-surface text-fg' : 'border-border text-faint')}>
              {ev.type === 'down' ? '↓' : '↑'} {shortCode(ev.code)}
            </span>
          ))}
          {events.length > 0 && <span className="sr-only">{preview} adım</span>}
        </div>
      )}
      <p className="text-[12px] text-faint">Tarayıcı veya işletim sistemi bazı kısayolları yakalatmaz (Ctrl+W, Cmd+Q, Win tuşu gibi); bunları Kısayol adımıyla ekle.</p>
    </div>
  );
};
