import {VialClient, type UnlockProgress} from '@/vial/client';
import type {VialDefinitionMeta} from '@/vial/definition';
import {VialProtocol, type VialAltRepeatKey, type VialCombo, type VialKeyOverride, type VialTapDance} from '@/vial/protocol';
import {getState, toast, updateData, type VialData} from './store';

// Vial settings for a connected board. Data lives in `getState().data[id].vial`
// (see VialData in store.ts). The client is registered by the connect flow
// (actions.ts) once the board answered the Vial probe.

const clients = new Map<string, VialClient>();
const definitionInfo = new Map<string, {definitionSize: number; definitionMeta: VialDefinitionMeta}>();
const unlocks = new Map<string, AbortController>();

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export const registerVialClient = (id: string, client: VialClient, definition?: {definitionSize: number; definitionMeta: VialDefinitionMeta}) => {
  clients.set(id, client);
  if (definition) definitionInfo.set(id, definition);
};

/** Client for a session, once the board answered the Vial probe. */
export const getVialClient = (id: string | null | undefined) => (id ? clients.get(id) : undefined);

/** Drops the client and stops a running unlock (the board is gone). */
export const forgetVial = (id: string) => {
  unlocks.get(id)?.abort();
  unlocks.delete(id);
  clients.delete(id);
  definitionInfo.delete(id);
};

const vialOf = (id: string): VialData | undefined => getState().data[id]?.vial;

const patch = (id: string, fn: (v: VialData) => Partial<VialData>) =>
  updateData(id, (d) => {
    if (!d.vial) return {};
    const vial = {...d.vial, ...fn(d.vial)};
    // The switch matrix is hidden while locked (protocol 3+).
    return {vial, matrixTesterSupported: vial.protocol < VialProtocol.MatrixTester || vial.unlocked};
  });

// ---------------------------------------------------------------------------
// Reading

/**
 * Reads everything Vial adds on top of VIA. Parts that fail are left empty and
 * reported in `error`; this never throws for them.
 */
export const readVialData = async (id: string, client = clients.get(id)): Promise<VialData | undefined> => {
  if (!client) return undefined;
  const info = definitionInfo.get(id) ?? {definitionSize: 0, definitionMeta: {}};
  const errors: string[] = [];
  const attempt = async <T>(run: () => Promise<T>, fallback: T): Promise<T> => {
    try {
      return await run();
    } catch (error) {
      errors.push(errorText(error));
      return fallback;
    }
  };
  const status = await attempt(() => client.getUnlockStatus(), {unlocked: false, inProgress: false, keys: []});
  const {counts, features} = await attempt(() => client.getCounts(), {
    counts: {tapDance: 0, combo: 0, keyOverride: 0, altRepeatKey: 0},
    features: {capsWord: false, layerLock: false, persistentDefaultLayer: false, repeatKey: false},
  });
  const settings = await attempt(() => client.readSettings(), {supported: [], values: {}});
  const tapDances = await attempt(() => client.readTapDances(counts.tapDance), []);
  const combos = await attempt(() => client.readCombos(counts.combo), []);
  const keyOverrides = await attempt(() => client.readKeyOverrides(counts.keyOverride), []);
  const altRepeatKeys = await attempt(() => client.readAltRepeatKeys(counts.altRepeatKey), []);
  return {
    protocol: client.protocol,
    uid: client.id.uid,
    idFlags: client.id.flags,
    ...info,
    unlocked: status.unlocked,
    unlockInProgress: status.inProgress,
    unlockKeys: status.keys,
    counts,
    features,
    settings,
    tapDances,
    combos,
    keyOverrides,
    altRepeatKeys,
    error: errors[0],
  };
};

/** Re-reads the Vial settings and entries from the board. */
export const refreshVial = async (id: string) => {
  const vial = await readVialData(id);
  if (vial && getState().data[id]) patch(id, () => vial);
};

// ---------------------------------------------------------------------------
// Writing (each returns true when the board accepted the change)

const failure = (what: string, error: unknown) => {
  toast(`${what}: ${errorText(error)}`, 'error', 7000);
  return false;
};

type ListKey = 'tapDances' | 'combos' | 'keyOverrides' | 'altRepeatKeys';

const writeEntry = async <K extends ListKey>(
  id: string,
  key: K,
  index: number,
  entry: VialData[K][number],
  write: (client: VialClient) => Promise<void>,
  reread: (client: VialClient) => Promise<VialData[K][number]>,
  what: string,
) => {
  const client = clients.get(id);
  const list = vialOf(id)?.[key];
  if (!client || !list || index < 0 || index >= list.length) return false;
  const replace = (value: VialData[K][number]) => patch(id, (v) => ({[key]: v[key].map((e, i) => (i === index ? value : e))}) as Partial<VialData>);
  replace(entry);
  try {
    await write(client);
    return true;
  } catch (error) {
    // Show what the board really holds.
    void reread(client).then(replace, () => undefined);
    return failure(what, error);
  }
};

export const setVialTapDance = (id: string, index: number, td: VialTapDance) =>
  writeEntry(id, 'tapDances', index, td, (c) => c.setTapDance(index, td), (c) => c.getTapDance(index), `Tap dance ${index} yazılamadı`);

export const setVialCombo = (id: string, index: number, combo: VialCombo) =>
  writeEntry(id, 'combos', index, combo, (c) => c.setCombo(index, combo), (c) => c.getCombo(index), `Kombo ${index} yazılamadı`);

export const setVialKeyOverride = (id: string, index: number, ko: VialKeyOverride) =>
  writeEntry(id, 'keyOverrides', index, ko, (c) => c.setKeyOverride(index, ko), (c) => c.getKeyOverride(index), `Tuş değiştirme ${index} yazılamadı`);

export const setVialAltRepeatKey = (id: string, index: number, entry: VialAltRepeatKey) =>
  writeEntry(id, 'altRepeatKeys', index, entry, (c) => c.setAltRepeatKey(index, entry), (c) => c.getAltRepeatKey(index), `Alt repeat ${index} yazılamadı`);

/** Writes one QMK setting (the firmware stores it right away). */
export const setVialQmkSetting = async (id: string, qsid: number, value: number) => {
  const client = clients.get(id);
  const vial = vialOf(id);
  if (!client || !vial?.settings.supported.includes(qsid)) return false;
  const previous = vial.settings.values[qsid];
  const store = (v: number | undefined) =>
    patch(id, (cur) => {
      const values = {...cur.settings.values};
      if (v === undefined) delete values[qsid];
      else values[qsid] = v;
      return {settings: {...cur.settings, values}};
    });
  store(value);
  try {
    await client.setSetting(qsid, value);
    return true;
  } catch (error) {
    void client.getSetting(qsid).then((v) => store(v ?? previous), () => store(previous));
    return failure(`QMK ayarı ${qsid} yazılamadı`, error);
  }
};

// ---------------------------------------------------------------------------
// Lock

/** Re-reads lock state and unlock keys. */
export const refreshVialLock = async (id: string) => {
  const client = clients.get(id);
  if (!client || !vialOf(id)) return;
  try {
    const status = await client.getUnlockStatus();
    patch(id, () => ({unlocked: status.unlocked, unlockInProgress: status.inProgress, unlockKeys: status.keys}));
  } catch (error) {
    patch(id, () => ({error: errorText(error)}));
  }
};

/**
 * Starts the unlock sequence: the user holds `vial.unlockKeys` until the
 * firmware's counter runs out. Progress is in `vial.unlock`. Resolves true once
 * unlocked, false when cancelled or failed.
 */
export const startVialUnlock = async (id: string, options: {intervalMs?: number} = {}): Promise<boolean> => {
  const client = clients.get(id);
  if (!client || !vialOf(id) || unlocks.has(id)) return false;
  const controller = new AbortController();
  unlocks.set(id, controller);
  const onProgress = (unlock: UnlockProgress) => patch(id, () => ({unlock, unlockInProgress: true, unlockKeys: unlock.keys.length ? unlock.keys : vialOf(id)?.unlockKeys ?? []}));
  try {
    const ok = await client.unlock({signal: controller.signal, onProgress, intervalMs: options.intervalMs});
    patch(id, () => ({unlock: undefined, unlocked: client.unlocked, unlockInProgress: client.unlockInProgress}));
    if (ok) toast('Klavyenin kilidi açıldı.', 'success');
    return ok;
  } catch (error) {
    patch(id, () => ({unlock: undefined, unlockInProgress: client.unlockInProgress}));
    return failure('Kilit açılamadı', error);
  } finally {
    unlocks.delete(id);
  }
};

/**
 * Stops polling. The firmware has no cancel command: it stays in unlock mode
 * (ignoring VIA commands) until the keys are held long enough or the board is
 * unplugged, so `vial.unlockInProgress` stays true.
 */
export const cancelVialUnlock = (id: string) => {
  unlocks.get(id)?.abort();
};

export const isVialUnlockRunning = (id: string) => unlocks.has(id);

export const lockVial = async (id: string) => {
  const client = clients.get(id);
  if (!client || !vialOf(id)) return false;
  try {
    await client.lock();
    patch(id, () => ({unlocked: false}));
    toast('Klavye kilitlendi.', 'info');
    return true;
  } catch (error) {
    return failure('Klavye kilitlenemedi', error);
  }
};
