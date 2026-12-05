// Müşavir düzeltmesi (#33): yapay zekânın yanlış okuduğu alanlar düzeltilir, vergi motoru düzeltilmiş veriyle
// deterministik olarak yeniden çalışır. Muse Glimmer çağrılmaz; KDV ayrımı, 12.000 TL sınırı, binek %70/%30, KKEG,
// mükerrer kontrolü ve yevmiye her zamanki kodla hesaplanır.
import { calculateLine, evaluateReceipt, type QrInvoiceEvidence } from "../taxEngine.ts";
import {
  documentTypes, lineCategories, paymentMethods,
  type CoreAnalyzeInput, type DocumentType, type ExtractedLine, type ExtractedReceipt, type LineCategory, type PaymentMethod,
  type ReceiptAnalysisResult, type ReceiptFlag,
} from "../types.ts";

export interface ReceiptCorrectionLine {
  description: string;
  quantity?: number | null;
  /** KDV dahil satır tutarı (fişte basılı olan). */
  grossAmount?: number;
  /** KDV hariç tutar; grossAmount verilmezse brüt tutar bundan ve KDV oranından hesaplanır. */
  netAmount?: number;
  vatRate: number;
  category: LineCategory;
}

export interface ReceiptCorrection {
  documentType?: DocumentType;
  merchantName?: string;
  merchantVkn?: string;
  receiptNo?: string;
  receiptDate?: string;
  plateDetected?: string | null;
  paymentMethod?: PaymentMethod;
  cardLast4?: string | null;
  lineItems?: ReceiptCorrectionLine[];
}

export type CorrectionField = keyof ReceiptCorrection;

export interface FieldChange {
  field: CorrectionField;
  from: unknown;
  to: unknown;
}

export interface CorrectionOutcome {
  result: ReceiptAnalysisResult;
  changes: FieldChange[];
}

/** Düzeltme geçersiz (API 400 döner). */
export class CorrectionError extends Error {
  name = "CorrectionError";
}

export const VALID_VAT_RATES: readonly number[] = [0, 1, 8, 10, 18, 20];

/** Karekoddan veya e-Fatura XML'inden okunan alanlar GİB kaynaklıdır; müşavir düzeltemez. */
const AUTHORITATIVE_FIELDS: readonly CorrectionField[] = ["documentType", "merchantVkn", "receiptNo", "receiptDate", "lineItems"];

/** Önceki çıktıya eklenen ama motorun bilmediği karekod/XML bayrakları (bkz. analyzeEInvoicesWithCore). */
const CARRIED_FLAGS = ["OWN_SALES_INVOICE"];

const DISPOSITIONS = [
  "Belge mali müşavirinizin ön onay havuzuna alındı.",
  "Belge mali müşavirinizin incelemesine iletildi.",
];

const cents = (amount: number) => Math.round(amount * 100);
const hasFlag = (receipt: ReceiptAnalysisResult, code: string) => receipt.flags.some((flag) => flag.code === code);

function validate(correction: ReceiptCorrection) {
  if (correction.documentType !== undefined && !documentTypes.includes(correction.documentType)) {
    throw new CorrectionError(`documentType şunlardan biri olmalı: ${documentTypes.join(", ")}`);
  }
  if (correction.paymentMethod !== undefined && !paymentMethods.includes(correction.paymentMethod)) {
    throw new CorrectionError(`paymentMethod şunlardan biri olmalı: ${paymentMethods.join(", ")}`);
  }
  for (const [index, line] of (correction.lineItems ?? []).entries()) {
    const at = `${index + 1}. satır`;
    if (!VALID_VAT_RATES.includes(line.vatRate)) throw new CorrectionError(`${at}: KDV oranı ${VALID_VAT_RATES.join(", ")} olmalı.`);
    if (!lineCategories.includes(line.category)) throw new CorrectionError(`${at}: kategori geçersiz.`);
    const amount = line.grossAmount ?? line.netAmount;
    if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0 || Number(amount.toFixed(2)) !== amount) {
      throw new CorrectionError(`${at}: tutar sıfır ya da pozitif, en çok iki ondalıklı olmalı.`);
    }
  }
}

/** Brüt tutar kuruş olarak: KDV dahil tutar verildiyse olduğu gibi, yoksa net + KDV (kuruşa yuvarlanır). */
function grossCents(line: ReceiptCorrectionLine): number {
  if (line.grossAmount !== undefined) return cents(line.grossAmount);
  const net = cents(line.netAmount ?? 0);
  return net + Math.round(net * line.vatRate / 100);
}

function sameValue(a: unknown, b: unknown) {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

/** Önceki satırlar, motorun okuduğu biçime geri çevrilir. */
function previousLines(previous: ReceiptAnalysisResult): ExtractedLine[] {
  return previous.lineItems.map((line) => ({
    description: line.description,
    quantity: line.quantity,
    grossAmount: line.grossAmount,
    vatRate: line.vatRate,
    category: line.category,
    isAlcoholOrPersonal: line.kkegRatio === 1,
  }));
}

/** Yapay zekânın açıklaması korunur; motorun eklediği durum cümlesi yeniden üretileceği için çıkarılır. */
function explanationOf(previous: ReceiptAnalysisResult): string {
  let text = previous.aiExplanation.trim();
  for (const suffix of [...DISPOSITIONS, previous.flags[0]?.message ?? ""]) {
    if (suffix && text.endsWith(suffix)) text = text.slice(0, -suffix.length).trim();
  }
  return text;
}

/**
 * Önceki analiz sonucunu müşavirin düzeltmesiyle birleştirip vergi motorunda yeniden değerlendirir.
 * `input.existingFingerprints` bu fişin kendisini içermemeli (yoksa kendisinin mükerreri sayılır).
 */
export function correctReceiptWithCore(input: CoreAnalyzeInput, previous: ReceiptAnalysisResult, correction: ReceiptCorrection): CorrectionOutcome {
  validate(correction);

  const fromDocument = previous.extractionMethod === "qr" || previous.extractionMethod === "qr+ai" || previous.extractionMethod === "xml";
  const changes: FieldChange[] = [];
  for (const field of Object.keys(correction) as CorrectionField[]) {
    const next = correction[field];
    if (next === undefined) continue;
    const before = field === "lineItems"
      ? previous.lineItems.map(({ description, quantity, grossAmount, vatRate, category }) => ({ description, quantity, grossAmount, vatRate, category }))
      : previous[field];
    const after = field === "lineItems"
      ? (next as ReceiptCorrectionLine[]).map((line) => ({
        description: line.description.trim(), quantity: line.quantity ?? null, grossAmount: grossCents(line) / 100, vatRate: line.vatRate, category: line.category,
      }))
      : next;
    if (sameValue(before, after)) continue;
    if (fromDocument && AUTHORITATIVE_FIELDS.includes(field)) {
      throw new CorrectionError("Bu belgenin tutarları, VKN'si, numarası ve tarihi GİB karekodundan / e-Fatura dosyasından okundu; düzeltilemez.");
    }
    changes.push({ field, from: before, to: after });
  }
  if (changes.length === 0) throw new CorrectionError("Değişen bir alan yok.");

  const changed = new Set(changes.map((change) => change.field));
  const pick = <K extends CorrectionField>(field: K, fallback: NonNullable<ReceiptCorrection[K]> | null) =>
    (changed.has(field) ? correction[field] ?? null : fallback) as ReceiptCorrection[K] | null;

  let lineItems = previousLines(previous);
  let grandTotal = previous.grandTotal;
  let subtotal: number | null = previous.subtotal;
  let vatTotal: number | null = previous.vatTotal;
  if (changed.has("lineItems")) {
    const lines = correction.lineItems ?? [];
    lineItems = lines.map((line) => ({
      description: line.description.trim(), quantity: line.quantity ?? null, grossAmount: grossCents(line) / 100,
      vatRate: line.vatRate, category: line.category, isAlcoholOrPersonal: line.category === "alcohol" || line.category === "personal",
    }));
    // Müşavirin girdiği satırlar belgenin kendisidir: toplamlar satırlardan kodla hesaplanır.
    const amounts = lines.map((line) => calculateLine(grossCents(line), line.vatRate));
    const grand = amounts.reduce((sum, amount) => sum + amount.gross, 0);
    const vat = amounts.reduce((sum, amount) => sum + amount.vat, 0);
    grandTotal = grand / 100;
    vatTotal = vat / 100;
    subtotal = (grand - vat) / 100;
  }

  const extracted: ExtractedReceipt = {
    documentType: pick("documentType", previous.documentType) ?? previous.documentType,
    hasNonFiscalNotice: previous.hasNonFiscalNotice,
    merchantName: pick("merchantName", previous.merchantName || null),
    merchantVkn: pick("merchantVkn", previous.merchantVkn || null),
    receiptNo: pick("receiptNo", previous.receiptNo || null),
    receiptDate: pick("receiptDate", previous.receiptDate || null),
    plateDetected: pick("plateDetected", previous.plateDetected),
    paymentMethod: pick("paymentMethod", previous.paymentMethod) ?? "unknown",
    cardLast4: pick("cardLast4", previous.cardLast4),
    // Müşavir belgeyi kendi gözüyle okudu: okunabilirlik eşiği artık engel değil.
    readabilityScore: 100,
    lineItems,
    subtotal,
    vatTotal,
    grandTotal,
    naceFit: hasFlag(previous, "NACE_MISMATCH") ? "suspicious" : "fit",
    shortTurkishExplanation: explanationOf(previous),
  };

  // Karekod / XML kanıtı saklanmaz; önceki çıktıdan aynı sonucu verecek biçimde yeniden kurulur.
  const evidence: QrInvoiceEvidence | undefined = fromDocument ? {
    buyerTaxId: hasFlag(previous, "INVOICE_BUYER_UNVERIFIED") ? "" : input.company.vkn.replace(/\s/g, ""),
    invoiceType: hasFlag(previous, "INVOICE_TYPE_REQUIRES_REVIEW") ? "DIGER" : "SATIS",
    lines: previous.lineItems.map((line) => ({ net: cents(line.netAmount), vat: cents(line.vatAmount), gross: cents(line.grossAmount) })),
    taxInclusive: cents(previous.grandTotal),
  } : undefined;

  const evaluated = evaluateReceipt(input, extracted, undefined, evidence);
  const flags: ReceiptFlag[] = [...evaluated.flags, ...previous.flags.filter((flag) => CARRIED_FLAGS.includes(flag.code))];
  const status = evaluated.status === "pre_approved" && flags.some((flag) => flag.severity === "warning") ? "needs_review" : evaluated.status;

  return {
    result: {
      ...evaluated,
      flags,
      status,
      id: previous.id,
      companyId: previous.companyId,
      source: previous.source,
      imageUrl: previous.imageUrl,
      imageHash: previous.imageHash,
      createdAt: previous.createdAt,
      extractionMethod: previous.extractionMethod,
      aiUsage: previous.aiUsage ?? null,
    },
    changes,
  };
}
