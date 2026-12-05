# Manyetik klavyeler için HID kaydı

Wraith, Geonworks Venom ve Gateron klavyeler VIA kullanmaz; üreticinin kendi web sitesinden ayarlanır. Klavye Stüdyo’ya bu klavyelerin desteğini eklerken komutları sitelerin kodundan çıkardık. Gerçek klavyede doğrulamak için, üreticinin sitesi klavyeyle konuşurken giden ve gelen veriyi kaydetmemiz gerekiyor.

Kaydedici küçük bir betik. Tarayıcının konsoluna yapıştırılır, yalnızca o sekmede çalışır. Hiçbir yere bir şey göndermez; kaydı sen indirirsin.

## Hazırlık

- Chrome ya da Edge (masaüstü).
- Klavyeyi kabloyla bağla (kablosuz alıcı değil).
- Betik: https://ozgunbakici.github.io/keyboard-studio/tools/hid-capture.js. Sayfayı aç, tümünü seç ve kopyala.

## Adımlar

1. Üreticinin sitesini aç:
   - Wraith W75 / W60: https://wraith.software
   - Geonworks Venom 60 HE: https://venom.how
   - Gateron GT60 Pro: klavyede **Fn+P** (ya da https://gamelife.gateron.cn)
2. **Bağlan’a basmadan önce** konsolu aç: `F12` (Mac’te `Cmd+Option+J`) → **Console**.
3. Betiği yapıştırıp Enter’a bas. Chrome ilk seferde yapıştırmayı engellerse, istediği ifadeyi (`allow pasting` ya da `yapıştırmaya izin ver`) yazıp Enter’a bas, sonra tekrar yapıştır.
4. `[hidCap] kuruldu` yazısını gör, sonra sitede klavyeye bağlan.
5. Aşağıdaki her adımdan **önce** konsola bir işaret yaz, sonra adımı sitede yap. Örnek:
   ```js
   hidCap.mark('tüm tuşlar 1.5 mm')
   ```
6. Bitince kaydı indir ve dosyayı bana gönder:
   ```js
   hidCap.save('wraith-w75')
   ```

## Kaydedilecek işlemler

Her birinden önce `hidCap.mark('…')` ile ne yaptığını yaz.

1. Bağlan ve sayfa tamamen yüklensin (`hidCap.mark('bağlandı')`).
2. Tüm tuşlar: basış noktası **1.5 mm**, sonra **2.0 mm**.
3. Yalnızca **A** tuşu: basış noktası **0.8 mm**.
4. Tüm tuşlar: **Rapid Trigger açık**. Ayrı basış/bırakış seçeneği varsa onu aç; basış **0.30 mm**, bırakış **0.50 mm**.
5. Rapid Trigger kapalı.
6. Yalnızca Venom: sürekli (continuous) Rapid Trigger aç ve kapat, sonra ölü bölge (deadzone) **0.10 mm**.
7. Tuş testi ya da canlı basınç ekranında **A**’ya yavaşça sonuna kadar bas ve bırak, sonra **S**.
8. Profil 2’ye geç, sonra Profil 1’e dön.
9. Klavyeyi çıkar, tak, sayfayı yenile, betiği yeniden yapıştır ve bağlan. Önceki ayarlar duruyor mu? (Bu kısım ayrı bir dosya olur: `hidCap.save('…-yeniden')`.)
10. İsteğe bağlı: bir ışık efektini değiştir, bir tuşa DKS ata.

İşin sonunda ayarları eski hâline getirebilirsin.

## Basma

Bu düğmelere kayıt sırasında **basma**:

- Fabrika ayarlarına dön / sıfırla (Reset, Factory reset).
- Kalibrasyon (Calibration).
- Firmware güncelleme ya da yükleyici (Update, Bootloader, DFU).
- Gamepad / oyun kumandası modu.

## Kayıtta neler var

Her satır: zaman (ms), yön (`out` sitenin gönderdiği, `in` klavyenin cevabı), klavyenin VID:PID’i, rapor numarası ve baytlar. Ayrıca sayfa adresi ve tarayıcı sürümü. Kişisel bilgi içermez; yalnızca klavyeyle konuşulan veriler vardır.
