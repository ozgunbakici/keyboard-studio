import {KeycodeCodec} from '@/keycodes/codec';
import type {Macro} from '@/via/macro-bytes';
import {encodeVialMacros} from '@/vial/macros';
import {bootKeycodeFor, KeyOverrideOption, keycodeProtocolFor, VIAL_DEMO_PRODUCT_ID, VIAL_DEMO_VENDOR_ID, type VialCombo, type VialTapDance} from '@/vial/protocol';
import {vialDemoDefinitionXzBase64} from './vial-demo-definition';
import {VialFirmware} from './vial-firmware';
import {VirtualKeyboard} from './virtual-keyboard';

// A 40% Vial board (4×12 matrix, staggered rows): the keymap, tap dances,
// combos and key override are what a 40% owner typically sets up. Its
// vial.json lives in vial-demo-40.json; the board serves the compressed copy.

const VIA_PROTOCOL = 9; // what vial-qmk reports
const VIAL_PROTOCOL = 6;

const layers = [
  [
    'KC_TAB KC_Q KC_W KC_E KC_R KC_T KC_Y KC_U KC_I KC_O KC_P KC_BSPC',
    'TD(0) KC_A KC_S KC_D KC_F KC_G KC_H KC_J KC_K KC_L TD(1) KC_ENT',
    'KC_LSFT KC_Z KC_X KC_C KC_V KC_B KC_N KC_M KC_COMM KC_DOT KC_SLSH KC_RSFT',
    'KC_LCTL KC_LGUI KC_LALT MO(1) KC_NO KC_SPC KC_NO MO(2) KC_RALT KC_APP KC_NO KC_RCTL',
  ],
  [
    'KC_GRV KC_1 KC_2 KC_3 KC_4 KC_5 KC_6 KC_7 KC_8 KC_9 KC_0 KC_DEL',
    'KC_TRNS S(KC_1) S(KC_2) S(KC_3) S(KC_4) S(KC_5) S(KC_6) S(KC_7) S(KC_8) S(KC_9) S(KC_0) KC_TRNS',
    'KC_TRNS KC_MINS KC_EQL KC_LBRC KC_RBRC KC_BSLS KC_QUOT S(KC_MINS) S(KC_EQL) S(KC_LBRC) S(KC_RBRC) KC_TRNS',
    'KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_NO KC_TRNS KC_NO MO(3) KC_TRNS KC_TRNS KC_NO KC_TRNS',
  ],
  [
    'KC_ESC KC_F1 KC_F2 KC_F3 KC_F4 KC_F5 KC_F6 KC_HOME KC_UP KC_END KC_PGUP KC_DEL',
    'KC_TRNS KC_F7 KC_F8 KC_F9 KC_F10 KC_F11 KC_F12 KC_LEFT KC_DOWN KC_RGHT KC_PGDN KC_TRNS',
    'KC_TRNS KC_MPRV KC_MPLY KC_MNXT KC_MUTE KC_VOLD KC_VOLU KC_PSCR KC_INS KC_CAPS CW_TOGG KC_TRNS',
    'KC_TRNS KC_TRNS KC_TRNS MO(3) KC_NO KC_TRNS KC_NO KC_TRNS KC_TRNS KC_TRNS KC_NO KC_TRNS',
  ],
  [
    'KC_TRNS TO(0) KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS',
    'KC_TRNS KC_BRID KC_BRIU KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS',
    'KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS',
    'KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_NO KC_TRNS KC_NO KC_TRNS KC_TRNS KC_TRNS KC_NO KC_TRNS',
  ],
];

export const vialDemoMacros: Macro[] = [
  [{type: 'text', text: 'ad@gmail.com'}],
  [{type: 'text', text: 'git pull'}, {type: 'delay', ms: 300}, {type: 'tap', keycode: 0x28}],
];

/** QMK settings the demo firmware exposes (qsid -> value); 17 ids, so the query needs two pages. */
export const vialDemoSettings: Record<number, number> = {
  1: 0, // grave escape override
  2: 50, // combo term
  3: 0, // auto shift off
  4: 175, // auto shift timeout
  5: 5, // one shot tap toggle
  6: 5000, // one shot timeout
  7: 200, // tapping term
  18: 0, // tap code delay
  19: 80, // tap hold caps delay
  20: 5, // tapping toggle
  21: 0, // magic
  22: 0, // permissive hold
  23: 0, // hold on other key press
  24: 0, // retro tapping
  25: 200, // quick tap term
  26: 0, // chordal hold
  27: 0, // flow tap
};

export type VialDemoOptions = {
  /** Firmware unlock counter (50 on hardware; the in-app demo uses 10). */
  unlockCounterMax?: number;
  unlockStepMs?: number;
  /** The in-app demo has no physical keys to hold, so the model holds them. */
  autoHoldUnlockKeys?: boolean;
  /** Test variant with one rotary encoder. */
  encoders?: number;
};

const decodeBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

export const vialDemoDefinitionBytes = () => decodeBase64(vialDemoDefinitionXzBase64);

const demoFirmware = new WeakMap<VirtualKeyboard, VialFirmware>();

/** The Vial model behind a demo keyboard (tests look at its lock state and entries). */
export const vialFirmwareOf = (keyboard: VirtualKeyboard) => demoFirmware.get(keyboard);

export const createVialDemo = (options: VialDemoOptions = {}) => {
  const codec = KeycodeCodec.forProtocol(keycodeProtocolFor(VIAL_PROTOCOL, VIA_PROTOCOL));
  const kc = (name: string) => {
    const value = codec.parse(name);
    if (value === null) throw new Error(`Vial demo keymap: bilinmeyen tuş ${name}`);
    return value;
  };
  const toCodes = (rows: string[]) => rows.flatMap((row) => row.split(' ').map(kc));
  const rows = 4;
  const cols = 12;
  const encoders = options.encoders ?? 0;
  const empty = <T>(n: number, make: () => T) => Array.from({length: n}, make);
  const tapDances: VialTapDance[] = [
    {onTap: kc('KC_ESC'), onHold: kc('KC_GRV'), onDoubleTap: kc('KC_CAPS'), onTapHold: 0, tappingTerm: 200},
    {onTap: kc('KC_SCLN'), onHold: kc('KC_QUOT'), onDoubleTap: kc('S(KC_SCLN)'), onTapHold: 0, tappingTerm: 200},
    ...empty(6, () => ({onTap: 0, onHold: 0, onDoubleTap: 0, onTapHold: 0, tappingTerm: 200})),
  ];
  const combos: VialCombo[] = [
    {keys: [kc('KC_J'), kc('KC_K'), 0, 0], output: kc('KC_ESC')},
    {keys: [kc('KC_D'), kc('KC_F'), 0, 0], output: kc('KC_TAB')},
    {keys: [kc('KC_M'), kc('KC_COMM'), 0, 0], output: kc('KC_MINS')},
    ...empty(5, () => ({keys: [0, 0, 0, 0] as VialCombo['keys'], output: 0})),
  ];
  const shift = 0x02 | 0x20; // MOD_BIT(LSFT) | MOD_BIT(RSFT)
  const keyOverrides = [
    {
      trigger: kc('KC_BSPC'),
      replacement: kc('KC_DEL'),
      layers: 0xffff,
      triggerMods: shift,
      negativeModMask: 0,
      suppressedMods: shift,
      options: KeyOverrideOption.Enabled | KeyOverrideOption.ActivationTriggerDown | KeyOverrideOption.ActivationRequiredModDown | KeyOverrideOption.ActivationNegativeModUp,
    },
    ...empty(7, () => ({trigger: 0, replacement: 0, layers: 0, triggerMods: 0, negativeModMask: 0, suppressedMods: 0, options: 0})),
  ];
  const firmware = new VialFirmware({
    protocol: VIAL_PROTOCOL,
    uid: [0x4b, 0x53, 0x56, 0x49, 0x41, 0x4c, 0x34, 0x30],
    definition: vialDemoDefinitionBytes(),
    unlockKeys: [
      {row: 1, col: 0},
      {row: 1, col: 11},
    ],
    unlockCounterMax: options.unlockCounterMax,
    unlockStepMs: options.unlockStepMs,
    autoHoldUnlockKeys: options.autoHoldUnlockKeys,
    layers: layers.length,
    encoders,
    encoderMap: encoders ? layers.map(() => empty(encoders, () => [kc('KC_VOLD'), kc('KC_VOLU')] as [number, number])) : undefined,
    settings: vialDemoSettings,
    tapDances,
    combos,
    keyOverrides,
    altRepeatKeys: empty(4, () => ({keycode: 0, altKeycode: 0, allowedMods: 0, options: 0})),
    featureFlags: 0x03,
    bootKeycode: bootKeycodeFor(VIAL_PROTOCOL),
  });
  const macroCount = 16;
  const macroBufferSize = 512;
  const keyboard = new VirtualKeyboard({
    name: 'Klavye Stüdyo Vial 40 (demo)',
    vendorId: VIAL_DEMO_VENDOR_ID,
    productId: VIAL_DEMO_PRODUCT_ID,
    protocol: VIA_PROTOCOL,
    rows,
    cols,
    layers: layers.length,
    encoders,
    macroCount,
    macroBufferSize,
    keymap: layers.map(toCodes),
    macroBytes: encodeVialMacros([...vialDemoMacros, ...empty(macroCount - vialDemoMacros.length, () => [])], VIAL_PROTOCOL),
    commandHook: (data) => firmware.handle(data),
  });
  firmware.keymapWordAt = (word) => {
    const layer = Math.floor(word / (rows * cols));
    const rest = word % (rows * cols);
    return layer < layers.length ? keyboard.keycodeAt(layer, Math.floor(rest / cols), rest % cols) : 0;
  };
  demoFirmware.set(keyboard, firmware);
  return {keyboard, firmware};
};
