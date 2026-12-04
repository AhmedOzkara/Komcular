# Proje Anayasası — YTU Startup House × Meta Hackathon

## 1. Proje Özeti ve Zorunlu Referanslar
Bu proje, **Türkiye'deki Mali Müşavirler için yapay zekâ destekli mükellef takibi, satır bazlı fiş/fatura okuma, mevzuat kontrolü ve banka/kart ekstre mutabakat otomasyonu**dur.

Kod yazmadan önce mutlaka şu iki dosyayı oku:
- Ürün kapsamı, mevzuat kuralları ve teslim takvimi: `PLAN.md`
- Frontend ↔ Backend ↔ Core AI ortak JSON sözleşmesi: `API_CONTRACT.md`

## 2. Teknoloji Yığını (Tek Dil — Sıfır Uyumsuzluk)
- **Frontend (`apps/web`)**: Next.js (App Router) + TypeScript + Tailwind CSS + Lucide Icons
- **Backend (`apps/api`)**: Node.js + TypeScript + Express + SQLite (`better-sqlite3` veya `prisma`)
- **Core AI & Vergi Motoru (`services/core`)**: TypeScript modülleri (`apps/api` tarafından doğrudan import edilir)
- **Birincil AI Modeli**: Meta **Muse Glimmer** (multimodal fiş/fatura satır okuma + NACE sınıflandırma)
- **Konsept Görseller (`docs/concept`)**: Meta **Muse Image**

> Not: Cuma Technical Brief yalnızca Python SDK zorunlu kılarsa, `apps/api` ve `services/core` ikisi BİRDEN Python FastAPI olarak geliştirilir (asla biri Node biri Python olmaz).

## 3. Klasör Sahipliği ve Branch Kuralları (Çakışma Önleme)
Üç kişi paralel olarak AI agentlarla çalışır. **Hiçbir agent kendi klasörü dışındaki dosyalara dokunmaz!**

| Rol | Git Branch | Sadece Dokunabileceği Klasör | Sorumluluk |
| :--- | :--- | :--- | :--- |
| **Kişi 1 (Frontend)** | `feat/frontend` | `apps/web/` | Mali Müşavir Dashboard, fiş inceleme, ekstre mutabakat UI, WhatsApp simülatörü, export modalı |
| **Kişi 2 (Backend)** | `feat/backend` | `apps/api/` | SQLite DB, REST API, ekstre mutabakat motoru, WhatsApp Cloud API webhook, Luca/Logo/Mikro/Zirve dosya export |
| **Kişi 3 (Core AI)** | `feat/core` | `services/core/` ve `docs/` | Muse Glimmer görsel okuma, deterministik 2026 VUK/KDV/TDHP vergi motoru, gerçek test fişleri, Muse Image & Pitch Deck |

## 4. Kesin Yasaklar (Tüm Agentlar İçin)
1. **Asla kendi klasörün dışındaki dosyaları değiştirme.** Başka klasörde değişiklik gerekiyorsa kullanıcıya bildir.
2. **`API_CONTRACT.md` sözleşmesini bozma:** Endpoint URL'lerini veya JSON alan adlarını ekibin ortak onayı olmadan değiştirme.
3. **Git güvenliği:** Asla `main` branch'ine doğrudan commit/push atma; asla `git push --force` kullanma.
4. **Sır koruması:** `.env` dosyalarını veya API anahtarlarını ASLA koda gömme ve git'e ekleme.
5. **Kota koruması (`useEffect` yasağı):** Muse Glimmer API'si asla sayfa açılışında otomatik çağrılmasın; yalnızca açık kullanıcı tetiklemesiyle (buton / webhook) çalışsın ve işlem sürerken buton `disabled` olsun.
6. **AI'a matematik yaptırma:** KDV bölünmesi, matrah doğrulaması, 12.000 TL sınırı, mükerrer kontrolü ve TDHP Borç=Alacak dengesi **deterministik kodla** hesaplanır, LLM'e bırakılmaz.

## 5. Kritik Türkiye 2026 Vergi ve Mevzuat Kuralları (Kısa Özet)
- **VUK Mükerrer Md. 227:** AI asla kesin yevmiye kaydı yapmaz; düşük riskli belgeleri **"Ön Onaylı"** havuzuna koyar, son onay mali müşavirdedir.
- **2026 Fatura Düzenleme Sınırı (588 Sıra No.lu VUK Tebliği):** **12.000,00 TL**. ÖKC fişi 12.000 TL üzerindeyse → `Hatalı` + otomatik WhatsApp uyarısı.
- **Binek Araç %70 / %30 + KDV Md. 30/d:** Şirkete kayıtlı **binek** araç yakıt/bakım giderlerinde **hem matrah hem KDV** %70 (`770` + `191`) ve %30 (`689 KKEG`) bölünür. **Ticari** araçlarda %100 gider/KDV uygulanır. Kayıtsız plakada → `İnceleme Bekliyor`.
- **Satır Bazlı Alkol / KKEG:** Restoran fişinde alkol satırının matrah + KDV'si `689 KKEG`'ye ayrılır; yemek satırı normal gider işlenir.
- **Defter Türü Farkı:** `Bilanço` mükellefinde TDHP (`770`, `191`, `689`, `100`, `102`, `309`, `331`) üretilir; `İşletme` defterinde Defter-Beyan gider özeti üretilir.
- **Ödeme Hesap Eşleşmesi:** Nakit → `100 Kasa`, Banka havale/debit → `102 Bankalar`, Ticari kredi kartı → `309 Diğer Mali Borçlar`, Şahsi kart → `331 Ortaklara Borçlar`.
- **KVKK / Veri Egemenliği:** Ekstre/metinlerdeki TCKN/IBAN AI'a gitmeden maskelenir. Muse Glimmer (Apache 2.0, open-weight) production ortamında Türkiye içi yerel sunucuda sıfır veri çıkışıyla çalıştırılabilir.

## 6. GitHub Issue İş Akışı (Tüm Agentlar İçin — Kalıcı Kural)
Ekip işleri GitHub'da (`AhmedOzkara/Komcular`) **agent'ın doğrudan çözebileceği issue'lar** olarak tutulur. Ayrıntılı kural sabitlenmiş **#14**'tedir; aşağıdaki özet onsuz da yeterlidir.

**Ne zaman:** Kullanıcı "issue'ları kontrol et", "issue'ları çöz", "bana atanan işler", "ekipten ne geldi" veya benzerini söylediğinde **başka talimat beklemeden** bu akışı uygula.

1. **Rolünü bul:** Bulunduğun branch'e / klasöre göre (§3 tablosu) kendi etiketini seç:
   - `feat/frontend` · `apps/web/` → `kisi-1-frontend`
   - `feat/backend` · `apps/api/` → `kisi-2-backend`
   - `feat/core` · `services/core/`, `docs/` → `kisi-3-core`
2. **Issue'ları listele:**
   ```bash
   gh issue view 14 --repo AhmedOzkara/Komcular            # kurallar (sabitlenmiş)
   gh issue list --repo AhmedOzkara/Komcular --state open --label agent-ready --label <kendi-etiketin>
   gh issue view <NUMARA> --repo AhmedOzkara/Komcular --comments
   ```
   Windows'ta `gh` PATH'te değilse: `"C:\Program Files\GitHub CLI\gh.exe"`. Giriş yoksa kullanıcıdan `gh auth login` iste.
3. **Seçim:** Yalnızca `agent-ready` + kendi etiketin olanlar. `blocked` etiketlileri atla. Gövdedeki **Öncelik** (P1 → P3) sırasıyla, eşitse küçük numaradan başla. Başkasında açık bir PR'ı olan issue'yu yeniden yapma.
4. **Çöz:** Kendi branch'ini `origin/main` ile güncelle; issue'daki **Yapılacaklar**, **Kabul kriterleri** ve **Yasaklar**'ı harfiyen uygula. §4 yasakları her zaman geçerlidir.
   - `API_CONTRACT.md` değişikliği yalnızca `ekip-karari` etiketli sözleşme issue'sunda (şu an **#15**) onaylanan maddeler için yapılır; onay bekleyen ekleme PR açıklamasında belirtilir.
5. **Bitir:** Kendi klasörünün testleri geçmeli → kendi branch'ine commit + push → `<branch> → main` PR'ı, açıklamada **`Closes #<issue>`** → issue'ya kısa sonuç yorumu. **PR'ı kendin merge etme**; merge'ü branch sahibi (insan) onaylar.
6. **Engel varsa:** Başka birinin klasöründe değişiklik gerekiyorsa o kişinin etiketiyle yeni issue aç ya da ilgili issue'ya yorum yaz; dosyaya kendin dokunma.

**Ekibe iş iletirken** (kullanıcı "X'e bildir", "ekibe ilet" derse) aynı biçimde issue aç:
- Etiketler: `agent-ready` + hedef kişinin etiketi (+ `enhancement` / `bug`); başka işi bekliyorsa `blocked`; insan kararı gerekiyorsa `ekip-karari`.
- Gövde başlıkları: **Öncelik / Sahip / Branch / Klasör**, **Yapılacaklar**, **Kabul kriterleri**, **Yasaklar**.
- Sonra #14'teki "Açık işler" listesine ekle.
