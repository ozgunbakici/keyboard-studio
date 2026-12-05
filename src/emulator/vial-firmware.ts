import {Command, KeyboardValue} from '@/via/constants';
import {
  DynamicOp,
  QSID_WIDTHS,
  UNLOCK_COUNTER_MAX,
  VIAL_PREFIX,
  VialCommand,
  type MatrixKey,
  type VialAltRepeatKey,
  type VialCombo,
  type VialKeyOverride,
  type VialTapDance,
} from '@/vial/protocol';

// Software model of the Vial part of vial-qmk (quantum/vial.c, the Vial
// branches of quantum/via.c and nvm_dynamic_keymap.c), used as the
// VirtualKeyboard commandHook. Behaviour follows the firmware, including its
// quirks: the unlock counter only moves on polls more than `unlockStepMs`
// apart, and commands ignored while locked are echoed back unchanged.

export type VialFirmwareConfig = {
  protocol: number;
  uid: number[];
  /** xz-compressed vial.json. */
  definition: Uint8Array;
  /** Byte 12 of the keyboard id reply (bit 0: VialRGB). */
  idFlags?: number;
  unlockKeys: MatrixKey[];
  /** VIAL_INSECURE build: always unlocked. */
  insecure?: boolean;
  unlockCounterMax?: number;
  /** Minimum gap between counted polls (100 ms on hardware). */
  unlockStepMs?: number;
  /** Demo convenience: behave as if the unlock keys are held while unlocking. */
  autoHoldUnlockKeys?: boolean;
  layers: number;
  encoders: number;
  /** [layer][encoder] = [ccw, cw] */
  encoderMap?: [number, number][][];
  /** QMK settings: qsid -> value; widths come from QSID_WIDTHS. */
  settings: Record<number, number>;
  tapDances: VialTapDance[];
  combos: VialCombo[];
  keyOverrides: VialKeyOverride[];
  altRepeatKeys: VialAltRepeatKey[];
  /** Last byte of the entry-count reply: bit 0 caps word, bit 1 layer lock. */
  featureFlags?: number;
  /** QK_BOOT value for this firmware's keycodes. */
  bootKeycode: number;
};

const u16le = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8);
const putLe16 = (b: Uint8Array, at: number, v: number) => {
  b[at] = v & 0xff;
  b[at + 1] = (v >> 8) & 0xff;
};

/** Commands the firmware still answers while an unlock is in progress (via.c raw_hid_receive). */
const ALLOWED_WHILE_UNLOCKING = new Set<number>([
  VialCommand.GetKeyboardId,
  VialCommand.GetSize,
  VialCommand.GetDefinition,
  VialCommand.GetUnlockStatus,
  VialCommand.UnlockStart,
  VialCommand.UnlockPoll,
]);

export class VialFirmware {
  readonly config: VialFirmwareConfig;
  unlocked: boolean;
  unlockInProgress = false;
  private counter: number;
  private lastStep = 0;
  private held = new Set<string>();
  readonly settings = new Map<number, number>();
  readonly tapDances: VialTapDance[];
  readonly combos: VialCombo[];
  readonly keyOverrides: VialKeyOverride[];
  readonly altRepeatKeys: VialAltRepeatKey[];
  private encoderMap: Uint16Array;
  /** Every Vial sub-command received, for tests. */
  readonly log: number[] = [];
  /** Requests that must never reach a board (bootloader, resets); tests assert this stays empty. */
  readonly forbidden: number[][] = [];
  /** Hook for the macro / keymap gates below: the keyboard's current keymap word at a byte offset. */
  keymapWordAt: (wordIndex: number) => number = () => 0;

  constructor(config: VialFirmwareConfig) {
    this.config = config;
    this.unlocked = !!config.insecure;
    this.counter = this.counterMax;
    Object.entries(config.settings).forEach(([qsid, value]) => this.settings.set(Number(qsid), value));
    this.tapDances = config.tapDances.map((e) => ({...e}));
    this.combos = config.combos.map((e) => ({...e, keys: [...e.keys] as VialCombo['keys']}));
    this.keyOverrides = config.keyOverrides.map((e) => ({...e}));
    this.altRepeatKeys = config.altRepeatKeys.map((e) => ({...e}));
    this.encoderMap = new Uint16Array(config.layers * config.encoders * 2);
    config.encoderMap?.forEach((layer, l) =>
      layer.forEach(([ccw, cw], e) => {
        this.encoderMap[(l * config.encoders + e) * 2] = ccw;
        this.encoderMap[(l * config.encoders + e) * 2 + 1] = cw;
      }),
    );
  }

  private get counterMax() {
    return this.config.unlockCounterMax ?? UNLOCK_COUNTER_MAX;
  }

  press(row: number, col: number) {
    this.held.add(`${row},${col}`);
  }
  release(row: number, col: number) {
    this.held.delete(`${row},${col}`);
  }

  encoderAt(layer: number, encoder: number): [number, number] {
    const i = (layer * this.config.encoders + encoder) * 2;
    return [this.encoderMap[i], this.encoderMap[i + 1]];
  }

  private firewall(keycode: number) {
    return keycode === this.config.bootKeycode && !this.unlocked ? 0 : keycode;
  }

  /** VirtualKeyboard commandHook: true when the report was handled (or deliberately left unchanged). */
  handle(data: Uint8Array): boolean {
    const cmd = data[0];
    if (cmd === Command.BootloaderJump || cmd === Command.EepromReset) this.forbidden.push(Array.from(data.subarray(0, 4)));
    if (cmd === VIAL_PREFIX && data[1] === VialCommand.QmkSettingsReset) this.forbidden.push(Array.from(data.subarray(0, 4)));

    // While unlocking only a few Vial commands are answered; the rest come back unchanged.
    if (this.unlockInProgress && !(cmd === VIAL_PREFIX && ALLOWED_WHILE_UNLOCKING.has(data[1]))) return true;

    switch (cmd) {
      case VIAL_PREFIX:
        this.vialCommand(data);
        return true;
      case Command.GetKeyboardValue:
        // "Disable wannabe keylogger unless unlocked"
        return data[1] === KeyboardValue.SwitchMatrixState && !this.unlocked;
      case Command.MacroSetBuffer:
        return !this.unlocked;
      case Command.BootloaderJump:
        return true; // never actually jumps in the model
      case Command.DynamicKeymapGetEncoder:
      case Command.DynamicKeymapSetEncoder:
        // vial-qmk keeps VIA protocol 9, which has no encoder commands.
        data[0] = Command.Unhandled;
        return true;
      case Command.DynamicKeymapSetBuffer:
        if (!this.unlocked && !this.config.insecure) this.filterBootInBuffer(data);
        return false;
      default:
        return false;
    }
  }

  /** nvm_dynamic_keymap_update_buffer: QK_BOOT words become 0xFFFF while locked (bytes outside the write come from EEPROM). */
  private filterBootInBuffer(data: Uint8Array) {
    const offset = (data[1] << 8) | data[2];
    const size = Math.min(data[3], 28);
    const bytes = data.subarray(4, 4 + size);
    const boot = this.config.bootKeycode;
    let from = 0;
    let to = size;
    if (offset % 2 === 1 && size > 0) {
      if (((this.keymapWordAt(offset >> 1) & 0xff00) | bytes[0]) === boot) bytes[0] = 0xff;
      from = 1;
    }
    if ((offset + size) % 2 === 1 && to > from) {
      if (((bytes[size - 1] << 8) | (this.keymapWordAt((offset + size) >> 1) & 0xff)) === boot) bytes[size - 1] = 0xff;
      to = size - 1;
    }
    for (let i = from; i < to; i += 2) {
      if (((bytes[i] << 8) | bytes[i + 1]) === boot) {
        bytes[i] = 0xff;
        bytes[i + 1] = 0xff;
      }
    }
  }

  private vialCommand(msg: Uint8Array) {
    const sub = msg[1];
    this.log.push(sub);
    const {config} = this;
    switch (sub) {
      case VialCommand.GetKeyboardId:
        msg.fill(0);
        msg[0] = config.protocol & 0xff;
        msg[1] = (config.protocol >> 8) & 0xff;
        msg[2] = (config.protocol >> 16) & 0xff;
        msg[3] = (config.protocol >>> 24) & 0xff;
        msg.set(config.uid.slice(0, 8), 4);
        msg[12] = config.idFlags ?? 0;
        break;
      case VialCommand.GetSize: {
        const size = config.definition.length;
        msg[0] = size & 0xff;
        msg[1] = (size >> 8) & 0xff;
        msg[2] = (size >> 16) & 0xff;
        msg[3] = (size >>> 24) & 0xff;
        break;
      }
      case VialCommand.GetDefinition: {
        const start = (msg[2] | (msg[3] << 8)) * 32;
        if (start >= config.definition.length) break;
        const end = Math.min(start + 32, config.definition.length);
        msg.set(config.definition.subarray(start, end), 0);
        break;
      }
      case VialCommand.GetEncoder: {
        if (!config.encoders) break; // ENCODER_MAP_ENABLE off: falls through the switch unchanged
        const [ccw, cw] = msg[2] < config.layers && msg[3] < config.encoders ? this.encoderAt(msg[2], msg[3]) : [0, 0];
        msg[0] = ccw >> 8;
        msg[1] = ccw & 0xff;
        msg[2] = cw >> 8;
        msg[3] = cw & 0xff;
        break;
      }
      case VialCommand.SetEncoder: {
        const [layer, encoder, clockwise] = [msg[2], msg[3], msg[4]];
        if (layer < config.layers && encoder < config.encoders) {
          this.encoderMap[(layer * config.encoders + encoder) * 2 + (clockwise ? 1 : 0)] = this.firewall((msg[5] << 8) | msg[6]);
        }
        break;
      }
      case VialCommand.GetUnlockStatus:
        msg.fill(0xff);
        msg[0] = this.unlocked ? 1 : 0;
        msg[1] = this.unlockInProgress ? 1 : 0;
        if (!config.insecure) {
          config.unlockKeys.forEach(({row, col}, i) => {
            msg[2 + i * 2] = row;
            msg[3 + i * 2] = col;
          });
        }
        break;
      case VialCommand.UnlockStart:
        this.unlockInProgress = true;
        this.counter = this.counterMax;
        this.lastStep = Date.now();
        break;
      case VialCommand.UnlockPoll:
        if (!config.insecure && this.unlockInProgress) {
          const holding = config.autoHoldUnlockKeys || config.unlockKeys.every(({row, col}) => this.held.has(`${row},${col}`));
          const now = Date.now();
          if (now - this.lastStep >= (config.unlockStepMs ?? 100) && holding) {
            this.lastStep = now;
            this.counter--;
            if (this.counter === 0) {
              this.unlockInProgress = false;
              this.unlocked = true;
            }
          } else {
            this.counter = this.counterMax;
          }
        }
        msg[0] = this.unlocked ? 1 : 0;
        msg[1] = this.unlockInProgress ? 1 : 0;
        msg[2] = this.counter;
        break;
      case VialCommand.Lock:
        if (!config.insecure) this.unlocked = false;
        break;
      case VialCommand.QmkSettingsQuery: {
        const greaterThan = u16le(msg, 2);
        msg.fill(0xff);
        const ids = [...this.settings.keys()].sort((a, b) => a - b).filter((id) => id > greaterThan);
        ids.slice(0, 16).forEach((id, i) => putLe16(msg, i * 2, id));
        break;
      }
      case VialCommand.QmkSettingsGet: {
        const qsid = u16le(msg, 2);
        const width = QSID_WIDTHS[qsid];
        if (!this.settings.has(qsid) || width === undefined) {
          msg[0] = 0xff;
          break;
        }
        msg[0] = 0;
        const value = this.settings.get(qsid)!;
        for (let i = 0; i < width; i++) msg[1 + i] = Math.floor(value / 2 ** (8 * i)) & 0xff;
        break;
      }
      case VialCommand.QmkSettingsSet: {
        const qsid = u16le(msg, 2);
        const width = QSID_WIDTHS[qsid];
        if (!this.settings.has(qsid) || width === undefined) {
          msg[0] = 0xff;
          break;
        }
        let value = 0;
        for (let i = 0; i < width; i++) value += msg[4 + i] * 2 ** (8 * i);
        this.settings.set(qsid, value);
        msg[0] = 0;
        break;
      }
      case VialCommand.QmkSettingsReset:
        // Modelled as a no-op: the app must never send it (see `forbidden`).
        break;
      case VialCommand.DynamicEntryOp:
        this.dynamic(msg);
        break;
    }
  }

  private dynamic(msg: Uint8Array) {
    const op = msg[2];
    const index = msg[3];
    const entry = <T>(list: T[]) => (index < list.length ? list[index] : undefined);
    switch (op) {
      case DynamicOp.GetNumberOfEntries:
        msg.fill(0);
        msg[0] = this.tapDances.length;
        msg[1] = this.combos.length;
        msg[2] = this.keyOverrides.length;
        msg[3] = this.altRepeatKeys.length;
        msg[31] = this.config.featureFlags ?? 0;
        break;
      case DynamicOp.TapDanceGet: {
        const td = entry(this.tapDances);
        msg[0] = td ? 0 : 0xff;
        const values = td ? [td.onTap, td.onHold, td.onDoubleTap, td.onTapHold, td.tappingTerm] : [0, 0, 0, 0, 0];
        values.forEach((v, i) => putLe16(msg, 1 + i * 2, v));
        break;
      }
      case DynamicOp.TapDanceSet: {
        if (index >= this.tapDances.length) {
          msg[0] = 0xff;
          break;
        }
        const f = (at: number) => this.firewall(u16le(msg, at));
        this.tapDances[index] = {onTap: f(4), onHold: f(6), onDoubleTap: f(8), onTapHold: f(10), tappingTerm: u16le(msg, 12)};
        msg[0] = 0;
        break;
      }
      case DynamicOp.ComboGet: {
        const combo = entry(this.combos);
        msg[0] = combo ? 0 : 0xff;
        const values = combo ? [...combo.keys, combo.output] : [0, 0, 0, 0, 0];
        values.forEach((v, i) => putLe16(msg, 1 + i * 2, v));
        break;
      }
      case DynamicOp.ComboSet: {
        if (index >= this.combos.length) {
          msg[0] = 0xff;
          break;
        }
        this.combos[index] = {keys: [u16le(msg, 4), u16le(msg, 6), u16le(msg, 8), u16le(msg, 10)], output: this.firewall(u16le(msg, 12))};
        msg[0] = 0;
        break;
      }
      case DynamicOp.KeyOverrideGet: {
        const ko = entry(this.keyOverrides);
        msg[0] = ko ? 0 : 0xff;
        if (!ko) break;
        putLe16(msg, 1, ko.trigger);
        putLe16(msg, 3, ko.replacement);
        putLe16(msg, 5, ko.layers);
        msg[7] = ko.triggerMods;
        msg[8] = ko.negativeModMask;
        msg[9] = ko.suppressedMods;
        msg[10] = ko.options;
        break;
      }
      case DynamicOp.KeyOverrideSet: {
        if (index >= this.keyOverrides.length) {
          msg[0] = 0xff;
          break;
        }
        this.keyOverrides[index] = {
          trigger: u16le(msg, 4),
          replacement: this.firewall(u16le(msg, 6)),
          layers: u16le(msg, 8),
          triggerMods: msg[10],
          negativeModMask: msg[11],
          suppressedMods: msg[12],
          options: msg[13],
        };
        msg[0] = 0;
        break;
      }
      case DynamicOp.AltRepeatKeyGet: {
        const e = entry(this.altRepeatKeys);
        msg[0] = e ? 0 : 0xff;
        if (!e) break;
        putLe16(msg, 1, e.keycode);
        putLe16(msg, 3, e.altKeycode);
        msg[5] = e.allowedMods;
        msg[6] = e.options;
        break;
      }
      case DynamicOp.AltRepeatKeySet: {
        if (index >= this.altRepeatKeys.length) {
          msg[0] = 0xff;
          break;
        }
        this.altRepeatKeys[index] = {keycode: this.firewall(u16le(msg, 4)), altKeycode: this.firewall(u16le(msg, 6)), allowedMods: msg[8], options: msg[9]};
        msg[0] = 0;
        break;
      }
    }
  }
}
