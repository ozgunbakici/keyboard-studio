import type {KeyboardDefinitionV3} from '@the-via/reader';
import {KeycodeCodec} from '@/keycodes/codec';
import {FeatureFlag, MiscFlag} from '@/keychron/protocol';
import {KeychronFirmware} from './keychron-firmware';
import {VirtualKeyboard} from './virtual-keyboard';
// Keychron's own VIA definition for the K2 HE ANSI, copied unchanged from
// Keychron/qmk_firmware (branch 2025q3) keyboards/keychron/k2_he/via_json/k2_he_ansi_rgb.json (GPL-2.0-or-later).
import k2HeAnsi from './keychron-k2-he-ansi.json';

export const k2HeDefinitionSource = k2HeAnsi as unknown as KeyboardDefinitionV3;

export const K2_HE_VENDOR_ID = 0x3434;
export const K2_HE_PRODUCT_ID = 0x0e20;
const K2_HE_PROTOCOL = 12;

// Default keymap from k2_he/ansi/keymaps/keychron/keymap.c placed on the 6×16 matrix
// (KC_LOPTN… are QK_KB custom keycodes in the definition's customKeycodes order; UG_* are the RGB_* codes).
const layers = [
  [
    'KC_ESC KC_BRID KC_BRIU CUSTOM(4) CUSTOM(5) RGB_VAD RGB_VAI KC_MPRV KC_MPLY KC_MNXT KC_MUTE KC_VOLD KC_VOLU CUSTOM(8) KC_DEL RGB_MOD',
    'KC_GRV KC_1 KC_2 KC_3 KC_4 KC_5 KC_6 KC_7 KC_8 KC_9 KC_0 KC_MINS KC_EQL KC_BSPC KC_PGUP KC_NO',
    'KC_TAB KC_Q KC_W KC_E KC_R KC_T KC_Y KC_U KC_I KC_O KC_P KC_LBRC KC_RBRC KC_BSLS KC_PGDN KC_NO',
    'KC_CAPS KC_A KC_S KC_D KC_F KC_G KC_H KC_J KC_K KC_L KC_SCLN KC_QUOT KC_ENT KC_HOME KC_NO KC_NO',
    'KC_LSFT KC_NO KC_Z KC_X KC_C KC_V KC_B KC_N KC_M KC_COMM KC_DOT KC_SLSH KC_RSFT KC_UP KC_END KC_NO',
    'KC_LCTL CUSTOM(0) CUSTOM(2) KC_NO KC_NO KC_NO KC_SPC KC_NO KC_NO CUSTOM(3) MO(1) KC_RCTL KC_LEFT KC_DOWN KC_RGHT KC_NO',
  ],
  [
    'KC_TRNS KC_F1 KC_F2 KC_F3 KC_F4 KC_F5 KC_F6 KC_F7 KC_F8 KC_F9 KC_F10 KC_F11 KC_F12 KC_TRNS KC_TRNS RGB_TOG',
    'KC_TRNS CUSTOM(11) CUSTOM(12) CUSTOM(13) CUSTOM(14) KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_NO',
    'RGB_TOG RGB_MOD RGB_VAI RGB_HUI RGB_SAI RGB_SPI KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_NO',
    'KC_TRNS RGB_RMOD RGB_VAD RGB_HUD RGB_SAD RGB_SPD KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_NO KC_NO',
    'KC_TRNS KC_NO KC_TRNS KC_TRNS KC_TRNS KC_TRNS CUSTOM(15) KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_NO',
    'KC_TRNS KC_TRNS KC_TRNS KC_NO KC_NO KC_NO KC_TRNS KC_NO KC_NO KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_NO',
  ],
  [
    'KC_ESC KC_F1 KC_F2 KC_F3 KC_F4 KC_F5 KC_F6 KC_F7 KC_F8 KC_F9 KC_F10 KC_F11 KC_F12 KC_PSCR KC_DEL RGB_MOD',
    'KC_GRV KC_1 KC_2 KC_3 KC_4 KC_5 KC_6 KC_7 KC_8 KC_9 KC_0 KC_MINS KC_EQL KC_BSPC KC_PGUP KC_NO',
    'KC_TAB KC_Q KC_W KC_E KC_R KC_T KC_Y KC_U KC_I KC_O KC_P KC_LBRC KC_RBRC KC_BSLS KC_PGDN KC_NO',
    'KC_CAPS KC_A KC_S KC_D KC_F KC_G KC_H KC_J KC_K KC_L KC_SCLN KC_QUOT KC_ENT KC_HOME KC_NO KC_NO',
    'KC_LSFT KC_NO KC_Z KC_X KC_C KC_V KC_B KC_N KC_M KC_COMM KC_DOT KC_SLSH KC_RSFT KC_UP KC_END KC_NO',
    'KC_LCTL KC_LGUI KC_LALT KC_NO KC_NO KC_NO KC_SPC KC_NO KC_NO KC_RALT MO(3) KC_RCTL KC_LEFT KC_DOWN KC_RGHT KC_NO',
  ],
  [
    'KC_TRNS KC_BRID KC_BRIU CUSTOM(6) CUSTOM(7) RGB_VAD RGB_VAI KC_MPRV KC_MPLY KC_MNXT KC_MUTE KC_VOLD KC_VOLU KC_TRNS KC_TRNS RGB_TOG',
    'KC_TRNS CUSTOM(11) CUSTOM(12) CUSTOM(13) CUSTOM(14) KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_NO',
    'RGB_TOG RGB_MOD RGB_VAI RGB_HUI RGB_SAI RGB_SPI KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_NO',
    'KC_TRNS RGB_RMOD RGB_VAD RGB_HUD RGB_SAD RGB_SPD KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_NO KC_NO',
    'KC_TRNS KC_NO KC_TRNS KC_TRNS KC_TRNS KC_TRNS CUSTOM(15) KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_NO',
    'KC_TRNS KC_TRNS KC_TRNS KC_NO KC_NO KC_NO KC_TRNS KC_NO KC_NO KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_TRNS KC_NO',
  ],
];

// Profile 3's default game-controller keys (k2_he/ansi/profiles.c, xinput_keycodes.h):
// JSM(axis) = ((axis << 3 | AKM_GAMEPAD) << 2); buttons use axis = GC_BUTTON_0 (13) + n.
const gamepad = (axis: number) => ((axis << 3) | 4) << 2;
const button = (n: number) => gamepad(13 + n);
const profile3Gamepad: Record<string, number> = {
  '1,0': button(6), // View
  '1,14': button(7), // Menu
  '2,2': gamepad(3), // left stick up
  '2,3': button(4), // LB
  '2,6': button(5), // RB
  '2,7': gamepad(9), // right stick up
  '2,11': button(3), // Y
  '3,1': gamepad(0),
  '3,2': gamepad(2),
  '3,3': gamepad(1),
  '3,6': gamepad(6),
  '3,7': gamepad(8),
  '3,8': gamepad(7),
  '3,10': button(2), // X
  '3,11': button(1), // B
  '3,13': button(14), // Xbox
  '4,0': button(8), // L3
  '4,11': button(0), // A
  '4,12': button(9), // R3
  '4,13': button(10), // D-pad up
  '5,0': gamepad(4), // LT
  '5,11': gamepad(5), // RT
  '5,12': button(12),
  '5,13': button(11),
  '5,14': button(13),
};

/** W, A, S, D move slowly in the demo so a live key-depth view has something to show. */
const motionPhases: Record<string, number> = {'2,2': 0, '3,1': 1.5, '3,2': 3, '3,3': 4.5};
const demoMotion = (row: number, col: number, now: number): number | undefined => {
  const phase = motionPhases[`${row},${col}`];
  if (phase === undefined) return undefined;
  const wave = Math.sin(now / 600 + phase);
  return wave > 0 ? Math.round(wave * 40) : 0;
};

/** K2 HE as built from the 2025q3 tree: wireless, analog matrix, Keychron RGB, adaptive NKRO, no dynamic debounce. */
export const createK2HeFirmware = (options: {extras?: boolean} = {}) =>
  new KeychronFirmware({
    firmwareVersion: 'v1.2.1 2025-10-30-12:00:00',
    featureFlags:
      FeatureFlag.DefaultLayer | FeatureFlag.Bluetooth | FeatureFlag.P24g | FeatureFlag.AnalogMatrix | FeatureFlag.StateNotify | FeatureFlag.KeychronRgb | FeatureFlag.QuickStart | FeatureFlag.Nkro,
    // `extras` is a test variant: debounce, Snap Click, report rate and a switchable NKRO, which the real K2 HE build lacks.
    miscFlags:
      MiscFlag.DfuInfo | MiscFlag.Language | MiscFlag.WirelessLpm | MiscFlag.QuickStart | MiscFlag.Nkro | (options.extras ? MiscFlag.Debounce | MiscFlag.SnapClick | MiscFlag.ReportRate : 0),
    nkro: {enabled: true, toggleable: !!options.extras, adaptive: !options.extras},
    ...(options.extras ? {debounce: {type: 4, ms: 5}, snapClickCount: 4, reportRateDivider: 3} : {}),
    wirelessLpm: {backlit: 600, idle: 7200},
    analog: {
      rows: 6,
      cols: 16,
      profileCount: 3,
      okmcCount: 20,
      socdCount: 20,
      // k2_he/ansi/profiles.c profile_gobal_mode[]
      globalModes: [1, 2, 2],
      defaultKeyCodes: (profile, row, col) => (profile === 2 ? (profile3Gamepad[`${row},${col}`] ?? 0) : 0),
    },
  });

const demoFirmware = new WeakMap<VirtualKeyboard, KeychronFirmware>();

/** The Keychron model behind a demo keyboard (tests use it to look at RAM and "EEPROM"). */
export const keychronFirmwareOf = (keyboard: VirtualKeyboard) => demoFirmware.get(keyboard);

/** `?kcextras` in the address bar opens the test variant (see createK2HeFirmware). */
const wantsExtras = () => typeof location !== 'undefined' && new URLSearchParams(location.search).has('kcextras');

export const createK2HeDemo = () => {
  const codec = KeycodeCodec.forProtocol(K2_HE_PROTOCOL);
  const toCodes = (rows: string[]) =>
    rows.flatMap((row) =>
      row.split(' ').map((name) => {
        const value = codec.parse(name);
        if (value === null) throw new Error(`K2 HE demo keymap: bilinmeyen tuş ${name}`);
        return value;
      }),
    );
  const firmware = createK2HeFirmware({extras: wantsExtras()});
  // E2E tests look at the firmware model directly (RAM and "EEPROM").
  if (typeof window !== 'undefined' && new URLSearchParams(location.search).has('e2e')) Object.assign(window, {__kcFirmware: firmware});
  firmware.motion = demoMotion;
  const keyboard = new VirtualKeyboard({
    name: 'Keychron K2 HE (demo)',
    vendorId: K2_HE_VENDOR_ID,
    productId: K2_HE_PRODUCT_ID,
    protocol: K2_HE_PROTOCOL,
    firmwareVersion: 0x0121,
    rows: 6,
    cols: 16,
    layers: 4,
    encoders: 0,
    macroCount: 16,
    macroBufferSize: 1024,
    keymap: layers.map(toCodes),
    customValues: {'3:1': [255], '3:2': [4], '3:3': [127], '3:4': [0, 255]},
    commandHook: (data) => firmware.handle(data),
  });
  demoFirmware.set(keyboard, firmware);
  return {keyboard, firmware};
};
