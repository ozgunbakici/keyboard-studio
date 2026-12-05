import {describe, expect, it} from 'vitest';
import {encodeMacros, MacroEncodeError, type Macro} from '@/via/macro-bytes';
import {decodeVialMacros, encodeVialMacros, VIAL_MAX_DELAY_MS} from './macros';

describe('Vial macro buffer', () => {
  it('encodes delays as two offset bytes, not ASCII digits like VIA', () => {
    const macro: Macro = [{type: 'text', text: 'ab'}, {type: 'delay', ms: 300}, {type: 'tap', keycode: 0x28}];
    // 300 ms = (300 % 255) + 1 = 46, (300 / 255) + 1 = 2
    expect(encodeVialMacros([macro], 6)).toEqual([0x61, 0x62, 1, 4, 46, 2, 1, 1, 0x28, 0]);
    expect(decodeVialMacros(encodeVialMacros([macro], 6), 1, 6)).toEqual([macro]);
  });

  it('uses the 2-byte extended codes for keycodes above 0xFF (protocol 5+)', () => {
    const macro: Macro = [
      {type: 'down', keycode: 0x0224},
      {type: 'up', keycode: 0x0224},
      {type: 'tap', keycode: 0x7c00},
    ];
    const bytes = encodeVialMacros([macro], 6);
    // A keycode with a zero low byte is sent as 0xFF00 | high byte (QMK decode_keycode).
    expect(bytes).toEqual([1, 6, 0x24, 0x02, 1, 7, 0x24, 0x02, 1, 5, 0x7c, 0xff, 0]);
    expect(decodeVialMacros(bytes, 1, 6)).toEqual([macro]);
    expect(() => encodeVialMacros([macro], 4)).toThrow(MacroEncodeError);
  });

  it('splits on terminators and pads to the macro count', () => {
    const macros: Macro[] = [[{type: 'text', text: 'x'}], [], [{type: 'tap', keycode: 4}]];
    const bytes = encodeVialMacros(macros, 6);
    expect(decodeVialMacros([...bytes, 0, 0, 0], 5, 6)).toEqual([...macros, [], []]);
  });

  it('clamps delays to what the bytes can hold', () => {
    const [decoded] = decodeVialMacros(encodeVialMacros([[{type: 'delay', ms: 999999}]], 6), 1, 6);
    expect(decoded).toEqual([{type: 'delay', ms: VIAL_MAX_DELAY_MS}]);
  });

  it('falls back to VIA legacy encoding on protocol < 2', () => {
    const macros: Macro[] = [[{type: 'tap', keycode: 4}]];
    expect(encodeVialMacros(macros, 1)).toEqual(encodeMacros(macros, 9));
    expect(decodeVialMacros(encodeVialMacros(macros, 1), 1, 1)).toEqual(macros);
  });
});
