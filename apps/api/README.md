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

## Sözleşmeye ek alanlar (geriye uyumlu)

- `GET /api/health` → `coreAdapter: "core" | "mock"`
- Fiş nesneleri → `accountantNote`, `decidedAt` (müşavir kararı)
- `POST /api/companies` → `{ company }` döner. Yeni kayıtta `201`, aynı VKN/id varsa güncelleme ile `200`; gönderilen plakalar ve kartlar mevcut listeye eklenir.
- `POST /api/receipts/bulk-approve` → `{ ok, approvedCount, approvedIds, skipped: [{ id, reason }] }`. Yalnızca o şirkete ait `pre_approved` fişler onaylanır.
- `PATCH /api/receipts/:id/decision` → güncel fişi döner. `overrideKkeg: true` belgenin tamamını 689 KKEG yapar, `false` ise motorun ilk analizine geri döner.
- `GET /api/receipts?status=` → `all` veya virgülle birden çok durum (`invalid,needs_review`).
