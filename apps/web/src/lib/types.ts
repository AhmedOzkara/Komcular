// API_CONTRACT.md ile birebir uyumlu tipler. Alan adlarını değiştirmeyin.

export type LedgerType = "bilanco" | "isletme";
export type VehicleType = "binek" | "ticari";
export type DocumentType = "okc_fisi" | "e_arsiv" | "fatura" | "unknown";
export type PaymentMethod =
  | "cash"
  | "company_card"
  | "personal_card"
  | "bank_transfer"
  | "unknown";

export type ReceiptStatus =
  | "pre_approved"
  | "needs_review"
  | "invalid"
  | "approved"
  | "rejected";

export type ReconciliationStatus =
  | "matched"
  | "possible_match"
  | "missing_receipt"
  | "personal_card_331"
  | "cash_100"
  | "resolved_kkeg"
  | "resolved_lost"
  /** #15, ekip onaylı: banka faizi/masrafı veya nakit avans; fiş aranmaz. */
  | "no_receipt_needed";

export type ReceiptSource = "web_upload" | "whatsapp" | "whatsapp_simulator";

export type LineCategory =
  | "fuel"
  | "food"
  | "alcohol"
  | "office_supply"
  | "electronics"
  | "transport"
  | "personal"
  | "other";

export type FlagSeverity = "info" | "warning" | "error";

export interface Vehicle {
  plate: string;
  vehicleType: VehicleType;
}

export interface CompanyCounts {
  preApproved: number;
  needsReview: number;
  invalid: number;
  approved: number;
  missingStatements: number;
}

/** Mükellefe tanımlı WhatsApp numarası (ekip onaylı). */
export interface WhatsappContact {
  phone: string;
  /** Kim kullanıyor: "Şoför", "Muhasebe sorumlusu"... */
  label: string | null;
}

export interface Company {
  id: string;
  name: string;
  vkn: string;
  naceCode: string;
  naceDescription: string;
  ledgerType: LedgerType;
  whatsappPhone: string;
  /** Ekip onaylı: ilk numara ana numaradır; hepsinden gelen belge bu mükellefe işlenir. */
  whatsappPhones?: WhatsappContact[];
  companyCardLast4: string[];
  vehicles: Vehicle[];
  kdvClosingPercent: number;
  counts: CompanyCounts;
}

export interface LineItem {
  description: string;
  quantity: number;
  netAmount: number;
  vatRate: number;
  vatAmount: number;
  grossAmount: number;
  category: LineCategory | string;
  isKkeg: boolean;
  kkegRatio: number;
  reason: string;
}

export interface ReceiptFlag {
  code: string;
  severity: FlagSeverity | string;
  message: string;
}

export interface JournalEntry {
  accountCode: string;
  accountName: string;
  debit: number;
  credit: number;
}

export interface ReceiptAnalysisResult {
  id: string;
  companyId: string;
  source: ReceiptSource | string;
  imageUrl: string;
  imageHash: string;
  status: ReceiptStatus;
  documentType: DocumentType;
  merchantName: string | null;
  merchantVkn: string | null;
  receiptNo: string | null;
  receiptDate: string | null;
  plateDetected: string | null;
  paymentMethod: PaymentMethod;
  cardLast4: string | null;
  readabilityScore: number;
  currency: string;
  subtotal: number;
  vatTotal: number;
  grandTotal: number;
  deductibleExpense: number;
  deductibleVat: number;
  kkegTotal: number;
  lineItems: LineItem[];
  flags: ReceiptFlag[];
  aiExplanation: string;
  journalEntries: JournalEntry[];
  whatsappAutoReply: string;
  createdAt: string;
  /** Backend ekstrası (sözleşmede yok): müşavir kararıyla yazılan not */
  accountantNote?: string | null;
  /** Backend ekstrası (sözleşmede yok): karar zamanı */
  decidedAt?: string | null;
  /** Kararı veren kullanıcının adı (ekip onaylı). */
  decidedBy?: string | null;
  /** Fişin nasıl okunduğu (#15 B). "qr": e-Arşiv karekodundan, yapay zekâ kullanılmadan. */
  extractionMethod?: ExtractionMethod;
  /** Yapay zekâ kullanımı (#15 C). Karekoddan okunduysa null. */
  aiUsage?: AiUsage | null;
  /** Yalnız POST /api/receipts/analyze yanıtında: aynı yüklemede bulunan diğer fişler (bir fotoğrafta birden çok fiş, çok sayfalı PDF). */
  additionalReceipts?: ReceiptAnalysisResult[];
  /** #33: müşavir düzeltmelerinin denetim izi (yapay zekânın okuduğu → müşavirin girdiği). */
  corrections?: ReceiptCorrectionEntry[];
}

export type CorrectionField =
  | "documentType"
  | "merchantName"
  | "merchantVkn"
  | "receiptNo"
  | "receiptDate"
  | "plateDetected"
  | "paymentMethod"
  | "cardLast4"
  | "lineItems";

export interface ReceiptCorrectionEntry {
  field: CorrectionField;
  from: unknown;
  to: unknown;
  at: string;
  by: string | null;
  note: string | null;
}

export interface ReceiptCorrectionLine {
  description: string;
  quantity: number | null;
  /** KDV dahil satır tutarı. */
  grossAmount: number;
  vatRate: number;
  category: LineCategory;
}

/** PATCH /api/receipts/:id/fields: yalnız değişen alanlar gönderilir. */
export interface ReceiptCorrectionRequest {
  documentType?: DocumentType;
  merchantName?: string;
  merchantVkn?: string;
  receiptNo?: string;
  receiptDate?: string;
  plateDetected?: string | null;
  paymentMethod?: PaymentMethod;
  cardLast4?: string | null;
  lineItems?: ReceiptCorrectionLine[];
  accountantNote?: string;
}

/** "xml": e-Fatura / e-Arşiv XML dosyasından, yapay zekâ kullanılmadan (ekip onaylı). */
export type ExtractionMethod = "qr" | "ai" | "qr+ai" | "xml";

export interface AiUsage {
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
}

export interface ReceiptDecisionRequest {
  decision: "approved" | "rejected";
  overrideKkeg: boolean;
  accountantNote: string;
}

export interface ReconciliationTransaction {
  id: string;
  date: string;
  description: string;
  amount: number;
  cardLast4: string | null;
  installmentInfo: string | null;
  // #15, ekip onaylı (backend gönderiyor; mock göndermeyebilir):
  paymentType?: "company_card" | "personal_card" | "bank_transfer" | "cash";
  /** purchase: fiş gereken harcama · bank_fee: faiz/BSMV/kart ücreti · cash_advance: nakit avans/karttan havale */
  transactionKind?: "purchase" | "bank_fee" | "cash_advance" | "refund";
  /** Taksitli işlemin toplam tutarı (ekstrede yazıyorsa). */
  installmentTotal?: number | null;
  reconciliationStatus: ReconciliationStatus;
  matchScore: number;
  matchedReceiptId: string | null;
  matchReason: string;
}

export interface ReconciliationSummary {
  totalTransactions: number;
  matched: number;
  possibleMatch: number;
  missingReceipt: number;
  personalCard331: number;
  noReceiptNeeded?: number;
}

/** #15, ekip onaylı: yüklenen ekstre. Yenisi gelince eskisi 48 saat arşivde kalır ve geri alınabilir. */
export interface StatementInfo {
  id: string;
  format: "csv" | "pdf" | "excel";
  bank: string | null;
  cards: string[];
  periodEnd: string | null;
  totalCheck: "verified" | "mismatch" | "unavailable";
  totalMessage: string | null;
  fileName: string | null;
  rowCount: number;
  uploadedAt: string;
  archivedAt: string | null;
  expiresAt: string | null;
}

/** Şirket kartıyla ödenmiş, ekstre döneminde olduğu hâlde ekstrede karşılığı olmayan fiş. */
export interface ReceiptWithoutTransaction {
  receiptId: string;
  merchantName: string | null;
  receiptDate: string | null;
  grandTotal: number;
  cardLast4: string | null;
  reason: string;
}

export interface ReconciliationResult {
  summary: ReconciliationSummary;
  transactions: ReconciliationTransaction[];
  // #15, ekip onaylı (backend gönderir; mock göndermeyebilir):
  statement?: StatementInfo | null;
  archivedStatements?: StatementInfo[];
  receiptsWithoutTransaction?: ReceiptWithoutTransaction[];
}

export interface WhatsappButton {
  id: string;
  label: string;
}

export interface WhatsappMessage {
  id: string;
  direction: "inbound" | "outbound";
  text: string;
  buttons?: WhatsappButton[];
  createdAt: string;
  /** Backend ek alanı: gelen fiş fotoğrafının göreli yolu (/uploads/... veya /assets/...). */
  imageUrl?: string | null;
  /** Mesajın bağlı olduğu fiş / ekstre işlemi (#15 A). */
  receiptId?: string | null;
  transactionId?: string | null;
  /** Gönderim durumu (#15 A). "failed" ise deliveryError nedenini anlatır. */
  delivery?: "sent" | "simulated" | "failed" | "received";
  deliveryError?: string | null;
  /** Ekip onaylı: gelen mesajı gönderen numaranın etiketi ("Şoför"). */
  senderLabel?: string | null;
}

/** POST /api/reconciliation/:txId/request-via-whatsapp yanıtı: mükellefe giden mesaj (gönderim durumu delivery'de). */
export interface RequestViaWhatsappResponse {
  ok: boolean;
  message: WhatsappMessage;
}

/** POST /api/whatsapp/simulate-document yanıtı (ekip onaylı). */
export interface SimulatedDocumentResult {
  ok: boolean;
  kind: "receipt" | "einvoice" | "statement" | "unsupported" | "failed";
  receipts: ReceiptAnalysisResult[];
  statementId: string | null;
  replies: WhatsappMessage[];
}

/** POST /api/companies gövdesi (yeni mükellef veya güncelleme). */
export interface CompanyInput {
  id?: string;
  name?: string;
  vkn?: string;
  naceCode?: string;
  naceDescription?: string;
  ledgerType?: LedgerType;
  whatsappPhone?: string | null;
  whatsappPhones?: WhatsappContact[];
  companyCardLast4?: string[];
  vehicles?: Vehicle[];
}

export type WhatsappAction = "upload_receipt" | "mark_kkeg" | "mark_lost";

export type ExportFormat = "luca_csv" | "logo_xml" | "mikro_csv" | "zirve_csv" | "excel_xlsx";

export interface HealthResponse {
  status: string;
  model: string;
  whatsappConfigured: boolean;
  /** Backend ekstrası (sözleşmede yok): "mock" ise fiş görseli gerçekten okunmaz */
  coreAdapter?: string;
}

export interface OkResponse {
  ok: boolean;
  message?: string;
}

export interface ExportedFile {
  filename: string;
  blob: Blob;
  /** skipUnbalanced ile Borç = Alacak denetiminden geçemediği için dosyaya alınmayan belge sayısı. */
  skippedCount?: number;
}

// ---- Hatırlatma önerileri ve mükellef özeti (yol haritası 2.1 / 2.2; ekip onaylı) ----

export type ReminderKind = "missing_receipts" | "statement_missing" | "no_documents";

/** GET /api/reminders: sistemin önerdiği hatırlatma. Hiçbiri kendiliğinden gitmez; müşavir gönderir. */
export interface ReminderSuggestion {
  id: string;
  companyId: string;
  companyName: string;
  kind: ReminderKind;
  priority: "high" | "medium" | "low";
  title: string;
  reason: string;
  message: string;
  transactionIds: string[];
  canSend: boolean;
  blockedReason: string | null;
  lastSentAt: string | null;
  /** 24 saat penceresi dışında: gerçek WhatsApp'ta Meta onaylı şablonla (ücretli) gider. */
  needsTemplate: boolean;
}

export interface RemindersResponse {
  kdvPeriod: string;
  kdvDueDate: string;
  suggestions: ReminderSuggestion[];
}

export interface SendReminderResponse {
  ok: boolean;
  message: WhatsappMessage;
  suggestions: ReminderSuggestion[];
}

export interface AiCompanySummary {
  summary: string;
  nextSteps: string[];
  /** muse: Muse Glimmer yazdı · template: yapay zekâ kapalı ya da yanıtı denetimden geçmedi */
  source: "muse" | "template";
  note: string | null;
  createdAt: string;
  /** Özet yazıldıktan sonra rakamlar değişti. */
  stale: boolean;
}

/** GET /api/companies/:id/summary */
export interface CompanySummary {
  companyId: string;
  companyName: string;
  ledgerType: LedgerType;
  kdvPeriod: string;
  kdvPeriodLabel: string;
  kdvDueDate: string;
  daysToKdvDue: number;
  kdvClosingPercent: number;
  state: "ok" | "attention" | "urgent";
  headline: string;
  highlights: string[];
  documents: {
    total: number;
    preApproved: number;
    needsReview: number;
    invalid: number;
    approved: number;
    rejected: number;
    fromWhatsapp: number;
    fromWeb: number;
    readByQr: number;
    readByAi: number;
    readByXml: number;
    lastReceivedAt: string | null;
  };
  amounts: { grandTotal: number; deductibleExpense: number; deductibleVat: number; kkegTotal: number };
  statement: {
    fileName: string | null;
    uploadedAt: string;
    totalTransactions: number;
    matched: number;
    possibleMatch: number;
    missingReceipt: number;
    coveragePercent: number;
  } | null;
  whatsapp: { phoneCount: number; lastInboundAt: string | null; lastOutboundAt: string | null };
  topIssues: Array<{ code: string; message: string; count: number }>;
  reminders: ReminderSuggestion[];
  aiSummary: AiCompanySummary | null;
}

// ---- Büro, kullanıcılar ve paketler (yol haritası 3.1 / 3.3; ekip onaylı) ----

export type UserRole = "owner" | "smmm" | "staff";

export interface OfficeUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  /** Örnek profil: şifresiz, yalnız deneme modunda seçilir. */
  isDemo: boolean;
  companyIds: string[];
  createdAt: string;
}

export interface Plan {
  id: string;
  kind: "trial" | "solo" | "office";
  name: string;
  description: string;
  maxUsers: number;
  maxCompanies: number;
  monthlyPriceTl: number | null;
  contactUs: boolean;
  features: string[];
}

export interface OfficeInfo {
  name: string;
  plan: Plan;
  trialEndsAt: string | null;
  usage: { users: number; companies: number };
  authMode: "optional" | "required";
}

export interface DemoProfile {
  id: string;
  name: string;
  role: UserRole;
  roleLabel: string;
}

/** GET /api/auth/me */
export interface MeResponse {
  user: OfficeUser | null;
  office: OfficeInfo;
  demoProfiles: DemoProfile[];
  /** İstek bir oturum tokenıyla mı yapıldı (false: deneme modunda varsayılan profil). */
  signedIn: boolean;
}

export interface SessionResponse {
  token: string;
  user: OfficeUser;
  office: OfficeInfo;
}

export interface OfficeResponse {
  office: OfficeInfo;
  users: OfficeUser[];
  me: OfficeUser;
  roleLabels: Record<UserRole, string>;
}

// ---- Kurulum: mükellef listesini içe alma ve öneriler (yol haritası 3.5; ekip onaylı) ----

export interface CompanyImportRow {
  row: number;
  name: string;
  vkn: string;
  action: "create" | "update" | "skip";
  reason: string | null;
  companyId: string | null;
}

export interface CompanyImportResult {
  dryRun: boolean;
  created: number;
  updated: number;
  skipped: number;
  rows: CompanyImportRow[];
  columns: Record<string, string>;
}

export interface SetupSuggestions {
  cards: Array<{ last4: string; transactions: number; total: number }>;
  plates: Array<{ plate: string; receipts: number; lastMerchant: string | null }>;
}
