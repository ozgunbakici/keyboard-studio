import {useEffect, useMemo, useRef, useState} from 'react';
import {RotateCcw} from 'lucide-react';
import {visibleKeys, type RenderKey} from '@/definitions/geometry';
import {domCodeToKeycode} from '@/keycodes/dom-codes';
import {keyLabel} from '@/keycodes/labels';
import {pressedFromMatrix} from '@/via/api';
import {getController, readMatrix} from '@/state/actions';
import {useSelectedData, useSelectedSession} from '@/state/store';
import {Badge, Button, Slider, Toggle} from '@/ui/components/ui';
import {CHATTER_DEFAULT_MS, CHATTER_MAX_MS, CHATTER_MIN_MS, createChatterState, feedChatter, suspiciousKeys, type ChatterState} from '@/tester/chatter';
import {useLabelContext} from '@/ui/hooks';
import {KeyboardView} from '@/ui/keyboard/KeyboardView';
import {VirtualTransport} from '@/emulator/virtual-keyboard';

type LogEntry = {id: number; code: string; key: string; at: number};

export const TesterPane = () => {
  const data = useSelectedData();
  const session = useSelectedSession();
  const ctx = useLabelContext();
  const [matrixPressed, setMatrixPressed] = useState<Set<string>>(new Set());
  const [eventPressed, setEventPressed] = useState<Set<string>>(new Set());
  const [tested, setTested] = useState<Set<string>>(new Set());
  const [matrixSeen, setMatrixSeen] = useState(false);
  const [log, setLog] = useState<LogEntry[]>([]);
  const logId = useRef(0);
  const [chatterOn, setChatterOn] = useState(false);
  const [threshold, setThreshold] = useState(CHATTER_DEFAULT_MS);
  const [chatter, setChatter] = useState<ChatterState>(createChatterState);
  const chatterOnRef = useRef(false);
  chatterOnRef.current = chatterOn;
  // code -> matrix positions and a readable label, remembered as keys are pressed
  const codeInfo = useRef(new Map<string, {positions: string[]; label: string}>());

  const keys = useMemo(() => (data ? visibleKeys(data.definition, data.layoutOptions) : []), [data]);
  const cols = data?.matrix.cols ?? 1;

  // Poll the switch matrix (works on firmware built with VIA_INSECURE).
  useEffect(() => {
    if (!session || !data) return;
    let stop = false;
    const tick = async () => {
      while (!stop) {
        try {
          const flat = await readMatrix(session.id);
          if (!flat) break;
          const pressed = pressedFromMatrix(flat, data.matrix);
          if (pressed.size) {
            setMatrixSeen(true);
            setTested((t) => (([...pressed].every((p) => t.has(p)) ? t : new Set([...t, ...pressed]))));
          }
          setMatrixPressed((prev) => (prev.size === pressed.size && [...pressed].every((p) => prev.has(p)) ? prev : pressed));
        } catch {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    };
    void tick();
    return () => {
      stop = true;
    };
  }, [session?.id, data?.matrix, session, data]);

  // Map OS key events to matrix positions through layer 0 of the keymap.
  useEffect(() => {
    if (!data) return;
    const positionsFor = (code: string) => {
      const name = domCodeToKeycode[code];
      const value = name ? ctx.codec.parse(name) : null;
      if (value === null) return [];
      return keys.filter((k) => k.hasMatrix && data.keymap[0][k.row * cols + k.col] === value).map((k) => `${k.row},${k.col}`);
    };
    const feed = (event: KeyboardEvent, type: 'down' | 'up', positions: string[]) => {
      if (!chatterOnRef.current) return;
      if (!codeInfo.current.has(event.code)) codeInfo.current.set(event.code, {positions, label: event.key === ' ' ? 'Boşluk' : event.key.length === 1 ? event.key.toUpperCase() : event.key});
      setChatter((c) => feedChatter(c, {id: event.code, type, time: event.timeStamp, repeat: event.repeat}));
    };
    const down = (event: KeyboardEvent) => {
      event.preventDefault();
      const positions = positionsFor(event.code);
      feed(event, 'down', positions);
      setEventPressed((p) => new Set([...p, ...positions]));
      if (positions.length) setTested((t) => new Set([...t, ...positions]));
      if (!event.repeat) {
        setLog((l) => [{id: ++logId.current, code: event.code, key: event.key, at: Date.now()}, ...l].slice(0, 12));
      }
    };
    const up = (event: KeyboardEvent) => {
      event.preventDefault();
      const positions = positionsFor(event.code);
      feed(event, 'up', positions);
      setEventPressed((p) => new Set([...p].filter((x) => !positions.includes(x))));
    };
    const blur = () => setEventPressed(new Set());
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, [data, keys, cols, ctx.codec]);

  if (!data || !session) return null;
  const pressed = new Set([...matrixPressed, ...eventPressed]);
  const testable = keys.filter((k) => k.hasMatrix);
  const doneCount = testable.filter((k) => tested.has(`${k.row},${k.col}`)).length;
  const labelFor = (key: RenderKey) => (key.hasMatrix ? keyLabel(data.keymap[0][key.row * cols + key.col] ?? 0, ctx) : undefined);

  const suspects = chatterOn ? suspiciousKeys(chatter, threshold) : [];
  const heat = new Map<string, number>();
  for (const suspect of suspects) for (const position of codeInfo.current.get(suspect.id)?.positions ?? []) heat.set(position, 1);

  // The virtual keyboard can be "pressed" with the mouse.
  const virtual = getController(session.id)?.transport;
  const onSelect = virtual instanceof VirtualTransport
    ? ({keyId}: {keyId: string}) => {
        const key = keys.find((k) => k.id === keyId);
        if (!key) return;
        virtual.keyboard.press(key.row, key.col);
        setTimeout(() => virtual.keyboard.release(key.row, key.col), 180);
      }
    : undefined;

  return (
    <div className="flex h-full flex-col gap-4 p-5">
      <div className="flex flex-wrap items-center gap-3">
        <Badge tone={matrixSeen ? 'success' : 'neutral'}>{matrixSeen ? 'Matris okunuyor' : 'Bilgisayar tuş olayları'}</Badge>
        <span className="text-sm text-muted">
          {doneCount}/{testable.length} tuş denendi
        </span>
        <Button size="sm" variant="ghost" icon={<RotateCcw size={14} />} className="ml-auto" onClick={() => {
          setTested(new Set());
          setLog([]);
          setChatter(createChatterState());
        }}>
          Sıfırla
        </Button>
      </div>
      <div className="mx-auto w-full max-w-[1180px]">
        <KeyboardView keys={keys} labelFor={labelFor} pressed={pressed} tested={tested} heat={chatterOn ? heat : undefined} onSelect={onSelect} className="w-full select-none" />
      </div>
      <div className="rounded-xl border border-border bg-surface p-4 text-sm text-muted" data-testid="chatter-panel">
        <div className="flex flex-wrap items-center gap-3">
          <p className="font-semibold text-fg">Chatter testi</p>
          <Toggle checked={chatterOn} onChange={setChatterOn} label="Chatter testi" />
          {chatterOn && (
            <Button size="sm" variant="ghost" icon={<RotateCcw size={14} />} className="ml-auto" onClick={() => setChatter(createChatterState())}>
              Chatter sayaçlarını sıfırla
            </Button>
          )}
        </div>
        <p className="mt-2">
          Chatter, yıpranmış veya kirlenmiş bir anahtarın tek basışı iki ya da daha fazla basış olarak algılamasıdır (bas, bırak, birkaç milisaniye içinde yine bas).
          Şüpheli tuşa normal hızında yaklaşık 20 kez bas; gerçek çift basışlar genelde 80 ms'den uzun aralıklıdır, bu yüzden eşiğin altındaki aralıklar şüpheli sayılır.
          Bu test yalnızca bilgisayarın gördüğü tuş olaylarını kullanır; matris okuması (yaklaşık 25 ms aralıkla) chatter için fazla yavaştır.
        </p>
        {chatterOn && (
          <div className="mt-3 space-y-3">
            <div className="flex items-center gap-3">
              <span className="shrink-0">Eşik</span>
              <Slider value={threshold} min={CHATTER_MIN_MS} max={CHATTER_MAX_MS} onChange={setThreshold} label="Chatter eşiği (ms)" unit=" ms" />
            </div>
            <p className="text-[12px] font-semibold tracking-wide text-faint uppercase">Şüpheli tuşlar</p>
            {suspects.length === 0 ? (
              <p className="text-faint">Şimdilik şüpheli tuş yok. Tuşlara bas…</p>
            ) : (
              <ul className="space-y-1" data-testid="chatter-list">
                {suspects.map((s) => (
                  <li key={s.id} data-testid="chatter-item" className="flex flex-wrap items-center gap-x-3 rounded-md bg-danger-soft px-2 py-1 text-danger">
                    <span className="w-24 truncate font-mono font-semibold">{codeInfo.current.get(s.id)?.label ?? s.id}</span>
                    <span>{s.presses} basış</span>
                    <span>{s.chatters} chatter</span>
                    <span className="ml-auto">en kısa {s.shortestGap === null ? '-' : Math.round(s.shortestGap)} ms</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-xl border border-border bg-surface p-4 text-sm text-muted">
          <p className="font-semibold text-fg">Nasıl çalışır?</p>
          <p className="mt-1">
            Tuşlara bas; basılan tuş mavi, en az bir kez çalışan tuş yeşil olur. Firmware matris bilgisini paylaşıyorsa (VIA_INSECURE) Fn gibi
            bilgisayara hiç gitmeyen tuşlar da görünür; paylaşmıyorsa tuşlar bilgisayarın gördüğü olaylarla eşleştirilir.
          </p>
          {onSelect && <p className="mt-2 text-accent">Demo klavyede tuşlara tıklayarak da basabilirsin.</p>}
        </div>
        <div className="rounded-xl border border-border bg-surface p-4">
          <p className="mb-2 text-[12px] font-semibold tracking-wide text-faint uppercase">Bilgisayarın gördüğü son tuşlar</p>
          {log.length === 0 ? (
            <p className="text-sm text-faint">Bir tuşa bas…</p>
          ) : (
            <ul className="flex flex-wrap gap-1.5">
              {log.map((entry) => (
                <li key={entry.id} className="rounded-md border border-border bg-surface-2 px-2 py-1 font-mono text-xs">
                  <span className="text-fg">{entry.key === ' ' ? '␣' : entry.key}</span> <span className="text-faint">{entry.code}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
};
