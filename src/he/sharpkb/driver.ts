import {webHidDeviceId} from '@/via/transport';
import {HeChannel} from '../channel';
import {checkMm, HeError, toMm, toRaw, type HeDepthSample, type HeDriver, type HeInfo, type HeKeyPatch, type HeKeyState, type HeProfiles} from '../types';
import {SHARPKB_MODELS, type SharpKbModel} from './layouts';
import {
  chunksFor,
  decodeFirmwareNumber,
  decodeInfo,
  decodeProfile,
  decodeTableChunk,
  encodeDepthRead,
  encodeFirmwareNumber,
  encodeGlobalFlagsAll,
  encodeInfo,
  encodeProfileGet,
  encodeProfileSet,
  encodeSetAll,
  encodeSetKeys,
  encodeTableRead,
  isReplyTo,
  isTableReply,
  minActuationRaw,
  RtMode,
  setCommand,
  SHARPKB_BOOT_PIDS,
  SHARPKB_BOOT_USAGE,
  SHARPKB_PROFILE_COUNT,
  SHARPKB_REPORT_ID,
  SHARPKB_REPORT_SIZE,
  SHARPKB_USAGE,
  SHARPKB_USAGE_PAGE,
  SHARPKB_VENDOR_ID,
  sharpkbForbidden,
  SKB_DEFAULT_INFO,
  SkbCommand,
  SkbTable,
  TABLE_SIZE,
  type SkbInfo,
  type SkbTableId,
} from './protocol';

export type SharpKbDriverOptions = {
  /** Reply timeout (the page uses 2 s and one retry). */
  timeoutMs?: number;
  retries?: number;
  /** Live depth poll period (the page polls every 40 ms). */
  depthIntervalMs?: number;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The tables behind HeKeySettings. */
const KEY_TABLES: SkbTableId[] = [SkbTable.Actuation, SkbTable.Release, SkbTable.Press, SkbTable.RtMode, SkbTable.Deadzone];

/** True for the application collection of a SharpKB board; the bootloader collection and boot PIDs are refused. */
export const isSharpKbApp = (device: HIDDevice) =>
  device.vendorId === SHARPKB_VENDOR_ID &&
  !SHARPKB_BOOT_PIDS.includes(device.productId) &&
  device.collections.some((c) => c.usagePage === SHARPKB_USAGE_PAGE && c.usage === SHARPKB_USAGE) &&
  !device.collections.some((c) => c.usagePage === SHARPKB_USAGE_PAGE && c.usage === SHARPKB_BOOT_USAGE);

/** Geonworks Venom 60 HE over the SharpKB protocol (see protocol.ts and README.md). */
export class SharpKbDriver implements HeDriver {
  readonly vendor = 'sharpkb' as const;
  readonly id: string;
  readonly model: string;
  private state: {info: HeInfo; skb: SkbInfo} | null = null;
  private tables = new Map<number, Uint16Array>();
  private loaded = new Map<number, Set<number>>();
  private depth: {active: boolean; done: Promise<void>} | null = null;
  private readonly depthIntervalMs: number;

  private constructor(
    readonly channel: HeChannel,
    readonly layout: SharpKbModel,
    options: SharpKbDriverOptions,
  ) {
    this.id = webHidDeviceId(channel.device);
    this.model = layout.name;
    this.depthIntervalMs = options.depthIntervalMs ?? 40;
  }

  static async open(device: HIDDevice, options: SharpKbDriverOptions = {}): Promise<SharpKbDriver> {
    if (!isSharpKbApp(device)) throw new HeError('Bu cihaz SharpKB klavyenin ayar arayüzü değil (önyükleyici açılmaz).', 'unsupported');
    const layout = SHARPKB_MODELS[device.productId];
    if (!layout) throw new HeError(`Bu SharpKB klavye modeli henüz desteklenmiyor (0x${device.productId.toString(16)}).`, 'unsupported');
    const channel = new HeChannel(device, {
      reportId: SHARPKB_REPORT_ID,
      size: SHARPKB_REPORT_SIZE,
      timeoutMs: options.timeoutMs ?? 2000,
      retries: options.retries ?? 1,
      forbidden: sharpkbForbidden,
    });
    await channel.open();
    return new SharpKbDriver(channel, layout, options);
  }

  async info(): Promise<HeInfo> {
    return (await this.load()).info;
  }

  private async load() {
    if (this.state) return this.state;
    const infoReply = await this.channel.request(encodeInfo(), isReplyTo(SkbCommand.Info), {optional: true});
    // Like the page, fall back to its defaults (0.05 mm steps) when the board does not say.
    const skb = infoReply && infoReply[0] === SkbCommand.Info ? decodeInfo(infoReply) : SKB_DEFAULT_INFO;
    const fwReply = await this.channel.request(encodeFirmwareNumber(), isReplyTo(SkbCommand.FirmwareNumber), {optional: true});
    const firmware = fwReply && fwReply[0] === SkbCommand.FirmwareNumber ? String(decodeFirmwareNumber(fwReply)) : undefined;
    const oh = skb.stepsPerMm;
    const unit = 1 / oh;
    const info: HeInfo = {
      vendor: 'sharpkb',
      model: this.layout.name,
      modelCode: `0x${this.channel.device.productId.toString(16)}`,
      firmware,
      mmPerStep: unit,
      // Page: actuation slider tops out at 4.0 mm.
      actuation: {min: toMm(minActuationRaw(skb), unit), max: toMm(Math.min(skb.maxRaw, Math.round(4 * oh)), unit)},
      // Page: sensitivities 2 raw … 2 mm.
      sensitivity: {min: toMm(2, unit), max: toMm(2 * oh, unit)},
      // One dead zone value per key, 0 … 0.5 mm; which end it trims is not stated by the page (assumed top).
      deadband: {top: true, bottom: false, max: toMm(Math.floor(oh / 2), unit)},
      separateSensitivity: true,
      continuousRapidTrigger: true,
      profiles: {count: SHARPKB_PROFILE_COUNT, switchable: true},
      keys: this.layout.keys,
    };
    this.state = {info, skb};
    return this.state;
  }

  private keyIds(keys: number[] | 'all'): number[] {
    const known = new Set(this.layout.keys.map((k) => k.id));
    if (keys === 'all') return [...known];
    for (const key of keys) if (!known.has(key)) throw new HeError(`Bu klavyede ${key} numaralı tuş yok.`, 'invalid');
    return [...new Set(keys)];
  }

  /** Reads the chunks of `table` that hold `keys` into the cache. */
  async readTable(table: number, keys: number[] = this.layout.keys.map((k) => k.id)): Promise<Uint16Array> {
    const values = this.tables.get(table) ?? new Uint16Array(TABLE_SIZE);
    const loaded = this.loaded.get(table) ?? new Set<number>();
    for (const chunk of chunksFor(keys)) {
      const reply = await this.channel.request(encodeTableRead(table, chunk), isTableReply(table, chunk));
      const chunkValues = decodeTableChunk(reply!);
      if (!chunkValues) throw new HeError(`Klavye 0x${table.toString(16)} tablosunu göndermedi.`, 'rejected');
      values.set(chunkValues, chunk * 16);
      loaded.add(chunk);
    }
    this.tables.set(table, values);
    this.loaded.set(table, loaded);
    return values;
  }

  private async ensure(table: number, keys: number[]) {
    const loaded = this.loaded.get(table);
    const missing = keys.filter((k) => !loaded?.has(Math.floor(k / 16)));
    if (missing.length) await this.readTable(table, missing);
    return this.tables.get(table)!;
  }

  async readKeys(): Promise<HeKeyState[]> {
    const {info} = await this.load();
    const ids = this.layout.keys.map((k) => k.id);
    for (const table of KEY_TABLES) await this.readTable(table, ids);
    return ids.map((id) => this.toState(id, info.mmPerStep));
  }

  private toState(id: number, unit: number): HeKeyState {
    const t = (table: number) => this.tables.get(table)![id];
    const mode = t(SkbTable.RtMode);
    return {
      key: id,
      actuation: toMm(t(SkbTable.Actuation), unit),
      rapidTrigger: {enabled: mode !== RtMode.Off, press: toMm(t(SkbTable.Press), unit), release: toMm(t(SkbTable.Release), unit), continuous: mode === RtMode.Continuous},
      deadband: {top: toMm(t(SkbTable.Deadzone), unit), bottom: 0},
    };
  }

  async setKeys(keys: number[] | 'all', patch: HeKeyPatch): Promise<void> {
    const {info} = await this.load();
    const ids = this.keyIds(keys);
    if (!ids.length) return;
    const unit = info.mmPerStep;
    const rt = patch.rapidTrigger;
    if (patch.deadband?.bottom !== undefined) throw new HeError('Bu klavyede alt ölü bölge ayarı yok.', 'unsupported');
    /** table → value per key */
    const plan: {table: SkbTableId; value: (id: number) => number}[] = [];
    const fixed = (table: SkbTableId, raw: number) => plan.push({table, value: () => raw});
    if (patch.actuation !== undefined) fixed(SkbTable.Actuation, toRaw(checkMm(patch.actuation, info.actuation, unit, 'Basış noktası'), unit));
    if (rt?.press !== undefined) fixed(SkbTable.Press, toRaw(checkMm(rt.press, info.sensitivity, unit, 'Basma hassasiyeti'), unit));
    if (rt?.release !== undefined) fixed(SkbTable.Release, toRaw(checkMm(rt.release, info.sensitivity, unit, 'Bırakma hassasiyeti'), unit));
    if (patch.deadband?.top !== undefined) fixed(SkbTable.Deadzone, toRaw(checkMm(patch.deadband.top, {min: 0, max: info.deadband!.max}, unit, 'Ölü bölge'), unit));
    if (rt && (rt.enabled !== undefined || rt.continuous !== undefined)) {
      const modes = await this.ensure(SkbTable.RtMode, ids);
      plan.push({
        table: SkbTable.RtMode,
        value: (id) => {
          const enabled = rt.enabled ?? modes[id] !== RtMode.Off;
          if (!enabled) return RtMode.Off;
          return (rt.continuous ?? modes[id] === RtMode.Continuous) ? RtMode.Continuous : RtMode.On;
        },
      });
    }

    for (const {table, value} of plan) {
      const groups = new Map<number, number[]>();
      for (const id of ids) {
        const v = value(id);
        groups.set(v, [...(groups.get(v) ?? []), id]);
      }
      const set = setCommand(table);
      // All keys at one value: the page's form, 0x9A flags to 1 then `[set] hi lo FF`. It has no such form for the dead zone.
      if (keys === 'all' && groups.size === 1 && table !== SkbTable.Deadzone) {
        for (const report of encodeGlobalFlagsAll()) await this.channel.request(report, isReplyTo(SkbTable.GlobalFlag));
        await this.channel.request(encodeSetAll(set, [...groups.keys()][0]), isReplyTo(set));
      } else {
        for (const [v, groupIds] of groups) {
          for (const report of encodeSetKeys(set, v, groupIds)) await this.channel.request(report, isReplyTo(set));
        }
      }
      // Read back like the page does, and check the board took the values.
      const now = await this.readTable(table, ids);
      const wrong = ids.filter((id) => now[id] !== value(id));
      if (wrong.length) throw new HeError(`Klavye ${wrong.length} tuşun ayarını uygulamadı.`, 'rejected');
    }
  }

  async profiles(): Promise<HeProfiles> {
    const reply = await this.channel.request(encodeProfileGet(), isReplyTo(SkbCommand.ProfileGet));
    if (reply![0] !== SkbCommand.ProfileGet) throw new HeError('Klavye profil bilgisini göndermedi.', 'rejected');
    return {count: SHARPKB_PROFILE_COUNT, current: decodeProfile(reply!), switchable: true};
  }

  async selectProfile(index: number): Promise<void> {
    if (!Number.isInteger(index) || index < 0 || index >= SHARPKB_PROFILE_COUNT) throw new HeError(`Profil ${index + 1} yok.`, 'invalid');
    await this.channel.request(encodeProfileSet(index), isReplyTo(SkbCommand.ProfileSet));
    this.tables.clear();
    this.loaded.clear();
    if ((await this.profiles()).current !== index) throw new HeError('Klavye profil değişikliğini uygulamadı.', 'rejected');
  }

  /** Polls `D3` for the chunks holding the keys, like the page's 40 ms tracking loop. */
  async startDepth(keys: number[] | 'all', onDepth: (samples: HeDepthSample[]) => void): Promise<void> {
    const {info} = await this.load();
    await this.stopDepth();
    const ids = this.keyIds(keys);
    const chunks = chunksFor(ids);
    const depth = {active: true, done: Promise.resolve()};
    depth.done = (async () => {
      while (depth.active && !this.channel.isClosed) {
        // Skip a round while other requests are queued, as the page does.
        if (this.channel.load <= 2) {
          const raw = new Map<number, number>();
          try {
            for (const chunk of chunks) {
              const reply = await this.channel.request(encodeDepthRead(chunk), isTableReply(SkbCommand.Depth, chunk));
              decodeTableChunk(reply!)?.forEach((v, i) => raw.set(chunk * 16 + i, v));
            }
          } catch (error) {
            if (error instanceof HeError && error.code === 'closed') return;
            // A missed poll is not fatal; try again next round.
          }
          if (depth.active && raw.size) onDepth(ids.filter((id) => raw.has(id)).map((id) => ({key: id, depth: toMm(raw.get(id)!, info.mmPerStep)})));
        }
        await sleep(this.depthIntervalMs);
      }
    })();
    this.depth = depth;
  }

  async stopDepth(): Promise<void> {
    const depth = this.depth;
    if (!depth) return;
    depth.active = false;
    this.depth = null;
    await depth.done;
  }

  async close(): Promise<void> {
    await this.stopDepth();
    await this.channel.close();
  }
}
