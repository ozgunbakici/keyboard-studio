# Vial support

Vial is a VIA fork. It speaks the VIA raw HID protocol (usage page 0xFF60,
usage 0x61, 32-byte reports; vial-qmk reports VIA protocol 9) and adds a set
of commands behind the prefix byte `0xFE`. This folder re-implements the parts
we need from the published sources; no code was copied (vial-gui is GPL-2.0,
vial-qmk GPL-2.0-or-later).

References below are file:line in
[vial-qmk](https://github.com/vial-kb/vial-qmk) at `dd43959` and
[vial-gui](https://github.com/vial-kb/vial-gui) at `aef8222`
(vial-gui paths are relative to `src/main/python/`).

## Files

| File | What |
| --- | --- |
| `protocol.ts` | Pure encode/decode of every Vial command we use, struct layouts, deny-list, keycode table choice. |
| `definition.ts` | `.xz` → JSON → our VIA definition reader (`parseDefinition`), with a whitelist normalizer. |
| `macros.ts` | Vial's macro buffer format (differs from VIA's). |
| `client.ts` | `VialClient` on top of `ViaChannel`: probe, definition, settings, dynamic entries, encoders, lock/unlock. |
| `via-api.ts` | `VialViaApi extends ViaApi`: VIA calls that Vial changes or gates. |
| `../state/vial.ts` | Store actions (`data[id].vial`, see `VialData` in `../state/store.ts`). |
| `../emulator/vial-firmware.ts`, `../emulator/vial-demo.ts` | Emulated Vial firmware ("Demo Vial klavye", a 40% board). |

## Protocol summary

All Vial requests are `[0xFE, cmd, ...]` (vial-qmk `quantum/via.c:450`
dispatches to `vial_handle_cmd`, `quantum/vial.c`). Replies do **not** echo the
request; they overwrite the buffer from byte 0. Integers are little-endian
unless noted.

| Cmd | Name | Request | Reply | vial-qmk |
| --- | --- | --- | --- | --- |
| 0x00 | get_keyboard_id | – | u32 Vial protocol, 8-byte UID, byte 12 flags | `vial.c:94` |
| 0x01 | get_size | – | u32 compressed definition size | `vial.c:109` |
| 0x02 | get_def | u32 page (firmware reads u16) | 32 bytes of the `.xz` blob | `vial.c:118` |
| 0x03 | get_encoder | layer, index | ccw u16 **BE**, cw u16 **BE** | `vial.c:130` |
| 0x04 | set_encoder | layer, index, dir, keycode **BE** | – | `vial.c:141` |
| 0x05 | get_unlock_status | – | unlocked, in_progress, up to 15 (row, col) pairs, 0xFF = unused | `vial.c:146` |
| 0x06 | unlock_start | – | – | `vial.c:162` |
| 0x07 | unlock_poll | – | unlocked, in_progress, counter | `vial.c:168` |
| 0x08 | lock | – | – | `vial.c:194` |
| 0x09 | qmk_settings_query | qsid_gt u16 | up to 16 qsids u16, padded 0xFFFF | `vial.c:200`, `qmk_settings.c:230` |
| 0x0A | qmk_settings_get | qsid u16 | status, value (width per qsid) | `vial.c:210` |
| 0x0B | qmk_settings_set | qsid u16, value | status | `vial.c:216` |
| 0x0C | qmk_settings_reset | – | – | `vial.c:222` (**denied here**) |
| 0x0D | dynamic_entry_op | op, ... | see below | `vial.c:227` |

- Vial protocol is `6` (`quantum/vial.h:25`). Command enum: `vial.h:37`;
  dynamic ops: `vial.h:54`.
- The definition is `lzma.compress()` of the minified `vial.json`
  (`util/vial_generate_definition.py:18`): a standard `.xz` stream with a
  CRC64 check. vial-gui decompresses with `lzma.decompress`
  (`protocol/keyboard_comm.py:144`, in `reload_layout` at `:114`).
- QMK settings widths (bytes) per qsid come from the declarations in
  `quantum/qmk_settings.c:47-74` (`QSID_WIDTHS` in `protocol.ts`). The query is
  paginated by asking again with the last qsid returned (vial-gui
  `reload_settings`, `protocol/keyboard_comm.py:287`).
- Dynamic entries (`vial.c:227`, ops in `vial.h:54`): op 0 returns counts
  (bytes 0-3: tap dance, combo, key override, alt repeat key; byte 31 feature
  flags: bit 0 caps word, bit 1 layer lock). Get replies are `[status, struct]`
  (status 0 ok, 0xFF bad index); set requests are `[FE, 0D, op, index, struct]`.
  Struct layouts (all packed):
  - tap dance (`vial.h:99`): on_tap, on_hold, on_double_tap, on_tap_hold,
    tapping_term, all u16;
  - combo (`vial.h:126`): 4 input keycodes + output, u16;
  - key override (`vial.h:169`): trigger, replacement, layers u16;
    trigger_mods, negative_mod_mask, suppressed_mods (8-bit mod masks),
    options u8 (bits from `vial.h:173`, enabled = bit 7);
  - alt repeat key (`vial.h:209`): keycode, alt_keycode u16; allowed_mods,
    options u8 (enabled = bit 3).
  vial-gui counterparts: `protocol/dynamic.py:11`, `protocol/tap_dance.py:21`,
  `protocol/combo.py:21`, `protocol/key_override.py:35`,
  `protocol/alt_repeat_key.py:11`.
- Macros (`quantum/dynamic_keymap.c:245-333`, vial-gui `protocol/macro.py:54`):
  delays are `[1, 4, ms % 255 + 1, ms / 255 + 1]` instead of VIA's ASCII
  digits; protocol ≥ 5 adds extended tap/down/up (`[1, 5|6|7, kc lo, kc hi]`,
  a keycode with a zero low byte is sent as `0xFF00 | kc >> 8`,
  `dynamic_keymap.c:238` `decode_keycode`). Vial protocol < 2 uses VIA's
  legacy format.

## Lock rules (verified in vial-qmk)

A Vial board starts **locked** unless built with `VIAL_INSECURE` (then it is
always unlocked and the unlock keys read as 0xFF).

1. **Unlock in progress** (`via.c:217`): only get_keyboard_id, get_size,
   get_def, get_unlock_status, unlock_start and unlock_poll are answered;
   every other report is returned unchanged (looks like an echo, nothing
   happens). There is **no cancel command**: the mode ends only when the
   unlock succeeds or the board is replugged. Reads made meanwhile return the
   request bytes, so the client refuses writes and the connect flow refuses to
   open a board in that state.
2. **Unlock poll** (`vial.c:168`): the counter (starts at 50,
   `VIAL_UNLOCK_COUNTER_MAX`, `vial.c:27`) only decreases when all unlock keys
   are held **and** more than 100 ms passed since the last counted poll;
   otherwise it resets to 50. vial-gui polls every 200 ms
   (`unlocker.py:89`); `VialClient.unlock` defaults to 200 ms.
3. **Locked board** refuses:
   - switch matrix state (`via.c:252`, "wannabe keylogger"): reply left as is;
   - macro buffer writes (`via.c:402`). Macro **reset** (`via.c:412`) is *not*
     gated: a locked "reset then write" would wipe the macros, so
     `VialViaApi.resetMacros` refuses while locked;
   - bootloader jump (`via.c:437`);
   - QK_BOOT in bulk keymap writes: replaced with 0xFFFF
     (`nvm/eeprom/nvm_dynamic_keymap.c:194`), which also changes the reply, so
     the write looks failed;
   - QK_BOOT in encoders, tap dances, combo outputs, key override replacements
     and alt repeat keys: turned into 0 (`vial_keycode_firewall`,
     `vial.c:80`).
   The single-key VIA `set_keycode` (0x05,
   `nvm_dynamic_keymap.c:137`) does **not** filter QK_BOOT; vial-gui asks for
   unlock first. We do the same: every write path checks for QK_BOOT and throws
   `VialLockedError` while locked.
4. **lock** (`vial.c:194`) just clears the flag.

## What the API exposes

`VialClient` (`client.ts`):

- `VialClient.probe(channel)` → client or `null`. Safe on non-Vial boards: a
  plain VIA board answers `0xFF` + echo (Unhandled), echo firmware or zero/0xFF
  UIDs are rejected, a silent board times out (≈1.5 s). No write happens.
- `getDefinitionSize()`, `readDefinition(onProgress)` → compressed bytes
  (max 256 KB); `decodeVialDefinition` (`definition.ts`) turns them into our
  `KeyboardDefinition`.
- `getUnlockStatus()`, `unlock({signal, onProgress, intervalMs})`, `lock()`,
  `unlocked`, `unlockInProgress`, `requireUnlocked()`.
- `querySettings()`, `getSetting()`, `setSetting()`, `readSettings()`.
- `getCounts()`; `get/set` + `read…` for tap dances, combos, key overrides,
  alt repeat keys.
- `getEncoder()`, `setEncoder()`.

Store (`../state/vial.ts`): `getVialClient`, `readVialData`, `refreshVial`,
`setVialTapDance`, `setVialCombo`, `setVialKeyOverride`,
`setVialAltRepeatKey`, `setVialQmkSetting`, `refreshVialLock`,
`startVialUnlock`, `cancelVialUnlock`, `isVialUnlockRunning`, `lockVial`.
Writes return `true`/`false`, update the store optimistically and re-read on
failure.

## Denied

`protocol.ts` `isDeniedRequest` is checked in `VialClient.send`; `VialViaApi`
throws before sending:

- VIA `0x0A` bootloader jump,
- VIA `0x0B` EEPROM reset,
- Vial `FE 0C` QMK settings reset.

## Keycodes

- Vial protocol 6 boards use the QMK 0.19+ keycode numbering (vial-gui
  `keycodes/keycodes_v6.py`, chosen in `keycodes/keycodes.py:108-154`) even
  though they report VIA protocol 9. `keycodeProtocolFor` therefore selects our
  protocol-13 table for Vial ≥ 6 and the VIA one otherwise. QK_BOOT is 0x7C00
  (v6) / 0x5C00 (v5).
- Tap dance `TD(n)` = 0x5700 + n in both numberings; it was missing from our
  codec and was added (`src/keycodes/dictionary.ts`, `codec.ts`, `labels.ts`).
- MIDI notes differ: vial-gui v6 has `MI_C` = 0x7103 (as vial-qmk
  `keycodes.h`); our VIA v12 table has 0x7110. Not changed here.
- `MAGIC_*` names and some legacy quantum keycodes have no names in our tables
  and show as hex.

## Demo fixture

`../emulator/vial-demo-definition.ts` holds the real `.xz` of
`../emulator/vial-demo-40.json`, made like `vial_generate_definition.py`:

```sh
python3 -c "import json,lzma,base64,sys; d=json.dumps(json.load(open(sys.argv[1])),separators=(',',':')).strip(); print(base64.b64encode(lzma.compress(d.encode())).decode())" src/emulator/vial-demo-40.json
```

## Untested on hardware

Everything here was checked against the vial-qmk sources and the emulator only:

- probe timing and harmlessness on real non-Vial boards;
- definition download on real boards (page size, `0xFF`-starting pages);
- unlock timing (100 ms rule, key-hold detection) and the "in progress" state
  after a cancel;
- QMK settings widths on firmware older/newer than `dd43959`;
- macro ext codes on Vial protocol 5 vs 6, legacy (< 2) boards;
- VialRGB lighting (not supported; definitions with `vialrgb` get `none`);
- encoders through Vial commands.
