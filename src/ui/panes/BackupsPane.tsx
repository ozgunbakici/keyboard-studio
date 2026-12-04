import {useMemo, useState} from 'react';
import {Archive, BookmarkPlus, Check, Download, FileUp, Pencil, RotateCcw, Trash2} from 'lucide-react';
import {isBackupFile, isViaSaveFile, toViaSaveFile} from '@/state/backup';
import {deleteProfile, profileFromBackup, renameProfile, restoreBackup, saveBackup, saveProfile, snapshot, useLastProfiles} from '@/state/actions';
import {activeProfile, findProfile, PROFILE_NAME_MAX, profileNameError, profilesFor} from '@/state/profiles';
import {toast, useSelectedData, useSelectedSession} from '@/state/store';
import {db, type StoredBackup} from '@/storage/db';
import {confirm, Dialog} from '@/ui/components/Dialog';
import {Badge, Button, EmptyState, FileButton, IconButton, downloadJson, slug} from '@/ui/components/ui';
import {confirmApplyProfile, confirmOverwrite, useLive} from '@/ui/panes/ProfileMenu';

const dateText = (time: number) =>
  new Intl.DateTimeFormat('tr-TR', {day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'}).format(time);

type NameRequest = {title: string; initial: string; confirmLabel: string; submit: (name: string) => Promise<unknown>};

/** Asks for a profile name. */
const NameDialog = ({request, onClose}: {request: NameRequest | null; onClose: () => void}) => {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState<NameRequest | null>(null);
  // Start from the request's name each time the dialog opens.
  if (request !== opened) {
    setOpened(request);
    setName(request?.initial ?? '');
    setError(null);
  }
  const submit = () => {
    const problem = profileNameError(name);
    if (problem) {
      setError(problem);
      return;
    }
    onClose();
    void request?.submit(name);
  };
  return (
    <Dialog
      open={!!request}
      onClose={onClose}
      title={request?.title ?? ''}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Vazgeç
          </Button>
          <Button variant="primary" onClick={submit}>
            {request?.confirmLabel}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <input
          autoFocus
          value={name}
          maxLength={PROFILE_NAME_MAX}
          onChange={(event) => {
            setName(event.target.value);
            setError(null);
          }}
          aria-label="Profil adı"
          placeholder="Profil adı (ör. Python, Oyun)"
          className="h-9 rounded-lg border border-border bg-surface-2 px-3 text-sm text-fg outline-none focus:border-accent"
        />
        {error && (
          <div role="alert" className="text-xs text-danger">
            {error}
          </div>
        )}
      </form>
    </Dialog>
  );
};

export const BackupsPane = () => {
  const session = useSelectedSession();
  const data = useSelectedData();
  const backups = useLive(() => db.backups.orderBy('createdAt').reverse().toArray(), []) ?? [];
  const [label, setLabel] = useState('');
  const [naming, setNaming] = useState<NameRequest | null>(null);
  const ready = session?.status === 'ready' && !!data;
  const vendorProductId = session?.vendorProductId;

  const profiles = profilesFor(backups, vendorProductId);
  const lastUsed = useLastProfiles((s) => (vendorProductId === undefined ? undefined : s[vendorProductId]));
  const current = useMemo(() => (ready && session ? snapshot(session.id) : null), [ready, session, data]);
  const active = activeProfile(profiles, current, lastUsed);
  const forThisKeyboard = backups.filter((b) => b.vendorProductId === vendorProductId && !b.profile);
  const others = backups.filter((b) => b.vendorProductId !== vendorProductId);

  const restore = async (file: unknown, name: string) => {
    if (!ready) {
      toast('Geri yüklemek için önce klavyeyi bağla.', 'error');
      return;
    }
    if (!isBackupFile(file) && !isViaSaveFile(file)) {
      toast('Bu dosya tanınan bir yedek değil (Klavye Stüdyo yedeği ya da VIA .layout.json bekleniyor).', 'error');
      return;
    }
    if (
      await confirm({
        title: 'Yedek geri yüklensin mi?',
        body: `“${name}” klavyeye yazılacak: tuş haritası, knob, makrolar${isBackupFile(file) ? ', dizilim ve ışık ayarları' : ''}. Mevcut hâl önce otomatik yedeklenir.`,
        confirmLabel: 'Geri yükle',
      })
    ) {
      await restoreBackup(file);
    }
  };

  /** Runs a profile save after asking when it would replace another profile. */
  const withOverwriteCheck = async (vid: number, name: string, exceptId: number | undefined, save: () => Promise<unknown>) => {
    const clash = findProfile(backups, vid, name);
    if (clash && clash.id !== exceptId && !(await confirmOverwrite(clash.label))) return;
    await save();
  };

  const downloadButtons = (backup: StoredBackup) => (
    <>
      <IconButton label="JSON olarak indir" onClick={() => downloadJson(`${slug(backup.deviceName)}-${slug(backup.label || 'yedek')}.klavye.json`, backup.data)}>
        <Download size={15} />
      </IconButton>
      <IconButton
        label="VIA formatında indir (.layout.json)"
        onClick={() => downloadJson(`${slug(backup.deviceName)}.layout.json`, toViaSaveFile(backup.data))}
      >
        <span className="text-[10px] font-bold">VIA</span>
      </IconButton>
    </>
  );

  const details = (backup: StoredBackup) => (
    <div className="text-xs text-faint">
      {backup.deviceName} · {dateText(backup.createdAt)} · {backup.data.layers.length} katman
      {backup.data.macros ? ` · ${backup.data.macros.expressions.filter(Boolean).length} makro` : ''}
    </div>
  );

  const profileRow = (profile: StoredBackup) => {
    const on = active?.profile.id === profile.id;
    const changed = on && !!active?.changed;
    return (
      <li key={profile.id} data-profile={profile.label} className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3 last:border-0">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-sm font-medium">{profile.label}</span>
            {on && <Badge tone={changed ? 'macro' : 'accent'}>{changed ? 'değişti' : 'etkin'}</Badge>}
          </div>
          {details(profile)}
        </div>
        <div className="flex items-center gap-1">
          <Button
            size="sm"
            icon={<Check size={14} />}
            disabled={!ready || (on && !changed)}
            onClick={() => void confirmApplyProfile(profile, on)}
          >
            Uygula
          </Button>
          <IconButton
            label="Yeniden adlandır"
            onClick={() =>
              setNaming({
                title: 'Profili yeniden adlandır',
                initial: profile.label,
                confirmLabel: 'Kaydet',
                submit: (name) => withOverwriteCheck(profile.vendorProductId, name, profile.id, () => renameProfile(profile.id!, name)),
              })
            }
          >
            <Pencil size={15} />
          </IconButton>
          {downloadButtons(profile)}
          <IconButton
            label="Profili sil"
            onClick={async () => {
              if (await confirm({title: `“${profile.label}” profili silinsin mi?`, body: 'Bu işlem geri alınamaz.', confirmLabel: 'Sil', danger: true})) {
                await deleteProfile(profile.id!);
              }
            }}
          >
            <Trash2 size={15} />
          </IconButton>
        </div>
      </li>
    );
  };

  const row = (backup: StoredBackup) => (
    <li key={backup.id} className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3 last:border-0">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-sm font-medium">{backup.label || 'Yedek'}</span>
          {backup.automatic && <Badge>otomatik</Badge>}
          {backup.profile && <Badge tone="accent">profil</Badge>}
        </div>
        {details(backup)}
      </div>
      <div className="flex items-center gap-1">
        {backup.vendorProductId === vendorProductId && (
          <Button size="sm" icon={<RotateCcw size={14} />} disabled={!ready} onClick={() => void restore(backup.data, backup.label)}>
            Geri yükle
          </Button>
        )}
        {!backup.automatic && !backup.profile && (
          <IconButton
            label="Profil yap"
            onClick={() =>
              setNaming({
                title: 'Yedekten profil yap',
                initial: backup.label,
                confirmLabel: 'Profil yap',
                submit: (name) => withOverwriteCheck(backup.vendorProductId, name, undefined, () => profileFromBackup(backup.id!, name)),
              })
            }
          >
            <BookmarkPlus size={15} />
          </IconButton>
        )}
        {downloadButtons(backup)}
        <IconButton
          label="Sil"
          onClick={async () => {
            if (await confirm({title: 'Yedek silinsin mi?', body: 'Bu işlem geri alınamaz.', confirmLabel: 'Sil', danger: true})) {
              await db.backups.delete(backup.id!);
            }
          }}
        >
          <Trash2 size={15} />
        </IconButton>
      </div>
    </li>
  );

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-5 p-5">
      <section className="rounded-xl border border-border bg-surface p-4">
        <h2 className="text-sm font-semibold">Yeni yedek</h2>
        <p className="mt-1 text-sm text-muted">
          Tuş haritası, knob, dizilim seçenekleri, makrolar ve ışık ayarları birlikte kaydedilir. Klavye her bağlandığında da günde iki kez otomatik
          yedek alınır.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <input
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            placeholder="Yedek adı (ör. Kod düzeni)"
            className="h-9 min-w-56 flex-1 rounded-lg border border-border bg-surface-2 px-3 text-sm outline-none focus:border-accent"
          />
          <Button
            variant="primary"
            icon={<Archive size={15} />}
            disabled={!ready}
            onClick={async () => {
              if (!session) return;
              const id = await saveBackup(session.id, label.trim() || 'Elle alınan yedek');
              if (id) {
                toast('Yedek alındı.', 'success');
                setLabel('');
              }
            }}
          >
            Yedek al
          </Button>
          <Button
            icon={<Download size={15} />}
            disabled={!ready}
            onClick={() => {
              if (!session) return;
              const file = snapshot(session.id);
              if (file) downloadJson(`${slug(file.keyboard.name)}.layout.json`, toViaSaveFile(file));
            }}
          >
            VIA dosyası indir
          </Button>
          <FileButton
            accept=".json,application/json"
            icon={<FileUp size={15} />}
            onFile={async (file) => {
              try {
                await restore(JSON.parse(await file.text()), file.name);
              } catch {
                toast(`${file.name} okunamadı.`, 'error');
              }
            }}
          >
            Dosyadan geri yükle
          </FileButton>
        </div>
      </section>

      {session && (
        <section className="rounded-xl border border-border bg-surface" aria-label="Profiller">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold">Profiller</h2>
              <p className="text-xs text-muted">Adlı düzenler (ör. Python, Oyun). Tuş haritasının üstündeki Profil menüsünden tek tıkla geçilir.</p>
            </div>
            <Button
              size="sm"
              icon={<BookmarkPlus size={14} />}
              disabled={!ready}
              onClick={() =>
                setNaming({
                  title: 'Şu anki düzeni profil olarak kaydet',
                  initial: '',
                  confirmLabel: 'Kaydet',
                  submit: (name) => withOverwriteCheck(session.vendorProductId, name, undefined, () => saveProfile(session.id, name)),
                })
              }
            >
              Yeni profil
            </Button>
          </div>
          {profiles.length ? (
            <ul>{profiles.map(profileRow)}</ul>
          ) : (
            <p className="px-4 py-4 text-sm text-muted">Henüz profil yok. Şu anki düzeni kaydedebilir ya da aşağıdaki bir yedekten profil yapabilirsin.</p>
          )}
        </section>
      )}

      <section className="rounded-xl border border-border bg-surface">
        <h2 className="border-b border-border px-4 py-3 text-sm font-semibold">
          {session ? `${data?.name ?? session.productName} yedekleri` : 'Bu klavyenin yedekleri'}
        </h2>
        {forThisKeyboard.length ? (
          <ul>{forThisKeyboard.map(row)}</ul>
        ) : (
          <EmptyState title="Henüz yedek yok">{session ? 'İlk yedeği yukarıdan alabilirsin.' : 'Bir klavye bağlayınca yedekleri burada görünür.'}</EmptyState>
        )}
      </section>

      {others.length > 0 && (
        <section className="rounded-xl border border-border bg-surface">
          <h2 className="border-b border-border px-4 py-3 text-sm font-semibold">Diğer klavyeler</h2>
          <ul>{others.map(row)}</ul>
        </section>
      )}

      <NameDialog request={naming} onClose={() => setNaming(null)} />
    </div>
  );
};
