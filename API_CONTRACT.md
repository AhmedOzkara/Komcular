# API & Veri Sözleşmesi (Single Source of Truth)

> **KURAL:** Bu dosyadaki URL, HTTP metodu veya JSON alan adları 3 kişinin ortak onayı olmadan değiştirilemez.
> **2026-12-05:** “(ek …)” ile işaretli tüm eklemeler 3 kişinin onayıyla sözleşmenin parçası oldu (#15, #33 ve sonraki ekler).
> Frontend (`apps/web`) ilk aşamada buradaki birebir JSON yapılarıyla `NEXT_PUBLIC_USE_MOCK=true` modunda çalışır.

Base URL (Local): `http://localhost:4000`

---

## 0. Ortak Enum ve Sabitler

- **Defter Türü (`ledgerType`):** `"bilanco" | "isletme"`
- **Araç Türü (`vehicleType`):** `"binek" | "ticari"`
- **Belge Türü (`documentType`):** `"okc_fisi" | "e_arsiv" | "fatura" | "unknown"`
- **Ödeme Şekli (`paymentMethod`):** `"cash" | "company_card" | "personal_card" | "bank_transfer" | "unknown"`
- **Fiş Durumu (`status`):**
  - `"pre_approved"` → Ön Onaylı (VUK Mük. Md. 227: düşük riskli, müşavir onayı bekler)
  - `"needs_review"` → İnceleme Bekliyor (KKEG şüphesi, kayıtsız plaka, NACE uyumsuzluğu, matematik uyuşmazlığı)
  - `"invalid"` → Hatalı (bulanık, 12.000 TL üstü ÖKC fişi, mükerrer belge)
  - `"approved"` → Mali Müşavir Onayladı (Aktarıma hazır)
  - `"rejected"` → Mali Müşavir Reddetti
- **Mutabakat Durumu (`reconciliationStatus`):**
  - `"matched"` → Otomatik Mutabık
  - `"possible_match"` → Olası Eşleşme (Müşavir Onayı)
  - `"missing_receipt"` → Eksik Belge (Ekstrede var, fiş yok)
  - `"personal_card_331"` → Şahsi Kart / 331 Ortaklara Borçlar
  - `"cash_100"` → Nakit Ödeme (Ekstre aranmaz)
  - `"resolved_kkeg"` → Mükellef WhatsApp'tan "Şahsi Harcama / KKEG" seçti
  - `"resolved_lost"` → Mükellef WhatsApp'tan "Fiş Kayıp" seçti
  - `"no_receipt_needed"` → Banka faizi/masrafı (faiz, BSMV, KKDF, kart ücreti…), nakit avans, iade satırı veya iade edilmiş (fişsiz) harcama; fiş aranmaz, mükellefe sorulmaz *(ek — #15, ekip onaylı)*

---

## 1. Sağlık Kontrolü ve Demo Sıfırlama

### `GET /api/health`
```json
{
  "status": "ok",
  "model": "muse-glimmer",
  "whatsappConfigured": false
}
```

### `POST /api/demo/reset`
Jüri demosundan önce veritabanını 3 hazır şirket ve temiz örnek kayıtlarla sıfırlar.
```json
{ "ok": true, "message": "Demo veritabanı sıfırlandı." }
```
*(ek — ekip onaylı)* Eleman (`staff`) çağırırsa `403`. Kurulumda şifreyle kayıtlı bir büro varsa `409` (gerçek mükellefler ve hesap silinmesin diye sıfırlama kapalıdır; arayüz düğmeyi yalnız demo profilinde gösterir).

---

## 2. Mükellefler (Şirketler) ve Dashboard Özeti

### `GET /api/companies`
```json
{
  "companies": [
    {
      "id": "cmp_teknoyildiz",
      "name": "TeknoYıldız Yazılım Ltd. Şti.",
      "vkn": "8360123456",
      "naceCode": "62.01",
      "naceDescription": "Bilgisayar Programlama",
      "ledgerType": "bilanco",
      "whatsappPhone": "+905551112233",
      "companyCardLast4": ["4821"],
      "vehicles": [
        { "plate": "34 TKN 01", "vehicleType": "binek" }
      ],
      "kdvClosingPercent": 78,
      "counts": {
        "preApproved": 6,
        "needsReview": 2,
        "invalid": 1,
        "approved": 5,
        "missingStatements": 2
      }
    }
  ]
}
```

### `POST /api/companies` (Yeni mükellef veya plaka/NACE ekleme)
Request: `name`, `vkn`, `naceCode`, `naceDescription`, `ledgerType`, `whatsappPhone`, `companyCardLast4[]`, `vehicles[]`

**Birden çok WhatsApp numarası** *(ek — ekip onaylı; eski istemciler kırılmaz)*: mükellef nesnesinde
`whatsappPhones: Array<{ phone: string; label: string | null }>` döner (ör. `[{ "phone": "+905551112233", "label": "Kurucu ortak" }, { "phone": "+905551119988", "label": "Şoför" }]`). İlk numara ana numaradır ve `whatsappPhone` ile aynıdır. Bu numaraların herhangi birinden gelen belge mükellefe işlenir; yanıt mesajı gönderen numaraya, eksik belge talebi ana numaraya gider. İstekte `whatsappPhones` verilirse liste tümüyle değişir (en fazla 10 numara; öğe metin ya da `{ phone, label }` olabilir); yalnız `whatsappPhone` verilirse ana numara değişir, diğerleri korunur.

Paketin mükellef sınırı doluysa yeni mükellef `409` döner *(ek — ekip onaylı)*.

### `POST /api/companies/import` *(ek — ekip onaylı)*
Mükellef listesini Excel (.xlsx/.xls) ya da CSV'den içe alır. **multipart/form-data:** `file`, `dryRun` (`"true"` varsayılan: yalnız önizler, hiçbir şey yazmaz; `"false"`: kaydeder).
Başlık satırı ilk 10 satırda aranır; gerekli sütunlar **Unvan** ve **VKN**, yeni mükellef için **NACE** ve **Defter türü**. İsteğe bağlı: Faaliyet, WhatsApp (birden çok numara `;` ile), Kart (son 4 hane). Kayıtlı VKN güncellenir (numaraları korunur, yenileri eklenir). Satır hataları içe almayı durdurmaz. Eleman rolü `403`; başlık bulunamazsa `400`; dosya okunamazsa `415`.
```ts
{
  dryRun: boolean; created: number; updated: number; skipped: number;
  rows: Array<{ row: number; name: string; vkn: string; action: "create" | "update" | "skip"; reason: string | null; companyId: string | null }>;
  columns: Record<string, string>;   // tanınan alan → dosyadaki başlık
}
```

### `GET /api/companies/:id/setup-suggestions` *(ek — ekip onaylı)*
Kurulum önerileri: ekstrede görülen ama şirket kartı olarak tanımlı olmayan kartlar ve fişlerde görülen kayıtsız plakalar. Müşavir `POST /api/companies` ile tek tıkla ekler.
```ts
{
  cards: Array<{ last4: string; transactions: number; total: number }>;
  plates: Array<{ plate: string; receipts: number; lastMerchant: string | null }>;
}
```

### `GET /api/companies/:id/summary` *(ek — ekip onaylı)*
Mükellefin tek bakışta durumu. Tüm rakamlar kodla hesaplanır (yapay zekâ çağrılmaz).
```ts
{ summary: {
  companyId: string; companyName: string; ledgerType: "bilanco" | "isletme";
  kdvPeriod: string;          // "2026-12" — içinde bulunulan ay (Türkiye saati)
  kdvPeriodLabel: string;     // "Aralık 2026"
  kdvDueDate: string;         // "2027-01-28" — dönemi izleyen ayın 28'i
  daysToKdvDue: number; kdvClosingPercent: number;
  state: "ok" | "attention" | "urgent";   // urgent: hatalı belge var ya da son güne ≤7 gün ve açık iş var
  headline: string;           // "5 belge kararınızı bekliyor, 1 belge hatalı, 2 harcamanın belgesi eksik."
  highlights: string[];       // basit görünüm cümleleri
  documents: { total; preApproved; needsReview; invalid; approved; rejected; fromWhatsapp; fromWeb; readByQr; readByAi; readByXml: number; lastReceivedAt: string | null };
  amounts: { grandTotal; deductibleExpense; deductibleVat; kkegTotal: number };   // reddedilen ve hatalı hariç
  statement: { fileName: string | null; uploadedAt: string; totalTransactions; matched; possibleMatch; missingReceipt; coveragePercent: number } | null;
  whatsapp: { phoneCount: number; lastInboundAt: string | null; lastOutboundAt: string | null };
  topIssues: Array<{ code: string; message: string; count: number }>;   // açık belgelerdeki en sık uyarılar (en çok 5)
  reminders: ReminderSuggestion[];      // bkz. §5.1 GET /api/reminders
  aiSummary: { summary: string; nextSteps: string[]; source: "muse" | "template"; note: string | null; createdAt: string; stale: boolean } | null;
} }
```

### `POST /api/companies/:id/summary/ai` *(ek — ekip onaylı)*
**Yalnızca müşavir butona basınca çağrılır.** Yukarıdaki rakamlar (VKN, telefon, dosya adı olmadan) Muse Glimmer'a yalnız metin olarak gider; model en fazla 3 cümlelik özet ve en fazla 3 öneri yazar. Yanıttaki her rakam verilen rakamlarla karşılaştırılır; verilmeyen bir rakam varsa özet kullanılmaz. Rakamlar değişmediyse kayıtlı Muse özeti döner (kota harcanmaz). Yapay zekâ kapalıysa (mock), hata verirse veya denetimden geçmezse aynı rakamlardan kurallarla yazılmış özet döner (`source: "template"`, `note` nedeni yazar).
Yanıt: `{ aiSummary: { ... yukarıdaki gibi ... }, cached: boolean }`

---

## 3. Fiş / Fatura Analizi ve Yönetimi

### `POST /api/receipts/analyze`
**Content-Type:** `multipart/form-data`
- `companyId` (string, zorunlu)
- `file` (zorunlu): jpg/png/webp fotoğraf, iPhone HEIC/HEIF fotoğrafı, PDF (e-Arşiv fatura) veya e-Fatura / e-Arşiv XML'i (UBL-TR) ya da bu XML'leri içeren ZIP paketi *(XML/ZIP: ek — ekip onaylı)*. En fazla 20 MB. Tür, uzantıdan değil içerikten belirlenir; desteklenmeyen veya açılamayan dosya `415` döner.
- `source` (`"web_upload" | "whatsapp" | "whatsapp_simulator"`, opsiyonel)

**Response (`200 OK`):**
```json
{
  "id": "rcp_1001",
  "companyId": "cmp_teknoyildiz",
  "source": "whatsapp",
  "imageUrl": "/uploads/rcp_1001_<32 hex>.jpg",
  "imageHash": "sha256_ornek_hash",
  "status": "pre_approved",
  "documentType": "okc_fisi",
  "merchantName": "OPET PETROLCULUK A.S.",
  "merchantVkn": "6440012345",
  "receiptNo": "0042",
  "receiptDate": "2026-12-03",
  "plateDetected": "34 TKN 01",
  "paymentMethod": "company_card",
  "cardLast4": "4821",
  "readabilityScore": 94,
  "currency": "TRY",
  "subtotal": 2000.00,
  "vatTotal": 400.00,
  "grandTotal": 2400.00,
  "deductibleExpense": 1400.00,
  "deductibleVat": 280.00,
  "kkegTotal": 720.00,
  "lineItems": [
    {
      "description": "MOTORIN ULTRAMAX",
      "quantity": 1,
      "netAmount": 2000.00,
      "vatRate": 20,
      "vatAmount": 400.00,
      "grossAmount": 2400.00,
      "category": "fuel",
      "isKkeg": false,
      "kkegRatio": 0.30,
      "reason": "Kayıtlı binek araç (34 TKN 01): %70 gider/KDV, %30 KKEG (KDVK Md. 30/d)."
    }
  ],
  "flags": [
    {
      "code": "VEHICLE_70_30_SPLIT",
      "severity": "info",
      "message": "Kayıtlı binek araç plakası (34 TKN 01) eşleşti. Matrah ve KDV %70-%30 bölündü."
    }
  ],
  "aiExplanation": "Akaryakıt gideri şirket faaliyetine uygun ve kayıtlı binek araç plakasıyla eşleşti. VUK Mük. Md. 227 gereği ön onaylı havuza alındı.",
  "journalEntries": [
    { "accountCode": "770.01", "accountName": "Genel Yönetim Giderleri - Akaryakıt", "debit": 1400.00, "credit": 0 },
    { "accountCode": "191.20", "accountName": "İndirilecek KDV (%20)", "debit": 280.00, "credit": 0 },
    { "accountCode": "689.01", "accountName": "KKEG (Binek Araç %30 Matrah + KDV)", "debit": 720.00, "credit": 0 },
    { "accountCode": "309.01", "accountName": "Ticari Kredi Kartları (****4821)", "debit": 0, "credit": 2400.00 }
  ],
  "whatsappAutoReply": "✅ Fişiniz (OPET - 2.400,00 TL) okundu. Kayıtlı binek aracınız için %70 gider / %30 KKEG ayrılarak mali müşavirinizin ön onay havuzuna iletildi.",
  "createdAt": "2026-12-04T20:15:00Z"
}
```

**İsteğe bağlı ek alanlar** (#15 ile ekip onaylı; eski istemciler kırılmaz):
```ts
// Fişin nasıl okunduğu. "qr": e-Arşiv karekodundan, yapay zekâ kullanılmadan (#10).
// "qr+ai": aynı fotoğrafta başka fişler de olduğu için yapay zekâ da çalıştı; tutar, KDV, VKN, numara ve tarih
// karekoddan, ödeme şekli ve satıcı adı fotoğraftan alındı.
// "xml": e-Fatura / e-Arşiv XML dosyasından, yapay zekâ kullanılmadan (ek — ekip onaylı).
extractionMethod?: "qr" | "ai" | "qr+ai" | "xml";
// Yapay zekâ kullanım bilgisi (#16). Karekoddan okunduysa null.
aiUsage?: { promptTokens: number; completionTokens: number; latencyMs: number } | null;
```
Bu alanları `services/core` üretir. `apps/api` bunları olduğu gibi saklar ve `GET /api/receipts` yanıtında da döner.

**Bir yüklemede birden çok fiş** (isteğe bağlı ek alan, ekip onaylı; eski istemciler kırılmaz):
```ts
// Yalnız POST /api/receipts/analyze yanıtında. Bir fotoğrafta yan yana çekilmiş birden çok fiş veya çok sayfalı
// PDF'te birden çok fatura varsa: yanıtın kendisi ilk fiştir, diğerleri burada döner. Tek fişte alan hiç gelmez.
// Her fiş ayrı kayıttır (ayrı id) ve GET /api/receipts listesinde ayrı görünür; hepsi aynı önizleme görselini paylaşır.
additionalReceipts?: ReceiptAnalysisResult[];
```
PDF ve HEIC yüklemelerinde `imageUrl` görsele çevrilmiş önizlemeyi (PDF'in ilk sayfası, HEIC'in JPEG'i) gösterir.

**e-Fatura / e-Arşiv XML** *(ek — ekip onaylı)*: satırlar, KDV oranları, satıcı/alıcı VKN, fatura no ve ödeme şekli (`PaymentMeansCode`: 10 nakit, 30/31/42 havale) doğrudan XML'den okunur; yapay zekâ çağrılmaz (`extractionMethod: "xml"`, `aiUsage: null`). Vergi motoru karekodlu faturadaki gibi çalışır (alıcı VKN'si mükellef değilse veya fatura tipi `SATIS` değilse inceleme). ZIP'teki her fatura ayrı kayıttır (`additionalReceipts`); okunamayan dosyalar ilk kaydın `EINVOICE_FILES_SKIPPED` uyarısında listelenir. Mükellefin kendi kestiği satış faturası `OWN_SALES_INVOICE` uyarısı alır. Dövizli fatura ve DTD/ENTITY içeren XML `415` döner. `imageUrl` faturadan üretilen SVG önizlemedir.

### `GET /api/receipts?companyId=cmp_teknoyildiz&status=all`
Dönen yapı: `{ "receipts": [ ...ReceiptAnalysisResult ] }`

### `PATCH /api/receipts/:id/decision`
Mali müşavirin tek tık onayı / KKEG kararı / reddi. *(ek — ekip onaylı)* Karar, toplu onay ve geri alma yalnız `owner` ve `smmm` rolündedir; `staff` (eleman) `403` alır. Karar veren kullanıcının adı fişte `decidedBy: string | null` olarak döner (geri alınca `null`).
```json
{
  "decision": "approved",
  "overrideKkeg": false,
  "accountantNote": "Müşavir tarafından kontrol edilip onaylandı."
}
```

### `POST /api/receipts/bulk-approve`
Seçili ön onaylı fişleri tek tıkla onaylar:
```json
{ "companyId": "cmp_teknoyildiz", "receiptIds": ["rcp_1001", "rcp_1002"] }
```

### `POST /api/receipts/:id/undo-decision`
Müşavirin son kararını (onay / KKEG / ret) geri alır; fiş karardan önceki durumuna döner. İstek gövdesi yoktur.
- `status` karardan önceki duruma döner (`pre_approved` / `needs_review` / `invalid`).
- `accountantNote` ve `decidedAt` alanları `null` olur.
- `overrideKkeg: true` yevmiyeyi değiştirdiyse önceki yevmiye geri gelir.
- Art arda verilen kararlarda (ör. onay, sonra ret) fiş, ilk karardan önceki haline döner.

Yanıt: güncel `ReceiptAnalysisResult`. Karar verilmemiş fişte `409` (`"Bu fişte geri alınacak bir karar yok."`), olmayan fişte `404`.

### `PATCH /api/receipts/:id/fields` *(ek — #33, ekip onaylı)*
Yapay zekânın yanlış okuduğu alanları müşavir (veya eleman) düzeltir. **Muse Glimmer yeniden çağrılmaz**; vergi motoru düzeltilmiş veriyle deterministik olarak yeniden çalışır (KDV, 12.000 TL sınırı, binek %70/%30, KKEG, mükerrer kontrolü, yevmiye) ve durum kurallara göre yeniden hesaplanır. Yalnız değişen alanlar gönderilir; hepsi isteğe bağlıdır.
```ts
{
  documentType?: DocumentType;
  merchantName?: string;
  merchantVkn?: string;          // 10 haneli VKN ya da 11 haneli TCKN
  receiptNo?: string;
  receiptDate?: string;          // YYYY-MM-DD
  plateDetected?: string | null;
  paymentMethod?: PaymentMethod; // kart girilirse şirket kartı / şahsi kart ayrımı mükellefin kart listesinden yapılır
  cardLast4?: string | null;
  lineItems?: Array<{
    description: string; quantity?: number | null;
    grossAmount?: number;        // KDV dahil; verilmezse netAmount + KDV
    netAmount?: number;
    vatRate: 0 | 1 | 8 | 10 | 18 | 20;
    category: LineCategory;
  }>;                            // satırlar düzeltilirse toplamlar satırlardan kodla hesaplanır
  accountantNote?: string;       // neden düzeltildi (en çok 500 karakter)
}
```
- `?preview=true`: kaydetmeden yeni sonucu döner (arayüz kaydetmeden önce vergi ayrımını gösterir).
- Yanıt: güncel `ReceiptAnalysisResult`. `flags` içine `{ code: "MANUAL_CORRECTION", severity: "info", message: "Müşavir düzeltti: tarih, plaka." }` eklenir. Kimlik, görsel, kaynak, `extractionMethod` ve `aiUsage` korunur.
- Denetim izi: `corrections?: Array<{ field; from; to; at: string; by: string | null; note: string | null }>` (yapay zekânın okuduğu → müşavirin girdiği).
- Karekoddan veya e-Fatura XML'inden okunan belgede tutarlar, VKN, numara, tarih ve belge türü düzeltilemez (`400`); plaka, ödeme şekli ve satıcı adı düzeltilebilir.
- Karar verilmiş fiş düzeltilemez: `409` (önce `undo-decision`). Fiş yoksa `404`; değişen alan yoksa ya da geçersiz alan/değer varsa `400`.
- Düzeltilmiş sonuç, onay ve KKEG kararının temeli olur; ekstre mutabakatı yeniden çalışır.

---

## 4. Banka & Kredi Kartı Ekstre Mutabakatı

### `POST /api/statements/upload`
**Content-Type:** `multipart/form-data` (`companyId`, `file` CSV) VEYA JSON (`{ "companyId": "...", "useDemoStatement": true }`)

**Beklenen CSV Sütunları:**
`date,description,amount,cardLast4,installmentInfo,paymentType`
Örnek satır: `2026-12-05,OPET ISTANBUL 142,2400.00,4821,,company_card`
Taksitli örnek: `2026-12-04,TEKNOSA A.S. (1/3 TAKSIT),3000.00,4821,1/3,company_card`

**Bankadan indirilen ekstreler** *(ek — #15, ekip onaylı; yukarıdaki CSV biçimi aynen çalışır)*:
- `file` banka CSV'si olabilir: başlık satırı dosyanın herhangi bir yerinde (üstte kart/hesap bilgisi, altta banka adı), `;` veya `,` ayraçlı, Türkçe sütun adları (`Tarih`, `Açıklama`/`İşlemler`, `Tutar`…), `5 Aralık 2026` veya `05.12.2026` tarihleri, `1.234,56` tutarları.
- `file` **dijital PDF hesap özeti** olabilir (internet şubesinden indirilen). Metin yapay zekâ olmadan okunur; satırların toplamı ekstredeki `TOPLAM` ile karşılaştırılır. Taranmış (fotoğraf) PDF → `400`.
- `file` **Excel** olabilir: `.xlsx`/`.xlsm`, eski `.xls` (Excel 97-2003) ve bankaların `.xls` adıyla verdiği HTML tablo / Excel 2003 XML. Dosya türü içeriğe göre bulunur. Ekstre başlığı bulunan ilk sayfa okunur (kapak sayfası atlanır); tarih hücreleri ve ayrı `Borç` / `Alacak` sütunları desteklenir. Şifreli veya bozuk Excel → `415`. Dosya sınırı 10 MB.
- Ödemeler (`+` işaretli veya `ÖDEME`) atlanır; faiz/BSMV/kart ücreti `bank_fee`, nakit avans/karttan havale `cash_advance`, iade/iptal `refund` olarak işaretlenir ve `no_receipt_needed` olur. İadesi aynı ekstrede olan fişsiz harcama da `no_receipt_needed` olur; fişi eşleşmişse açıklamada uyarı verilir.
- Yanıtın ek alanları: `statementId`, `previousStatement` (arşive geçen önceki ekstre veya `null`) ve `statement`:
```json
{ "id": "stm_3f9c1a2b4d5e", "format": "pdf", "bank": "Yapı Kredi", "cards": ["4821"], "periodEnd": "2026-12-02",
  "totalCheck": "verified", "totalMessage": "Okunan satırlar ekstredeki toplamla kuruşu kuruşuna tuttu.",
  "fileName": "hesap-ozeti.pdf", "rowCount": 9, "uploadedAt": "2026-12-05T10:00:00Z", "archivedAt": null, "expiresAt": null }
```
`format`: `"csv"` | `"pdf"` | `"excel"`. `totalCheck`: `"verified"` | `"mismatch"` (eksik satır olabilir, uyarı) | `"unavailable"` (CSV/Excel'de toplam yok).

**Önceki ekstre 48 saat saklanır** *(ek — #15, ekip onaylı)*: yeni ekstre geçerli ekstre olur, öncekinin `archivedAt`/`expiresAt` (48 saat sonra) alanları dolar ve süre dolunca satırlarıyla silinir. Mükellefin WhatsApp kararları (KKEG / fiş kayıp) aynı tarih, tutar, açıklama ve karttaki satıra taşınır; arşivdeki satırın eski WhatsApp butonu geçerli ekstredeki aynı harcamaya uygulanır, yoksa `409`.

### `GET /api/statements?companyId=cmp_teknoyildiz` *(ek — #15, ekip onaylı)*
```json
{ "retentionHours": 48, "statement": { "id": "stm_…", "archivedAt": null, "…": "…" },
  "archivedStatements": [{ "id": "stm_…", "archivedAt": "2026-12-05T10:00:00Z", "expiresAt": "2026-12-07T10:00:00Z", "…": "…" }] }
```

### `POST /api/statements/:statementId/restore` *(ek — #15, ekip onaylı)*
Body: `{ "companyId": "cmp_teknoyildiz" }`. Arşivdeki ekstre yeniden geçerli olur, şu anki ekstre 48 saatliğine arşive geçer. Yanıt: `GET /api/reconciliation` ile aynı + `ok`, `message`. Süresi dolmuş / başka mükellefin ekstresi → `404`; zaten geçerli → `409`.

### `GET /api/reconciliation?companyId=cmp_teknoyildiz`
```json
{
  "summary": {
    "totalTransactions": 8,
    "matched": 4,
    "possibleMatch": 1,
    "missingReceipt": 2,
    "personalCard331": 1
  },
  "transactions": [
    {
      "id": "tx_501",
      "date": "2026-12-05",
      "description": "OPET ISTANBUL 142",
      "amount": 2400.00,
      "cardLast4": "4821",
      "installmentInfo": null,
      "reconciliationStatus": "matched",
      "matchScore": 95,
      "matchedReceiptId": "rcp_1001",
      "matchReason": "Tutar birebir (2.400 TL), tarih +2 gün provizyon kayması, satıcı eşleşti."
    },
    {
      "id": "tx_502",
      "date": "2026-12-04",
      "description": "ZARA ISTANBUL",
      "amount": 4850.00,
      "cardLast4": "4821",
      "installmentInfo": null,
      "reconciliationStatus": "missing_receipt",
      "matchScore": 0,
      "matchedReceiptId": null,
      "matchReason": "Ekstrede harcama var ancak eşleşen fiş/fatura bulunamadı."
    }
  ]
}
```

**İşlem nesnesinin ek alanları** *(#15, ekip onaylı; eski istemciler kırılmaz)*:
- `transactionKind`: `"purchase"` (fiş gereken harcama) | `"bank_fee"` | `"cash_advance"` | `"refund"`
- `installmentTotal`: taksitli işlemin toplam tutarı (ekstrede `3.750,00 TL'lik işlemin 3 / 3 taksidi` gibi yazıyorsa), yoksa `null`. Eşleştirmede fiş toplamıyla karşılaştırılır.
- `summary.noReceiptNeeded`: `no_receipt_needed` satır sayısı.

**Sonucun ek alanları** *(#15, ekip onaylı)*: `statement` (geçerli ekstre, yukarıdaki biçim), `archivedStatements` (48 saat içinde geri alınabilenler) ve `receiptsWithoutTransaction`: şirket kartıyla ödenmiş, ekstre dönemindeki tarihte olduğu hâlde hiçbir satıra bağlanmamış fişler (`receiptId`, `merchantName`, `receiptDate`, `grandTotal`, `cardLast4`, `reason`).

**Eşleştirme kuralları** (deterministik): tutar birebir +50 (taksitte işlem toplamı +50, taksit × sayı +45), aynı gün +30 / ±3 gün +20, satıcı adı +20, fişteki kart ekstredekiyle aynı +10 (yalnız tutar tutarsa) / farklı −30; ≥80 `matched`, 50–79 `possible_match`. Bir fiş tek satıra bağlanır; atama toplam puanı en yüksek olacak biçimde seçilir.

### `POST /api/reconciliation/:txId/request-via-whatsapp`
Eksik belge için mükellefe WhatsApp'tan 3 hızlı yanıt butonlu mesaj gönderir:
- Butonlar: `["Fatura Yükle", "Şahsi Harcama / KKEG", "Fiş Kayıp"]`
- Yanıt *(ek — ekip onaylı)*: `{ "ok": true, "message": WhatsappMessage }`. Mesajın `delivery` alanı `"sent"` (Meta'ya iletildi), `"simulated"` (WhatsApp bağlı değil) ya da `"failed"` (`deliveryError` ile) olur; arayüz `failed` durumunda "mesaj mükellefe ulaşmadı" uyarısı gösterir.

---

## 5. WhatsApp Business Webhook & Dahili Simülatör

### `GET /api/webhook/whatsapp` & `POST /api/webhook/whatsapp`
*(ek — ekip onaylı)* Kurulum: [docs/whatsapp-kurulum.md](docs/whatsapp-kurulum.md). Giden mesaj Meta'dan "24 saat penceresi kapalı" (131047) hatası alırsa `WHATSAPP_TEMPLATE_NAME` şablonuyla (gövdede tek değişken) yeniden gönderilir; şablon tanımlı değilse mesaj `delivery: "failed"` ve açıklayıcı `deliveryError` ile kaydedilir.

Meta WhatsApp Cloud API resmi webhook doğrulama ve gelen mesaj/fotoğraf/buton işleyicisi.

**İmza** *(ek — ekip onaylı)*: `WHATSAPP_APP_SECRET` doluysa `X-Hub-Signature-256` doğrulanır, tutmazsa `401`. WhatsApp bağlıyken (`WHATSAPP_ACCESS_TOKEN` + `WHATSAPP_PHONE_NUMBER_ID`) secret boşsa POST istekleri `401` ile reddedilir; imzasız istek yalnız WhatsApp bağlı değilken (yerel geliştirme) kabul edilir.

**Gelen belgeler** *(ek — ekip onaylı)*: `image` ve her `document` mesajı indirilir; tür içerikten belirlenir: fiş fotoğrafı / PDF fiş-fatura (yapay zekâ), e-Fatura XML / ZIP (yapay zekâsız) veya banka / kart ekstresi (Excel, CSV ya da ekstre ifadeleri geçen dijital PDF). Ekstre geçerli ekstre olur (öncekisi 48 saat saklanır) ve mükellefe "N harcamadan M tanesi eşleşti" özeti gider; eksik belgeleri mükellefe sormak müşavirin kararıdır.

### `GET /api/whatsapp/messages?companyId=cmp_teknoyildiz`
Web arayüzündeki canlı WhatsApp Simülatörü / Mesaj Günlüğü için sohbet geçmişini döner:
```json
{
  "messages": [
    {
      "id": "msg_1",
      "direction": "outbound",
      "text": "04.12.2026 tarihli ZARA ISTANBUL (4.850,00 TL) harcamanızın belgesi eksik. Lütfen seçiniz:",
      "buttons": [
        { "id": "upload_receipt:tx_502", "label": "Fatura Yükle" },
        { "id": "mark_kkeg:tx_502", "label": "Şahsi Harcama / KKEG" },
        { "id": "mark_lost:tx_502", "label": "Fiş Kayıp" }
      ],
      "createdAt": "2026-12-04T21:00:00Z"
    }
  ]
}
```

**Mesaj nesnesinin isteğe bağlı ek alanları** (#15 ile ekip onaylı):
```ts
imageUrl?: string | null;      // gelen fiş fotoğrafının göreli yolu (ör. "/uploads/rcp_1024.jpg")
receiptId?: string | null;     // mesajın ilgili olduğu fiş
transactionId?: string | null; // mesajın ilgili olduğu ekstre satırı (eksik belge talebi)
delivery?: "sent" | "simulated" | "failed" | "received";
// sent: WhatsApp Cloud API ile gönderildi · simulated: token yok veya simülatör, gerçek mesaj gitmedi
// failed: Cloud API hata verdi (bkz. deliveryError) · received: mükelleften gerçek WhatsApp ile geldi
deliveryError?: string | null;
senderLabel?: string | null;   // ek — ekip onaylı: gelen mesajı gönderen numaranın etiketi ("Şoför")
```

### `POST /api/whatsapp/simulate-document` *(ek — ekip onaylı)*
**Content-Type:** `multipart/form-data` — `companyId`, `file`, isteğe bağlı `senderPhone` (mükellefe tanımlı numaralardan biri).
Simülatörden gönderilen dosya, gerçek WhatsApp'taki gibi içeriğine göre işlenir. Yanıt:
```ts
{ ok: boolean; kind: "receipt" | "einvoice" | "statement" | "unsupported" | "failed";
  receipts: ReceiptAnalysisResult[]; statementId: string | null; replies: WhatsappMessage[] }
```

### `POST /api/whatsapp/simulate-button`
Mükellef (gerçek WhatsApp veya web simülatöründen) hızlı yanıt butonuna bastığında:
```json
{
  "companyId": "cmp_teknoyildiz",
  "transactionId": "tx_502",
  "action": "mark_kkeg"
}
```
(`action`: `"upload_receipt" | "mark_kkeg" | "mark_lost"`)

---

## 5.1 Hatırlatma Önerileri *(ek — ekip onaylı)*

### `GET /api/reminders?companyId=cmp_teknoyildiz` *(ek — ekip onaylı)*
`companyId` verilmezse tüm mükelleflerin önerileri döner. Sistem kurallarla önerir; **hiçbir hatırlatma kendiliğinden gönderilmez.**
```ts
{ kdvPeriod: string; kdvDueDate: string; suggestions: ReminderSuggestion[] }   // öncelik sırasıyla

interface ReminderSuggestion {
  id: string;                 // "<companyId>:<kind>"
  companyId: string; companyName: string;
  kind: "missing_receipts"    // geçerli ekstrede belgesi gelmemiş, son 3 günde sorulmamış harcamalar
      | "statement_missing"   // şirket kartı tanımlı ama ekstre yok / 35 günden eski
      | "no_documents";       // 7 gündür (veya hiç) belge gelmedi
  priority: "high" | "medium" | "low";   // son güne ≤7 gün kaldıysa hepsi high
  title: string; reason: string;
  message: string;            // mükellefe gidecek hazır metin
  transactionIds: string[];   // missing_receipts için sorulacak satırlar
  canSend: boolean; blockedReason: string | null;   // ör. numara yok
  lastSentAt: string | null;
  needsTemplate: boolean;     // son 24 saatte mükelleften mesaj yok → gerçek WhatsApp'ta Meta onaylı şablonla gider
}
```
Aynı tür hatırlatma gönderildikten sonra 3 gün önerilmez; tek satır için `request-via-whatsapp` ile istenen belge de bu süre içinde tekrar sorulmaz.

### `POST /api/reminders/send` *(ek — ekip onaylı)*
**Request (JSON):** `{ "companyId": "cmp_teknoyildiz", "kind": "missing_receipts", "text": "isteğe bağlı, müşavirin düzelttiği metin (en çok 1000 karakter)" }`
Mükellefin ana numarasına gönderir. Öneri artık geçerli değilse veya gönderilemiyorsa `409`. Gönderim başarısızsa (`ok: false`) kayıt düşülmez, öneri yeniden çıkar.
Yanıt: `{ ok: boolean; message: WhatsappMessage; suggestions: ReminderSuggestion[] }` (bu mükellefin güncel önerileri)

---

## 6. Muhasebe Programı Aktarımı (Luca / Logo / Mikro / Zirve)

### `GET /api/export?companyId=cmp_teknoyildiz&format=luca_csv`
- `format`: `"luca_csv" | "logo_xml" | "mikro_csv" | "zirve_csv" | "excel_xlsx"`
- `excel_xlsx` *(ek — ekip onaylı)*: büroya özel çalışma kitabı. Sayfalar: **Özet** (KDV oranına göre indirilebilir matrah ve indirilecek KDV, kategoriye göre tutar ve KKEG, durum sayıları), **Belgeler**, **Satırlar**, **Yevmiye** (yalnız Borç = Alacak denetiminden geçen belgeler; geçmeyenler dosyayı engellemez, Özet'te yazılır). İşletme defterinde de üretilir. Metin hücreleri formül olarak yorumlanmaz.
- Sadece `status === "approved"` (veya `includePreApproved=true`) fişlerin TDHP yevmiye satırlarını indirilebilir dosya (`Content-Disposition: attachment`) olarak döner.
- `period=YYYY-AA` *(ek — ekip onaylı; isteğe bağlı)*: yalnız o ayın belgeleri aktarılır (belge tarihi yoksa yükleme tarihi). Verilmezse tüm dönemler. Geçersiz biçim `400`; o ayda aktarılacak belge yoksa `422`.
- Borç = Alacak denetiminden geçmeyen belge dosyayı durdurur: `422 { error, message, code: "EXPORT_UNBALANCED" }` *(ek — ekip onaylı)*. `skipUnbalanced=true` ile bu belgeler atlanır ve atlanan sayısı `X-Export-Skipped-Count` başlığında döner.

---

## 6.1 Büro, Kullanıcılar, Oturum ve Paketler *(ek — ekip onaylı)*

Kurulum başına tek büro vardır (yerel sunucu). Roller: `"owner"` (büro sahibi), `"smmm"` (mali müşavir), `"staff"` (eleman; belge yükler, mesajlaşır, **kesin karar veremez**).

**Kimlik doğrulama:** `Authorization: Bearer <token>`. Sunucu ortam değişkeni `AUTH_MODE`:
- `optional` (varsayılan; demo ve eski istemciler kırılmaz): token yoksa istek ilk büro sahibi adına çalışır.
- `required`: token yoksa `401`. Açık uçlar: `/api/health`, `/api/auth/*`, `/api/plans`, `/api/webhook/whatsapp`.

```ts
interface OfficeUser { id: string; name: string; email: string; role: "owner" | "smmm" | "staff"; isDemo: boolean; companyIds: string[]; createdAt: string }
interface Plan { id: "baslangic" | "standart" | "profesyonel" | "buyuk" | "kurumsal"; name: string; description: string; maxCompanies: number | null; monthlyPriceTl: number | null; contactUs: boolean; features: string[] }
interface OfficeInfo { name: string; plan: Plan; usage: { users: number; companies: number }; authMode: "optional" | "required" }
```
*(ek — ekip onaylı)* Büro şifreyle kaydedildikten sonra şifresiz demo profilleri `usage.users` sayısına katılmaz.
*(ekip kararı, 05.12.2026)* Paketler aylık abonelik; fiyat yalnız mükellef sayısına göre: Başlangıç 25 / 1.499 TL, Standart 75 / 2.999 TL, Profesyonel 150 / 4.499 TL, Büyük 300 / 7.999 TL, Kurumsal 300+ (görüşmeyle). Deneme sürümü yok (deneme turu var), solo / büro ayrımı yok, **kullanıcı sınırı yok**. `monthlyPriceTl` KDV hariç aylık fiyattır; "iletişime geçin" paketinde `null`. `maxCompanies` `null` ise sınırsız. Eski kayıtlardaki `trial`, `solo_*`, `office_*` kimlikleri okunurken yeni paketlere eşlenir.

| Uç | Açıklama |
| :--- | :--- |
| `POST /api/auth/register` | `{ officeName, name, email, password }` → `201 { token, user, office }`. Kurulumu devralır, büro Başlangıç paketiyle başlar. Şifreli büro sahibi zaten varsa `409`. |
| `POST /api/auth/login` | `{ email, password }` → `{ token, user, office }`. Hatalı girişte `401`; e-posta başına 15 dakikada 10 hatalı denemeden sonra `429`. |
| `POST /api/auth/demo-login` | `{ userId }` → `{ token, user, office }`. Yalnız `optional` modda ve şifresiz (demo) profiller için. |
| `POST /api/auth/logout` | Oturumu kapatır. |
| `GET /api/auth/me` | `{ user: OfficeUser \| null, office: OfficeInfo, demoProfiles: Array<{ id, name, role, roleLabel }>, signedIn: boolean }` |
| `GET /api/plans` | `{ plans: Plan[], priceNote: string }` (`priceNote`: KDV ve sınırsız kullanıcı notu) |
| `GET /api/office` | `{ office: OfficeInfo, users: OfficeUser[], me: OfficeUser, roleLabels }` |
| `POST /api/office/plan` | `{ planId }` → `{ office }`. Yalnız büro sahibi. Mükellef sayısı yeni paketin sınırını aşıyorsa ya da "iletişime geçin" paketinde `409`; bilinmeyen paket `400`. |
| `POST /api/office/users` | `{ name, email, role, password? }` → `201 { user, temporaryPassword: string \| null }` (şifre verilmezse geçici şifre üretilir). Yalnız büro sahibi. Kullanıcı sınırı yoktur. |
| `PATCH /api/office/users/:id` | `{ name?, role? }` → `{ user }`. Yalnız büro sahibi. Son büro sahibinin rolü değiştirilemez. |
| `DELETE /api/office/users/:id` | Kullanıcıyı ve oturumlarını siler; son büro sahibi silinemez. |
| `PUT /api/office/users/:id/companies` | `{ companyIds: string[] }` → `{ user }`. Sorumluluk paneli içindir; erişimi kısıtlamaz. |

`POST /api/demo/reset` `required` modda yalnız büro sahibine açıktır.

---

## 7. Kişi 2 (`apps/api`) ↔ Kişi 3 (`services/core`) İç Fonksiyon Sözleşmesi

Kişi 3, `services/core/index.ts` içinden şu tek ana fonksiyonu export eder:

```ts
export interface CoreAnalyzeInput {
  imageBase64: string;
  mimeType: string;
  imageHash: string;
  company: {
    id: string;
    name: string;
    vkn: string;
    naceCode: string;
    naceDescription: string;
    ledgerType: "bilanco" | "isletme";
    companyCardLast4: string[];
    vehicles: Array<{ plate: string; vehicleType: "binek" | "ticari" }>;
  };
  existingFingerprints: Array<{
    receiptId: string;
    imageHash: string;
    merchantVkn: string;
    receiptDate: string;
    receiptNo: string;
    grandTotal: number;
  }>;
}

export async function analyzeReceiptWithCore(input: CoreAnalyzeInput): Promise<ReceiptAnalysisResult>;
```

Ek dışa aktarımlar (isteğe bağlı; `apps/api` varsa kullanır, yoksa yukarıdaki tek fişlik fonksiyona düşer):
```ts
// Yüklenen dosyayı analize hazırlar: iPhone EXIF yönü, HEIC → JPEG, PDF → sayfa görselleri (+ gömülü e-Arşiv karekodu).
// Desteklenmeyen/bozuk dosyada name === "UnsupportedDocumentError" olan hata atar.
export async function prepareReceiptDocument(bytes: Buffer): Promise<PreparedDocument>;
// Yüklemedeki tüm fişler; ilk eleman analyzeReceiptWithCore'un döndüğü fiştir.
export async function analyzeReceiptsWithCore(input: CoreAnalyzeInput, prepared?: PreparedDocument): Promise<ReceiptAnalysisResult[]>;
// (ek — ekip onaylı) Mükellef özeti: yalnız metin; yanıttaki rakamlar facts ile denetlenir, denetimden geçmezse
// name === "SummaryRejectedError" olan hata atar.
export async function writeCompanySummaryWithMuse(facts: unknown, onUsage?: (u: MuseUsage) => void): Promise<{ summary: string; nextSteps: string[] }>;
```
