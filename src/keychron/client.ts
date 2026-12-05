import {CommandTimeoutError, UnhandledCommandError, type ViaChannel} from '@/via/transport';
import {
  checkStatus,
  decodeAnalogVersion,
  decodeDebounce,
  decodeFirmwareVersion,
  decodeMiscInfo,
  decodeNkro,
  decodeProfile,
  decodeProfileRawChunk,
  decodeProfilesInfo,
  decodeProtocolVersion,
  decodeRealtimeTravel,
  decodeReportRate,
  decodeSnapClickGet,
  decodeSnapClickInfo,
  decodeSupportFeature,
  decodeWirelessLpm,
  encodeAnalogVersion,
  encodeDebounceGet,
  encodeDebounceSet,
  encodeFirmwareVersion,
  encodeMiscInfo,
  encodeNkroGet,
  encodeNkroSet,
  encodeProfileRawGet,
  encodeProfilesInfo,
  encodeProtocolVersion,
  encodeRealtimeTravel,
  encodeReportRateGet,
  encodeReportRateSet,
  encodeSaveProfile,
  encodeSelectProfile,
  encodeSetProfileName,
  encodeSetTravel,
  encodeSnapClickGet,
  encodeSnapClickInfo,
  encodeSnapClickSave,
  encodeSnapClickSet,
  encodeSupportFeature,
  encodeWirelessLpmGet,
  encodeWirelessLpmSet,
  FeatureFlag,
  groupKeysBySettings,
  HE_ACTUATION_MAX,
  HE_RAW_CHUNK,
  HE_SENSITIVITY_MIN,
  HeMode,
  heProfileLayout,
  isForbiddenRequest,
  KeychronError,
  SNAP_CLICK_CHUNK,
  buildFeatures,
  type DebounceSettings,
  type HeProfile,
  type HeProfilesInfo,
  type HeTravelSettings,
  type KeychronFeatures,
  type MatrixPosition,
  type NkroState,
  type RealtimeTravel,
  type ReportRate,
  type SnapClickEntry,
  type WirelessLpm,
} from './protocol';

export {KeychronError} from './protocol';

/**
 * Talks the Keychron raw HID extensions over the same ViaChannel the VIA api
 * uses, so its single in-flight queue keeps VIA and Keychron reports apart.
 * Every reply is checked; failures become a KeychronError with a Turkish message.
 */
export class KeychronClient {
  constructor(readonly channel: ViaChannel) {}

  /**
   * Sends one report. `echoLength` is how many leading bytes the firmware
   * leaves untouched: the command id, and the sub-command for grouped ids
   * (status bytes overwrite [2]).
   */
  private async send(request: number[], echoLength = request.length >= 2 ? 2 : 1): Promise<Uint8Array> {
    if (isForbiddenRequest(request)) throw new KeychronError('Bu komut güvenlik nedeniyle gönderilmez.', 'invalid');
    try {
      return await this.channel.command(request, echoLength);
    } catch (error) {
      if (error instanceof KeychronError) throw error;
      if (error instanceof UnhandledCommandError) throw new KeychronError('Klavye bu Keychron komutunu desteklemiyor.', 'unsupported');
      if (error instanceof CommandTimeoutError) throw new KeychronError('Klavye Keychron komutuna yanıt vermedi.', 'timeout');
      const message = error instanceof Error ? error.message : String(error);
      throw new KeychronError(`Keychron komutu gönderilemedi: ${message}`, /kapal/i.test(message) ? 'closed' : 'unknown');
    }
  }

  // -------------------------------------------------------------------------
  // Detection

  /**
   * Probes the Keychron protocol. Resolves null when the board does not
   * answer 0xA0 (plain VIA firmware). Optional parts that fail are left out.
   */
  async detect(): Promise<KeychronFeatures | null> {
    let protocolVersion: number;
    try {
      protocolVersion = decodeProtocolVersion(await this.send(encodeProtocolVersion())).version;
    } catch (error) {
      if (error instanceof KeychronError && (error.code === 'unsupported' || error.code === 'timeout')) return null;
      throw error;
    }
    const firmwareVersion = await this.getFirmwareVersion().catch(() => undefined);
    const featureFlags = decodeSupportFeature(await this.send(encodeSupportFeature()));
    let misc: {version: number; flags: number} | undefined;
    try {
      misc = decodeMiscInfo(await this.send(encodeMiscInfo()));
    } catch (error) {
      // Older firmware has no misc group; that only hides the misc features.
      if (!(error instanceof KeychronError) || error.code === 'closed') throw error;
    }
    let analogVersion: number | undefined;
    if (featureFlags & FeatureFlag.AnalogMatrix) analogVersion = await this.getAnalogVersion().catch(() => undefined);
    return buildFeatures({protocolVersion, firmwareVersion, featureFlags, miscFlags: misc?.flags, miscVersion: misc?.version, analogVersion});
  }

  async getFirmwareVersion(): Promise<string> {
    return decodeFirmwareVersion(await this.send(encodeFirmwareVersion()));
  }

  async getAnalogVersion(): Promise<number> {
    return decodeAnalogVersion(await this.send(encodeAnalogVersion()));
  }

  // -------------------------------------------------------------------------
  // Misc group (0xA7)

  async getDebounce(): Promise<DebounceSettings> {
    return decodeDebounce(await this.send(encodeDebounceGet()));
  }

  /** Applied and written to EEPROM by the firmware right away. */
  async setDebounce(settings: DebounceSettings): Promise<DebounceSettings> {
    const request = encodeDebounceSet(settings);
    checkStatus(await this.send(request), 'Debounce');
    return {type: request[2], ms: request[3]};
  }

  async getSnapClickCount(): Promise<number> {
    return decodeSnapClickInfo(await this.send(encodeSnapClickInfo()));
  }

  /** Reads every Snap Click pair, in chunks of nine. */
  async getSnapClicks(count?: number): Promise<SnapClickEntry[]> {
    const total = count ?? (await this.getSnapClickCount());
    const entries: SnapClickEntry[] = [];
    for (let start = 0; start < total; start += SNAP_CLICK_CHUNK) {
      const n = Math.min(SNAP_CLICK_CHUNK, total - start);
      entries.push(...decodeSnapClickGet(await this.send(encodeSnapClickGet(start, n)), n));
    }
    return entries;
  }

  /** Writes pairs starting at `start` into RAM; call saveSnapClicks() to keep them. */
  async setSnapClicks(entries: SnapClickEntry[], start = 0): Promise<void> {
    for (let i = 0; i < entries.length; i += SNAP_CLICK_CHUNK) {
      const chunk = entries.slice(i, i + SNAP_CLICK_CHUNK);
      checkStatus(await this.send(encodeSnapClickSet(start + i, chunk)), 'Snap Click');
    }
  }

  async saveSnapClicks(): Promise<void> {
    checkStatus(await this.send(encodeSnapClickSave()), 'Snap Click kaydı');
  }

  async getNkro(): Promise<NkroState> {
    return decodeNkro(await this.send(encodeNkroGet()));
  }

  /** Only accepted when getNkro() reports `toggleable`; saved at once. */
  async setNkro(enabled: boolean): Promise<void> {
    checkStatus(await this.send(encodeNkroSet(enabled)), 'NKRO');
  }

  async getReportRate(): Promise<ReportRate> {
    return decodeReportRate(await this.send(encodeReportRateGet()));
  }

  /** Saved at once. */
  async setReportRate(divider: number): Promise<void> {
    checkStatus(await this.send(encodeReportRateSet(divider)), 'Rapor hızı');
  }

  async getWirelessLpm(): Promise<WirelessLpm> {
    return decodeWirelessLpm(await this.send(encodeWirelessLpmGet()));
  }

  /** Clamped to the firmware's minimums (5 s / 60 s) and saved at once. Resolves with what was sent. */
  async setWirelessLpm(settings: WirelessLpm): Promise<WirelessLpm> {
    const request = encodeWirelessLpmSet(settings);
    checkStatus(await this.send(request), 'Kablosuz güç ayarı');
    return {backlightOffSeconds: request[2] | (request[3] << 8), idleSleepSeconds: request[4] | (request[5] << 8)};
  }

  // -------------------------------------------------------------------------
  // Hall-effect group (0xA9)

  async getProfilesInfo(): Promise<HeProfilesInfo> {
    return decodeProfilesInfo(await this.send(encodeProfilesInfo()));
  }

  /** Switches the active profile; the firmware stores the choice right away. */
  async selectProfile(index: number): Promise<void> {
    checkStatus(await this.send(encodeSelectProfile(index)), 'Profil seçimi');
  }

  /** Raw profile bytes, read in 26 byte chunks. */
  async readProfileBytes(index: number, size: number): Promise<number[]> {
    const bytes: number[] = [];
    for (let offset = 0; offset < size; offset += HE_RAW_CHUNK) {
      const n = Math.min(HE_RAW_CHUNK, size - offset);
      // The reply echoes [idx, offset, size] unchanged (no status byte), so match all six bytes.
      const reply = await this.send(encodeProfileRawGet(index, offset, n), 6);
      bytes.push(...decodeProfileRawChunk(reply, n));
    }
    return bytes;
  }

  /**
   * Reads and decodes a profile. Refuses when the firmware's profile size does
   * not match the layout expected for this matrix, so nothing is misread.
   */
  async readProfile(index: number, info: HeProfilesInfo, matrix: {rows: number; cols: number}): Promise<HeProfile> {
    if (index >= info.count) throw new KeychronError(`Profil ${index + 1} yok.`, 'invalid');
    const layout = heProfileLayout(matrix.rows, matrix.cols, info.okmcCount, info.socdCount);
    if (layout.size !== info.profileSize) {
      throw new KeychronError(`Profil düzeni tanınmadı (klavye ${info.profileSize} bayt, beklenen ${layout.size}).`, 'unsupported');
    }
    const bytes = await this.readProfileBytes(index, layout.size);
    return decodeProfile(bytes, {index, rows: matrix.rows, cols: matrix.cols, okmcCount: info.okmcCount, socdCount: info.socdCount});
  }

  /** Sets the profile's global travel (RAM only). See reapplyKeys() for making it live. */
  async setGlobalTravel(profile: number, settings: HeTravelSettings): Promise<void> {
    checkStatus(await this.send(encodeSetTravel(profile, settings, 'global')), 'Tuş hassasiyeti');
  }

  /** Sets travel on the given keys (RAM only; live when `profile` is the active one). */
  async setKeyTravel(profile: number, settings: HeTravelSettings, keys: MatrixPosition[], rows: number): Promise<void> {
    if (!keys.length) return;
    checkStatus(await this.send(encodeSetTravel(profile, settings, {keys, rows})), 'Tuş hassasiyeti');
  }

  /**
   * The firmware's global SET_TRAVAL does not refresh the keys it drives until
   * a profile switch or reboot. Writing every key's own stored values back
   * (grouped, one report per distinct setting) runs update_key_config() on each
   * key without changing what is stored.
   */
  async reapplyKeys(profile: HeProfile): Promise<void> {
    const rows = profile.keys.length;
    const groups = groupKeysBySettings(profile);
    // Writing back must not change anything: if a stored value is outside what we can send unchanged
    // (encoding would clamp it), write nothing and let a replug apply the global change.
    const exact = (s: HeTravelSettings) =>
      s.mode >= HeMode.Global && s.mode <= HeMode.Rapid && [s.actuation, s.sensitivity, s.releaseSensitivity].every((v) => v === 0 || (v >= HE_SENSITIVITY_MIN && v <= HE_ACTUATION_MAX));
    if (!groups.every((g) => exact(g.settings))) {
      throw new KeychronError('Genel ayar kaydedildi ama klavyedeki bazı tuş değerleri beklenmedik olduğu için hemen uygulanmadı; klavyeyi çıkarıp takınca etkili olur.', 'unsupported');
    }
    for (const group of groups) await this.setKeyTravel(profile.index, group.settings, group.keys, rows);
  }

  async setProfileName(index: number, name: string): Promise<void> {
    checkStatus(await this.send(encodeSetProfileName(index, name)), 'Profil adı');
  }

  /** Writes the whole profile to EEPROM. */
  async saveProfile(index: number): Promise<void> {
    checkStatus(await this.send(encodeSaveProfile(index)), 'Profil kaydı');
  }

  async getRealtimeTravel(row: number, col: number): Promise<RealtimeTravel> {
    return decodeRealtimeTravel(await this.send(encodeRealtimeTravel(row, col)));
  }
}
