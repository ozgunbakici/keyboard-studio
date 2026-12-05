import {KeychronClient} from '@/keychron/client';
import {
  isKeychronVendor,
  KeychronError,
  normalizeTravel,
  type DebounceSettings,
  type HeProfile,
  type HeTravelSettings,
  type MatrixPosition,
  type RealtimeTravel,
  type SnapClickEntry,
  type WirelessLpm,
} from '@/keychron/protocol';
import type {ViaChannel} from '@/via/transport';
import {getState, toast, updateData, type KeychronData} from './store';

// Keychron settings for a connected board. Data lives in
// `getState().data[id].keychron` (see KeychronData in store.ts).

const clients = new Map<string, KeychronClient>();
const generations = new Map<string, number>();
let generation = 0;

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Client for a session, once the board answered the Keychron probe. */
export const getKeychronClient = (id: string) => clients.get(id);

const keychronOf = (id: string): KeychronData | undefined => getState().data[id]?.keychron;

const patch = (id: string, fn: (k: KeychronData) => Partial<KeychronData>) =>
  updateData(id, (d) => (d.keychron ? {keychron: {...d.keychron, ...fn(d.keychron)}} : {}));

const patchProfile = (id: string, index: number, fn: (p: HeProfile) => HeProfile) =>
  patch(id, (k) => {
    const profile = k.he?.profiles[index];
    return k.he && profile ? {he: {...k.he, profiles: {...k.he.profiles, [index]: fn(profile)}}} : {};
  });

// ---------------------------------------------------------------------------
// Connecting

/**
 * Probes a newly loaded board. Never throws: a board that does not answer is
 * treated as plain VIA, and failures are only logged.
 */
export const initKeychron = async (id: string, channel: ViaChannel, vendorId: number): Promise<void> => {
  if (!isKeychronVendor(vendorId)) return;
  const token = ++generation;
  generations.set(id, token);
  const client = new KeychronClient(channel);
  try {
    const features = await client.detect();
    if (!features || generations.get(id) !== token) return;
    clients.set(id, client);
    updateData(id, {keychron: {features, loading: true}});
    await readKeychronSettings(id, token);
  } catch (error) {
    console.warn('Keychron özellikleri okunamadı:', error);
  }
};

/** Drops the client and any pending save (the board is gone). */
export const forgetKeychron = (id: string) => {
  clients.delete(id);
  generations.delete(id);
  for (const [key, pending] of pendingSaves) {
    if (pending.id !== id) continue;
    clearTimeout(pending.timer);
    pendingSaves.delete(key);
  }
};

const readKeychronSettings = async (id: string, token = generations.get(id)) => {
  const client = clients.get(id);
  const k = keychronOf(id);
  const matrix = getState().data[id]?.matrix;
  if (!client || !k || !matrix) return;
  const {features} = k;
  const next: Partial<KeychronData> = {};
  const errors: string[] = [];
  const read = async <T>(enabled: boolean, run: () => Promise<T>, store: (value: T) => void) => {
    if (!enabled) return;
    try {
      store(await run());
    } catch (error) {
      errors.push(errorText(error));
    }
  };
  await read(features.debounce, () => client.getDebounce(), (v) => (next.debounce = v));
  await read(features.snapClick, () => client.getSnapClicks(), (v) => (next.snapClick = v));
  await read(features.nkro, () => client.getNkro(), (v) => (next.nkro = v));
  await read(features.reportRate, () => client.getReportRate(), (v) => (next.reportRate = v));
  await read(features.wirelessLpm, () => client.getWirelessLpm(), (v) => (next.wirelessLpm = v));
  if (features.analog) {
    try {
      const info = await client.getProfilesInfo();
      next.he = {info, profiles: {}};
      try {
        next.he.profiles[info.current] = await client.readProfile(info.current, info, matrix);
      } catch (error) {
        next.he.error = errorText(error);
      }
    } catch (error) {
      errors.push(errorText(error));
    }
  }
  if (generations.get(id) !== token) return;
  patch(id, () => ({...next, loading: false, error: errors[0]}));
};

/** Re-reads every Keychron setting from the board. */
export const refreshKeychron = async (id: string) => {
  if (!clients.has(id) || !keychronOf(id)) return;
  patch(id, () => ({loading: true}));
  await readKeychronSettings(id);
};

// ---------------------------------------------------------------------------
// Write helpers

type Ready = {client: KeychronClient; keychron: KeychronData};

const ready = (id: string): Ready | null => {
  const client = clients.get(id);
  const keychron = keychronOf(id);
  return client && keychron ? {client, keychron} : null;
};

/** Runs `job` now, or after the running one with only the newest job kept (slider drags). */
type Slot = {next: (() => Promise<boolean>) | null; running: boolean; waiters: ((ok: boolean) => void)[]};
const slots = new Map<string, Slot>();

const runLatest = (key: string, job: () => Promise<boolean>): Promise<boolean> =>
  new Promise((resolve) => {
    const slot = slots.get(key) ?? {next: null, running: false, waiters: []};
    slots.set(key, slot);
    slot.next = job;
    slot.waiters.push(resolve);
    if (slot.running) return;
    slot.running = true;
    void (async () => {
      while (slot.next) {
        const run = slot.next;
        slot.next = null;
        const waiters = slot.waiters.splice(0);
        const ok = await run().catch(() => false);
        waiters.forEach((w) => w(ok));
      }
      slot.running = false;
      slots.delete(key);
    })();
  });

const failure = (what: string, error: unknown) => {
  toast(`${what}: ${errorText(error)}`, 'error', 7000);
  return false;
};

// Hall-effect profile saves write ~860 bytes to flash, so they wait until changes settle.
const SAVE_DELAY_MS = 700;
const pendingSaves = new Map<string, {id: string; profile: number; timer: ReturnType<typeof setTimeout>}>();

const saveProfileNow = async (id: string, profile: number): Promise<boolean> => {
  const client = clients.get(id);
  if (!client) return false;
  try {
    await client.saveProfile(profile);
    toast(`Profil ${profile + 1} klavyeye kaydedildi.`, 'success');
    return true;
  } catch (error) {
    return failure(`Profil ${profile + 1} kaydedilemedi`, error);
  }
};

const scheduleProfileSave = (id: string, profile: number) => {
  const key = `${id}:${profile}`;
  clearTimeout(pendingSaves.get(key)?.timer);
  const timer = setTimeout(() => {
    pendingSaves.delete(key);
    void saveProfileNow(id, profile);
  }, SAVE_DELAY_MS);
  pendingSaves.set(key, {id, profile, timer});
};

/** Runs waiting profile saves now (all sessions, or one). Resolves when they are written. */
export const flushKeychronSaves = async (id?: string) => {
  const due = [...pendingSaves.entries()].filter(([, p]) => id === undefined || p.id === id);
  for (const [key, pending] of due) {
    clearTimeout(pending.timer);
    pendingSaves.delete(key);
  }
  for (const [, pending] of due) await saveProfileNow(pending.id, pending.profile);
};

/** True while a profile change is waiting to be saved. */
export const hasPendingKeychronSave = (id: string) => [...pendingSaves.values()].some((p) => p.id === id);

// ---------------------------------------------------------------------------
// Misc settings (saved by the firmware as soon as they are set)

export const setKeychronDebounce = (id: string, settings: DebounceSettings) => {
  const r = ready(id);
  if (!r?.keychron.features.debounce) return Promise.resolve(false);
  patch(id, () => ({debounce: settings}));
  return runLatest(`${id}:debounce`, async () => {
    try {
      const applied = await r.client.setDebounce(settings);
      patch(id, () => ({debounce: applied}));
      toast('Debounce ayarı kaydedildi.', 'success');
      return true;
    } catch (error) {
      void r.client.getDebounce().then((debounce) => patch(id, () => ({debounce})), () => undefined);
      return failure('Debounce ayarı yazılamadı', error);
    }
  });
};

/** Writes all Snap Click pairs and saves them to EEPROM (the firmware keeps SET in RAM only). */
export const setKeychronSnapClicks = async (id: string, entries: SnapClickEntry[]) => {
  const r = ready(id);
  const current = r?.keychron.snapClick;
  if (!r || !r.keychron.features.snapClick || !current) return false;
  if (entries.length > current.length) {
    toast(`Klavye en fazla ${current.length} Snap Click çifti tutabiliyor.`, 'error');
    return false;
  }
  // Unused slots are cleared so removed pairs do not linger in the firmware.
  const full = [...entries, ...Array.from({length: current.length - entries.length}, () => ({type: 0, key1: 0, key2: 0}))];
  try {
    await r.client.setSnapClicks(full);
    await r.client.saveSnapClicks();
    patch(id, () => ({snapClick: full.map((e) => (e.type ? e : {type: 0, key1: 0, key2: 0}))}));
    toast('Snap Click ayarları kaydedildi.', 'success');
    return true;
  } catch (error) {
    void r.client.getSnapClicks(current.length).then((snapClick) => patch(id, () => ({snapClick})), () => undefined);
    return failure('Snap Click ayarları yazılamadı', error);
  }
};

export const setKeychronNkro = async (id: string, enabled: boolean) => {
  const r = ready(id);
  const nkro = r?.keychron.nkro;
  if (!r || !nkro) return false;
  if (!nkro.toggleable) {
    toast('Bu klavyede NKRO uyarlamalı çalışıyor, elle değiştirilemez.', 'info');
    return false;
  }
  try {
    await r.client.setNkro(enabled);
    patch(id, () => ({nkro: {...nkro, enabled}}));
    toast(enabled ? 'NKRO açıldı.' : 'NKRO kapatıldı.', 'success');
    return true;
  } catch (error) {
    return failure('NKRO ayarı yazılamadı', error);
  }
};

export const setKeychronReportRate = async (id: string, divider: number) => {
  const r = ready(id);
  const rate = r?.keychron.reportRate;
  if (!r || !rate) return false;
  try {
    await r.client.setReportRate(divider);
    patch(id, () => ({reportRate: {...rate, divider}}));
    toast('Rapor hızı kaydedildi.', 'success');
    return true;
  } catch (error) {
    return failure('Rapor hızı yazılamadı', error);
  }
};

/** Values below the firmware's minimums (5 s backlight, 60 s sleep) are raised to them. */
export const setKeychronWirelessLpm = (id: string, settings: WirelessLpm) => {
  const r = ready(id);
  if (!r?.keychron.features.wirelessLpm) return Promise.resolve(false);
  return runLatest(`${id}:lpm`, async () => {
    try {
      const applied = await r.client.setWirelessLpm(settings);
      patch(id, () => ({wirelessLpm: applied}));
      const raised = applied.backlightOffSeconds !== Math.round(settings.backlightOffSeconds) || applied.idleSleepSeconds !== Math.round(settings.idleSleepSeconds);
      toast(raised ? 'Kablosuz güç ayarları en düşük sınırlara çekilerek kaydedildi.' : 'Kablosuz güç ayarları kaydedildi.', 'success');
      return true;
    } catch (error) {
      return failure('Kablosuz güç ayarları yazılamadı', error);
    }
  });
};

// ---------------------------------------------------------------------------
// Hall-effect profiles

/** Reads a profile into the store (all profiles are not read on connect, only the active one). */
export const loadHeProfile = async (id: string, index: number): Promise<HeProfile | null> => {
  const r = ready(id);
  const he = r?.keychron.he;
  const matrix = getState().data[id]?.matrix;
  if (!r || !he || !matrix) return null;
  try {
    const profile = await r.client.readProfile(index, he.info, matrix);
    patch(id, (k) => (k.he ? {he: {...k.he, error: undefined, profiles: {...k.he.profiles, [index]: profile}}} : {}));
    return profile;
  } catch (error) {
    failure(`Profil ${index + 1} okunamadı`, error);
    return null;
  }
};

/** Makes a profile active. The firmware stores the choice at once. */
export const selectHeProfile = async (id: string, index: number) => {
  const r = ready(id);
  const he = r?.keychron.he;
  if (!r || !he) return false;
  try {
    await r.client.selectProfile(index);
    patch(id, (k) => (k.he ? {he: {...k.he, info: {...k.he.info, current: index}}} : {}));
    if (!he.profiles[index]) await loadHeProfile(id, index);
    toast(`Profil ${index + 1} etkin.`, 'success');
    return true;
  } catch (error) {
    return failure('Profil değiştirilemedi', error);
  }
};

const resync = (id: string, profile: number) => void loadHeProfile(id, profile);

/**
 * Sets a profile's global mode, actuation and Rapid Trigger sensitivities
 * (0.1 mm, clamped to 1–3.9 mm). Applied live on the active profile and saved
 * to the board shortly after the last change.
 */
export const setHeGlobalTravel = (id: string, profile: number, settings: HeTravelSettings) => {
  const r = ready(id);
  if (!r?.keychron.he) return Promise.resolve(false);
  let values: HeTravelSettings;
  try {
    values = normalizeTravel(settings, 'global');
  } catch (error) {
    return Promise.resolve(failure('Tuş ayarı geçersiz', error));
  }
  patchProfile(id, profile, (p) => ({...p, global: {...p.global, ...values}}));
  return runLatest(`${id}:he:${profile}:global`, async () => {
    try {
      await r.client.setGlobalTravel(profile, values);
      const k = keychronOf(id);
      const stored = k?.he?.profiles[profile];
      // The firmware only refreshes keys on per-key writes; see KeychronClient.reapplyKeys.
      if (stored && k?.he?.info.current === profile) await r.client.reapplyKeys(stored);
      scheduleProfileSave(id, profile);
      return true;
    } catch (error) {
      resync(id, profile);
      return failure('Tuş ayarı yazılamadı', error);
    }
  });
};

/**
 * Sets the same travel settings on some keys. 0 in a field means "use the
 * profile's global value" (mode 0 = global mode). Saved shortly after.
 */
export const setHeKeyTravel = (id: string, profile: number, keys: MatrixPosition[], settings: HeTravelSettings) => {
  const r = ready(id);
  const matrix = getState().data[id]?.matrix;
  if (!r?.keychron.he || !matrix || !keys.length) return Promise.resolve(false);
  let values: HeTravelSettings;
  try {
    values = normalizeTravel(settings, 'keys');
  } catch (error) {
    return Promise.resolve(failure('Tuş ayarı geçersiz', error));
  }
  const chosen = new Set(keys.map((k) => `${k.row},${k.col}`));
  patchProfile(id, profile, (p) => ({...p, keys: p.keys.map((row, r) => row.map((key, c) => (chosen.has(`${r},${c}`) ? {...key, ...values} : key)))}));
  const keyId = [...chosen].sort().join(';');
  return runLatest(`${id}:he:${profile}:keys:${keyId}`, async () => {
    try {
      await r.client.setKeyTravel(profile, values, keys, matrix.rows);
      scheduleProfileSave(id, profile);
      return true;
    } catch (error) {
      resync(id, profile);
      return failure('Tuş ayarı yazılamadı', error);
    }
  });
};

/** Renames a profile (at most 28 bytes of UTF-8); saved shortly after. */
export const renameHeProfile = async (id: string, profile: number, name: string) => {
  const r = ready(id);
  if (!r?.keychron.he) return false;
  try {
    await r.client.setProfileName(profile, name.trim());
    await loadHeProfile(id, profile);
    scheduleProfileSave(id, profile);
    return true;
  } catch (error) {
    return failure('Profil adı yazılamadı', error);
  }
};

/** Current depth of one key (0.1 mm); null if it could not be read. */
export const readHeTravel = async (id: string, row: number, col: number): Promise<RealtimeTravel | null> => {
  const client = clients.get(id);
  if (!client) return null;
  try {
    return await client.getRealtimeTravel(row, col);
  } catch (error) {
    if (!(error instanceof KeychronError)) console.warn(error);
    return null;
  }
};

/** Current depth of several keys, keyed "row,col". */
export const readHeTravels = async (id: string, keys: MatrixPosition[]): Promise<Record<string, RealtimeTravel>> => {
  const out: Record<string, RealtimeTravel> = {};
  for (const {row, col} of keys) {
    const travel = await readHeTravel(id, row, col);
    if (travel) out[`${row},${col}`] = travel;
  }
  return out;
};
