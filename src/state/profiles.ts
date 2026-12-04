import type {StoredBackup} from '@/storage/db';
import type {BackupFile} from './backup';

/**
 * Named keymap profiles ("Python", "Oyun"…) are manual backups with a profile
 * mark. Changing one always adds a new record and deletes the old one, as a
 * synced backup is identified by its keyboard and creation time.
 */

export const PROFILE_NAME_MAX = 40;

export const isProfile = (backup: Pick<StoredBackup, 'profile'>) => backup.profile === true;

/** Trimmed, with runs of spaces made single. */
export const normalizeProfileName = (name: string) => name.trim().replace(/\s+/g, ' ');

/** Why a name can't be used, or null when it can. */
export const profileNameError = (name: string): string | null => {
  const normalized = normalizeProfileName(name);
  if (!normalized) return 'Profile bir ad ver.';
  if (normalized.length > PROFILE_NAME_MAX) return `Profil adı en fazla ${PROFILE_NAME_MAX} karakter olabilir.`;
  return null;
};

const nameKey = (name: string) => normalizeProfileName(name).toLocaleLowerCase('tr-TR');

export const sameProfileName = (a: string, b: string) => nameKey(a) === nameKey(b);

/** The keyboard's profiles, sorted by name. */
export const profilesFor = <T extends StoredBackup>(backups: T[], vendorProductId: number | undefined): T[] =>
  backups
    .filter((b) => isProfile(b) && b.vendorProductId === vendorProductId)
    .sort((a, b) => a.label.localeCompare(b.label, 'tr-TR', {sensitivity: 'base'}) || b.createdAt - a.createdAt);

export const findProfile = <T extends StoredBackup>(backups: T[], vendorProductId: number | undefined, name: string): T | undefined =>
  profilesFor(backups, vendorProductId).find((b) => sameProfileName(b.label, name));

/** Profiles a newly saved one of this name replaces. */
export const replacedProfiles = <T extends StoredBackup>(backups: T[], vendorProductId: number, name: string, keepId?: number): T[] =>
  profilesFor(backups, vendorProductId).filter((b) => b.id !== keepId && sameProfileName(b.label, name));

/**
 * A creation time no other backup of the keyboard has, and later than the
 * record being replaced, so the sync sees a new record.
 */
export const freshCreatedAt = (backups: Pick<StoredBackup, 'vendorProductId' | 'createdAt'>[], vendorProductId: number, now: number, after = 0) => {
  const taken = new Set(backups.filter((b) => b.vendorProductId === vendorProductId).map((b) => b.createdAt));
  let at = Math.max(now, after + 1);
  while (taken.has(at)) at++;
  return at;
};

const sameList = <T>(a: readonly T[] | undefined, b: readonly T[] | undefined) =>
  (a?.length ?? 0) === (b?.length ?? 0) && (a ?? []).every((x, i) => x === b?.[i]);

/**
 * Whether restoring the profile would leave the keyboard as it is now. Only
 * what a restore writes is compared, by keycode names as a restore reads them:
 * the profile's layers, encoders, layout options, macros and the lighting
 * values the keyboard has.
 */
export const matchesCurrent = (profile: BackupFile, current: BackupFile): boolean => {
  if (profile.keyboard.vendorProductId !== current.keyboard.vendorProductId) return false;

  const layers = profile.layers.slice(0, current.layers.length);
  for (const [l, names] of layers.entries()) {
    const now = current.layers[l];
    for (let i = 0; i < now.length; i++) {
      // A key missing from the profile is written as empty.
      const wanted = names[i] === undefined || names[i] === '' ? 'KC_NO' : names[i];
      if (wanted !== now[i]) return false;
    }
  }

  if (profile.encoders && current.encoders) {
    for (const [l, row] of profile.encoders.slice(0, current.encoders.length).entries()) {
      for (const [e, pair] of row.slice(0, current.encoders[l].length).entries()) {
        if (!sameList(pair, current.encoders[l][e])) return false;
      }
    }
  }

  if (profile.layoutOptions !== undefined && profile.layoutOptions !== current.layoutOptions) return false;

  if (profile.macros && current.macros) {
    for (let i = 0; i < current.macros.count; i++) {
      if ((profile.macros.expressions[i] ?? '') !== (current.macros.expressions[i] ?? '')) return false;
    }
  }

  for (const [name, {value}] of Object.entries(profile.menuValues ?? {})) {
    const now = current.menuValues?.[name];
    if (now && !sameList(value, now.value)) return false;
  }
  return true;
};

export type ActiveProfile<T> = {profile: T; changed: boolean};

/**
 * The profile the keyboard is on: one that matches it (the last used first),
 * else the last used one, marked as changed since.
 */
export const activeProfile = <T extends StoredBackup>(
  profiles: T[],
  current: BackupFile | null,
  lastUsed: string | undefined,
): ActiveProfile<T> | null => {
  if (!current) return null;
  const last = lastUsed === undefined ? undefined : profiles.find((p) => sameProfileName(p.label, lastUsed));
  if (last && matchesCurrent(last.data, current)) return {profile: last, changed: false};
  const matching = profiles.find((p) => matchesCurrent(p.data, current));
  if (matching) return {profile: matching, changed: false};
  return last ? {profile: last, changed: true} : null;
};
