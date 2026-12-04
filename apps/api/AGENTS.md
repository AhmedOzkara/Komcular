# Kişi 2 — Backend, Veritabanı, Mutabakat, WhatsApp & Export Kuralları (`apps/api`)

## Kapsam ve Sınır
- SADECE `apps/api/` klasöründe çalış. Başka klasörlere dokunma.
- Önce kök dizindeki `AGENTS.md`, `PLAN.md` ve `API_CONTRACT.md` dosyalarını oku.
- Teknoloji: **Node.js + TypeScript + Express + CORS + Multer (dosya yükleme) + SQLite (`better-sqlite3`)**.

## Temel Görevler (Öncelik Sırasıyla)
1. **Sunucu, SQLite & Seed Data (`src/db.ts`):**
   - `PLAN.md`'deki 3 hazır mükellefi (TeknoYıldız Yazılım Ltd. Bilanço + `34 TKN 01` binek; Marmara Lojistik A.Ş. Bilanço + `34 LOJ 99` ticari; Boğaziçi Kahve İşletme) ve örnek başlangıç kayıtlarını otomatik yükleyen seed fonksiyonu + `POST /api/demo/reset` endpointi.
   - Yüklenen fiş görsellerini `apps/api/uploads/` içine kaydet ve `/uploads/...` statik yoluyla servis et.
2. **Core AI Bağlantısı (`POST /api/receipts/analyze`):**
   - İlk aşamada Kişi 3'ün `services/core/index.ts` modülü henüz merge edilmediyse geçici bir mock adapter kullan; Merge #1 anında doğrudan `analyzeReceiptWithCore` fonksiyonunu çağır.
   - Görselin SHA-256 hash'ini ve mevcut fişlerin parmak izlerini (`existingFingerprints`) `services/core`'a geçir ki mükerrer tespiti çalışsın.
3. **Ekstre CSV Yükleme & Mutabakat Motoru (`src/reconcile.ts`):**
   - CSV parse et (hem gerçek yükleme hem hazır demo CSV desteği).
   - Puanlamalı eşleştirme:
     - Tam tutar (+50) veya taksit bölümü eşleşmesi (`taksitTutari * toplamTaksit ≈ grandTotal`, +45)
     - Tarih penceresi `±3 gün` (aynı gün +30, 1–3 gün +20)
     - Satıcı adı normalize + benzerlik (+20)
     - Skor ≥ 80 → `matched`, 50–79 → `possible_match`.
     - Fiş `cash` ise → `cash_100`; fiş `personal_card` veya kart son 4 hanesi şirket kartında yoksa → `personal_card_331`.
     - Ekstrede eşleşmeyen harcama → `missing_receipt`.
4. **WhatsApp Business Cloud API & Simülatör (`src/whatsapp.ts`):**
   - `GET /api/webhook/whatsapp`: `hub.verify_token` kontrolü ile Meta doğrulama.
   - `POST /api/webhook/whatsapp`: Gelen görsel mesajı Meta Graph API'den indirip `analyzeReceiptWithCore`'a gönderir ve dönen `whatsappAutoReply` metnini mükellefe yanıtlar; gelen interactive button cevabını (`mark_kkeg` / `mark_lost` / `upload_receipt`) veritabanına işler.
   - `WHATSAPP_ACCESS_TOKEN` boşsa çökmez, tüm giden/gelen mesajları veritabanındaki `whatsapp_messages` tablosuna yazar (böylece Frontend'deki WhatsApp Simülatörü her durumda %100 çalışır!).
5. **Luca / Logo / Mikro / Zirve Dosya Export (`src/export.ts`):**
   - `luca_csv`, `mikro_csv`, `zirve_csv` (UTF-8 BOM ile Excel'de Türkçe karakterler bozulmadan açılır!) ve `logo_xml` (geçerli `<GL_VOUCHERS>` XML şablonu) üretip indirilebilir dosya döner.
   - Borç = Alacak denkliğini export öncesinde doğrula.

## Güvenlik ve Kararlılık
- `CORS` tüm localhost ve deploy frontend originlerine izin versin.
- Kişisel veriler (TCKN/IBAN) loglara ham yazılmasın.
- Hatalarda asla sunucu çökmesin; tüm route'lar `try/catch` ile `{ error: true, message: "..." }` JSON dönsün.
