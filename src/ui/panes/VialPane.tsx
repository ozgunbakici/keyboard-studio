import {RefreshCw, Wrench} from 'lucide-react';
import {refreshVial} from '@/state/vial';
import {useSelectedData, useSelectedSession} from '@/state/store';
import {Button, EmptyState} from '@/ui/components/ui';
import {AltRepeatSection, ComboSection, KeyOverrideSection, TapDanceSection} from '@/ui/vial/EntrySections';
import {QmkSettingsSection} from '@/ui/vial/QmkSettingsSection';
import {UnlockSection} from '@/ui/vial/UnlockSection';

export const VialPane = () => {
  const data = useSelectedData();
  const session = useSelectedSession();
  const vial = data?.vial;
  if (!data || !session) return null;
  if (!vial) {
    return (
      <EmptyState icon={<Wrench size={30} />} title="Vial ayarları yok">
        Bu klavye Vial firmware’i çalıştırmıyor. Bu bölüm yalnızca Vial klavyelerde görünür.
      </EmptyState>
    );
  }
  const id = session.id;
  const nothing =
    !vial.counts.tapDance && !vial.counts.combo && !vial.counts.keyOverride && !vial.counts.altRepeatKey && !vial.settings.supported.length;

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 p-3 sm:p-5">
      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 truncate text-xs text-faint">Vial protokolü {vial.protocol}</p>
        <Button size="sm" variant="ghost" icon={<RefreshCw size={13} />} disabled={vial.unlockInProgress && !vial.unlocked} onClick={() => void refreshVial(id)}>
          Yeniden oku
        </Button>
      </div>
      {vial.error && <p className="rounded-lg bg-danger-soft px-4 py-3 text-sm text-danger">{vial.error}</p>}
      <UnlockSection id={id} data={data} vial={vial} />
      <TapDanceSection id={id} vial={vial} />
      <ComboSection id={id} vial={vial} />
      <KeyOverrideSection id={id} vial={vial} layerCount={data.layerCount} />
      <AltRepeatSection id={id} vial={vial} />
      <QmkSettingsSection id={id} vial={vial} />
      {nothing && !vial.error && <p className="text-sm text-faint">Bu klavye ek Vial özelliği bildirmiyor.</p>}
    </div>
  );
};
