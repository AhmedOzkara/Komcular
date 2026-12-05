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
| `MUSE_MAX_CONCURRENCY` | `2` | Aynı anda en fazla kaç Muse Glimmer analizi çalışır. Fazlası sırayla (FIFO) bekler. Web yükleme ve WhatsApp aynı sırayı kullanır. Aynı görsel tekrar gelirse sıraya girmez ve Muse'a hiç gitmez. |
| `MUSE_QUEUE_TIMEOUT_MS` | `60000` | Sırada bekleme üst sınırı. Aşılırsa `503` döner: "Şu an çok fazla fiş işleniyor…" |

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

### Gerçek core ile çalışma

- Gerçek core `MUSE_GLIMMER_API_URL`, `MUSE_GLIMMER_API_KEY` ve `MUSE_GLIMMER_MODEL` değerlerini kök `.env`'den okur.
- Bu değerler `.env.example`'daki yer tutucular olarak kalırsa her fiş analizi `502` döner. Gerçek anahtar gelene kadar `.env`'ye `CORE_MODE=mock` ekleyin. Sunucu bu durumu açılışta `[api] UYARI: …` satırıyla bildirir.
- **İşletme defteri:** Core bu mükellefler için `journalEntries` alanını boş bırakır ve tutarları satır bazında `defterBeyanEntries` alanında döner. Adapter bunları mock ile aynı `DB.GIDER.*` / `DB.KDV.*` / `DB.KKEG` / `DB.ODEME` kayıtlarına çevirir. Tutarlar core'dan olduğu gibi alınır ve kayıt Borç = Alacak dengelidir; böylece işletme fişleri de aktarılabilir.
- **Entegrasyon testi (`test/core-integration.test.ts`):** Gerçek `services/core` kodunu, yerel sahte bir Muse Glimmer sunucusuyla uçtan uca çalıştırır; kota harcanmaz. `services/core` yoksa test atlanır. Test edilenler:
  - Analiz, kayıt ve aktarım zinciri
  - Mükerrer fiş (aynı görsel için Muse çağrılmaz)
  - 12.000 TL sınırı ve WhatsApp uyarısı
  - Kayıtsız plaka
  - Muse hataları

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
- Mükellef WhatsApp'ta "Şahsi Harcama / KKEG" veya "Fiş Kayıp" seçerse satır `resolved_kkeg` / `resolved_lost` olur (bkz. WhatsApp bölümü). Karar `statement_transactions.resolution` sütununda tutulur ve yeni ekstre yüklenene kadar korunur.

## WhatsApp (`src/whatsapp.ts`)

| Endpoint | Ne yapar |
| :--- | :--- |
| `GET /api/webhook/whatsapp` | Meta doğrulaması: `hub.verify_token` eşleşirse `hub.challenge` düz metin olarak döner, eşleşmezse `403` |
| `POST /api/webhook/whatsapp` | Gelen fotoğraf, buton ve metin mesajlarını işler (ayrıntılar aşağıda) |
| `GET /api/whatsapp/messages?companyId=` | Simülatör / mesaj günlüğü (eskiden yeniye) |
| `POST /api/whatsapp/simulate-button` | `{ companyId, transactionId, action }` → `{ ok, transaction, messages: [gelen, giden] }` |
| `POST /api/reconciliation/:txId/request-via-whatsapp` | Eksik belge için 3 butonlu mesaj → `{ ok, message }`. Yalnızca `missing_receipt` satırda çalışır, diğerlerinde `409` |

`POST /api/webhook/whatsapp` şöyle çalışır:
- Meta'ya hemen `200` döner. Fotoğraf Graph API'den indirilip analiz edilir ve `whatsappAutoReply` mükellefe gönderilir. Mesaj açıklaması (caption) mock'ta senaryo ipucu olarak kullanılır.
- Butonlar: `mark_kkeg` → `resolved_kkeg`, `mark_lost` → `resolved_lost`, `upload_receipt` → verilmiş kararı kaldırır ve fotoğraf ister.
- Meta'nın tekrar gönderdiği aynı mesaj (`wa_message_id`) ikinci kez işlenmez.

Hangi mesaj gerçekten gönderilir:
- **Token boşsa:** Hiçbir şey çökmez. Tüm mesajlar `whatsapp_messages` tablosuna `delivery: "simulated"` olarak yazılır.
- **Token doluysa:** Mesajlar Graph API ile gönderilir ve sonuç `sent` ya da `failed` (+`deliveryError`) olarak kaydedilir. Gönderim hatası endpoint'i bozmaz.
- **Simülatör akışları** (`source=whatsapp_simulator`, `simulate-button`) hiçbir zaman gerçek mesaj göndermez.
- **Web yüklemesinde** yalnızca Hatalı fiş için (12.000 TL sınırı, bulanık, mükerrer) mükellefe otomatik uyarı gider.
- **Mükellef eşleştirme:** Gelen mesaj, gönderen numara şirketin `whatsappPhone` alanıyla eşleştirilerek mükellefe bağlanır. Eşleşmeyen numaralar `WHATSAPP_DEFAULT_COMPANY_ID`'ye bağlanır; o da yoksa kibarca reddedilir. Loglarda numaralar maskelenir.

| Değişken | Açıklama |
| :--- | :--- |
| `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` | İkisi de doluysa gerçek gönderim açılır (`/api/health` → `whatsappConfigured: true`) |
| `WHATSAPP_VERIFY_TOKEN` | Meta webhook doğrulama token'ı |
| `WHATSAPP_APP_SECRET` | Webhook'ta `X-Hub-Signature-256` imzası doğrulanır. WhatsApp bağlıyken **zorunlu**: boşsa webhook POST'ları 401 alır |
| `WHATSAPP_TEST_RECIPIENT` | Doluysa giden tüm mesajlar bu numaraya gider (Meta test modu yalnızca doğrulanmış numaralara izin verir) |
| `WHATSAPP_DEFAULT_COMPANY_ID` | Kayıtsız numaradan gelen mesajların bağlanacağı mükellef (demo telefonu için) |
| `WHATSAPP_GRAPH_VERSION` | Varsayılan `v23.0` |
| `WHATSAPP_GRAPH_BASE_URL` | Varsayılan `https://graph.facebook.com` (testler sahte sunucuya yönlendirir) |

Canlı demo için yapılacaklar:
1. Sunucuyu herkese açık bir adrese açın (ör. bir tünel servisi).
2. Meta Developer Portal'da Callback URL'yi `https://<adres>/api/webhook/whatsapp` yapın ve `messages` alanına abone olun.
3. Demo telefonunun numarasını bir mükellefin `whatsappPhone` alanına yazın (`POST /api/companies` ile VKN üzerinden güncellenebilir) ya da `WHATSAPP_DEFAULT_COMPANY_ID` tanımlayın.

Not: WhatsApp, işletmenin serbest metin ve buton mesajı gönderebilmesi için kullanıcının son 24 saat içinde mesaj atmış olmasını ister. Demo telefonundan önce bir mesaj gönderin.

## Muhasebe programı aktarımı (`src/export.ts`)

`GET /api/export?companyId=...&format=luca_csv|logo_xml|mikro_csv|zirve_csv[&includePreApproved=true][&skipUnbalanced=true]`

- Varsayılan olarak yalnızca `approved` fişler aktarılır. `includePreApproved=true` (veya `1`) verilirse `pre_approved` fişler de eklenir.
- Her fiş ayrı bir **mahsup fişi** olur. Fişler belge tarihine göre sıralanır; açıklamada satıcı, belge türü/no ve sistem fiş kimliği (`rcp_...`) yer alır.
- Dosya üretilmeden önce her fiş kuruş bazında denetlenir:
  - Borç = Alacak olmalı.
  - Her satır yalnızca Borç ya da yalnızca Alacak taşımalı.
  - Hesap kodları şirketin defter türüne uymalı: bilançoda TDHP kodları, işletmede `DB.*` kodları.
  - Tek bir fiş denetimden geçemezse **dosya hiç üretilmez**; `422` hatasının mesajı sorunlu fişleri listeler, `code` alanı `EXPORT_UNBALANCED` olur. Böylece müşavirin onayladığı bir fiş habersizce defterden düşmez.
  - Müşavir bilerek isterse `skipUnbalanced=true` ile sorunlu fişler atlanır ve dosya kalan fişlerle üretilir. Atlanan fişler `X-Export-Skipped-Count` ve `X-Export-Skipped-Ids` (virgülle ayrılmış fiş kimlikleri) başlıklarında bildirilir. Geçerli fiş hiç kalmıyorsa yine `422` döner.
- Aktarılacak fiş yoksa `422` döner.
- Yanıt `Content-Disposition: attachment; filename="luca_cmp_teknoyildiz_2026-12-04.csv"` ve `Cache-Control: no-store` başlıklarıyla gelir. `Content-Disposition` CORS'ta açık; `fetch` ile indirince dosya adı okunabilir.

| Format | Dosya | Sütunlar / yapı |
| :--- | :--- | :--- |
| `luca_csv` | UTF-8 BOM, `;`, ondalık virgül, `gg.aa.yyyy`, CRLF | Fiş No · Fiş Tarihi · Fiş Açıklama · Hesap Kodu · Evrak No · Evrak Tarihi · Detay Açıklama · Borç · Alacak · Belge Türü |
| `mikro_csv` | aynı | Fiş Tarihi · Fiş No · Fiş Tipi (Mahsup) · Satır No · Hesap Kodu · Hesap Adı · Açıklama · Borç · Alacak · Belge No · Belge Tarihi |
| `zirve_csv` | aynı | Tarih · Fiş No · Fiş Türü (Mahsup) · Hesap Kodu · Hesap Adı · Açıklama · Borç · Alacak · Evrak No · Evrak Tarihi · Belge Türü |
| `logo_xml` | UTF-8 XML | `<GL_VOUCHERS>` → `<GL_VOUCHER DBOP="INS">`, `TYPE 4` (mahsup), `NUMBER ~` (numarayı Logo verir), `TOTAL_DEBIT`/`TOTAL_CREDIT`, `TRANSACTIONS` (`GLACCODE`, `SIGN` 0 borç / 1 alacak, `DEBIT`/`CREDIT`, `DESCRIPTION`, `DOC_NUMBER`) |

**İşletme defteri:** CSV formatları Defter-Beyan gider özetini (`DB.GIDER.*`, `DB.KDV.*`, `DB.KKEG`, `DB.ODEME`) aktarır. Logo GL_VOUCHERS yevmiye fişi olduğu için işletme mükellefinde `logo_xml` `422` döner.

**Güvenlik:** Satıcı adı OCR'dan geldiği için `=`, `+`, `-`, `@` ile başlayan hücrelerin başına `'` eklenir; böylece Excel'de formül olarak çalışmaz (CSV injection). Satır sonları tek boşluğa indirilir. XML'de özel karakterler kaçışlanır, XML 1.0'da geçersiz karakterler atılır.

Sütun adları programların Excel/CSV fiş aktarım şablonlarına göre seçildi. Programların aktarım ekranında sütun eşleştirmesi yapılabilir; demo öncesinde her program için bir deneme aktarımı yapılması önerilir.

## Sözleşmeye ek alanlar (geriye uyumlu)

- `GET /api/health` → `coreAdapter: "core" | "mock"`
- Fiş nesneleri → `accountantNote`, `decidedAt` (müşavir kararı)
- `POST /api/companies` → `{ company }` döner. Yeni kayıtta `201`, aynı VKN/id varsa güncelleme ile `200`; gönderilen plakalar ve kartlar mevcut listeye eklenir.
- `POST /api/receipts/bulk-approve` → `{ ok, approvedCount, approvedIds, skipped: [{ id, reason }] }`. Yalnızca o şirkete ait `pre_approved` fişler onaylanır.
- `POST /api/receipts/:id/undo-decision` (#23) → müşavir kararını geri alır.
  - İlk karardan önce fişin durumu ve verisi `receipts.pre_decision` sütununa yazılır (toplu onayda da). Geri alma bunu kullanır ve sonra siler.
  - Bu özellikten önce verilmiş kararlar (ör. seed) motorun ilk analizine (`original_data`) döner.
  - Karar yoksa `409`, fiş yoksa `404` döner.
  - Ret geri alınınca ekstre eşleşmesi de yenilenir.
- `PATCH /api/receipts/:id/decision` → güncel fişi döner. `overrideKkeg: true` belgenin tamamını 689 KKEG yapar, `false` ise motorun ilk analizine geri döner.
- `GET /api/receipts?status=` → `all` veya virgülle birden çok durum (`invalid,needs_review`).
- `GET /api/export`: hata durumunda `{ error, message }` JSON döner (400 / 404 / 422); başarıda dosya indirilir.
- WhatsApp mesajları → `imageUrl`, `receiptId`, `transactionId`, `delivery` (`simulated` | `sent` | `failed` | `received`), `deliveryError`
- Mutabakat `summary` → `cash100`, `resolvedKkeg`, `resolvedLost` (bu üç sayıyla birlikte toplam `totalTransactions`'a eşit olur); `transactions[]` → `paymentType`.
