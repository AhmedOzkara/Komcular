# Kişi 3 — Muse Glimmer AI Motoru, Deterministik Vergi Motoru & Sunum Kuralları (`services/core`)

## Kapsam ve Sınır
- SADECE `services/core/` ve `docs/` klasörlerinde çalış. Başka klasörlere dokunma.
- Önce kök dizindeki `AGENTS.md`, `PLAN.md` ve `API_CONTRACT.md` dosyalarını oku.
- Kişi 2 (`apps/api`) bu klasördeki `services/core/index.ts` dosyasından `analyzeReceiptWithCore` fonksiyonunu doğrudan import edecek.

## 2 Aşamalı Mimari (ASLA AI'a Matematik Yaptırma!)

### Aşama 1: Muse Glimmer Multimodal Okuyucu (`services/core/museGlimmerClient.ts`)
- Birincil model: Cuma 18:30 Technical Brief'te verilen **Meta Muse Glimmer** API'si (`.env` içindeki `MUSE_GLIMMER_API_URL`, `MUSE_GLIMMER_API_KEY`, `MUSE_GLIMMER_MODEL` üzerinden).
- Promptlar ayrı dosyada (`services/core/prompts/receiptExtraction.ts`) tutulur.
- Muse Glimmer'dan **yalnızca sıkı yapılandırılmış JSON** istenir:
  - `documentType`, `merchantName`, `merchantVkn`, `receiptNo`, `receiptDate`, `plateDetected`, `paymentMethod`, `cardLast4`, `readabilityScore` (0–100)
  - `lineItems[]`: her satır için `description`, `quantity`, `grossAmount`, `vatRate`, `category` (`fuel`, `food`, `alcohol`, `office_supply`, `electronics`, `transport`, `personal`, `other`), `isAlcoholOrPersonal` (boolean)
  - `subtotal`, `vatTotal`, `grandTotal`, `naceFit` (`fit` | `suspicious` | `mismatch`), `shortTurkishExplanation`.
- Timeout (örn. 25 sn) + JSON temizleme/parse hatasında 1 kez retry ekle.

### Aşama 2: Deterministik 2026 Türkiye Vergi & TDHP Motoru (`services/core/taxEngine.ts`)
Muse Glimmer'dan gelen ham JSON üzerinde **%100 deterministik kodla** şu kontrolleri sırayla çalıştır:
1. **Bulanıklık / Okunamama:** `readabilityScore < 55` veya `grandTotal <= 0` veya `receiptDate` eksik → `status = "invalid"`, `flag = "UNREADABLE_RECEIPT"`, WhatsApp düzeltme mesajı üret.
2. **Mükerrer Kontrolü:** `imageHash` eşleşmesi VEYA `(merchantVkn + receiptDate + receiptNo + grandTotal)` eşleşmesi → `status = "invalid"`, `flag = "DUPLICATE_RECEIPT"`.
3. **2026 VUK 12.000 TL Fiş Sınırı (588 Sıra No.lu Tebliğ):** `documentType === "okc_fisi" && grandTotal > 12000` → `status = "invalid"`, `flag = "VUK_2026_LIMIT_EXCEEDED"` (+ WhatsApp'tan fatura isteme uyarısı!).
   - Ek nüans: `grandTotal <= 12000` ama `category === "electronics"` (demirbaş) ve `documentType === "okc_fisi"` → `status = "needs_review"`, `flag = "INVOICE_RECOMMENDED_FOR_ASSET"`.
4. **Matematiksel Doğrulama:** Satır toplamları ile `grandTotal` farkı > 1.00 TL veya `subtotal + vatTotal` ≠ `grandTotal` → `status = "needs_review"`, `flag = "MATH_MISMATCH"`.
5. **Plaka & Binek Araç %70 / %30 + KDV Md. 30/d:**
   - `plateDetected` varsa şirketin `vehicles` listesinde ara (boşlukları silerek normalize et: `"34TKN01"`).
   - Eşleşen araç **`binek`** ise: matrahın %70'i `770`, KDV'nin %70'i `191`, **(%30 matrah + %30 KDV)** toplamı `689 KKEG`!
   - Eşleşen araç **`ticari`** ise: %100 `770` + %100 `191`.
   - Plaka fişte var ama şirkette **kayıtlı değilse**: `status = "needs_review"`, `flag = "UNREGISTERED_PLATE"`.
6. **Satır Bazlı Alkol / Kişisel Harcama KKEG:**
   - `isAlcoholOrPersonal === true` olan her satırın **hem matrahı hem KDV'si** `689 KKEG`'ye yazılır; aynı fişteki uygun yemek satırları normal gider/KDV işlenir (`flag = "LINE_ITEM_KKEG_SPLIT"`).
7. **NACE Uyumsuzluğu:** `naceFit !== "fit"` → `status = "needs_review"`, `flag = "NACE_MISMATCH"`.
8. **VUK Mük. Md. 227 Ön Onay Kuralı:** Yukarıda `invalid` veya `needs_review` tetiklenmediyse `status = "pre_approved"` (asla otomatik `"approved"` yapma!).
9. **TDHP / Defter-Beyan Çıktısı:**
   - `ledgerType === "bilanco"`: Borç (`770`, `191`, `689`) = Alacak (`100` nakit, `102` havale, `309` ticari kart, `331` şahsi kart) kuruşu kuruşuna denk `journalEntries[]` üret!
   - `ledgerType === "isletme"`: Defter-Beyan gider özeti satırları üret.

## Bağımsız Test Zorunluluğu (`services/core/test-core.ts`)
- Frontend veya Backend'i beklemeden `services/core/samples/` klasörüne 6 gerçek test fişi koy ve kendi terminalinde çalıştırarak tüm 6 senaryonun doğru JSON verdiğini kanıtla.
- Kota tasarrufu için gerçek Muse Glimmer çıktılarından örnek JSON'ları `docs/sample-outputs/` altına kaydet ki Kişi 1 ve Kişi 2 boşuna API harcamasın.

## Zorunlu Hackathon Teslimleri (`docs/`)
- `docs/concept/`: **Meta Muse Image** ile üretilmiş ürün ve mobil konsept mockupları.
- `docs/pitch/`: 8–15 slaytlık Pitch Deck taslağı ve 5 dakikalık konuşma metni.
