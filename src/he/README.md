# Magnetic (Hall effect) keyboards without VIA

Wraith, Geonworks and Gateron boards are set up from their makers' web pages
over WebHID, not through VIA. This folder speaks those protocols behind one small
interface, `HeDriver` (`types.ts`), in millimetres. No UI and no app wiring
here; `index.ts` exports everything.

- `types.ts`: `HeDriver`, `HeInfo`, `HeKeySettings`, `HeKeyPatch`, `HeError`
  (Turkish message + `code`: `unsupported`, `timeout`, `rejected`, `invalid`,
  `forbidden`, `closed`), mm/raw helpers.
- `channel.ts`: `HeChannel`, one request in flight over a `HIDDevice`, reply
  matching, timeouts, retries, multi-packet replies, a listener hook for
  unsolicited reports, and the driver's deny-list in front of every send.
- `index.ts`: `HE_DRIVERS` (one entry per platform), `HE_FILTERS` for
  `navigator.hid.requestDevice`, `detectDriver(device)`, `openHeDriver(device)`.
  A new platform is one more `HE_DRIVERS` entry.
- `wraith/`: WitMod platform (Wraith W75 V2 Analog, Wraith W60).
- `sharpkb/`: SharpKB platform (Geonworks Venom 60 HE, 6U `534b:4100` and 7U `534b:4102`).
- `gateron/`: Gateron "WAKE" platform (GT60 Pro, BoardID `0x0A050601` / `0x1A15161B`).
- `capture.ts`: replay of captures made with `public/tools/hid-capture.js`.
- Emulators: `src/emulator/wraith-firmware.ts`, `src/emulator/sharpkb-firmware.ts`,
  `src/emulator/gateron-firmware.ts` on `src/emulator/fake-hid-device.ts` (a
  `HIDDevice` stand-in). The `createWraithDevice()` / `createSharpKbDevice()` /
  `createGateronDevice()` factories give a demo board.

Sources: the vendor pages were downloaded and statically de-obfuscated; the
protocol was re-implemented from reading them (no vendor code is copied or
run). Line numbers refer to the de-obfuscated files from the research pass:
Wraith `he-src/wraith/js/segs/seg09.clean.js` (protocol), `seg08.clean.js`
(UI), `seg03.clean.js` (filters); Venom `he-src/venom/js/index.clean.js`;
Gateron `he-src/gateron/clean/*.clean.js` plus `clean/config.json` and the
decrypted command table `dec/at.json` (see its section).
WitMod findings are cross-checked with AulaControl
(github.com/sgtflixy/AulaControl, Apache-2.0), whose `re/protocol.md` and
`re/captures/*.json` come from a real AULA WIN60HE on the same platform; only
facts were taken from it.

## Interface

Every value is in mm. `info()` says the board's step (`mmPerStep`), allowed
ranges, optional step tables, dead band support, whether Rapid Trigger can be
continuous, and onboard profiles. Key ids are opaque per driver; `info().keys`
gives each key's id, label, position in key units and (Wraith) matrix
row/column. `setKeys(keys | 'all', patch)` changes only the fields in the
patch; every write is live and stored by the board (no platform has a
save command). `startDepth` streams (Wraith) or polls (SharpKB, Gateron)
inside the driver. `info().continuousRapidTriggerGlobal` (Gateron) says the
board has one continuous-RT switch for all keys.

## Wraith (WitMod) — confidence high

Output/input report 1, 63 bytes, no checksum. Requested with
`{vendorId: 0x2E3C, usagePage: 0xFF1B, usage: 0x91}`; the product id does not
tell the W75 from the W60 (both use `c365–c368`), the model string does.
Unknown products (AULA, etc. on the same VID) are refused on open.

| Request | Reply | Use | Evidence |
|---|---|---|---|
| `0d` | two packets `0d 00 00 [idx] [len] ascii`: idx 0 `W669,34,KB,ML,W75HEARGB,V3.22.07`, idx 1 build date | model (field 4), firmware (field 5) | seg08 `readDeviceInfo` :3493; AulaControl capture `01_connect_handshake` (both packets, FIFO order) |
| `01` | `01 … [17] [18]` capability bits | dead band (`[17]` bit 4), high precision (`[18]` bit 0), "no travel table" (`[18]` bit 7) | seg09 `readHidData` :128; WIN60HE answers `[17]=7f [18]=00` |
| `21 00 00 00 18 04` | `[6]` maxLo `[7]` unit code `[9]` maxHi `[10]` min, or a step table `[8]=n …` | unit = (code‖10)/100 mm (/1000 high precision) | seg09 :345, `parseTravelTable` :53; WIN60HE `… 06 04 54 01 01 01 08` = 0.01 mm, 3.40 mm, min 0.08 |
| `21 00 00 00 18 05 row col` | `[6]` mode `[7]/[11]` travel `[9]/[13]` press `[10]/[14]` release, `[15..16]` row col | per-key read, index = row × 22 + col | seg09 `readTriggerData` :630; AulaControl capture (echo at [15..16]) and hardware round trip |
| `21 00 00 00 18 [mode] [mask×22] t t p r tH tH pH rH` | `21 00 00 00 01 00` | per-key / all-keys write; mode 0 off, 12 RT, 13 RT with separate press/release | seg09 `setAnyTriggerValue` :1022, `setAllTriggerValue` :1039, seg08 :515–537; AulaControl hardware write for key A |
| `21 00 00 00 18 02 [mask]` / `… 18 03` | then `21 00 00 00 [5‖3] 01 row col lo hi` per movement | live depth on / off | seg09 `openTriggerTest` :596, `closeTriggerTest` :610, handler at :338; AulaControl capture `03_travel_test_alphabet` |
| `21 00 00 00 00 11` | `21 … 11 [n]`, n = 1–4; no reply = no onboard profiles | profile read | seg09 :1247, handler :383; WIN60HE does not answer |
| `21 00 00 00 00 12 [n]` | `21 … 11 [n]` (then the page re-reads everything) | profile switch | seg09 `setProfileIndex` :1280, seg08 :610 |
| `26 00` | five pages `26 00 [pgHi] [pgLo] [len] {top,bottom}×29` | dead band read (raw, 1 byte each) | seg09 `readDeadBand` :1211, handler :551; WIN60HE capture |
| `26 01 [chHi] [chLo] [len] data` × 5 | none seen | dead band write (whole 264-byte buffer) | seg09 `setDeadBand` :1220 |

Ranges as on the page: actuation min…max from `18 04`; sensitivity from the
first table step (or 1 raw) to ceil(max / 2); dead band 0…1 mm. Writes are
grouped: one report per distinct (mode, travel, press, release), like
`setAllTriggerValue`. The driver waits for the write ack and, if the first
write is not acked, only paces later writes (the page never waits).
Continuous Rapid Trigger is not offered (no such mode in the page).

## SharpKB (Venom 60 HE) — confidence high for the protocol, medium for the layout

`sendReport(0, 64 bytes)`, replies start with the command byte (0xFF = generic
ack). Requested with `{vendorId: 0x534B, usagePage: 0xFF53, usage: 0x61}`
only. The bootloader collection (usage 0x62) and the boot product ids
`0x1000`/`0x1100` are never opened (`isSharpKbApp`). Queue: 2 s timeout, one
retry, as the page's `Ll` class (:5995).

| Request | Reply | Use | Evidence |
|---|---|---|---|
| `02` | `[1]` flags `[2]` min `[3]/[6]` max `[4]/[7]` steps per mm `[8]` version | resolution; defaults 2 / 80 / 20 if silent | `LK` case 2 (:6611); defaults :165 |
| `E3` | `[1]/[2]` firmware number | info | `LK` case 0xE3 (:7040) |
| `90…94, 97, 9A 00 [chunk]` | 16 × u16 LE from `[3]` | tables: actuation, release, press, RT mode, dead zone, 2nd actuation, global flag | `Lu` :6348, `LK` case 0x90… |
| `A0…A4, A7 [hi] [lo] [n] keys…` | echo | set listed keys (value big-endian, ≤ 8 keys) | `DE` :1083, `DS` :1267, `E3` :1419, RT switches :1161/:1195 |
| `9A 00 (c\|80) 01 00 ×16` ×8, then `Ax [hi] [lo] FF` | echo | set all keys, as the page does | `DE` :1093–1095 |
| `40` / `50 [p]` | `[1]` = profile 0–3 | four onboard profiles | `Lt` :6310 |
| `D3 00 [chunk]` | 16 × u16 LE travel | live depth, polled every 40 ms | `Ky` :5165 |

Units: raw = mm × steps-per-mm. Actuation from max(min, ceil(0.1 × spm))
(0.06 mm with flag 0x08, `oi` :168) up to 4.0 mm (the page's slider); RT
sensitivities 2 raw … 2 mm; dead zone 0 … 0.5 mm, no all-keys form. After each
write the driver re-reads the table (as the page does) and fails with
`rejected` if the board did not take the values. Keys are addressed by
`key_address − 1` from `/skb/layout/<pid>.json` (16640 = 6U, 16642 = 7U).

## Gateron GT60 Pro (WAKE) — confidence high for the frames, medium for the board side (no hardware round trip yet)

Page `gamelife.gateron.cn` → `gamelife.longeplay.cn` ("Powered by WAKE", app
1.1.46). The command table is AES-encrypted inside the page and was decrypted
to `dec/at.json`. Line numbers: H = `clean/helper.clean.js`, L =
`clean/linear.clean.js`, I = `clean/index.clean.js`, C =
`clean/cloud-BLK1vNTO.clean.js`, P = `clean/homePage-B9Z4atn2.clean.js`.

Transport: `sendReport(0, frame)`, the frame unpadded (≤ 61 bytes), through
a queue that never waits for a reply and leaves 10 ms between sends over USB
(H:694, `sendIntervalUSB` in config.json). Replies are 64-byte input reports
starting `5C`, dispatched on `[2]` (L:10436). Frame `5C [len] [group] [check]
[rw] …`; check = `(0x91 + len + group + x) & 0xFF` (`getCRC` H:1207). For the
table's fixed frames x is their last byte (all of them check out, unit test);
for per-key writes x is the last byte only when the frame is a full 61 bytes,
else 0 (H:3577, H:3687, H:3736, H:3787), and `len` stays `0x39` whatever the
frame length. The driver builds frames unpadded like the page and HeChannel
pads them to the output report length from the HID descriptor (64 when
WebHID does not say), which is what Chrome on Windows does to the page's
frames anyway.

Filters: `config.verifyDevices` (VID:PID only, P:1187) with usage page
`0xFFA0` added; the page then only talks to an interface whose
`collections[0].usagePage === 0xFFA0` (I:1168, `FWUsagePage` I:99), and so
does `isGateronInterface`. The model is chosen by BoardID, not by VID:PID
(I:1186, L:10397): only the "GT60 PRO" entry's `0x0A050601` (protocolVer 1)
and `0x1A15161B` (protocolVer 2) open; other WAKE boards (GT60, PRO+, ULTRA,
LITE…) are refused with their name, and so is a board with RunMode > 0
(updater; the page then only offers a firmware update, P:1112). protocolVer
only changes lighting and the axis frame (L:2490, L:8180–8442), none of the
commands below, so both versions run the same code.

| Request | Reply | Use | Evidence | Confidence |
|---|---|---|---|---|
| `5C 02 01 93 FF FF` | `81`: BoardID LE u32 `[5..8]`, FW size `[10]`, RunMode `[11]`, SN `[13..29)`, version `[30..42)`, connect mode `[46]&0F` | identity | table, `getDeviceInfoXS` H:3032 | high |
| `5C 03 2B C0/C2/C4 00 r r+1` | `AB`: row r `[6..27)`, row r+1 `[28..49)`, 21 HID usages each, 0 = none | key ids and matrix positions | `redMatrix` H:1100, `setMatrixKey` H:1765, `formatKeyMapMatrix` H:1665 | high |
| `5C 39 23 ED 00` + 14 × `[hid, attr, 00, 00]` | `A3`: 14 entries `[hid, attr, lo, hi]` at `[5..61)`, attr at `[6]` | per-key read: 04 actuation, 08 mode, 14 press, 15 release, 16/17 dead zones (µm LE) | `getButtonLayout*CustomCommand` H:3963–4206, `setMatrixLayoutData` H:2359, `formatLayout4/8/14…` H:2683– | high (frames), medium (reply bytes other than `[2]`, `[6]`) |
| `5C 39 23 chk 01` + `[hid, 04, µm]` | none awaited | per-key actuation, 14 entries then 12 per frame | `getButtonJourneyCommand` H:3528, `setPerformanceCustom` L:1390 | high |
| `… [hid, 08, 20\|wm, 00] [hid, 14, press] [hid, 15, release]` | none | RT on + sensitivities, `10\|wm` = off; 4 keys then 3 per frame | `getButtonRTCommand` H:3744, `getButtonRTSwitchCommand` H:3692, `setRTUp/Down` L:1465/1502, `rtSwitch` L:1575 | high |
| `… [hid, 16, top] [hid, 17, bottom]` | none | dead zones ("safe zone"), always both ends | `getButtonSafeZoneCommand` H:3638, `setCombinedSafeZone` L:1427 | high |
| `5C 0F 29 C9 01 00 00 lo hi C8 00 C8 00 00×6` | none | actuation of every key (the "all keys" tab) | `setPerformanceAll` L:1354 | high (frame), low (effect on per-key values) |
| `5C 03 00 93 A1 FF FF FF` / `… A1 0\|1 FF FF` | `80 … [5]=A1 [6]=flag` | RT whole travel (continuous), one flag | `readDynamicButton` L:1004, `setRTAllJourney` L:1696, `setGlobalFuncData` H:2231 | high |
| `5C 04 00 94 70 FF FF FF` | `80 … [5]=70 [6]=index` | active profile, read only | L:10419, H:2292 | high (frame), medium (0-based) |
| `5C 04 12 A6 02 01/02 FF FF` | `92` + `[6..64)`, then two reports without header (64 + 4 bytes): 63 × LE u16 µm for rows 0–2 / 3–5 | live depth, polled | `_readMatrixSequence` H:1396, `setMatrixJourneyHeadData` H:1831, `…NOHeadData` H:1896, `formatJourney` H:1942 | high |

Units and ranges as on the page: wire values are µm; the sliders step 0.01 mm
(`RTStep`, `axis.RT`, L:483) so `mmPerStep` is 0.01. Actuation 0.01 … 3.3 mm
(a slider 0 is sent as one step, L:1390; 3.3 mm travel from the GT60 PRO axis
entry in config.json); RT press / release 0.01 … 3.3 mm (the page caps them
further by the dead zones and actuation, L:583, not repeated here); dead zones
0 … 0.3 mm each (`safeZoneRange` L:516). "RT down" (attr 14) is the press
sensitivity and "RT up" (15) the release: the UI labels them Press / Release
(I:2885–2886).

Writes follow the page: one write per kind, the mode entry keeps the key's
working mode (DKS, MT, … in the low nibble, `buildWorkModeMap`) and the three
RT entries always go together. `setKeys('all', {actuation})` sends the global
frame like the page's "all keys" tab, then reads the per-key values back and
sends per-key entries for keys that did not follow (the page never shows
whether the global value rewrites them). After writes the driver waits like
the page after an RT switch (100 ms + 4 ms per frame over USB,
`getRTWriteDelay` L:945), reads back, waits once more if needed and fails
with `rejected`. Continuous RT is one board flag: every key reports it, and
changing it needs `setKeys('all', …)` (or every key); a subset asking for the
other value is refused with `unsupported`. Profiles: four on the board, the
index is read, `switchable: false`; the table has a profile switch
(`… 70 02 …`) but the page never sends it, so neither does the driver. Live
depth polls only the pages holding the requested keys, every 60 ms with a
300 ms timeout (normal mode, H:1367), one request at a time and only while
the channel is idle.

Deny-list (refused in the transport, one unit test each): factory reset
`5C 03 00 93 11 FF FF` (L:9244); calibration start / stop `… 0C …` / `… 0D …`
(`startCalibrate` H:3165, `stopCalibrate` H:3193); every firmware-update
group `08`–`0E`: sign `5C 27 08 BF …`, erase `5C 09 09 A2 …`, reboot
`5C 02 0A 9C FF FF`, app sign `5C 0A 0B …`, write `5C FA 0C FF …`, read `0D`,
CRC `5C 0A 0E …` (C:562–650); serial-number write `5C 05 00 95 B1 …`; the
first-run flag `5C 04 00 94 B3 …`; key delete `SET_DEVICE_BUTTON_DEL_CMD` (a
mode entry without either RT flag, L:4077). The allow-list on top admits only
the fixed frames above, reads of the six attributes, and writes of 1–14
entries of those attributes with values in range and the page's check byte.

### Where the sources disagree (Gateron)

- **Check byte:** the research note says the last byte counts "when it is a
  full 61-byte frame, else 0". That holds for per-key writes; the table's
  fixed frames all fit "last byte" whatever their length (`5C 03 2B C0 00 00
  01`: 0x91 + 3 + 0x2B + 1 = 0xC0). The helpers also test the length
  differently (`length − 4 == 0x39` in H:3577, `length == 0x39` in
  H:3687/3736/3787); only 61-byte actuation frames ever meet either test.
- **Last read frame:** `getButtonLayoutCustomCompletion` (H:3877, check at H:3891) pads with one
  entry too many, so the page's last read frame is 65 bytes. The driver sends
  61; a capture shows whether the board ever sees the 65-byte one.
- **Value rounding:** the page truncates `mm × 1000` (2.01 mm → 2009 µm); the
  driver rounds to the 0.01 mm step (2010).
- **Report length:** the page sends ≤ 61 bytes unpadded, but its firmware
  updater cuts 254-byte frames into 64-byte reports (C:548), so the output
  report is probably 64 bytes.
- **Global actuation bytes 9–12** (`C8 00 C8 00`, two times 200 µm) are never
  touched by the page; perhaps global RT values. Sent as the table has them.

### To confirm with the user's GT60 Pro capture (`gamelife.longeplay.cn`)

- VID:PID (`1caa:0601` or `1ca5:0601` for BoardID `0x0A050601` is a guess;
  `1c4f:ee88` for `0x1A15…`), that the configuration interface has usage page
  `0xFFA0` as its first collection, and its output report length.
- The BoardID in the `81` reply and the version string format.
- Whether a frame with a wrong check byte is ignored (the driver copies the
  page's bytes; the emulator assumes the board checks).
- Whether the board answers writes at all (the page never waits).
- The `A3` reply header (`[1]`, `[3]`, `[4]`) and entry order; whether the
  global actuation frame also rewrites the per-key values.
- Whether the 65-byte last read frame is sent and answered.
- Persistence after unplug / replug (no save command in the table).
- Which profile receives writes (assumed the active one), whether the profile
  index is 0- or 1-based, and whether RT whole travel is per profile.
- The matrix: which cells hold which keys (the ANSI bottom row in
  `layouts.ts` is an assumption; unknown keys go to an extra row).

## Deny-list (refused in the transport, one unit test each)

- WitMod: everything in `0x14` (`14 00 00 00 01 01` factory reset, seg09
  `resetKeyboard` :983; `14 03 …` gamepad mode, :990; performance and sleep
  settings, not needed), `21 … 18 06` reset all actuation (:588), `21 … 18
  07/08/0F/10` calibration (:1056, :1073). The WitMod page has no WebHID
  firmware update (its updater is a Windows download, never linked from here).
- SharpKB: `EE` factory reset (:5004), `EF 53 4B` reboot to bootloader
  (:5054), `80–8F` bootloader flash commands (`Nd` :8363), `D6` calibration
  (:4894), `D5` with a non-zero sub (auto-calibration toggle, :4884).

On top of the deny-list each transport has an allow-list: a frame the driver
does not build itself (any other command, sub-command or a bulk table write
other than SharpKB's per-key global flag) is refused as "tanınmayan komut".
So a bug can't send an unknown command to a closed firmware.

The emulators record any deny-listed request they receive; the driver tests
run whole sessions and expect none.

## Where the sources disagree

- **AulaControl's "simple single-key write"** (`18 [row] [col] 00 08 … 1a 1a
  18 18`) is the same bit-mask frame read differently: `[5]=0x0c` is mode 12,
  not a row, and `0x08` at `[8]` is bit 3 of mask byte 2 = index 68 (A). Its
  "read uses sub 0x05 instead of the write's 0x0c" has the same cause.
- **AulaControl says `resetTrigger` sends `21 00 00 00 18 0c 00 00 06`**; the
  decoded page sends `21 00 00 00 18 06` (:588). Both forms are covered: the
  first is an ordinary mode-12 write, the second is denied.
- **Write layout:** AulaControl names `[28..31]` trigger, trigger, release,
  release; the page fills travel, travel, press (`interval1`), release
  (`interval2`). We follow the page; AulaControl's test values were equal.
- **`22 80`:** AulaControl guessed per-key actuation; the page reads advanced
  keys (DKS/MT/TGL…) with it (`initAdvancedKeys`). Not used here.
- **Profile probe (research note):** "negative/0xFF means no onboard profiles"
  cannot happen (the page reads a `Uint8Array`); a board without profiles
  simply does not answer, which the WIN60HE capture shows.
- **Profile numbers:** the page's radio 0 is a hidden browser-stored default;
  onboard profiles are 1–4 on the wire. The driver shows them as 0–3.
- **`26 00`:** the page has `readDeadBand` and `resetDeadBand` sending the same
  bytes. It sends it on every connect (dead band flag set) and the WIN60HE
  answers with pages, so it is treated as a read.
- **Per-key reply position:** the page ignores `[15..16]`; the WIN60HE capture
  has row/col there. The driver rejects a reply naming another key (zero is
  accepted, in case another board leaves it empty).
- **`0d` length byte:** the page slices `[5, len)`, AulaControl reads to the
  first NUL; on the WIN60HE `len` is 0x32 and the text is NUL-terminated, so
  the driver reads to the NUL.
- **Research note "W75 = 82 keys":** the vendor W75 file has 82 entries
  including the rotary knob (index 15); the driver lists the 81 switches.

## To confirm with the user's captures

Capture with `public/tools/hid-capture.js` (guide: `docs/hid-kayit.md`).
`capture.ts` turns a saved JSON into exchanges (`captureExchanges`) or a
responder for `FakeHidDevice` (`captureResponder`), so a real capture can be
dropped into a test like `capture.test.ts` and run through the decoders or the
whole driver.

Wraith W75 V2 / W60:
- VID:PID and the `0d` model string (W75HEARGB / AP61HEARGB?).
- The `18 04` reply: unit code (0.01 mm?), max, min, and whether a step table
  is sent (bit 7 of `[18]` in the `01` reply).
- Whether writes are acked with `21 00 00 00 01 00` as on the WIN60HE.
- Whether `21 … 11` answers (onboard profiles) — expected not.
- The live depth report format on these boards (kind 5 vs 3).
- Dead band: the `01` flag, the page values and whether `26 01` is answered.

Venom 60 HE:
- PID (`4100` 6U or `4102` 7U) and which key address is which physical key.
- `02`: steps per mm (20 or 200?), min, max, flags.
- That an all-keys write (`9A` flags + `A0 … FF`) reaches every key, and the
  table re-read shows the new value (the driver relies on it).
- That writes survive a replug (no save command seen).
- Which end the single "dead zone" value trims (assumed top).
- The two extra keys right of Backspace in the 7U layout file.
