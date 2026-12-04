# Proje Planı — Mali Müşavirler İçin Yapay Zekâ Destekli Belge & Mutabakat Otomasyonu

## 1. Hackathon Bilgileri & Resmi Teslimler
- **Etkinlik:** YTU Startup House × Meta Student Hackathon (4–6 Aralık 2026)
- **Tema:** `Economy & Productivity`
- **Kesin Teslim Tarihi:** **Pazar 6 Aralık 2026, 13:00**
- **Teslim Edilecek 3 Zorunlu Çıktı:**
  1. Public GitHub Repository (MIT License + temiz README)
  2. Pitch Deck (8–15 slayt, 1 kişi sunacak: 5 dk sunum + 5 dk Q&A)
  3. Concept Section (**Meta Muse Image** ile üretilmiş ürün ve mobil uygulama mockupları)

---

## 2. Tek Cümlelik Değer Önerisi
Mali müşavirlerin mükelleflerinden WhatsApp üzerinden gelen fiş/faturaları **Meta Muse Glimmer** ile satır bazlı okuyup 2026 Türkiye vergi mevzuatına göre doğrulayan, banka/kredi kartı ekstreleriyle otomatik mutabakat yapan ve Tekdüzen Hesap Planı kodlarıyla Luca/Logo/Mikro/Zirve'ye tek tıkla aktaran yapay zekâ destekli muhasebe asistanı.

---

## 3. Hazır Demo Mükellef Profilleri (Seed Data)
Sistem açılışında 3 gerçekçi mükellef hazır gelir (jüride şirket değiştirince kuralların dinamik değiştiğini göstermek için):

1. **TeknoYıldız Yazılım Ltd. Şti.**
   - **VKN:** `8360123456` | **Defter Türü:** `bilanco` | **NACE:** `62.01` (Bilgisayar Programlama)
   - **Kayıtlı Plakalar:** `34 TKN 01` (`binek` → %70/%30 + KDV 30/d!)
   - **Ticari Kredi Kartı Son 4 Hane:** `4821`
2. **Marmara Lojistik ve Taşımacılık A.Ş.**
   - **VKN:** `6120987654` | **Defter Türü:** `bilanco` | **NACE:** `49.41` (Karayolu Yük Taşımacılığı)
   - **Kayıtlı Plakalar:** `34 LOJ 99` (`ticari` → %100 gider + %100 KDV!)
   - **Ticari Kredi Kartı Son 4 Hane:** `9014`
3. **Boğaziçi Kahve ve Fırın (Şahıs İşletmesi)**
   - **VKN:** `1940554321` | **Defter Türü:** `isletme` (Defter-Beyan) | **NACE:** `56.10` (Lokanta ve Kafe)
   - **Kayıtlı Plakalar:** Yok
   - **Ticari Kredi Kartı Son 4 Hane:** `3307`

---

## 4. MVP: 4 Çekirdek Demo Akışı (5 Dakikalık Jüri Sunumu)

1. **Akış 1 — WhatsApp / Web Fiş Okuma + Satır Bazlı Mevzuat Ayrımı:**
   - Mükellef gerçek fiş fotoğrafını WhatsApp'tan (veya dahili WhatsApp Simülatörü / Web yüklemeden) gönderir.
   - **Muse Glimmer** satır bazlı okur; deterministik motor 2026 VUK kurallarına göre:
     - Kayıtlı binek araç yakıt fişini %70 (`770`/`191`) + %30 (`689 KKEG`) böler.
     - Restoran fişindeki alkol kalemini tek başına `689 KKEG` olarak ayırır, yemeği normal gider işler.
     - Düşük riskli uygun fişleri **VUK Mük. Md. 227** gereği **"Ön Onaylı"** havuzuna koyar.
2. **Akış 2 — Hatalı / Mükerrer / 12.000 TL Sınırı & Otomatik WhatsApp Uyarısı:**
   - 12.000 TL üstü ÖKC fişi, bulanık fiş veya daha önce yüklenmiş mükerrer fiş yakalanır → **"Hatalı"** işaretlenir ve mükellefe WhatsApp'tan otomatik düzeltme uyarısı gönderilir.
   - Kayıtsız plaka veya NACE dışı şüpheli harcama → **"İnceleme Bekliyor"** olarak müşavire düşer.
3. **Akış 3 — Banka / Kredi Kartı Ekstre Mutabakatı & Hızlı Yanıt Butonları:**
   - Ekstre (CSV) yüklenir. Algoritma **±3 gün provizyon kaymasını**, **taksitli harcamaları**, **nakit (`100`)** ve **şahsi kart (`331`)** ödemelerini ayırt ederek otomatik eşleştirir.
   - Ekstrede harcama görünüp fişi gelmeyen satırlarda mükellefe WhatsApp'tan **3 hızlı yanıt butonlu mesaj** (`Fatura Yükle` / `Şahsi Harcama - KKEG` / `Fiş Kayıp`) gönderilir; cevap geldiğinde müşavir ekranı canlı güncellenir.
4. **Akış 4 — Mali Müşavir Onayı & Luca / Logo / Mikro / Zirve Aktarımı:**
   - Müşavir dashboard'da aylık KDV kapanış yüzdesini görür, fişleri tek tıkla onaylar ve TDHP (`770/191/689/100/102/309/331`) kodlarıyla Borç=Alacak dengeli gerçek aktarım dosyasını (`.xlsx` / `.csv` / `.xml`) indirir.

---

## 5. Kesinlikle YAPILMAYACAKLAR (Scope Koruması)
- Gerçek banka Open Banking / TCMB API bağlantısı YOK (CSV/Excel ekstre yükleme + tek tık demo ekstresi kullanılır).
- Gerçek GİB e-Arşiv canlı sorgulama API'si YOK (belge parmak izi + görsel hash ile mükerrer kontrolü yapılır).
- Karmaşık kullanıcı kayıt/şifre sıfırlama YOK (müşavir tek tıkla doğrudan panele girer).
- Ayrı native mobil uygulama (iOS/Android) YOK (responsive web + Muse Image mobil konsept mockupları kullanılır).

---

## 6. Resmi Checkpoint & Merge Takvimi
- **Cuma 19:45–21:00:** Repo + `.md` sözleşme kilidi + 3 branch kurulumu + Kişi 3 Muse Glimmer ilk çağrı testi.
- **Cumartesi 02:30–03:30 (Merge #1):** Fiş fotoğrafı → Muse Glimmer → Vergi Motoru → Web ekranı uçtan uca canlı çalışır.
- **Cumartesi 03:30–09:00:** Uyku bloğu #1.
- **Cumartesi 11:00–12:00 (Resmi Checkpoint #1):** Çalışan fiş okuma + %70/%30 + 12.000 TL + TDHP demosu hazır.
- **Cumartesi 12:00–14:30 (Merge #2):** Ekstre CSV mutabakat motoru + arayüz birleşir.
- **Cumartesi 14:30–17:30 (Resmi Mentorship):** İş modeli + KVKK / yerel Muse Glimmer vurgusu + demo geri bildirimi.
- **Cumartesi 20:00–21:00 (Resmi Checkpoint #2 & Merge #3):** WhatsApp Business Webhook + Simülatör + Butonlu eksik fiş + Luca/Logo Export birleşir.
- **Pazar 02:30–08:00:** Uyku bloğu #2.
- **Pazar 09:30 — HARD FEATURE FREEZE:** Yeni özellik yok! Sadece bug fix, Reset Demo butonu, Pitch Deck (8–15 slayt), Muse Image Concept Section.
- **Pazar 10:00–13:00 (Final Checkpoint & 13:00 KESİN TESLİM):** Public repo + README + Deck + Concept mockuplar teslim.
- **Pazar 13:00–14:00:** Sunumu yapacak kişiyle 3 tur kronometreli 5 dk canlı demo provası.
