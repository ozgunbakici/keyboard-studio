import {useEffect, useRef, useState, type ReactNode} from 'react';
import {Archive, Cpu, FileUp, TriangleAlert, Usb} from 'lucide-react';
import {
  atmega32u4,
  builtinFirmware,
  flashFirmware,
  FirmwareError,
  loadBuiltinFirmware,
  loadFirmwareFile,
  requestDfuDevice,
  webUsbSupported,
  type AtmelDfu,
  type BuiltinFirmware,
  type FirmwareImage,
  type FlashProgress,
  type FlashStep,
} from '@/firmware';
import {saveBackup, setPane} from '@/state/actions';
import {toast, useSelectedData, useSelectedSession} from '@/state/store';
import {confirm} from '@/ui/components/Dialog';
import {Button, FileButton} from '@/ui/components/ui';

const stepLabels: Record<FlashStep, string> = {check: 'Kontrol', erase: 'Silme', write: 'Yazma', verify: 'Doğrulama', start: 'Başlatma'};
const maxSize = atmega32u4.flashSize - atmega32u4.bootloaderSize;
const number = new Intl.NumberFormat('tr-TR');

const errorText = (error: unknown) => (error instanceof Error ? error.message : 'Beklenmeyen bir hata oluştu.');
const shortHash = (hash: string) => `${hash.slice(0, 8)}…${hash.slice(-8)}`;

const Section = ({n, title, children}: {n: number; title: string; children: ReactNode}) => (
  <section className="rounded-xl border border-border bg-surface p-4">
    <h2 className="flex items-center gap-2 text-sm font-semibold">
      <span className="grid size-5 shrink-0 place-items-center rounded-full bg-accent-soft text-[11px] text-accent">{n}</span>
      {title}
    </h2>
    <div className="mt-2 flex flex-col gap-3 text-sm text-muted">{children}</div>
  </section>
);

const Alert = ({tone, children}: {tone: 'danger' | 'success' | 'warn'; children: ReactNode}) => (
  <div
    role={tone === 'success' ? 'status' : 'alert'}
    className={
      tone === 'danger'
        ? 'rounded-lg border border-danger/40 bg-danger-soft px-3 py-2.5 text-[13px] text-danger'
        : tone === 'success'
          ? 'rounded-lg border border-success/40 bg-success/15 px-3 py-2.5 text-[13px] text-success'
          : 'rounded-lg border border-macro/40 bg-macro-soft px-3 py-2.5 text-[13px] text-fg'
    }
  >
    {children}
  </div>
);

export const FirmwarePane = () => {
  const session = useSelectedSession();
  const data = useSelectedData();
  const supported = webUsbSupported();
  const [choice, setChoice] = useState<BuiltinFirmware['id'] | 'file' | null>(null);
  const [image, setImage] = useState<FirmwareImage | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [backedUp, setBackedUp] = useState(false);
  const [dfu, setDfu] = useState<AtmelDfu | null>(null);
  const [dfuInfo, setDfuInfo] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [progress, setProgress] = useState<FlashProgress | null>(null);
  const [flashing, setFlashing] = useState(false);
  const [done, setDone] = useState(false);
  const [flashError, setFlashError] = useState<string | null>(null);
  const loadToken = useRef(0);

  // Warn before leaving the page while the chip is being written.
  useEffect(() => {
    if (!flashing) return;
    const handler = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [flashing]);

  const ready = session?.status === 'ready' && !!data;
  const builtin = builtinFirmware.find((fw) => fw.id === choice);
  const mismatch = ready && builtin && session && session.vendorProductId !== builtin.vendorProductId;
  const busy = flashing || connecting;

  const choose = async (next: BuiltinFirmware['id'] | 'file', load: () => Promise<FirmwareImage>) => {
    const token = ++loadToken.current;
    setChoice(next);
    setImage(null);
    setLoadError(null);
    setDone(false);
    setFlashError(null);
    setLoading(true);
    try {
      const loaded = await load();
      if (token === loadToken.current) setImage(loaded);
    } catch (error) {
      if (token === loadToken.current) setLoadError(errorText(error));
    } finally {
      if (token === loadToken.current) setLoading(false);
    }
  };

  const connect = async () => {
    setConnecting(true);
    setFlashError(null);
    try {
      const device = await requestDfuDevice();
      if (!device) return;
      await dfu?.close().catch(() => undefined);
      const version = await device.bootloaderVersion();
      setDfu(device);
      setDfuInfo(`${device.productName} · yükleyici sürümü 0x${version.toString(16).padStart(2, '0')}`);
    } catch (error) {
      setDfu(null);
      setDfuInfo(null);
      setFlashError(errorText(error));
    } finally {
      setConnecting(false);
    }
  };

  const flash = async () => {
    if (!dfu || !image) return;
    const ok = await confirm({
      title: 'Firmware yüklensin mi?',
      body: (
        <>
          <p>
            <b>{image.name}</b> klavyeye yazılacak. Tuş haritası ve makrolar sıfırlanır; işlem sürerken USB kablosunu çıkarma ve sayfayı kapatma.
          </p>
          <p className="mt-2">Yükleyici (bootloader) bu işlemle bozulmaz; bir sorun olursa istediğin kadar yeniden deneyebilirsin.</p>
        </>
      ),
      confirmLabel: 'Firmware’i yükle',
      danger: true,
    });
    if (!ok) return;
    setFlashing(true);
    setFlashError(null);
    setDone(false);
    setProgress({step: 'check', done: 0, total: 1});
    try {
      await flashFirmware(dfu, image, setProgress);
      setDone(true);
      setDfu(null);
      setDfuInfo(null);
      await dfu.close().catch(() => undefined);
    } catch (error) {
      setFlashError(error instanceof FirmwareError || error instanceof Error ? error.message : errorText(error));
    } finally {
      setFlashing(false);
    }
  };

  const percent = progress && progress.total > 0 ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : 0;
  const tooLarge = image && image.size > maxSize;

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5 p-5">
      <section className="rounded-xl border border-border bg-surface p-4">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Cpu size={16} /> Firmware yükle
        </h2>
        <p className="mt-1 text-sm text-muted">
          Klavyene yeni bir QMK firmware’i USB üzerinden, QMK Toolbox gibi doğrudan tarayıcıda yazar. Şimdilik yalnızca Atmel DFU yükleyicisi olan
          ATmega32u4’lü klavyeler (ör. WT60-H1) desteklenir.
        </p>
        {!supported && (
          <div className="mt-3">
            <Alert tone="warn">
              <b>Bu tarayıcı WebUSB’yi desteklemiyor.</b> Firmware yüklemek için bilgisayarda Chrome, Edge veya Opera gerekir; Safari, Firefox ve telefon
              tarayıcıları çalışmaz.
            </Alert>
          </div>
        )}
      </section>

      <Section n={1} title="Firmware seç">
        <div role="radiogroup" aria-label="Firmware" className="flex flex-col gap-2">
          {builtinFirmware.map((fw) => (
            <label
              key={fw.id}
              className={`flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 ${choice === fw.id ? 'border-accent bg-accent-soft' : 'border-border bg-surface-2 hover:border-border-strong'} ${busy ? 'pointer-events-none opacity-60' : ''}`}
            >
              <input
                type="radio"
                name="firmware"
                className="mt-1 accent-[var(--color-accent)]"
                checked={choice === fw.id}
                disabled={busy}
                onChange={() => void choose(fw.id, () => loadBuiltinFirmware(fw))}
              />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium text-fg">{fw.title}</span>
                <span className="block text-[13px]">{fw.description}</span>
                <span className="block text-xs text-faint">
                  {fw.keyboard} · SHA-256 <code>{shortHash(fw.sha256)}</code>
                </span>
              </span>
            </label>
          ))}
          <div className={`flex items-center gap-3 rounded-lg border px-3 py-2.5 ${choice === 'file' ? 'border-accent bg-accent-soft' : 'border-border bg-surface-2'}`}>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-fg">Kendi .hex dosyam</div>
              <div className="text-xs text-faint">Kendi derlediğin ya da indirdiğin bir QMK firmware’i (Intel HEX).</div>
            </div>
            {busy ? (
              <Button size="sm" icon={<FileUp size={14} />} disabled>
                Dosya seç
              </Button>
            ) : (
              <FileButton size="sm" accept=".hex,text/plain" icon={<FileUp size={14} />} onFile={(file) => void choose('file', () => loadFirmwareFile(file))}>
                Dosya seç
              </FileButton>
            )}
          </div>
        </div>
        {loading && <div className="text-xs text-faint">Firmware okunuyor…</div>}
        {loadError && <Alert tone="danger">{loadError}</Alert>}
        {image && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-lg bg-surface-2 px-3 py-2.5 text-[13px]" data-testid="firmware-info">
            <dt className="text-faint">Dosya</dt>
            <dd className="min-w-0 break-all text-fg">{image.name}</dd>
            <dt className="text-faint">Boyut</dt>
            <dd className={tooLarge ? 'text-danger' : 'text-fg'}>
              {number.format(image.size)} / {number.format(maxSize)} bayt
            </dd>
            <dt className="text-faint">SHA-256</dt>
            <dd className="min-w-0 break-all font-mono text-xs text-fg">{image.sha256}</dd>
          </dl>
        )}
      </Section>

      <Section n={2} title="Önce yedek al">
        <p>
          Firmware yüklemek klavyenin tuş haritasını ve makrolarını sıfırlar. Yüklemeden sonra geri yükleyebilmek için yedek al. Adlı düzenlerin için{' '}
          <b>Profiller</b> de aynı işi görür.
        </p>
        {ready && session ? (
          <div className="flex flex-wrap items-center gap-3 rounded-lg bg-surface-2 px-3 py-2.5">
            <span className="min-w-0 flex-1 text-[13px] text-fg">
              Bağlı klavye: <b>{data?.name ?? session.productName}</b>
              {backedUp && <span className="ml-2 text-success">Yedek alındı.</span>}
            </span>
            <Button
              size="sm"
              icon={<Archive size={14} />}
              disabled={busy}
              onClick={async () => {
                const id = await saveBackup(session.id, 'Firmware yüklemeden önce');
                if (id) {
                  setBackedUp(true);
                  toast('Yedek alındı.', 'success');
                }
              }}
            >
              Yedek al
            </Button>
          </div>
        ) : (
          <p className="text-[13px] text-faint">Şu an hazır bir klavye bağlı değil; yedek almak istersen önce klavyeyi Klavye Stüdyo’ya bağla.</p>
        )}
        {mismatch && (
          <Alert tone="warn">
            <span className="flex items-start gap-2">
              <TriangleAlert size={15} className="mt-0.5 shrink-0 text-macro" />
              <span>
                Seçtiğin firmware <b>{builtin.keyboard}</b> için; bağlı klavye <b>{data?.name ?? session?.productName}</b>. Yanlış firmware yüklenen klavyenin
                tuşları çalışmaz; yükleyici bozulmadığı için doğru firmware’i yükleyerek düzeltilir.
              </span>
            </span>
          </Alert>
        )}
        <div>
          <button type="button" disabled={busy} onClick={() => setPane('backups')} className="text-[13px] font-medium text-accent hover:underline disabled:opacity-45">
            Yedekler
          </button>
        </div>
      </Section>

      <Section n={3} title="Klavyeyi yükleme moduna al">
        <p>Klavye “ATmega32U4 DFU” olarak görünene dek şunlardan biriyle yükleme moduna geçer (WT60-H1):</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>USB kablosunu çıkar, sol üstteki <b>Esc</b> tuşunu basılı tutarak yeniden tak.</li>
          <li>Ya da PCB’nin arkasındaki <b>RESET</b> düğmesine bas.</li>
          <li>Ya da “Bootloader” (QK_BOOT) atanmış bir tuşa bas.</li>
        </ul>
        <details className="rounded-lg bg-surface-2 px-3 py-2 text-[13px]">
          <summary className="cursor-pointer font-medium text-fg">Windows, Linux ve macOS notları</summary>
          <div className="mt-2 flex flex-col gap-2">
            <p>
              <b>Windows:</b> ilk seferde “ATmega32U4 DFU” aygıtına WinUSB sürücüsü gerekir. <b>Zadig</b> ile kur (zadig.akeo.ie): Options → List All Devices,
              listeden ATmega32U4’ü seç, sürücü olarak WinUSB’yi seçip Install/Replace Driver’a bas. QMK Toolbox daha sonra aygıtı görmezse onun Tools → Install Drivers seçeneği sürücüyü geri kurar.
            </p>
            <p>
              <b>Linux:</b> aygıta erişim için 03eb:2ff4 için bir udev kuralı gerekir, örn.{' '}
              <code className="break-all">SUBSYSTEM=="usb", ATTR&#123;idVendor&#125;=="03eb", ATTR&#123;idProduct&#125;=="2ff4", MODE="0666"</code>
            </p>
            <p>
              <b>macOS:</b> ek bir şey gerekmez.
            </p>
          </div>
        </details>
      </Section>

      <Section n={4} title="Yükle">
        <div className="flex flex-wrap items-center gap-3">
          <Button icon={<Usb size={15} />} disabled={!supported || busy} onClick={() => void connect()}>
            {dfu ? 'Başka yükleyiciye bağlan' : 'Yükleyiciye bağlan'}
          </Button>
          {dfuInfo && (
            <span className="text-[13px] text-fg" data-testid="dfu-info">
              Bağlandı: {dfuInfo}
            </span>
          )}
        </div>
        <div>
          <Button variant="danger" disabled={!supported || !dfu || !image || !!tooLarge || busy} onClick={() => void flash()}>
            Firmware’i yükle
          </Button>
        </div>
        {flashing && progress && (
          <div className="flex flex-col gap-1" data-testid="flash-progress">
            <div className="flex justify-between text-[13px] text-fg">
              <span>{stepLabels[progress.step]}</span>
              <span>%{percent}</span>
            </div>
            <div
              role="progressbar"
              aria-label={stepLabels[progress.step]}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
              className="h-2 overflow-hidden rounded-full bg-surface-3"
            >
              <div className="h-full bg-accent transition-[width]" style={{width: `${percent}%`}} />
            </div>
            <div className="text-xs text-faint">Kabloyu çıkarma ve sayfayı kapatma.</div>
          </div>
        )}
        {done && (
          <Alert tone="success">
            <b>Yüklendi; klavye yeniden başlıyor.</b>
            <ol className="mt-1 list-decimal space-y-0.5 pl-5">
              <li>Klavyeyi Klavye Stüdyo’da yeniden bağla (izin verdiğin klavyeler kendiliğinden bağlanır).</li>
              <li>Aldığın yedeği ya da profilini geri yükle.</li>
              <li>Fare tuşları açık firmware yüklediysen Fare sekmesindeki uyarı kaybolur.</li>
            </ol>
          </Alert>
        )}
        {flashError && (
          <Alert tone="danger">
            <div>{flashError}</div>
            <div className="mt-1 text-xs">Yükleyici bu işlemle bozulmaz; istediğin kadar yeniden deneyebilirsin.</div>
            <div className="mt-2">
              <Button size="sm" disabled={busy} onClick={() => setFlashError(null)}>
                Tekrar dene
              </Button>
            </div>
          </Alert>
        )}
      </Section>
    </div>
  );
};
