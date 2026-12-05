// API_CONTRACT.md ile birebir aynı tipler.
// Alan adlarını değiştirmeden önce 3 kişinin ortak onayı gerekir.

export type LedgerType = "bilanco" | "isletme";
export type VehicleType = "binek" | "ticari";
export type DocumentType = "okc_fisi" | "e_arsiv" | "fatura" | "unknown";
export type PaymentMethod = "cash" | "company_card" | "personal_card" | "bank_transfer" | "unknown";
export type ReceiptStatus = "pre_approved" | "needs_review" | "invalid" | "approved" | "rejected";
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

export const LEDGER_TYPES: readonly LedgerType[] = ["bilanco", "isletme"];
export const VEHICLE_TYPES: readonly VehicleType[] = ["binek", "ticari"];
export const RECEIPT_STATUSES: readonly ReceiptStatus[] = [
  "pre_approved",
  "needs_review",
  "invalid",
  "approved",
  "rejected",
];
export const RECEIPT_SOURCES: readonly ReceiptSource[] = ["web_upload", "whatsapp", "whatsapp_simulator"];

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

export interface Company {
  id: string;
  name: string;
  vkn: string;
  naceCode: string;
  naceDescription: string;
  ledgerType: LedgerType;
  whatsappPhone: string | null;
  companyCardLast4: string[];
  vehicles: Vehicle[];
  kdvClosingPercent: number;
  counts: CompanyCounts;
}

/** Veritabanında saklanan mükellef bilgisi (dashboard özetleri hariç). */
export type CompanyProfile = Omit<Company, "kdvClosingPercent" | "counts">;

export interface ReceiptLineItem {
  description: string;
  quantity: number;
  netAmount: number;
  vatRate: number;
  vatAmount: number;
  grossAmount: number;
  category: LineCategory;
  isKkeg: boolean;
  kkegRatio: number;
  reason: string;
}

export interface ReceiptFlag {
  code: string;
  severity: FlagSeverity;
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
  source: ReceiptSource;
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
  lineItems: ReceiptLineItem[];
  flags: ReceiptFlag[];
  aiExplanation: string;
  journalEntries: JournalEntry[];
  whatsappAutoReply: string;
  createdAt: string;
  /** #15 (isteğe bağlı): fişin nasıl okunduğu. "qr": e-Arşiv karekodundan, yapay zekâ kullanılmadan. */
  extractionMethod?: ExtractionMethod;
  /** #15 (isteğe bağlı): yapay zekâ kullanım bilgisi; karekoddan okunduysa null. */
  aiUsage?: AiUsage | null;
}

export type ExtractionMethod = "qr" | "ai" | "qr+ai";

export interface AiUsage {
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
}

/** API'nin döndürdüğü fiş: sözleşmedeki alanlar + müşavir kararı için eklenen iki alan. */
export interface StoredReceipt extends ReceiptAnalysisResult {
  accountantNote: string | null;
  decidedAt: string | null;
}

// ---- Banka & kredi kartı ekstre mutabakatı (API_CONTRACT.md §4) ----

export type ReconciliationStatus =
  | "matched"
  | "possible_match"
  | "missing_receipt"
  | "personal_card_331"
  | "cash_100"
  | "resolved_kkeg"
  | "resolved_lost";

/** Mükellefin WhatsApp butonlarıyla verdiği, eşleştirmenin ezemeyeceği kararlar. */
export type ReconciliationResolution = "resolved_kkeg" | "resolved_lost";

export type StatementPaymentType = "company_card" | "personal_card" | "bank_transfer" | "cash";

export interface StatementTransaction {
  id: string;
  date: string;
  description: string;
  amount: number;
  cardLast4: string | null;
  installmentInfo: string | null;
  /** Sözleşmeye ek: CSV'deki veya karttan çıkarılan ödeme tipi. */
  paymentType: StatementPaymentType;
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
  // Sözleşmeye ek (toplamın tutması için):
  cash100: number;
  resolvedKkeg: number;
  resolvedLost: number;
}

export interface ReconciliationResult {
  summary: ReconciliationSummary;
  transactions: StatementTransaction[];
}

// ---- WhatsApp mesaj günlüğü & simülatör (API_CONTRACT.md §5) ----

export type WhatsAppDirection = "inbound" | "outbound";
/** simulated: yalnızca veritabanında (token yok / simülatör) · sent / failed: Cloud API sonucu · received: gelen mesaj */
export type WhatsAppDelivery = "simulated" | "sent" | "failed" | "received";
export type WhatsAppButtonAction = "upload_receipt" | "mark_kkeg" | "mark_lost";
export const WHATSAPP_BUTTON_ACTIONS: readonly WhatsAppButtonAction[] = ["upload_receipt", "mark_kkeg", "mark_lost"];

export interface WhatsAppButton {
  id: string;
  label: string;
}

export interface WhatsAppMessage {
  id: string;
  direction: WhatsAppDirection;
  text: string;
  buttons: WhatsAppButton[];
  createdAt: string;
  // Sözleşmeye ek alanlar:
  imageUrl: string | null;
  receiptId: string | null;
  transactionId: string | null;
  delivery: WhatsAppDelivery;
  deliveryError: string | null;
}

// ---- Kişi 2 ↔ Kişi 3 iç fonksiyon sözleşmesi (API_CONTRACT.md §7) ----

export interface CoreCompany {
  id: string;
  name: string;
  vkn: string;
  naceCode: string;
  naceDescription: string;
  ledgerType: LedgerType;
  companyCardLast4: string[];
  vehicles: Vehicle[];
}

export interface ReceiptFingerprint {
  receiptId: string;
  imageHash: string;
  merchantVkn: string;
  receiptDate: string;
  receiptNo: string;
  grandTotal: number;
}

export interface CoreAnalyzeInput {
  imageBase64: string;
  mimeType: string;
  imageHash: string;
  company: CoreCompany;
  existingFingerprints: ReceiptFingerprint[];
}

/**
 * services/core'un yüklenen dosyadan hazırladığı belge (prepareReceiptDocument): fotoğraf düz JPEG/PNG/WEBP'ye,
 * iPhone HEIC JPEG'e, PDF sayfa görsellerine çevrilir. İlk sayfa fişin önizleme görseli olarak saklanır.
 */
export interface PreparedUpload {
  kind: "jpeg" | "png" | "webp" | "heic" | "pdf";
  pages: Array<{ bytes: Buffer; mimeType: "image/jpeg" | "image/png" | "image/webp" }>;
  qrPayloads: string[];
  /** Karekodsuz olup ayrı belge olabilecek PDF sayfası sayısı; Core yapay zekânın gerekip gerekmediğine buna bakar. */
  pagesNeedingAi?: number;
}
