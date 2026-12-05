# Klavye Stüdyo

Tarayıcıda çalışan, VIA uyumlu kişisel klavye yapılandırıcısı. Klavyeye USB üzerinden (WebHID) bağlanır; tuş haritası, katmanlar, knob, ışıklar ve makrolar doğrudan klavyenin hafızasına yazılır. Firmware’e dokunulmaz, ayarlar klavyede kalır.

Türkçe kullanım için tasarlandı: tuş etiketleri bilgisayardaki düzene göre (Türkçe Q, Türkçe F, US) gösterilir ve makro metinleri o düzene göre doğru tuş basımlarına çevrilir. VIA’da `ad@gmail.com` makrosu Türkçe Q’da `ad'gmaılçcom` yazar; burada birebir `ad@gmail.com` yazar.

## Neler var

- **Bağlantı:** VIA protokolü 9–13, birden çok klavye, izin verilmiş klavyelere otomatik yeniden bağlanma, seçilen klavyenin ışıklarını yakıp söndürme.
- **Klavye tanımları:** VIA’nın 2000’den fazla tanımı uygulamayla gelir. Listede olmayan klavyeler (birçok Neo / QK modeli) için üreticinin JSON dosyası bir kez yüklenir ve kalıcı olarak saklanır.
- **Tuş haritası:** Katmanlar, layout seçenekleri (bölünmüş backspace, ISO shift…), knob (encoder) dönüşleri, geri al / yinele, katman kopyalama ve temizleme, firmware varsayılanına dönüş.
- **Sonraki tuşa geç:** Tuş haritası ekranının alt çubuğundaki anahtar; bir tuşa atama yapınca seçim sıradaki tuşa geçer (Ayarlar’da da var).
- **Tüm katmanlar ve yazdırma:** Araç çubuğundaki “Tek katman | Tümü” seçimi bütün katmanları kart olarak gösterir, karta tıklayınca o katman açılır. “Yazdır” A4 yatay, beyaz zemine siyah bir katman sayfası basar (sayfaya iki katman; tamamen geçirgen katmanlar basılmaz, başlıkta adı geçer).
- **Profiller:** Klavyenin o anki düzeni (tuş haritası, knob, makrolar, dizilim, ışık) adla kaydedilir (ör. Python, Java, Oyun) ve araç çubuğundaki Profil menüsünden onayla geçilir. Klavye etkin profilden ayrılınca “değişti” işareti çıkar; tek tıkla profil güncellenir. Kayıtlı olmayan bir hâlden geçerken önce otomatik yedek alınır. Profiller Yedekler bölümünde ayrı listelenir (uygula, yeniden adlandır, indir, sil; elle alınan bir yedekten “Profil yap”). Bulut eşitlemesiyle diğer cihazlara da gider.
- **Tuş seçici:** “Temel” sekmesi tam boy bir klavye (ayarlardaki ANSI/ISO dizilimiyle; klavyede olmayan F13–F24 gibi tuşlar altında), Türkçe kategoriler ve arama, “tuşa basarak seç”, bilgisayarın düzenine göre **Semboller** (Türkçe Q’da `@ { } [ ] | < >` gibi AltGr karakterleri tek tuşa atanabilir; ANSI klavyedeki eksik `< >` sorunu böyle çözülür), gelişmiş tuşlar (kısayol, dokun/tut mod-tap ve layer-tap, tek seferlik değiştirici, katman+değiştirici, serbest ifade).
- **Makrolar:** Metin modu (Türkçe karakterler otomatik çevrilir) ve adım modu (kısayol, tuş, bekleme, basılı tut/bırak); hafıza ölçer; ekranda ne yazılacağının önizlemesi; deneme alanı. **Makro kaydı:** adım modunda “Kaydı başlat” ile tuşlara basılır, vuruşlar adımlara dönüşür (Ctrl+C gibi kısayollar tek satır), istenirse beklemeler de kaydedilir; Esc de kaydedilebilir, kayıt “Durdur” ile biter.
- **Işık ve ayarlar:** VIA menüleri (parlaklık, efekt, hız, renk, açma/kapama, açılır liste, koşullu alanlar).
- **Tuş testi:** Matris okuması (firmware izin veriyorsa) veya bilgisayar tuş olaylarıyla.
- **Chatter testi:** Tuş testindeki açılır panel, tek basışı iki kez yazan (yıpranmış/kirli) switch’leri bulur: ayarlanabilir eşik (10–150 ms, varsayılan 50), “Şüpheli tuşlar” listesi (basış, chatter sayısı, en kısa aralık) ve klavye çiziminde kırmızı işaret. Bilgisayarın gördüğü tuş olaylarını kullanır.
- **Yedekler:** Bağlanınca otomatik yedek, elle yedek, geri yükleme, VIA `.layout.json` içe/dışa aktarma.
- **Demo klavye:** Donanım olmadan her özelliği deneyen sanal VIA klavyesi.

### Eylem kütüphanesi (Faz 2)

Bir işi bir kez tanımla, istediğin klavyenin istediğin tuşuna ata. Eylemler tarayıcıda saklanır, makro slotu sayısıyla sınırlı değildir.

- **Türler:** kısayol, metin, adım dizisi (tuş / kısayol / bekleme), uygulama aç, komut çalıştır, web adresi aç. 19 hazır eylemle başlanabilir (Kopyala, Ekran görüntüsü, VS Code, Python `main` bloğu…).
- **Windows ve macOS sürümleri:** Bir eylemin her sistem için ayrı içeriği olabilir (Windows’ta Ctrl+C, Mac’te ⌘C). Klavye bu uygulama açıkken bir bilgisayara bağlanınca, atanmış tuşlar o bilgisayarın sistemine göre yeniden yazılır. Klavye en son hangi bilgisayarda eşitlendiyse onun sürümüyle kalır.
- **En ucuz yol seçilir:** Kısayollar tek tuş koduna dönüşür, makro hafızası harcamaz. Metin ve adım dizileri klavyenin makro hafızasına yazılır (boş slotlar sondan kullanılır, senin makrolarına dokunulmaz). Klavyenin kendisi yapamayan işler yardımcı programa gider.
- **Yardımcı programlar:** Uygulama açma, komut çalıştırma, web adresi ve US düzeninde yazılamayan harfler (ş, ğ, ı…) için klavye Ctrl+Alt+Shift+F13 gibi kimsenin kullanmadığı bir kombinasyon gönderir. Uygulama bunun için Windows’ta **AutoHotkey v2** (`klavye-studio.ahk`), Mac’te **Hammerspoon** (`klavye-studio.lua`) dosyası üretir. Yardımcıyı yalnızca istediğin bilgisayarlara kurman yeterli; kurulu olmayan bilgisayarda bu tuşlar hiçbir şey yapmaz. İndirilen dosya eskidiğinde uygulama uyarır.
- **Dışa / içe aktarma:** Kütüphane tek bir JSON dosyası olarak başka tarayıcıya taşınabilir.

### Yazı antrenmanı (Faz 3)

Hız, doğruluk ve 10 parmak için; US düzeninde (Windows ve Mac) yazmaya göre tasarlandı.

- **10 parmak dersleri:** 24 aşamalı ders: ana sıra, üst ve alt sıra, Shift, noktalama, rakamlar ve kod sembolleri. Her derste yalnızca öğrenilmiş tuşlarla gerçek kelimeler ve alıştırmalar üretilir. Ekrandaki klavye (varsayılan ANSI; klavyenin altındaki düğmeyle ya da Ayarlar’dan ISO yapılabilir) parmak renkleriyle sıradaki tuşu ve hangi parmakla (gerekirse hangi Shift ile) basılacağını gösterir. Derslerde yanlış tuşta imleç bekler; doğruluk ve hedef hıza göre 0–3 yıldız verilir.
- **Pratik:** Normal (2 satır) ya da uzun (4+ satır) metinlerle Türkçe ve İngilizce kelime ve cümleler (Türkçe karakterler isteğe bağlı: kapalıyken ç ğ ı ö ş ü yerine c g i o s u), kod sembolleri, rakamlar.
- **Kitaplardan:** Telif süresi dolmuş eserlerden alıntılar, yazar ve eser künyesiyle: Sabahattin Ali, Orhan Veli, Ahmet Haşim, Yunus Emre, Nasreddin Hoca fıkraları; Austen, Dickens, Carroll, Twain, Doyle, Wilde, Wells ve diğerleri.
- **Kendi metinlerim:** Elindeki bir kitaptan bölüm ya da makale yapıştır; uzun metin cümle sonlarından bölümlere ayrılır, her metinde kaldığın yer saklanır. Birden çok metin tutulabilir.
- **Python’u yazarak öğren:** Değişkenlerden sınıflara, dataclass’a ve küçük bir projeye 20 açıklamalı ders. **Java:** 12 parça (stream, record, switch, Optional…). Kodda satır başı girintisi Enter’dan sonra kendiliğinden gelir.
- **Tuş sesi:** Antrenmanın sağ üstündeki ses düğmesinden bir paket seçilir; seçince kısa bir önizleme çalar, ses düzeyi ayarlanabilir, varsayılan kapalıdır. **Switch’ler:** lineer, tactile, tıklı, tok (thock). **Fantastik:** pompalı tüfek, lazer tabancası, kılıç, cüce örsü, büyü, savaş davulu, daktilo, 8-bit. Boşluk ve Enter kendi sesini alır: pompalı tüfekte Enter doldurma sesidir, daktiloda Enter zili çalar, büyüde her tuş bir notadır. Seslerin hepsi kayıt değil, tarayıcıda sentezlenir; hızlı yazarken uzun sesler öncekilerin kuyruğunu keser, üst üste yığılmaz.
- **Kendi sesim:** En fazla 3 MB ve 5 saniyelik bir ses dosyası yüklenir; her tuş onu çalar. Dosya yalnızca o tarayıcıda saklanır.
- **Hıza bağlı müzik:** Ses düğmesinin yanındaki **Müzik** düğmesi, yeterince hızlı yazdığın sürece kendi müzik dosyalarını çalar. Uygulamayla müzik gelmez ve dosyalar hiçbir yere yüklenmez; bilgisayarında durdukları yerden okunur (MP3, M4A/AAC, OGG/Opus, WAV, FLAC). Masaüstü Chrome ve Edge’de **Klasör seç** ile klasör bir kez seçilir ve hatırlanır; tarayıcı sonraki ziyarette yeniden izin isterse **İzin ver**’e basmak yeter. Diğer tarayıcılarda ve telefonda **Dosya ekle** kullanılır; bu seçim o ziyaret boyunca geçerlidir.
- **Müzik ne zaman çalar:** Son 5 saniyedeki hız ölçülür. Hız eşiğin (varsayılan 50 WPM, 20–120 arası) üstünde yaklaşık 1,5 saniye kalınca müzik yavaşça açılır; altına düşünce birkaç saniye sonra kısılır ya da durur (“Kısılsın” / “Dursun”), hızlanınca kaldığı yerden sürer. İki metin arasında 20 saniyelik pay vardır; sonraki derse geçerken müzik kesilmez. Kalınan parça ve saniye hatırlanır, uzun bir albüm sonraki ziyarette kaldığı yerden devam eder; “Karışık çal” seçeneği vardır. iPhone ve iPad’de sayfa ses düzeyini kısamadığı için “Kısılsın” çalışmaz, “Dursun” çalışır. Ses paketi ve eşik gibi ayarlar cihazlar arası eşitlenir; ses ve müzik dosyaları eşitlenmez.
- **Hız testi:** 15 / 30 / 60 / 120 saniye, Türkçe veya İngilizce, isteğe bağlı noktalama ve rakam. Sonuçta saniye saniye hız grafiği.
- **İstatistik:** Son testlerin ortalaması ve gidişatı, hız ve doğruluk grafikleri, bağlı klavyenin kendi dizilimi üzerinde hata ısı haritası, en çok zorlandığın tuşlar ve onlara özel alıştırma.
- **Günlük hedef ve seri:** Üst çubukta “Bugün 6/10 dk” halkası ve seri sayısı (5–30 dk arası hedef). İstatistik’te “Bu hafta” kartı: süre, ortalama hız, doğruluk ve çalışılan gün, geçen haftayla karşılaştırmalı; 7 günlük çubuk grafik.

### Görünüm

- **Arka plan:** Ayarlar → Görünüm. Düz renk (varsayılan), hazır **Sakura klavye** ve **Mordor** fotoğrafları ya da kendi yüklediğin bir resim. Fotoğraf seçilince ona uygun tuş renkleri ve karartma gelir. Karartma ve bulanıklık ayarlanabilir; paneller buzlu cam gibi arkayı gösterir. Yüklenen resim yalnızca o tarayıcıda saklanır, hiçbir yere gönderilmez.
- **Tuş renkleri:** Ekrandaki klavyeler için varsayılan renkler, **Sakura** (krem harf tuşları ve yeşil yazı, yeşil değiştiriciler, kırmızı vurgu tuşları, kahverengi kasa) ya da **Mordor** (koyu bazalt harf tuşları ve lav sarısı yazı, kızıl değiştiriciler, erimiş turuncu vurgu tuşları, lav çizgili kasa). Vurgu tuşları genelde Esc ve Enter’dır. Arka plan ve tuş renkleri ayrı ayrı da seçilebilir.

### Cihazlar arası eşitleme (Faz 4)

- **Ne eşitlenir:** Eylemler ve tuş atamaları, yazı antrenmanı (geçmiş, metinler, ayarlar), görünüm ve çalışma ayarları, yüklenen klavye tanımları ve klavye yedekleri. Bilgisayarın klavye düzeni ve işletim sistemi her cihazda kendi kalır; yüklenen arka plan resmi eşitlenmez.
- **Nerede durur:** Senin GitHub hesabındaki **gizli** bir depoda (ör. `klavye-studio-veri`). Uygulama herkese açık bir depoya yazmayı reddeder. Her eşitleme o depoda bir commit olur; eski hâllere dönülebilir.
- **Kurulum (bir kez):** Ayarlar → Cihazlar arası eşitleme.
  1. GitHub’da gizli bir depo oluştur.
  2. [Fine-grained token](https://github.com/settings/personal-access-tokens/new) oluştur: *Only select repositories* ile yalnızca o depo, izin olarak *Contents: Read and write*.
  3. Anahtarı her cihazda (telefon dahil) bir kez yapıştır. Anahtar yalnızca o tarayıcıda saklanır ve sadece GitHub’a gönderilir.
- **Ne zaman eşitlenir:** Uygulama açılınca, sekmeye dönülünce, bir değişiklikten birkaç saniye sonra ve klavye bağlanınca. Böylece klavye, başka bilgisayarda atanan eylemleri bu bilgisayarın sistemine göre alır. Aynı kayıt iki cihazda değiştiyse son değişiklik kazanır; silinenler diğer cihazlardan da silinir.

### Firmware

- **Fare tuşları kapalı klavyeler:** Bazı klavyelerin standart firmware’inde fare tuşları yoktur (wilba.tech, RAMA WORKS ve Zeal kartlarının çoğu). Uygulama bunları tanır ve Fare sekmesinde uyarır.
- **WT60-H1:** Fare tuşları açık, VIA uyumlu firmware [`firmware/`](firmware/README.md) klasöründe; yükleme adımları orada.
- **Tarayıcıdan yükleme:** Firmware bölümü WT60-H1 firmware’ini (ya da ATmega32u4 + Atmel DFU kartlar için kendi .hex dosyanı) doğrudan tarayıcıdan WebUSB ile yükler; çip imzası ve boyut kontrolü yapar, yazdıktan sonra geri okuyup doğrular.

## Kullanım

Chrome, Edge ya da başka bir Chromium tabanlı tarayıcı gerekir (WebHID; Firefox ve Safari desteklemiyor). Klavyeyi kabloyla bağla, usevia.app açıksa kapat.

**Telefonda:** Arayüz telefona uyumludur. Klavye ayarı için gereken WebHID telefon tarayıcılarında olmadığından ayar kısmı bilgisayarda kullanılır; yazı antrenmanı (telefona USB ya da Bluetooth ile bağlı klavyeyle veya ekran klavyesiyle), demo klavye ve eylem kütüphanesi telefonda da çalışır. Veriler her cihazın tarayıcısında ayrı tutulur.

Linux’ta tarayıcının hidraw cihazlarına erişebilmesi için:

```sh
echo 'KERNEL=="hidraw*", SUBSYSTEM=="hidraw", TAG+="uaccess"' | sudo tee /etc/udev/rules.d/70-klavye-studio.rules
sudo udevadm control --reload-rules && sudo udevadm trigger
```

## Geliştirme

```sh
npm install
npm run definitions   # VIA tanım paketini derler (the-via/keyboards klonlanır)
npm run dev           # http://localhost:5173
npm test              # birim testleri (protokol, keycode, makro çevirisi…)
npm run e2e           # demo klavyeyle uçtan uca testler (Playwright)
```

Bölümler ayrı parçalar hâlinde yüklenir (ilk açılış ~90 KB + ortak kütüphaneler); yeni sürüm yayınlanınca açık sekme eksik parçayı fark edip sayfayı bir kez yeniler.

Kod yapısı:

| Klasör | İçerik |
| --- | --- |
| `src/via` | WebHID taşıyıcı, komut kuyruğu, VIA API, makro bayt formatı |
| `src/emulator` | Protokolü konuşan sanal klavye ve demo tanımı |
| `src/keycodes` | Protokole göre keycode tabloları, çözümleyici, Türkçe katalog, bilgisayar düzenleri |
| `src/definitions` | Tanım okuma, KLE geometrisi, layout seçenekleri, menüler |
| `src/macros` | Metin ↔ tuş basımı çevirisi (US, US-Mac, TR-Q, TR-F) |
| `src/library` | Eylem kütüphanesi: işletim sistemine göre teslim, eşitleme planı, tetikleyiciler, yardımcı dosya üretimi |
| `src/typing` | Yazı antrenmanı: yazma motoru, dersler, parmak haritası, içerik, istatistikler |
| `src/state` | Uygulama durumu, klavye işlemleri, yedek formatı |
| `src/ui` | Arayüz |

## Yayın

`.github/workflows/deploy.yml` her `main` gönderiminde testleri çalıştırır, tanım paketini derler ve GitHub Pages’e yayınlar (haftada bir de tanımları tazeler). Repo ayarlarında **Settings → Pages → Source: GitHub Actions** seçilmeli.

## Yol haritası

- **Faz 2 – Eylem kütüphanesi:** ✓ Kütüphane, Windows/macOS sürümleri, bağlanınca eşitleme, AutoHotkey ve Hammerspoon dosyaları. Sırada: makro kaydı, uygulama açık değilken de işletim sistemine göre çalışan katman seçeneği.
- **Faz 3 – Yazı antrenmanı:** ✓ 10 parmak dersleri, Türkçe/İngilizce metinler, Python ve Java, hız testi, ısı haritası, istatistikler.
- **Faz 4:** ✓ Cihazlar arası eşitleme (gizli GitHub deposu). Sırada: işletim sistemine göre katman, makro kaydı, klavye başına istatistik, custom firmware (OS algılama) denemeleri. Tuş başına RGB şimdilik rafta.
- **Faz 5 – VIA ve Keychron Launcher’dan esinlenenler:** ✓ Atamadan sonra sonraki tuşa geçme anahtarı tuş haritası ekranında, tüm katmanlara tek bakış ve yazdırılabilir katman sayfası, adlı profiller. Tarayıcıdan firmware yükleme (WebUSB, Atmel DFU; ilk hedef WT60-H1). Sırada: STM32/RP2040 gibi başka yükleyiciler.
- **Faz 6:** ✓ Chatter testi, makro kaydı, günlük hedef ve seri, daha hızlı açılış.
- **Faz 7 – Keychron:** ✓ Keychron klavyelerde yeni “Keychron” bölümü: manyetik tuşlarda profil seçimi ve adı, genel basış noktası, Rapid Trigger hassasiyeti, tuşa özel ayar, canlı basınç görünümü; destekleyen modellerde debounce, Snap Click (SOCD), NKRO, USB rapor hızı ve kablosuzda uyku süreleri. Ayarlardaki “Demo Keychron K2 HE” ile klavyesiz denenebilir. Henüz gerçek klavyede denenmedi.
- **WT60-H1, Mac’te Alt/Cmd otomatik:** ✓ Firmware bölümünde üçüncü seçenek. Klavye takıldığı bilgisayarın Mac olduğunu anlayınca Alt ile Cmd’yi yer değiştirir; Windows ve Linux’ta değişiklik yok. Ayrıntılar `firmware/README.md`’de. Henüz gerçek klavyede denenmedi.
- **Manyetik klavye (deneysel):** ✓ VIA kullanmayan manyetik klavyeler için ayrı bölüm: Wraith W75 V2 / W60, Geonworks Venom 60 HE ve Gateron GT60 Pro. Tüm tuşlar ya da seçili tuşlar için basış noktası, Rapid Trigger, ölü bölge, profiller (destekleyende) ve canlı basınç. Komutlar üreticilerin web sayfalarından çıkarıldı, gerçek klavyede henüz doğrulanmadı; sıfırlama, kalibrasyon ve firmware komutları gönderilmez, sürücünün tanımadığı hiçbir komut gönderilemez. Doğrulamaya yardım: [HID kaydı](docs/hid-kayit.md). Ayrıntılar `src/he/README.md`’de.
- **Vial:** ✓ Vial klavyelerde tanım klavyeden okunur (VIA listesinde olmayan klavyeler de açılır). Yeni “Vial” bölümü: kilit açma, tap dance, kombolar, key override, alt repeat ve QMK ayarları; Vial makroları yedeklerde doğru okunur. Bootloader, EEPROM sıfırlama ve QMK ayarlarını sıfırlama komutları gönderilmez. “Demo Vial klavye” (%40) ile denenebilir. Henüz gerçek klavyede denenmedi.
- **Sonra:**
  - **Keychron:** tuş başına RGB ve manyetik tuşların gelişmiş modları (DKS, Mod Tap, Toggle, oyun kumandası).
  - **Manyetik klavyeler:** gerçek klavye kayıtlarıyla doğrulama (Wraith, Venom, Gateron).

## Lisans

GPL-3.0-or-later. VIA’nın keycode tabloları, tanım okuyucusu (`@the-via/reader`) ve tanım paketi (`the-via/keyboards`) GPL-3.0 lisanslıdır.
