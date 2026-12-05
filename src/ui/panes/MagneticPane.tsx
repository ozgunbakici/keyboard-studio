import {Gauge, Plug, RefreshCw, Sparkles, Unplug} from 'lucide-react';
import {useEffect, useMemo, useState} from 'react';
import {commonSettings, connectHe, connectHeDemo, disconnectHe, reconnectHe, refreshHe, selectHeProfile, setHeKeys, useHe} from '@/state/he';
import {Badge, Button, Panel} from '@/ui/components/ui';
import {KeySection} from '@/ui/magnetic/KeySection';
import {SettingsFields} from '@/ui/magnetic/SettingsFields';

const GUIDE_URL = 'https://github.com/ozgunbakici/keyboard-studio/blob/main/docs/hid-kayit.md';

const Experimental = () => (
  <div className="rounded-lg border border-border bg-surface px-4 py-3 text-sm text-muted">
    <Badge tone="macro">Deneysel</Badge>
    <span className="ml-2">Komutlar üreticinin sitesinden çıkarıldı; gerçek klavyede henüz doğrulanmadı. Sıfırlama, kalibrasyon ve firmware komutları hiçbir zaman gönderilmez.</span>{' '}
    <a href={GUIDE_URL} target="_blank" rel="noreferrer" className="whitespace-nowrap text-accent underline">
      Yardım et: HID kaydı
    </a>
  </div>
);

const Disconnected = ({connecting}: {connecting: boolean}) => {
  const hasHid = typeof navigator !== 'undefined' && 'hid' in navigator;
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4 p-3 sm:p-5">
      <div className="flex flex-col items-center gap-2 pt-4 text-center">
        <Gauge size={30} className="text-faint" />
        <h2 className="text-base font-semibold">Manyetik klavye</h2>
        <p className="text-sm text-muted">
          VIA kullanmayan manyetik (Hall effect) klavyelerin basış noktasını ve Rapid Trigger ayarlarını buradan değiştirebilirsin: Wraith W75 / W60, Geonworks Venom 60 HE ve Gateron GT60 Pro.
        </p>
      </div>
      <Experimental />
      <div className="flex flex-wrap justify-center gap-2">
        <Button variant="primary" icon={<Plug size={15} />} disabled={connecting || !hasHid} onClick={() => void connectHe()}>
          Klavyeyi bağla
        </Button>
        <Button icon={<Sparkles size={15} />} disabled={connecting} onClick={() => void connectHeDemo('wraith')}>
          Demo Wraith W75
        </Button>
        <Button icon={<Sparkles size={15} />} disabled={connecting} onClick={() => void connectHeDemo('sharpkb')}>
          Demo Venom 60 HE
        </Button>
        <Button icon={<Sparkles size={15} />} disabled={connecting} onClick={() => void connectHeDemo('gateron')}>
          Demo Gateron GT60 Pro
        </Button>
      </div>
      {!hasHid && <p className="text-center text-xs text-muted">Bu tarayıcı WebHID desteklemiyor. Gerçek klavye için bilgisayarda Chrome, Edge veya Opera kullan; demolar her tarayıcıda çalışır.</p>}
      {connecting && <p className="text-center text-sm text-muted">Bağlanıyor…</p>}
    </div>
  );
};

export const MagneticPane = () => {
  const {status, info, keys, profiles, busy, error} = useHe();
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const common = useMemo(() => commonSettings(keys), [keys]);

  useEffect(() => {
    void reconnectHe();
  }, []);
  // A different board or profile starts with a clean selection.
  useEffect(() => setSelected(new Set()), [info?.modelCode, profiles?.current]);

  if (status !== 'ready' || !info || !common) return <Disconnected connecting={status === 'connecting'} />;

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 p-3 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium" data-testid="he-model">
            {info.model}
          </p>
          <p className="truncate text-xs text-faint">{info.firmware ? `Firmware ${info.firmware}` : 'Firmware bilinmiyor'}</p>
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="ghost" icon={<RefreshCw size={13} />} disabled={busy} onClick={() => void refreshHe()}>
            Yeniden oku
          </Button>
          <Button size="sm" icon={<Unplug size={13} />} onClick={() => void disconnectHe()}>
            Bağlantıyı kes
          </Button>
        </div>
      </div>
      <Experimental />
      {error && <p className="rounded-lg bg-danger-soft px-4 py-3 text-sm text-danger">{error}</p>}
      <Panel title="Manyetik tuşlar (Hall effect)">
        <div className="flex flex-col gap-5">
          {profiles &&
            (profiles.switchable ? (
              <div className="flex flex-wrap gap-2" role="group" aria-label="Profiller">
                {Array.from({length: profiles.count}, (_, i) => (
                  <Button key={i} size="sm" variant={i === profiles.current ? 'primary' : 'secondary'} aria-pressed={i === profiles.current} disabled={busy} onClick={() => i !== profiles.current && void selectHeProfile(i)}>
                    Profil {i + 1}
                  </Button>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted">Etkin profil: {profiles.current + 1} (klavyeden değiştirilir)</p>
            ))}
          <section className="flex flex-col gap-3 border-t border-border pt-4 first:border-t-0 first:pt-0">
            <h3 className="text-[12px] font-semibold tracking-wide text-faint uppercase">Tüm tuşlar</h3>
            <p className="text-xs text-muted">Gösterilen değerler çoğu tuşun paylaştığı değerlerdir. Değiştirince tüm tuşlara uygulanır; değişiklikler hemen etkili olur ve klavyede saklanır.</p>
            <SettingsFields info={info} values={common} scope="Genel" onChange={(patch) => void setHeKeys('all', patch)} />
          </section>
          <KeySection info={info} keys={keys} selected={selected} setSelected={setSelected} />
        </div>
      </Panel>
    </div>
  );
};
