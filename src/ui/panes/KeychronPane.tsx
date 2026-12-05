import {Magnet, RefreshCw} from 'lucide-react';
import {refreshKeychron} from '@/state/keychron';
import {useSelectedData, useSelectedSession} from '@/state/store';
import {Button, EmptyState} from '@/ui/components/ui';
import {HeSection} from '@/ui/keychron/HeSection';
import {DebounceSection, SnapClickSection, SystemSection} from '@/ui/keychron/MiscSections';

export const KeychronPane = () => {
  const data = useSelectedData();
  const session = useSelectedSession();
  const k = data?.keychron;
  if (!data || !session) return null;
  if (!k) {
    return (
      <EmptyState icon={<Magnet size={30} />} title="Keychron ayarları yok">
        Bu klavye Keychron'a özel ayarlarını bildirmiyor. Bu bölüm yalnızca desteklenen Keychron modellerinde görünür.
      </EmptyState>
    );
  }

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 p-3 sm:p-5">
      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 truncate text-xs text-faint">{k.features.firmwareVersion ? `Firmware ${k.features.firmwareVersion}` : 'Keychron klavye'}</p>
        <Button size="sm" variant="ghost" icon={<RefreshCw size={13} />} disabled={k.loading} onClick={() => void refreshKeychron(session.id)}>
          Yeniden oku
        </Button>
      </div>
      {k.loading && <p className="rounded-lg border border-border bg-surface px-4 py-3 text-sm text-muted">Keychron ayarları okunuyor…</p>}
      {k.error && <p className="rounded-lg bg-danger-soft px-4 py-3 text-sm text-danger">{k.error}</p>}
      {!k.loading && (
        <>
          {k.he && <HeSection id={session.id} k={k} />}
          <DebounceSection id={session.id} k={k} />
          <SnapClickSection id={session.id} k={k} />
          <SystemSection id={session.id} k={k} />
          {!k.he && !k.debounce && !k.snapClick && !k.nkro && !k.reportRate && !k.wirelessLpm && !k.error && <p className="text-sm text-faint">Bu klavyede ayarlanabilir Keychron özelliği bulunamadı.</p>}
        </>
      )}
    </div>
  );
};
