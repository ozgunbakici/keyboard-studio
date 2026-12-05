import {useMemo, useState} from 'react';
import {Lock, LockOpen} from 'lucide-react';
import {visibleKeys, type RenderKey} from '@/definitions/geometry';
import {keyLabel} from '@/keycodes/labels';
import {cancelVialUnlock, lockVial, startVialUnlock} from '@/state/vial';
import type {KeyboardData, VialData} from '@/state/store';
import {Badge, Button} from '@/ui/components/ui';
import {Dialog} from '@/ui/components/Dialog';
import {useLabelContext} from '@/ui/hooks';
import {KeyboardView} from '@/ui/keyboard/KeyboardView';

const UnlockDialog = ({id, data, vial, open, onClose}: {id: string; data: KeyboardData; vial: VialData; open: boolean; onClose: () => void}) => {
  const keys = useMemo(() => visibleKeys(data.definition, data.layoutOptions), [data.definition, data.layoutOptions]);
  const pressed = useMemo(() => new Set((vial.unlock?.keys.length ? vial.unlock.keys : vial.unlockKeys).map((k) => `${k.row},${k.col}`)), [vial.unlock, vial.unlockKeys]);
  const ctx = useLabelContext();
  // Base-layer legends, so the user can find the keys to hold.
  const labelFor = (key: RenderKey) => (key.hasMatrix ? keyLabel(data.keymap[0]?.[key.row * data.matrix.cols + key.col] ?? 0, ctx) : undefined);
  const progress = vial.unlock ? Math.round(((vial.unlock.max - vial.unlock.counter) / Math.max(1, vial.unlock.max)) * 100) : 0;
  const cancel = () => {
    cancelVialUnlock(id);
    onClose();
  };
  return (
    <Dialog
      open={open}
      onClose={cancel}
      wide
      title="Klavyenin kilidini aç"
      footer={
        <Button variant="ghost" onClick={cancel}>
          Vazgeç
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <p>Klavyedeki vurgulanmış tuşları aynı anda basılı tut. Çubuk dolunca kilit açılır; tuşları erken bırakırsan sayaç başa döner.</p>
        <KeyboardView keys={keys} pressed={pressed} labelFor={labelFor} className="max-h-[34vh] w-full select-none" ariaLabel="Kilidi açmak için basılı tutulacak tuşlar" />
        <div>
          <div className="mb-1 flex justify-between text-[12px] text-faint">
            <span>{vial.unlock ? 'Basılı tutuluyor…' : 'Başlıyor…'}</span>
            <span className="font-mono tabular-nums">{progress}%</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-surface-3" role="progressbar" aria-label="Kilit açma ilerlemesi" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
            <div className="h-full rounded-full bg-accent transition-[width]" style={{width: `${progress}%`}} />
          </div>
        </div>
        <p className="text-xs text-faint">
          Vazgeçersen klavye, tuşlar yeterince basılı tutulana ya da USB’den çıkarılana kadar kilit açma modunda kalır; bu sırada ayar yazılamaz. Firmware’de bu modu iptal eden bir komut yok.
        </p>
      </div>
    </Dialog>
  );
};

/** Lock banner: explains the lock and runs the unlock flow. */
export const UnlockSection = ({id, data, vial}: {id: string; data: KeyboardData; vial: VialData}) => {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const start = async () => {
    setOpen(true);
    const ok = await startVialUnlock(id);
    if (ok) setOpen(false);
  };

  if (vial.unlocked) {
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-surface px-4 py-3">
        <LockOpen size={18} className="text-success" />
        <Badge tone="success">Kilitli değil</Badge>
        <span className="min-w-0 flex-1 text-sm text-muted">Makro yazma, tuş testi ve güvenlik tuşları açık.</span>
        <Button
          size="sm"
          icon={<Lock size={14} />}
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            await lockVial(id);
            setBusy(false);
          }}
        >
          Kilitle
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-macro/40 bg-macro-soft px-4 py-3">
      <div className="flex flex-wrap items-center gap-3">
        <Lock size={18} className="text-macro" />
        <Badge tone="macro">Kilitli</Badge>
        <span className="min-w-0 flex-1 text-sm">Kilitliyken matris testi, makro yazma ve bazı güvenlik tuşları (ör. RESET) kapalı.</span>
        <Button size="sm" variant="primary" icon={<LockOpen size={14} />} onClick={() => void start()}>
          Kilidi aç
        </Button>
      </div>
      {vial.unlockInProgress && !vial.unlock && !open && (
        <p className="text-xs text-muted">Klavye kilit açma modunda bekliyor ve ayar yazmıyor olabilir: işaretli tuşları basılı tut ya da USB’den çıkarıp tak.</p>
      )}
      <UnlockDialog id={id} data={data} vial={vial} open={open} onClose={() => setOpen(false)} />
    </div>
  );
};
