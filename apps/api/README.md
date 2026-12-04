# apps/api — Backend (Express + SQLite)

```bash
cd apps/api
npm install
npm run dev        # http://localhost:4000 (tsx watch)
npm test           # uçtan uca API testleri (geçici DB, mock core)
npm run typecheck
```

Ortam değişkenleri kök `.env` dosyasından okunur (`apps/api/.env` varsa önceliklidir).

| Değişken | Varsayılan | Açıklama |
| :--- | :--- | :--- |
| `PORT` | `4000` | |
| `DATABASE_URL` / `SQLITE_PATH` | `data/komcular.db` | `file:./dev.db` biçimi desteklenir; yol `apps/api`'ye göredir |
| `CORE_MODE` | `auto` | `auto`: `services/core/index.ts` varsa onu, yoksa mock'u kullanır · `core`: yalnızca gerçek core · `mock`: her zaman mock |
| `MOCK_LATENCY_MS` | `700` | Mock analiz gecikmesi (UI'daki yükleme durumu görünsün diye) |
| `CORS_ORIGINS` | — | Localhost dışındaki frontend originleri, virgülle (`*` = herkes) |
| `UPLOADS_DIR` | `uploads` | Fiş görsellerinin kaydedildiği klasör (`/uploads/...` altında servis edilir) |

## Mock core (geçici)

`services/core` merge edilene kadar `POST /api/receipts/analyze`, mock adapter ile çalışır. Mock, senaryoyu dosya adından seçer:

| Dosya adında geçen | Senaryo | Sonuç |
| :--- | :--- | :--- |
| `akaryakit`, `opet`, `motorin`, … | Akaryakıt (şirketin ilk plakası) | binek → %70/%30, ticari → %100 |
| `restoran`, `alkol`, `yemek` | Restoran + alkol satırı | Alkol satırı 689 KKEG |
| `limit`, `laptop`, `elektronik` | 12.000 TL üstü ÖKC fişi | `invalid` |
| `bulanik`, `blur` | Okunamayan fiş | `invalid` |
| `plaka`, `kayitsiz` | Kayıtsız plaka | `needs_review` |
| `kozmetik`, `kisisel` | NACE dışı kişisel harcama | `needs_review` + KKEG |
| `kirtasiye`, `ofis` | Kırtasiye | `pre_approved` |

Aynı görsel aynı şirkete ikinci kez yüklenirse `DUPLICATE_RECEIPT` ile `invalid` olur. Mock sonuçlarında bir `MOCK_ANALYSIS` bilgi bayrağı bulunur. `GET /api/health` yanıtındaki `coreAdapter` alanı (`"core"` veya `"mock"`) hangisinin aktif olduğunu gösterir.

`services/core/index.ts`, `analyzeReceiptWithCore` fonksiyonunu export ettiğinde sunucu yeniden başlatılınca otomatik olarak gerçek core'a geçer. Core'un npm bağımlılıkları `services/core` içinde kurulu olmalıdır. AI hiçbir belgeyi kesin onaylayamaz: core `approved` dönse bile kayıt `pre_approved` olarak saklanır (VUK Mük. Md. 227).

## Ekstre mutabakatı (`src/reconcile.ts`)

- `POST /api/statements/upload`: multipart (`companyId`, `file` CSV) veya JSON `{ companyId, useDemoStatement: true }`. Yeni ekstre, mükellefin önceki ekstresinin yerine geçer. Yanıt: `{ ok, message, imported, skipped: [{ line, reason }], summary, transactions }`.
- `GET /api/reconciliation?companyId=...`: Her çağrıda güncel fişlerle yeniden eşleştirir. Fiş yüklenince ve müşavir kararı verilince eşleştirme kendiliğinden de yenilenir; dashboard'daki `missingStatements` sayacı böylece güncel kalır.
- Demo ekstreler: `assets/demo-statements/<companyId>.csv`. Dosyalar `/assets/demo-statements/...` adresinden de indirilebilir.
- CSV: `date,description,amount,cardLast4,installmentInfo,paymentType`. Ayrıca şunlar da okunur:
  - Türkçe başlıklar (`Tarih;Açıklama;Tutar;Kart No;Taksit;Ödeme Tipi`)
  - `;` ayraç, ondalık virgül (`2.400,00`) ve `gg.aa.yyyy` tarih
  - UTF-8 BOM ve Windows-1254 kodlaması
  - Açıklamada yazan taksit bilgisi (`(1/3 TAKSIT)`)
- İade, alacak ve kart ödemesi satırları (ters işaretli tutarlar) ile hatalı satırlar `skipped` listesine düşer.
- Açıklamalardaki IBAN, kart numarası ve TCKN son 4 hane dışında maskelenir.
- Puanlama:
  - Tutar: birebir tutar +50, taksit eşleşmesi (`taksit × sayı ≈ fiş toplamı`) +45.
  - Tarih: aynı gün +30, ±1–3 gün +20. Taksitli harcamada n. taksit, fiş tarihinden (n−1) ay sonrasına göre değerlendirilir.
  - Satıcı adı eşleşmesi +20.
  - Sonuç: puan ≥ 80 ise `matched`, 50–79 ise `possible_match`, eşleşme yoksa `missing_receipt`.
- Ödeme tipine göre ayrım:
  - Nakit satır `cash_100` olur ve yalnızca nakit fişle eşleşir.
  - Şahsi kartla veya şirkete kayıtlı olmayan kartla yapılan harcama `personal_card_331` olur.
  - Hatalı (`invalid`) bir fişle eşleşen satır en fazla `possible_match` olur.
  - Reddedilen fişler ve mükerrer fişler eşleşme adayı olmaz.
  - Bir fiş tek bir satıra bağlanır; taksitli fişte her taksit satırı ayrı bağlanır.
- `request-via-whatsapp` endpointi ile `resolved_kkeg` / `resolved_lost` statüleri WhatsApp adımında bağlanacak. Bu kararları tutmak için `statement_transactions.resolution` sütunu şimdiden hazır.

## Sözleşmeye ek alanlar (geriye uyumlu)

- `GET /api/health` → `coreAdapter: "core" | "mock"`
- Fiş nesneleri → `accountantNote`, `decidedAt` (müşavir kararı)
- `POST /api/companies` → `{ company }` döner. Yeni kayıtta `201`, aynı VKN/id varsa güncelleme ile `200`; gönderilen plakalar ve kartlar mevcut listeye eklenir.
- `POST /api/receipts/bulk-approve` → `{ ok, approvedCount, approvedIds, skipped: [{ id, reason }] }`. Yalnızca o şirkete ait `pre_approved` fişler onaylanır.
- `PATCH /api/receipts/:id/decision` → güncel fişi döner. `overrideKkeg: true` belgenin tamamını 689 KKEG yapar, `false` ise motorun ilk analizine geri döner.
- `GET /api/receipts?status=` → `all` veya virgülle birden çok durum (`invalid,needs_review`).
- Mutabakat `summary` → `cash100`, `resolvedKkeg`, `resolvedLost` (bu üç sayıyla birlikte toplam `totalTransactions`'a eşit olur); `transactions[]` → `paymentType`.
