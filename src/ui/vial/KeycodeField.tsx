import {useState} from 'react';
import {keyLabel} from '@/keycodes/labels';
import {Button, cx} from '@/ui/components/ui';
import {Dialog} from '@/ui/components/Dialog';
import {useLabelContext} from '@/ui/hooks';
import {KeycodePicker} from '@/ui/picker/KeycodePicker';

/** A keycode shown as a button; clicking opens the regular keycode picker in a dialog. */
export const KeycodeField = ({label, value, onChange, disabled}: {label: string; value: number; onChange: (value: number) => void; disabled?: boolean}) => {
  const [open, setOpen] = useState(false);
  const ctx = useLabelContext();
  const shown = value ? keyLabel(value, ctx) : null;
  const pick = (next: number) => {
    onChange(next);
    setOpen(false);
  };
  return (
    <>
      <button
        type="button"
        disabled={disabled}
        aria-label={`${label}: ${shown ? shown.code : 'boş'}`}
        title={shown?.title ?? 'Boş: tıklayıp bir tuş seç'}
        onClick={() => setOpen(true)}
        className={cx(
          'flex h-9 min-w-0 items-center gap-2 rounded-lg border border-border bg-surface-2 px-2.5 text-left text-sm hover:border-border-strong disabled:opacity-45',
          !shown && 'text-faint',
        )}
      >
        <span className="min-w-0 flex-1 truncate font-medium">{shown ? shown.main.replace(/\n/g, ' ') : 'Boş'}</span>
        {shown && <code className="hidden shrink-0 font-mono text-[11px] text-faint sm:inline">{shown.code}</code>}
      </button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={label}
        wide
        footer={
          <>
            <Button variant="ghost" onClick={() => pick(0)}>
              Boşalt
            </Button>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Vazgeç
            </Button>
          </>
        }
      >
        <div className="-mx-5 -my-4 flex h-[60vh] min-h-0 flex-col">
          <KeycodePicker onPick={pick} currentValue={value || undefined} />
        </div>
      </Dialog>
    </>
  );
};
