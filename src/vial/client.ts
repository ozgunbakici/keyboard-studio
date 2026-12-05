import {CommandTimeoutError, UnhandledCommandError, type ViaChannel} from '@/via/transport';
import {
  bootKeycodeFor,
  decodeAltRepeatKey,
  decodeCombo,
  decodeEncoder,
  decodeKeyboardId,
  decodeKeyOverride,
  decodeNumberOfEntries,
  decodeQmkSettingsGet,
  decodeQmkSettingsQuery,
  decodeSize,
  decodeTapDance,
  decodeUnlockPoll,
  decodeUnlockStatus,
  definitionPages,
  dynamicStatusOk,
  encodeAltRepeatKeyGet,
  encodeAltRepeatKeySet,
  encodeComboGet,
  encodeComboSet,
  encodeGetDefinition,
  encodeGetEncoder,
  encodeGetKeyboardId,
  encodeGetNumberOfEntries,
  encodeGetSize,
  encodeGetUnlockStatus,
  encodeKeyOverrideGet,
  encodeKeyOverrideSet,
  encodeLock,
  encodeQmkSettingsGet,
  encodeQmkSettingsQuery,
  encodeQmkSettingsSet,
  encodeSetEncoder,
  encodeTapDanceGet,
  encodeTapDanceSet,
  encodeUnlockPoll,
  encodeUnlockStart,
  isDeniedRequest,
  joinDefinitionPages,
  MAX_DEFINITION_SIZE,
  qsidWidth,
  VialProtocol,
  type DynamicCounts,
  type MatrixKey,
  type UnlockPoll,
  type UnlockStatus,
  type VialAltRepeatKey,
  type VialCombo,
  type VialFeatures,
  type VialKeyboardId,
  type VialKeyOverride,
  type VialTapDance,
} from './protocol';

export class VialError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VialError';
  }
}

/** A write that Vial firmware only accepts while the board is unlocked. */
export class VialLockedError extends VialError {
  constructor(what: string) {
    super(`${what} için klavyenin kilidini açmak gerekiyor.`);
    this.name = 'VialLockedError';
  }
}

export type UnlockProgress = {
  /** Counts down to 0 while the unlock keys are held. */
  counter: number;
  /** Highest counter seen, for a progress bar (50 on stock firmware). */
  max: number;
  keys: MatrixKey[];
};

export type UnlockOptions = {
  signal?: AbortSignal;
  onProgress?: (progress: UnlockProgress) => void;
  /**
   * Poll interval. The firmware only counts a poll that comes more than 100 ms
   * after the previous counted one and resets the counter otherwise, so this
   * must stay above 100 ms on hardware (vial-gui uses 200 ms).
   */
  intervalMs?: number;
};

export type QmkSettings = {
  /** Setting ids the firmware reports, ascending. */
  supported: number[];
  /** Values of the supported ids whose width is known (see QSID_WIDTHS). */
  values: Record<number, number>;
};

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    }
    signal?.addEventListener('abort', done);
  });

/**
 * Talks Vial's 0xFE commands over the ViaChannel shared with the VIA api, so
 * the single in-flight queue keeps both apart. Create it with `probe`.
 */
export class VialClient {
  /** Lock state as last reported by the board. */
  unlocked = false;
  /** True from unlock start until the board reports success; VIA commands are ignored meanwhile. */
  unlockInProgress = false;

  private constructor(
    readonly channel: ViaChannel,
    readonly id: VialKeyboardId,
  ) {}

  get protocol() {
    return this.id.protocol;
  }

  /** QK_BOOT for this board's keycode numbering. */
  get bootKeycode() {
    return bootKeycodeFor(this.id.protocol);
  }

  /**
   * Asks for the Vial keyboard id. Plain VIA firmware answers 0xFE with its
   * "unhandled" reply (0xFF in byte 0, rest echoed), some firmware echoes the
   * report or stays silent; all of those give null. Never throws for them.
   */
  static async probe(channel: ViaChannel): Promise<VialClient | null> {
    let reply: Uint8Array;
    try {
      reply = await channel.command(encodeGetKeyboardId(), 0);
    } catch (error) {
      if (error instanceof UnhandledCommandError || error instanceof CommandTimeoutError) return null;
      throw error;
    }
    const id = decodeKeyboardId(reply);
    return id ? new VialClient(channel, id) : null;
  }

  /**
   * Sends a Vial command and returns the raw 32 byte reply. Vial replies do
   * not echo the request and may legitimately start with 0xFF (definition
   * pages, "no more settings"), which ViaChannel reports as unhandled; the
   * reply that settled the command is the last report seen, so it is kept.
   */
  private async send(request: number[]): Promise<Uint8Array> {
    if (isDeniedRequest(request)) throw new VialError('Bu komut güvenlik nedeniyle klavyeye gönderilmez.');
    const seen: {last: Uint8Array | null} = {last: null};
    const off = this.channel.transport.onReport((report) => (seen.last = report));
    try {
      return await this.channel.command(request, 0);
    } catch (error) {
      if (error instanceof UnhandledCommandError && seen.last) return seen.last;
      throw error;
    } finally {
      off();
    }
  }

  // -------------------------------------------------------------------------
  // Definition

  async getDefinitionSize(): Promise<number> {
    return decodeSize(await this.send(encodeGetSize()));
  }

  /** Reads the xz-compressed vial.json. */
  async readDefinition(onProgress?: (done: number, total: number) => void): Promise<Uint8Array> {
    const size = await this.getDefinitionSize();
    if (size === 0 || size > MAX_DEFINITION_SIZE) throw new VialError(`Klavye geçersiz bir Vial tanım boyutu bildirdi (${size} bayt).`);
    const total = definitionPages(size);
    const pages: Uint8Array[] = [];
    for (let page = 0; page < total; page++) {
      pages.push(await this.send(encodeGetDefinition(page)));
      onProgress?.(page + 1, total);
    }
    return joinDefinitionPages(pages, size);
  }

  // -------------------------------------------------------------------------
  // Encoders

  /** Returns [counter-clockwise, clockwise]. */
  async getEncoder(layer: number, index: number): Promise<[number, number]> {
    return decodeEncoder(await this.send(encodeGetEncoder(layer, index)));
  }

  async setEncoder(layer: number, index: number, clockwise: boolean, keycode: number) {
    await this.guardKeycodes([keycode], 'Knob\'a QK_BOOT atamak');
    await this.send(encodeSetEncoder(layer, index, clockwise, keycode));
  }

  // -------------------------------------------------------------------------
  // Lock

  async getUnlockStatus(): Promise<UnlockStatus> {
    const status = decodeUnlockStatus(await this.send(encodeGetUnlockStatus()));
    this.unlocked = status.unlocked;
    this.unlockInProgress = status.inProgress;
    return status;
  }

  async unlockStart() {
    await this.send(encodeUnlockStart());
    this.unlockInProgress = true;
  }

  async unlockPoll(): Promise<UnlockPoll> {
    const poll = decodeUnlockPoll(await this.send(encodeUnlockPoll()));
    this.unlocked = poll.unlocked;
    this.unlockInProgress = poll.inProgress;
    return poll;
  }

  async lock() {
    await this.send(encodeLock());
    this.unlocked = false;
  }

  /**
   * Runs the unlock sequence: start, then poll while the user holds the keys
   * the firmware reports. Resolves true once unlocked, false when aborted.
   * Aborting does not stop the firmware's unlock mode (there is no command
   * for it); it ends on success or when the board is unplugged.
   */
  async unlock({signal, onProgress, intervalMs = 200}: UnlockOptions = {}): Promise<boolean> {
    const status = await this.getUnlockStatus();
    if (status.unlocked) return true;
    if (!status.inProgress) await this.unlockStart();
    let max = 0;
    while (!signal?.aborted) {
      const poll = await this.unlockPoll();
      max = Math.max(max, poll.counter);
      onProgress?.({counter: poll.counter, max, keys: status.keys});
      if (poll.unlocked) return true;
      await sleep(intervalMs, signal);
    }
    return false;
  }

  /** Throws VialLockedError unless the board reports itself unlocked right now. */
  async requireUnlocked(what: string) {
    if (this.unlockInProgress) throw new VialError('Kilit açma sürüyor; önce tamamlanmalı.');
    const status = await this.getUnlockStatus();
    if (!status.unlocked) throw new VialLockedError(what);
  }

  /** The firmware silently drops QK_BOOT while locked; refuse it up front instead. */
  async guardKeycodes(keycodes: number[], what: string) {
    if (this.unlockInProgress) throw new VialError('Kilit açma sürüyor; önce tamamlanmalı.');
    if (keycodes.includes(this.bootKeycode)) await this.requireUnlocked(what);
  }

  // -------------------------------------------------------------------------
  // QMK settings

  async querySettings(): Promise<number[]> {
    if (this.protocol < VialProtocol.QmkSettings) return [];
    const ids = new Set<number>();
    let cursor = 0;
    // Each reply lists up to 16 ids greater than the cursor; a full page of padding ends it.
    for (let guard = 0; guard < 64; guard++) {
      const page = decodeQmkSettingsQuery(await this.send(encodeQmkSettingsQuery(cursor)));
      const next = page.filter((id) => id > cursor);
      if (!next.length) break;
      next.forEach((id) => ids.add(id));
      cursor = Math.max(...next);
    }
    return [...ids].sort((a, b) => a - b);
  }

  /** Value of one setting, or null when its width is unknown or the board refused. */
  async getSetting(qsid: number): Promise<number | null> {
    const width = qsidWidth(qsid);
    if (width === undefined) return null;
    return decodeQmkSettingsGet(await this.send(encodeQmkSettingsGet(qsid)), width);
  }

  async setSetting(qsid: number, value: number) {
    const width = qsidWidth(qsid);
    if (width === undefined) throw new VialError(`Bilinmeyen QMK ayarı: ${qsid}`);
    const reply = await this.send(encodeQmkSettingsSet(qsid, value, width));
    if (reply[0] !== 0) throw new VialError(`Klavye QMK ayarını (${qsid}) kabul etmedi.`);
  }

  async readSettings(): Promise<QmkSettings> {
    const supported = await this.querySettings();
    const values: Record<number, number> = {};
    for (const qsid of supported) {
      const value = await this.getSetting(qsid);
      if (value !== null) values[qsid] = value;
    }
    return {supported, values};
  }

  // -------------------------------------------------------------------------
  // Dynamic entries

  async getCounts(): Promise<{counts: DynamicCounts; features: VialFeatures}> {
    if (this.protocol < VialProtocol.Dynamic) {
      return {
        counts: {tapDance: 0, combo: 0, keyOverride: 0, altRepeatKey: 0},
        features: {capsWord: false, layerLock: false, persistentDefaultLayer: false, repeatKey: false},
      };
    }
    return decodeNumberOfEntries(await this.send(encodeGetNumberOfEntries()), this.protocol);
  }

  private async getEntry<T>(request: number[], decode: (reply: Uint8Array) => T, what: string): Promise<T> {
    const reply = await this.send(request);
    if (!dynamicStatusOk(reply)) throw new VialError(`${what} okunamadı.`);
    return decode(reply);
  }

  private async setEntry(request: number[], what: string) {
    const reply = await this.send(request);
    if (!dynamicStatusOk(reply)) throw new VialError(`${what} yazılamadı.`);
  }

  getTapDance(index: number) {
    return this.getEntry(encodeTapDanceGet(index), decodeTapDance, `Tap dance ${index}`);
  }

  async setTapDance(index: number, td: VialTapDance) {
    await this.guardKeycodes([td.onTap, td.onHold, td.onDoubleTap, td.onTapHold], 'Tap dance\'e QK_BOOT atamak');
    await this.setEntry(encodeTapDanceSet(index, td), `Tap dance ${index}`);
  }

  getCombo(index: number) {
    return this.getEntry(encodeComboGet(index), decodeCombo, `Kombo ${index}`);
  }

  async setCombo(index: number, combo: VialCombo) {
    await this.guardKeycodes([combo.output], 'Komboya QK_BOOT atamak');
    await this.setEntry(encodeComboSet(index, combo), `Kombo ${index}`);
  }

  getKeyOverride(index: number) {
    return this.getEntry(encodeKeyOverrideGet(index), decodeKeyOverride, `Tuş değiştirme ${index}`);
  }

  async setKeyOverride(index: number, ko: VialKeyOverride) {
    await this.guardKeycodes([ko.replacement], 'Tuş değiştirmeye QK_BOOT atamak');
    await this.setEntry(encodeKeyOverrideSet(index, ko), `Tuş değiştirme ${index}`);
  }

  getAltRepeatKey(index: number) {
    return this.getEntry(encodeAltRepeatKeyGet(index), decodeAltRepeatKey, `Alt repeat ${index}`);
  }

  async setAltRepeatKey(index: number, entry: VialAltRepeatKey) {
    await this.guardKeycodes([entry.keycode, entry.altKeycode], 'Alt repeat tuşuna QK_BOOT atamak');
    await this.setEntry(encodeAltRepeatKeySet(index, entry), `Alt repeat ${index}`);
  }

  private async readAll<T>(count: number, get: (index: number) => Promise<T>): Promise<T[]> {
    const out: T[] = [];
    for (let i = 0; i < count; i++) out.push(await get(i));
    return out;
  }

  readTapDances(count: number) {
    return this.readAll(count, (i) => this.getTapDance(i));
  }
  readCombos(count: number) {
    return this.readAll(count, (i) => this.getCombo(i));
  }
  readKeyOverrides(count: number) {
    return this.readAll(count, (i) => this.getKeyOverride(i));
  }
  readAltRepeatKeys(count: number) {
    return this.readAll(count, (i) => this.getAltRepeatKey(i));
  }
}
