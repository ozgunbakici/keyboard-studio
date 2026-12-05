import {decodeMacros, encodeMacros, isFirmwareTypeable, MacroEncodeError, type Macro} from '@/via/macro-bytes';
import {VialProtocol} from './protocol';

// Vial keeps VIA's macro buffer but encodes it differently from VIA ≥ v11:
// - delays are SS_QMK_PREFIX, SS_DELAY_CODE, (ms % 255) + 1, (ms / 255) + 1
//   instead of ASCII digits ended by '|';
// - from Vial protocol 5, keycodes above 0xFF use codes 5/6/7 (tap/down/up)
//   with a little-endian 16-bit keycode; a keycode whose low byte is 0 is
//   sent as 0xFF00 | high byte so the buffer never holds a 0 terminator early.
// See vial-qmk quantum/dynamic_keymap.c (dynamic_keymap_macro_send, decode_keycode)
// and vial-gui protocol/macro.py, macro/macro_action.py.

const PREFIX = 0x01;
const TAP = 0x01;
const DOWN = 0x02;
const UP = 0x03;
const DELAY = 0x04;
const EXT_TAP = 0x05;
const EXT_DOWN = 0x06;
const EXT_UP = 0x07;

/** Longest delay the two delay bytes can hold (each byte is 1–255). */
export const VIAL_MAX_DELAY_MS = 254 * 255 + 254;

/** Old Vial firmware (protocol < 2) uses VIA's unprefixed format without delays. */
const LEGACY_VIA_PROTOCOL = 9;

const decodeOne = (bytes: number[]): Macro => {
  const out: Macro = [];
  const pushText = (char: string) => {
    const last = out[out.length - 1];
    if (last?.type === 'text') last.text += char;
    else out.push({type: 'text', text: char});
  };
  let i = 0;
  while (i < bytes.length) {
    if (bytes[i] !== PREFIX) {
      pushText(String.fromCharCode(bytes[i]));
      i++;
      continue;
    }
    const action = bytes[i + 1];
    if (action === undefined) break;
    if (action === TAP || action === DOWN || action === UP) {
      if (i + 2 >= bytes.length) break;
      out.push({type: action === TAP ? 'tap' : action === DOWN ? 'down' : 'up', keycode: bytes[i + 2]});
      i += 3;
    } else if (action === EXT_TAP || action === EXT_DOWN || action === EXT_UP) {
      if (i + 3 >= bytes.length) break;
      let keycode = bytes[i + 2] | (bytes[i + 3] << 8);
      if (keycode > 0xff00) keycode = (keycode & 0xff) << 8;
      out.push({type: action === EXT_TAP ? 'tap' : action === EXT_DOWN ? 'down' : 'up', keycode});
      i += 4;
    } else if (action === DELAY) {
      if (i + 3 >= bytes.length) break;
      out.push({type: 'delay', ms: bytes[i + 2] - 1 + (bytes[i + 3] - 1) * 255});
      i += 4;
    } else {
      // Malformed: skip the prefix and the code, as vial-gui does.
      i += 2;
    }
  }
  return out;
};

/** Parses the macro buffer of a Vial board into `count` macros. */
export const decodeVialMacros = (bytes: number[], count: number, vialProtocol: number): Macro[] => {
  if (vialProtocol < VialProtocol.AdvancedMacros) return decodeMacros(bytes, count, LEGACY_VIA_PROTOCOL);
  const macros: Macro[] = [];
  let start = 0;
  for (let i = 0; i < bytes.length && macros.length < count; i++) {
    if (bytes[i] !== 0) continue;
    macros.push(decodeOne(bytes.slice(start, i)));
    start = i + 1;
  }
  while (macros.length < count) macros.push([]);
  return macros;
};

const encodeOne = (macro: Macro, vialProtocol: number): number[] => {
  const out: number[] = [];
  for (const action of macro) {
    switch (action.type) {
      case 'text':
        for (const char of action.text) {
          if (!isFirmwareTypeable(char)) throw new MacroEncodeError(`"${char}" karakteri doğrudan metin olarak yazılamaz`);
          out.push(char.charCodeAt(0));
        }
        break;
      case 'tap':
      case 'down':
      case 'up': {
        const {keycode} = action;
        if (!Number.isInteger(keycode) || keycode <= 0 || keycode > 0xffff) throw new MacroEncodeError('Makroda geçersiz tuş kodu');
        if (keycode <= 0xff) {
          out.push(PREFIX, action.type === 'tap' ? TAP : action.type === 'down' ? DOWN : UP, keycode);
          break;
        }
        if (vialProtocol < VialProtocol.ExtMacros) throw new MacroEncodeError('Bu Vial firmware sürümü makrolarda yalnızca temel tuş kodlarını destekliyor');
        const wire = (keycode & 0xff) === 0 ? 0xff00 | (keycode >> 8) : keycode;
        out.push(PREFIX, action.type === 'tap' ? EXT_TAP : action.type === 'down' ? EXT_DOWN : EXT_UP, wire & 0xff, wire >> 8);
        break;
      }
      case 'delay': {
        const ms = Math.max(0, Math.min(VIAL_MAX_DELAY_MS, Math.round(action.ms)));
        out.push(PREFIX, DELAY, (ms % 255) + 1, Math.floor(ms / 255) + 1);
        break;
      }
    }
  }
  return out;
};

/** Serialises macros for a Vial board, each followed by a 0 terminator. */
export const encodeVialMacros = (macros: Macro[], vialProtocol: number): number[] => {
  if (vialProtocol < VialProtocol.AdvancedMacros) return encodeMacros(macros, LEGACY_VIA_PROTOCOL);
  return macros.flatMap((macro) => [...encodeOne(macro, vialProtocol), 0]);
};
