import {create} from 'zustand';
import {detectDriver, HE_FILTERS, HeError, openHeDriver, type HeDepthSample, type HeDriver, type HeInfo, type HeKeyPatch, type HeKeyState, type HeProfiles} from '@/he';
import {toast} from '@/state/store';

export type HeDemo = 'wraith' | 'sharpkb' | 'gateron';

type HeState = {
  /** idle: nothing connected; connecting: opening a driver; ready: info and keys are loaded. */
  status: 'idle' | 'connecting' | 'ready';
  info: HeInfo | null;
  keys: HeKeyState[];
  profiles: HeProfiles | null;
  busy: boolean;
  error: string | null;
  demo: HeDemo | null;
};

const initial: HeState = {status: 'idle', info: null, keys: [], profiles: null, busy: false, error: null, demo: null};

export const useHe = create<HeState>(() => initial);
const set = useHe.setState;

let driver: HeDriver | null = null;
let attached: {hid: HID; onDisconnect: (event: HIDConnectionEvent) => void} | null = null;
// Writes go one after another; the drivers keep a single request in flight anyway.
let queue: Promise<unknown> = Promise.resolve();
const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
};

const hidOf = () => (navigator as Navigator & {hid?: HID}).hid;

/** Friendly Turkish text for anything thrown by a driver. */
export const heErrorText = (error: unknown): string => {
  if (error instanceof HeError) {
    switch (error.code) {
      case 'timeout':
        return 'Klavye yanıt vermedi. Kablonun takılı olduğundan emin olup yeniden dene.';
      case 'closed':
        return 'Klavyeyle bağlantı kesildi.';
      case 'rejected':
        return `Klavye değeri kabul etmedi. ${error.message}`;
      case 'forbidden':
        // Never expected: the drivers refuse these before sending anything.
        return `Güvenlik nedeniyle engellenen bir komut istendi (gönderilmedi): ${error.message}`;
      default:
        return error.message;
    }
  }
  return error instanceof Error ? error.message : 'Bilinmeyen bir hata oluştu.';
};

const fail = (error: unknown) => {
  const text = heErrorText(error);
  set({error: text});
  toast(text, 'error');
  if (error instanceof HeError && error.code === 'closed') void disconnectHe(true);
};

/** Applies a patch to one key's settings the way the board will. */
export const applyKeyPatch = (key: HeKeyState, patch: HeKeyPatch): HeKeyState => ({
  ...key,
  actuation: patch.actuation ?? key.actuation,
  rapidTrigger: {...key.rapidTrigger, ...patch.rapidTrigger},
  deadband: patch.deadband && key.deadband ? {...key.deadband, ...patch.deadband} : key.deadband,
});

/** Most frequent value among the keys (first wins a tie); undefined for no keys. */
export const modeOf = <T>(values: T[]): T | undefined => {
  const counts = new Map<string, {value: T; n: number}>();
  for (const value of values) {
    const k = JSON.stringify(value);
    const entry = counts.get(k);
    if (entry) entry.n++;
    else counts.set(k, {value, n: 1});
  }
  let best: {value: T; n: number} | undefined;
  for (const entry of counts.values()) if (!best || entry.n > best.n) best = entry;
  return best?.value;
};

export type HeCommon = Omit<HeKeyState, 'key'>;

/** The settings most keys share: what the page shows as the "all keys" value. */
export const commonSettings = (keys: HeKeyState[]): HeCommon | null => {
  if (!keys.length) return null;
  return {
    actuation: modeOf(keys.map((k) => k.actuation))!,
    rapidTrigger: {
      enabled: modeOf(keys.map((k) => k.rapidTrigger.enabled))!,
      press: modeOf(keys.map((k) => k.rapidTrigger.press))!,
      release: modeOf(keys.map((k) => k.rapidTrigger.release))!,
      continuous: modeOf(keys.map((k) => k.rapidTrigger.continuous))!,
    },
    deadband: keys[0].deadband ? {top: modeOf(keys.map((k) => k.deadband?.top ?? 0))!, bottom: modeOf(keys.map((k) => k.deadband?.bottom ?? 0))!} : undefined,
  };
};

/** True when a key's settings differ from the common ones (sensitivities count only while Rapid Trigger is on). */
export const differsFromCommon = (key: HeKeyState, common: HeCommon): boolean => {
  const a = key.rapidTrigger;
  const b = common.rapidTrigger;
  if (key.actuation !== common.actuation || a.enabled !== b.enabled) return true;
  if (a.enabled && (a.press !== b.press || a.release !== b.release || a.continuous !== b.continuous)) return true;
  return !!key.deadband && !!common.deadband && (key.deadband.top !== common.deadband.top || key.deadband.bottom !== common.deadband.bottom);
};

const load = async (d: HeDriver, demo: HeDemo | null) => {
  const info = await d.info();
  const [keys, profiles] = await Promise.all([d.readKeys(), d.profiles()]);
  set({status: 'ready', info, keys, profiles, busy: false, error: null, demo});
};

const attach = async (d: HeDriver, demo: HeDemo | null, device?: HIDDevice) => {
  await disconnectHe(true);
  set({status: 'connecting'});
  driver = d;
  try {
    await load(d, demo);
  } catch (error) {
    driver = null;
    await d.close().catch(() => undefined);
    throw error;
  }
  const hid = hidOf();
  if (device && hid) {
    const onDisconnect = (event: HIDConnectionEvent) => {
      if (event.device === device) {
        toast('Manyetik klavyenin bağlantısı koptu.', 'info');
        void disconnectHe(true);
      }
    };
    hid.addEventListener('disconnect', onDisconnect);
    attached = {hid, onDisconnect};
  }
};

/** Asks the browser for a magnetic keyboard and opens it. */
export const connectHe = async () => {
  const hid = hidOf();
  if (!hid) {
    toast('Bu tarayıcı WebHID desteklemiyor. Bilgisayarda Chrome, Edge veya Opera kullan.', 'error');
    return;
  }
  let device: HIDDevice | undefined;
  try {
    device = (await hid.requestDevice({filters: HE_FILTERS}))[0];
  } catch (error) {
    fail(error);
    return;
  }
  if (!device) return;
  set({status: 'connecting', error: null});
  try {
    await attach(await openHeDriver(device), null, device);
    toast('Manyetik klavye bağlandı.', 'success');
  } catch (error) {
    set({status: 'idle'});
    fail(error);
  }
};

/** Re-opens a keyboard the user permitted earlier, quietly; does nothing if there is none. */
export const reconnectHe = async () => {
  const hid = hidOf();
  if (!hid || useHe.getState().status !== 'idle') return;
  try {
    const device = (await hid.getDevices()).find((d) => detectDriver(d));
    if (!device || useHe.getState().status !== 'idle') return;
    set({status: 'connecting', error: null});
    await attach(await openHeDriver(device), null, device);
  } catch {
    set({status: 'idle'});
  }
};

/** A virtual board for trying the pane without hardware. */
export const connectHeDemo = async (kind: HeDemo) => {
  set({status: 'connecting', error: null});
  try {
    const {device, firmware} =
      kind === 'wraith'
        ? (await import('@/emulator/wraith-firmware')).createWraithDevice()
        : kind === 'gateron'
          ? (await import('@/emulator/gateron-firmware')).createGateronDevice()
          : (await import('@/emulator/sharpkb-firmware')).createSharpKbDevice();
    await attach(await openHeDriver(device.device), kind);
    if (new URLSearchParams(location.search).has('e2e')) Object.assign(window, {__heFirmware: firmware});
  } catch (error) {
    set({status: 'idle'});
    fail(error);
  }
};

export const refreshHe = async () => {
  const d = driver;
  if (!d) return;
  set({busy: true});
  try {
    await enqueue(() => load(d, useHe.getState().demo));
  } catch (error) {
    set({busy: false});
    fail(error);
  }
};

/** Optimistic: the keys change on screen at once; on a failure the board is read again. */
export const setHeKeys = async (keys: number[] | 'all', patch: HeKeyPatch) => {
  const d = driver;
  if (!d) return;
  const ids = keys === 'all' ? null : new Set(keys);
  set((s) => ({keys: s.keys.map((k) => (!ids || ids.has(k.key) ? applyKeyPatch(k, patch) : k))}));
  try {
    await enqueue(() => d.setKeys(keys, patch));
    set({error: null});
  } catch (error) {
    fail(error);
    if (driver === d) {
      try {
        const keys = await enqueue(() => d.readKeys());
        if (driver === d) set({keys});
      } catch {
        // The first error is already shown.
      }
    }
  }
};

export const selectHeProfile = async (index: number) => {
  const d = driver;
  if (!d) return;
  set({busy: true});
  try {
    await enqueue(async () => {
      await d.selectProfile(index);
      await load(d, useHe.getState().demo);
    });
  } catch (error) {
    set({busy: false});
    fail(error);
  }
};

export const startHeDepth = async (keys: number[] | 'all', onDepth: (samples: HeDepthSample[]) => void) => {
  const d = driver;
  if (!d) return;
  try {
    await d.startDepth(keys, onDepth);
  } catch (error) {
    fail(error);
  }
};

export const stopHeDepth = async () => {
  try {
    await driver?.stopDepth();
  } catch {
    // Closing anyway.
  }
};

export const disconnectHe = async (silent = false) => {
  const d = driver;
  driver = null;
  if (attached) {
    attached.hid.removeEventListener('disconnect', attached.onDisconnect);
    attached = null;
  }
  set(initial);
  if (!d) return;
  try {
    await d.stopDepth();
    await d.close();
  } catch (error) {
    if (!silent) toast(heErrorText(error), 'error');
  }
};
