# Firmware: wilba.tech WT60-H1, fare tuşları açık

WT60-H1’in standart QMK firmware’inde fare tuşları (Mouse keys) kapalıdır. Klavye Stüdyo’da Fare sekmesinden atanan tuşlar klavyeye yazılır ama hiçbir şey yapmaz. Buradaki firmware aynı VIA firmware’idir, yalnızca fare tuşları açıktır.

- **USB kimliği aynı** (6582:0024): VIA ve Klavye Stüdyo klavyeyi yine tanır.
- **VIA protokolü 13**, firmware sürümü `0x4B530001` (Klavye Stüdyo bu işaretten fare tuşlarının açık olduğunu anlar ve uyarıyı göstermez).
- **Boyut:** 19 804 / 28 672 bayt.

| Dosya | Ne için | SHA-256 |
| --- | --- | --- |
| [`wilba_tech_wt60_h1_via_mousekey.hex`](../public/firmware/wilba_tech_wt60_h1_via_mousekey.hex) | Fare tuşları açık | `3dea77ee5a8b6c252b86fb37b03946cf7824db7b1df936a0fba3e86a9538cad9` |
| [`wilba_tech_wt60_h1_via_stock.hex`](../public/firmware/wilba_tech_wt60_h1_via_stock.hex) | Aynı kaynak, fare tuşları kapalı (geri dönmek için) | `4ab3486dd3300dfbbda7a80544e632b90c13a20ecac00a866c3f8e294cd69244` |

| [`wilba_tech_wt60_h1_via_osdetect.hex`](../public/firmware/wilba_tech_wt60_h1_via_osdetect.hex) | Fare tuşları açık, Mac’te Alt/Cmd otomatik değişir | `30875691083077347f94bdc8b684a0aa4f1231bc852538db4a0a027213e85768` |

Dosyalar siteden de indirilebilir: `https://ozgunbakici.github.io/keyboard-studio/firmware/wilba_tech_wt60_h1_via_mousekey.hex`

## Yüklemeden önce

Firmware yüklemek klavyedeki tuş haritasını ve makroları sıfırlar. Önce yedek al:

1. Klavye Stüdyo’yu aç, WT60-H1’i bağla.
2. **Yedekler → Şimdi yedekle.** Yedek tuş adlarıyla tutulur; yeni firmware’e sorunsuz geri yüklenir.

## Yükleme (tarayıcıdan, önerilen)

Klavye Stüdyo’nun **Firmware** bölümü (https://ozgunbakici.github.io/keyboard-studio/) firmware’i doğrudan tarayıcıdan yükler; QMK Toolbox gerekmez. Chrome, Edge ya da Opera gerekir (WebUSB; Safari, Firefox ve telefonlar desteklemez).

1. Firmware bölümünde **"WT60-H1 VIA, fare tuşları açık"**ı seç.
2. Bağlı klavyenin yedeğini al (aynı sayfada **Yedek al**).
3. Klavyeyi yükleme moduna al: Esc basılıyken kabloyu tak ya da RESET’e bas.
4. **Yükleyiciye bağlan** → tarayıcının listesinden **ATm32U4DFU** (ya da ATmega32U4) aygıtını seç.
5. **Firmware’i yükle**: uygulama çip imzasını ve dosya boyutunu kontrol eder, siler, yazar, geri okuyup doğrular ve klavyeyi başlatır.

**Windows:** İlk seferde yükleme modundaki klavyeye WinUSB sürücüsü gerekir: Zadig (https://zadig.akeo.ie) → Options → List All Devices → "ATm32U4DFU" → WinUSB → Install/Replace Driver. QMK Toolbox daha sonra aygıtı görmezse onun **Tools → Install Drivers** seçeneği sürücüyü geri kurar. **Linux:** 03eb:2ff4 için udev kuralı (ör. `SUBSYSTEMS=="usb", ATTRS{idVendor}=="03eb", ATTRS{idProduct}=="2ff4", TAG+="uaccess"`). **macOS:** ek bir şey gerekmez.

## Yükleme (QMK Toolbox ile)

1. [QMK Toolbox](https://github.com/qmk/qmk_toolbox/releases)’ı indir ve kur. Windows’ta ilk açılışta sürücü kurmayı kabul et; sormazsa **Tools → Install Drivers**.
2. QMK Toolbox’ta **Open** ile `wilba_tech_wt60_h1_via_mousekey.hex` dosyasını seç. MCU **atmega32u4** olmalı.
3. Klavyeyi yükleme moduna al: kabloyu çıkar, **sol üstteki Esc tuşuna basılı tutarken kabloyu tak**. Olmazsa PCB’nin arkasındaki **RESET** düğmesine bas. QMK Toolbox’ta sarı renkte *Atmel DFU device connected* yazar.
4. **Flash**’a bas. *Flash complete* yazınca klavye yeniden başlar.

## Yükledikten sonra

1. Klavye Stüdyo’da klavyeyi yeniden bağla (gerekirse sayfayı yenile).
2. **Yedekler**’den az önce aldığın yedeği geri yükle.
3. Tuş haritasında Fare sekmesindeki uyarı artık görünmez; fare tuşlarını atayıp dene. Genelde bir katmana konur ve o katman bir MO tuşuyla açılır.

Bir şey ters giderse: yükleyici (bootloader) ayrı bir bölümdedir, firmware yüklemek klavyeyi bozmaz. Aynı adımlarla yeniden yükleyebilir ya da `_stock.hex` ile eski hâle dönebilirsin.

## Kaynak ve yeniden derleme

- QMK: [`qmk/qmk_firmware`](https://github.com/qmk/qmk_firmware) `f5db9621` (2026-10-29), klavye `wilba_tech/wt60_h1`.
- VIA tuş haritası: [`the-via/qmk_userspace_via`](https://github.com/the-via/qmk_userspace_via) `3e440ab`, `keyboards/wilba_tech/wt60_h1/keymaps/via/keymap.c` (değiştirilmedi).
- `_osdetect` için: [`wt60_h1_via_osdetect/`](wt60_h1_via_osdetect) (`keymap.c` VIA tuş haritası artı `process_detected_host_os_user`, `rules.mk`’de `OS_DETECTION_ENABLE = yes` ve `MOUSEKEY_ENABLE = yes`, `config.h`’de `VIA_FIRMWARE_VERSION 0x4B530002`).
- Değişiklikler [`wt60_h1_via/`](wt60_h1_via) klasöründe: `rules.mk`’de `MOUSEKEY_ENABLE = yes`, `config.h`’de `VIA_FIRMWARE_VERSION 0x4B530001`.

```sh
# QMK kurulumundan sonra
cp -r <qmk_userspace_via>/keyboards/wilba_tech/wt60_h1/keymaps/via keyboards/wilba_tech/wt60_h1/keymaps/
cp firmware/wt60_h1_via/rules.mk firmware/wt60_h1_via/config.h keyboards/wilba_tech/wt60_h1/keymaps/via/
make wilba_tech/wt60_h1:via

# Alt/Cmd otomatik sürüm
mkdir keyboards/wilba_tech/wt60_h1/keymaps/osdetect
cp firmware/wt60_h1_via_osdetect/* keyboards/wilba_tech/wt60_h1/keymaps/osdetect/
make wilba_tech/wt60_h1:osdetect
```

Araç zinciri: `gcc-avr`, `avr-libc`, `binutils-avr` (Debian/Ubuntu) ve `qmk` CLI; yalnızca `lib/lufa` ve `lib/printf` alt modülleri gerekir.

## Mac’te Alt/Cmd otomatik değişen sürüm (`_osdetect`)

Aynı VIA firmware’i (fare tuşları açık) artı: klavye bir **Mac’e** (macOS ya da iOS) takılınca sol Alt ↔ sol Cmd (GUI) ve sağ Alt ↔ sağ Cmd yer değiştirir. Windows ve Linux’ta hiçbir şey değişmez. Tuş haritasındaki tuşlar (Alt, GUI) olduğu gibi kalır; değişim yalnızca bilgisayara giden tuş kodunda olur, yani aynı harita iki sistemde de doğru çalışır.

- **Sürüm:** `0x4B530002` (Klavye Stüdyo bunu da “Klavye Stüdyo firmware’i, fare tuşları açık” diye tanır). **Boyut:** 20 306 / 28 672 bayt. USB kimliği aynı (6582:0024).
- **Nasıl çalışır:** QMK’nın `OS_DETECTION_ENABLE` özelliği, ana bilgisayarın USB tanımlayıcı isteklerine bakarak işletim sistemini tahmin eder. Tahmin bittiğinde `keymap.c` içindeki `process_detected_host_os_user()` çağrılır ve `keymap_config.swap_lalt_lgui` / `swap_ralt_rgui` değerlerini Mac ise açar, değilse kapatır. Değer yalnızca RAM’de tutulur, EEPROM’a yazılmaz; klavye her takıldığında yeniden belirlenir.
- **Sınırlar:** Tespit bir tahmindir. Takıldıktan bir an (yaklaşık yarım saniye, bazen birkaç saniye) sonra devreye girer; o ana kadar Windows düzeni geçerlidir. KVM anahtarları ve bazı USB hub’ları istek sırasını bozup yanlış ya da kararsız sonuç verebilir; tespit sonucu emin değilse (Linux ya da bilinmiyor) swap kapalı kalır. Elle Magic tuşlarıyla (ör. Alt/GUI swap) yapılan kalıcı ayar da bu çağrıyla oturum boyunca ezilir; elle swap kullanıyorsan bu sürümü yükleme.
- **Geri dönmek için:** Firmware bölümünden `_mousekey` ya da `_stock` görüntüsünü yükle (aynı adımlar).
- **Denenmedi:** Bu sürüm derlendi ve boyutu, USB kimliği ile sürüm bayrağı kontrol edildi; gerçek klavyede ve Mac’te denenmedi.

QMK ve VIA tuş haritası GPL-2.0-or-later lisanslıdır; bu firmware de öyledir.
