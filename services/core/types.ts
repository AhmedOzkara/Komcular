export const documentTypes = ["okc_fisi", "e_arsiv", "fatura", "unknown"] as const;
export const paymentMethods = ["cash", "company_card", "personal_card", "bank_transfer", "unknown"] as const;
export const lineCategories = ["fuel", "food", "alcohol", "office_supply", "electronics", "transport", "personal", "other"] as const;

export type DocumentType = typeof documentTypes[number];
export type PaymentMethod = typeof paymentMethods[number];
export type LineCategory = typeof lineCategories[number];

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
  existingFingerprints: ReceiptFingerprint[];
}

export interface ReceiptFingerprint {
  receiptId: string;
  imageHash: string;
  merchantVkn: string;
  receiptDate: string;
  receiptNo: string;
  grandTotal: number;
}

export interface ExtractedLine {
  description: string;
  quantity: number | null;
  grossAmount: number | null;
  vatRate: number | null;
  category: LineCategory;
  isAlcoholOrPersonal: boolean;
}

export interface ExtractedReceipt {
  documentType: DocumentType;
  /** Belgede basılı başlık; mali değeri olmayan belge türlerini kodla da yakalamak için. */
  documentTitle?: string | null;
  hasNonFiscalNotice: boolean;
  merchantName: string | null;
  merchantVkn: string | null;
  /** MERSİS numarası VKN'yi içerir; okunan VKN'yi doğrulamak ve kurtarmak için kullanılır. */
  merchantMersisNo?: string | null;
  receiptNo: string | null;
  receiptDate: string | null;
  plateDetected: string | null;
  paymentMethod: PaymentMethod;
  cardLast4: string | null;
  readabilityScore: number;
  lineItems: ExtractedLine[];
  subtotal: number | null;
  vatTotal: number | null;
  grandTotal: number | null;
  naceFit: "fit" | "suspicious" | "mismatch";
  shortTurkishExplanation: string;
}

export interface ReceiptFlag {
  code: string;
  severity: "info" | "warning" | "error";
  message: string;
}

export interface JournalEntry {
  accountCode: string;
  accountName: string;
  debit: number;
  credit: number;
}

export interface DefterBeyanEntry {
  description: string;
  category: LineCategory;
  deductibleExpense: number;
  deductibleVat: number;
  kkegTotal: number;
}

export interface ReceiptAnalysisResult {
  id: string;
  companyId: string;
  source: "web_upload" | "whatsapp" | "whatsapp_simulator";
  imageUrl: string;
  imageHash: string;
  status: "pre_approved" | "needs_review" | "invalid" | "approved" | "rejected";
  documentType: DocumentType;
  hasNonFiscalNotice: boolean;
  merchantName: string;
  merchantVkn: string;
  receiptNo: string;
  receiptDate: string;
  plateDetected: string | null;
  paymentMethod: PaymentMethod;
  cardLast4: string | null;
  readabilityScore: number;
  currency: "TRY";
  subtotal: number;
  vatTotal: number;
  grandTotal: number;
  deductibleExpense: number;
  deductibleVat: number;
  kkegTotal: number;
  lineItems: Array<{
    description: string;
    quantity: number | null;
    netAmount: number;
    vatRate: number | null;
    vatAmount: number;
    grossAmount: number;
    category: LineCategory;
    isKkeg: boolean;
    kkegRatio: number;
    reason: string;
  }>;
  flags: ReceiptFlag[];
  aiExplanation: string;
  journalEntries: JournalEntry[];
  defterBeyanEntries?: DefterBeyanEntry[];
  whatsappAutoReply: string;
  createdAt: string;
  /** #15: fişin nasıl okunduğu. "qr": e-Arşiv karekodundan, yapay zekâ kullanılmadan. */
  extractionMethod?: "qr" | "ai" | "qr+ai" | "xml";
  /** #15/#16: yapay zekâ kullanımı; bir görselde birden çok fiş varsa çağrının token'ları fişlere bölünür. */
  aiUsage?: { promptTokens: number; completionTokens: number; latencyMs: number } | null;
}
