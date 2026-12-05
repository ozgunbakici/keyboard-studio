# Magnetic (Hall effect) keyboards without VIA

Wraith and Geonworks boards are set up from their makers' web pages over
WebHID, not through VIA. This folder speaks those protocols behind one small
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
  A third platform (Gateron's) is one more `HE_DRIVERS` entry.
- `wraith/`: WitMod platform (Wraith W75 V2 Analog, Wraith W60).
- `sharpkb/`: SharpKB platform (Geonworks Venom 60 HE, 6U `534b:4100` and 7U `534b:4102`).
- `capture.ts`: replay of captures made with `public/tools/hid-capture.js`.
- Emulators: `src/emulator/wraith-firmware.ts`, `src/emulator/sharpkb-firmware.ts`
  on `src/emulator/fake-hid-device.ts` (a `HIDDevice` stand-in). The
  `createWraithDevice()` / `createSharpKbDevice()` factories give a demo board.

Sources: the vendor pages were downloaded and statically de-obfuscated; the
protocol was re-implemented from reading them (no vendor code is copied or
run). Line numbers refer to the de-obfuscated files from the research pass:
Wraith `he-src/wraith/js/segs/seg09.clean.js` (protocol), `seg08.clean.js`
(UI), `seg03.clean.js` (filters); Venom `he-src/venom/js/index.clean.js`.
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
patch; every write is live and stored by the board (neither platform has a
save command). `startDepth` streams (Wraith) or polls (SharpKB) inside the
driver.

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
