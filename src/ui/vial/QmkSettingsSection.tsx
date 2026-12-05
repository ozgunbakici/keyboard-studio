import {useMemo, useState} from 'react';
import {setVialQmkSetting} from '@/state/vial';
import type {VialData} from '@/state/store';
import {Panel, Toggle} from '@/ui/components/ui';
import {readBoolField, visibleQmkGroups, writeBoolField, type QmkNumberField} from '@/vial/qmk-settings';

/** Number input that writes on blur or Enter. */
const NumberSetting = ({field, value, pending, onCommit}: {field: QmkNumberField; value: number; pending: boolean; onCommit: (value: number) => void}) => {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const parsed = Math.max(field.min, Math.min(field.max, Math.round(Number(draft))));
    setDraft(null);
    if (Number.isFinite(parsed) && draft.trim() !== '' && parsed !== value) onCommit(parsed);
  };
  return (
    <div className="flex items-center gap-2">
      <input
        type="number"
        min={field.min}
        max={field.max}
        aria-label={field.label}
        disabled={pending}
        value={draft ?? value}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
          if (event.key === 'Escape') setDraft(null);
        }}
        className="h-9 w-28 rounded-lg border border-border bg-surface px-2.5 text-sm outline-none focus:border-accent disabled:opacity-45"
      />
      {field.unit && <span className="text-xs text-faint">{field.unit}</span>}
    </div>
  );
};

export const QmkSettingsSection = ({id, vial}: {id: string; vial: VialData}) => {
  const groups = useMemo(() => visibleQmkGroups(vial.settings.supported, vial.settings.values), [vial.settings]);
  const [pending, setPending] = useState<Set<number>>(new Set());
  if (!groups.length) return null;

  const write = async (qsid: number, value: number) => {
    setPending((p) => new Set(p).add(qsid));
    await setVialQmkSetting(id, qsid, value);
    setPending((p) => {
      const next = new Set(p);
      next.delete(qsid);
      return next;
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <h2 className="px-1 text-[12px] font-semibold tracking-wide text-faint uppercase">QMK ayarları</h2>
      {groups.map((group) => (
        <Panel key={group.id} title={group.label}>
          <div className="flex flex-col">
            {group.fields.map((field, i) => {
              const value = vial.settings.values[field.qsid] ?? 0;
              const busy = pending.has(field.qsid);
              return (
                <div key={`${field.qsid}-${i}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border py-3 first:pt-0 last:border-0 last:pb-0">
                  <div className="min-w-0 flex-1 basis-56">
                    <div className="text-sm font-medium text-fg">{field.label}</div>
                    {field.hint && <div className="text-xs text-muted">{field.hint}</div>}
                  </div>
                  {field.kind === 'bool' ? (
                    <Toggle checked={readBoolField(field, value)} disabled={busy} label={field.label} onChange={(on) => void write(field.qsid, writeBoolField(field, value, on))} />
                  ) : (
                    <NumberSetting field={field} value={value} pending={busy} onCommit={(next) => void write(field.qsid, next)} />
                  )}
                </div>
              );
            })}
          </div>
        </Panel>
      ))}
    </div>
  );
};
