# Keychron extensions

Keychron firmware answers its own raw HID commands (ids 0xA0–0xAB) next to VIA
(`via_command_kb()` in `keyboards/keychron/common/keychron_raw_hid.c`). This
folder speaks the safe subset of them. Byte layouts were taken from
Keychron/qmk_firmware, branch `2025q3`, `keyboards/keychron/common/`
(GPL-2.0-or-later); comments in `protocol.ts` point at the source lines.

- `protocol.ts`: pure encoders and decoders, constants, safe ranges.
- `client.ts`: `KeychronClient`, async methods over the app's `ViaChannel`
  (one report in flight, shared with VIA). Errors are `KeychronError` with a
  Turkish message and a `code` (`unsupported`, `timeout`, `rejected`, `invalid`, `closed`).
- `src/state/keychron.ts`: store actions; data in `getState().data[id].keychron`.
- `src/emulator/keychron-firmware.ts`: model of the firmware side, used by the
  K2 HE demo (`src/emulator/keychron-demo.ts`) and the tests. The demo's VIA
  definition `src/emulator/keychron-k2-he-ansi.json` is Keychron's own
  `keyboards/keychron/k2_he/via_json/k2_he_ansi_rgb.json` from the same branch,
  copied unchanged (GPL-2.0-or-later).

Only boards with vendor id 0x3434 are probed. The source tree has no Lemokey
boards, so 0x362D is not probed.

## Commands

| Request | What | Saved |
|---|---|---|
| `A0` | Keychron protocol version (probe; plain VIA answers 0xFF) | – |
| `A1` | Firmware string | – |
| `A2` | Feature bits (16) | – |
| `A7 01` | Misc protocol version and feature mask | – |
| `A7 05` / `06 type ms` | Debounce get / set (types 0–6, 0–255 ms, asymmetric ≤ 127) | at once |
| `A7 07` / `08 start n` / `09 start n pairs` / `0A` | Snap Click count / get / set / save, ≤ 9 pairs per report | set = RAM, save = EEPROM |
| `A7 12` / `13 on` | NKRO get / set (set fails on adaptive-NKRO builds) | at once |
| `A7 0D` / `0E div` | USB report rate, 8000 Hz >> div, div 0–6 | at once |
| `A7 0B` / `0C u16 u16` | Wireless backlight-off and sleep time, seconds LE, min 5 / 60 | at once |
| `A9 01` | Analog matrix version (low byte, 0x04 supported) | – |
| `A9 10` | Profiles info: current, count, size, DKS count, SOCD count | – |
| `A9 11 idx` | Select profile | at once (index only) |
| `A9 12 idx off size` | Raw profile bytes, payload at [6], ≤ 26 per report | – |
| `A9 13 idx len name` | Profile name, ≤ 28 bytes UTF-8 | RAM until `A9 1F` |
| `A9 14 …` | Travel: global, or keys by 3-byte row masks (≤ 8 rows, one report) | RAM until `A9 1F` |
| `A9 1F idx` | Save profile | EEPROM |
| `A9 30 row col` | Live key depth | – |

Gate each misc feature on the `A7 01` mask; HE needs feature bit 0x08 and
`A9 01` = 0x04 (`KeychronFeatures.analog`).

## Units and ranges

- HE travel values are 0.1 mm; full travel is 4.0 mm (40).
- Global actuation and both Rapid Trigger sensitivities: 1–39 (0.1–3.9 mm).
  The setter does not check sensitivities, but the firmware resets 0 or > 39
  at boot, so the client clamps to 1–39.
- On a single key, 0 means "use the profile's global value" (mode 0 = global
  mode). An empty key release sensitivity falls back to the global release
  sensitivity, then to the global press sensitivity (`effectiveKeyConfig`).
- Global mode must be 1 (regular) or 2 (Rapid Trigger).
- Profile layout (`analog_matrix_profile_t`, 860 bytes on the K2 HE): global
  key config, 6×16 key configs (4 bytes each), 20 DKS slots (19 bytes, kept
  raw), 20 SOCD pairs (3 bytes, kept raw), name (30), crc16 (2). The client
  refuses to decode when the reported size does not match this layout.
- Key config bit placement (packed GCC bit-fields, LSB first) is inferred from
  the ABI; its size is confirmed by `PROFILE_SIZE`.

## When things are saved

- Debounce, NKRO, report rate, wireless settings and profile selection: the
  firmware writes EEPROM as soon as it gets the command.
- Snap Click: `setKeychronSnapClicks` writes all slots, then sends SAVE at once.
- HE travel and profile names: written to RAM right away (live on the active
  profile), then `SAVE_PROFILE` about 0.7 s after the last change, followed by
  a toast. `flushKeychronSaves(id)` saves at once; closing a session flushes.
- Firmware quirk: a global travel write does not reach the live key state until
  a profile switch or reboot. After a global write to the active profile, the
  store writes every key's own stored values back (one report per distinct
  setting), which refreshes them without changing what is stored. Needs a check
  on real hardware.

## Not implemented, on purpose

- Calibration (`A9 40–42`), `RESET_PROFILE` (`A9 1E`), wireless DFU (`AA`),
  factory test (`AB`), factory reset and DIP switch (`A7 0F–11`). The client
  refuses to send these even if asked (`isForbiddenRequest`).
- DKS / advanced modes (`A9 15`), SOCD (`A9 16`), curves and game controller
  mode (`A9 20–23`): their bytes are kept raw in the profile, not edited.
- Keychron RGB (`A8`), language and DFU info (`A7 02–04`).

## Open questions for hardware

- Do `A2` and `A7 01` give the expected masks on shipped firmware?
- Does the global-travel refresh behave on the K2 HE as in the source?
- Is NKRO really read-only (adaptive) on the V1 / V1 Max builds?
