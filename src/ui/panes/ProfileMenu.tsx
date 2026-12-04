import {useEffect, useMemo, useState, type DependencyList} from 'react';
import {liveQuery} from 'dexie';
import {Bookmark, BookmarkCheck, RefreshCw, Save, Settings2} from 'lucide-react';
import {applyProfile, saveProfile, setPane, snapshot, useLastProfiles} from '@/state/actions';
import {activeProfile, findProfile, PROFILE_NAME_MAX, profileNameError, profilesFor} from '@/state/profiles';
import {useSelectedData, useSelectedSession} from '@/state/store';
import {db, type StoredBackup} from '@/storage/db';
import {confirm} from '@/ui/components/Dialog';
import {Button, cx} from '@/ui/components/ui';
import {usePopover} from '@/ui/typing/usePopover';

/** Result of a Dexie query, run again whenever the data it read changes (here or by the cloud sync). */
export const useLive = <T,>(query: () => Promise<T>, deps: DependencyList): T | undefined => {
  const [value, setValue] = useState<T>();
  useEffect(() => {
    const subscription = liveQuery(query).subscribe({next: setValue, error: () => setValue(undefined)});
    return () => subscription.unsubscribe();
  }, deps);
  return value;
};

/** The profiles of a keyboard, sorted by name. */
export const useProfiles = (vendorProductId: number | undefined): StoredBackup[] =>
  useLive(
    async () => (vendorProductId === undefined ? [] : profilesFor(await db.backups.where('vendorProductId').equals(vendorProductId).toArray(), vendorProductId)),
    [vendorProductId],
  ) ?? [];

/** Applies a profile after the user confirms. */
export const confirmApplyProfile = async (profile: StoredBackup, revert = false) => {
  const ok = await confirm({
    title: revert ? `“${profile.label}” profiline dönülsün mü?` : `“${profile.label}” profiline geçilsin mi?`,
    body: `Tuş haritası, knob, makrolar, dizilim ve ışık ayarları bu profildeki hâline döner. Şu anki hâl bir profile kayıtlı değilse önce otomatik yedeklenir.`,
    confirmLabel: revert ? 'Profile dön' : 'Profile geç',
  });
  return ok && applyProfile(profile.id!);
};

/** Asks before a save replaces an existing profile of the same name. */
export const confirmOverwrite = (name: string) =>
  confirm({
    title: `“${name}” profilinin üzerine yazılsın mı?`,
    body: 'Profil, klavyenin şu anki düzeniyle değiştirilir.',
    confirmLabel: 'Üzerine yaz',
  });

const dateText = (time: number) => new Intl.DateTimeFormat('tr-TR', {day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'}).format(time);

/** Named keymap profiles for the selected keyboard (save the current layout, switch with one click). */
export const ProfileMenu = () => {
  const session = useSelectedSession();
  const data = useSelectedData();
  const ready = session?.status === 'ready' && !!data;
  const sessionId = ready ? session.id : null;
  const vendorProductId = session?.vendorProductId;
  const profiles = useProfiles(vendorProductId);
  const lastUsed = useLastProfiles((s) => (vendorProductId === undefined ? undefined : s[vendorProductId]));
  // `data` changes with every write to the keyboard, so the marker follows edits live.
  const current = useMemo(() => (sessionId && data ? snapshot(sessionId) : null), [sessionId, data]);
  const active = useMemo(() => activeProfile(profiles, current, lastUsed), [profiles, current, lastUsed]);
  const {open, setOpen, ref} = usePopover();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!sessionId) return null;

  const run = async (task: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await task();
    } finally {
      setBusy(false);
    }
  };

  const choose = (profile: StoredBackup) => {
    if (active && active.profile.id === profile.id && !active.changed) return;
    setOpen(false);
    void run(() => confirmApplyProfile(profile, active?.profile.id === profile.id));
  };

  const save = async (wanted: string, update = false) => {
    const problem = profileNameError(wanted);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    const existing = findProfile(profiles, vendorProductId, wanted);
    if (existing && !update && !(await confirmOverwrite(existing.label))) return;
    await run(async () => {
      if (await saveProfile(sessionId, existing?.label ?? wanted)) setName('');
    });
  };

  const label = active ? active.profile.label : 'Profil';
  const changed = !!active?.changed;

  return (
    <div ref={ref} className="relative shrink-0">
      <Button
        size="sm"
        variant="ghost"
        icon={active ? <BookmarkCheck size={15} /> : <Bookmark size={15} />}
        aria-label={active ? `Profil: ${label}${changed ? ' (değişti)' : ''}` : 'Profil'}
        aria-expanded={open}
        title={
          active
            ? changed
              ? `“${label}” profili yüklendikten sonra düzen değişti`
              : `Klavye “${label}” profilinde`
            : 'Profiller: düzeni bir adla kaydet, tek tıkla geç'
        }
        onClick={() => setOpen((o) => !o)}
      >
        <span className={cx('max-w-28 truncate', active && !changed && 'text-accent')}>{label}</span>
        {changed && (
          <span className="flex items-center gap-1 text-[11px] text-macro" data-testid="profile-changed">
            <span className="h-1.5 w-1.5 rounded-full bg-macro" />
            <span className="hidden sm:inline">değişti</span>
          </span>
        )}
      </Button>
      {open && (
        <div className="absolute top-full left-0 z-30 mt-1 max-h-[min(34rem,calc(100dvh-7rem))] w-72 max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-xl border border-border bg-surface p-3 shadow-xl sm:right-0 sm:left-auto">
          <div className="mb-1 px-2.5 text-[11px] font-medium tracking-wide text-faint uppercase">Profiller</div>
          {profiles.length ? (
            <div role="radiogroup" aria-label="Profiller" className="flex flex-col gap-0.5">
              {profiles.map((p) => {
                const on = active?.profile.id === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    disabled={busy}
                    onClick={() => choose(p)}
                    className={cx('flex flex-col rounded-lg px-2.5 py-1.5 text-left disabled:opacity-50', on ? 'bg-accent-soft' : 'hover:bg-surface-2')}
                  >
                    <span className={cx('truncate text-[13px] font-medium', on && 'text-accent')}>{p.label}</span>
                    <span className={cx('text-[11.5px]', on && active?.changed ? 'text-macro' : 'text-faint')}>
                      {on && active?.changed ? 'Değişti · tıklayınca kayıtlı hâline döner' : dateText(p.createdAt)}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="px-2.5 pb-1 text-xs text-muted">Henüz profil yok. Şu anki düzeni bir adla kaydet; sonra profiller arasında tek tıkla geçebilirsin.</p>
          )}
          {active?.changed && (
            <div className="mt-1 px-2.5">
              <Button size="sm" variant="ghost" icon={<RefreshCw size={14} />} disabled={busy} onClick={() => void save(active.profile.label, true)}>
                “{active.profile.label}” profilini güncelle
              </Button>
            </div>
          )}
          <form
            className="mt-2 flex flex-col gap-1.5 border-t border-border px-2.5 pt-3"
            onSubmit={(event) => {
              event.preventDefault();
              void save(name);
            }}
          >
            <input
              value={name}
              maxLength={PROFILE_NAME_MAX}
              onChange={(event) => {
                setName(event.target.value);
                setError(null);
              }}
              aria-label="Profil adı"
              placeholder="Profil adı (ör. Python, Oyun)"
              className="h-8 rounded-lg border border-border bg-surface-2 px-2.5 text-[13px] outline-none focus:border-accent"
            />
            <Button type="submit" size="sm" variant="primary" icon={<Save size={14} />} disabled={busy}>
              Şu anki düzeni kaydet
            </Button>
            {error && (
              <div role="alert" className="rounded-lg bg-danger-soft px-2.5 py-1.5 text-xs text-danger">
                {error}
              </div>
            )}
          </form>
          <div className="mt-2 px-2.5">
            <button
              type="button"
              className="inline-flex items-center gap-1.5 text-xs text-muted hover:text-fg"
              onClick={() => {
                setOpen(false);
                setPane('backups');
              }}
            >
              <Settings2 size={13} />
              Profilleri yönet
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
