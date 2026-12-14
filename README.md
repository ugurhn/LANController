# LANController

iPhone Safari PWA üzerinden **Opera GX** (YouTube, Netflix/web player'lar ve gömülü iframe film siteleri dahil) ve **Windows PC**'yi yerel ağda milisaniye gecikmeyle kontrol eden 3 katmanlı uzaktan kumanda sistemi.

## Kurulum (Tek Seferlik)

### 1. Windows Güvenlik Duvarı (Yönetici PowerShell)
```powershell
.\scripts\setup-firewall.ps1
```

### 2. Opera GX Eklentisini Yükle
1. Opera GX'te adres çubuğuna `opera://extensions` yazın.
2. Sağ üstten **Geliştirici Modu (Developer Mode)** seçeneğini açın.
3. **Paketlenmemiş Öğe Yükle (Load unpacked)** butonuna tıklayın ve şu klasörü seçin:
   `c:\Users\user\Documents\KRK\Apps\LANController\extension\dist`

### 3. Sunucuyu Başlat ve iPhone'u Eşleştir
```powershell
.\run.ps1 -OpenQR
```
* Açılan QR kodu iPhone kamerasıyla okutun (Safari açılır).
* Safari'de **Paylaş → Ana Ekrana Ekle** diyerek ana ekrana ekleyin.
* Sonraki günlerde sadece `.\run.ps1` çalıştırmanız yeterli; sistem tepsisindeki (Tray) ikondan QR kodu istediğiniz zaman tekrar açabilirsiniz.

## Geliştirici Testleri
```powershell
.\.venv\Scripts\python.exe -m pytest server\tests -v
cd extension; npm run typecheck; npm test; npm run build; cd ..
cd web; npm run typecheck; npm test; npm run build; cd ..
```
