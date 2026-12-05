import { randomUUID } from "node:crypto";
import { prepareReceiptDocument, sniffDocument, type PreparedDocument, type PreparedPage } from "./media/prepareDocument.ts";
import { extractReceiptsWithMuseGlimmer, type MusePage, type MuseUsage } from "./museGlimmerClient.ts";
import { EInvoiceError, parseUblInvoice } from "./einvoice/parseUblInvoice.ts";
import { parseEArchiveQr } from "./qr/parseEArchiveQr.ts";
import { evaluateReceipt, findImageDuplicate } from "./taxEngine.ts";
import type { CoreAnalyzeInput, ExtractedReceipt, ReceiptAnalysisResult } from "./types.ts";

export type { CoreAnalyzeInput, ReceiptAnalysisResult } from "./types.ts";
export { MAX_PDF_PAGES, UnsupportedDocumentError, prepareReceiptDocument, sniffDocument } from "./media/prepareDocument.ts";
export type { DocumentKind, PreparedDocument, PreparedPage } from "./media/prepareDocument.ts";
export { extractPdfTextLines } from "./media/pdfText.ts";
export type { PdfTextCell, PdfTextLine } from "./media/pdfText.ts";
export { EInvoiceError, categorizeItem, decodeXml, looksLikeUblInvoice, parseUblInvoice } from "./einvoice/parseUblInvoice.ts";
export { SummaryRejectedError, unknownNumbers, writeCompanySummaryWithMuse } from "./summary/companySummary.ts";
export type { AiCompanySummary } from "./summary/companySummary.ts";
export { CorrectionError, VALID_VAT_RATES, correctReceiptWithCore } from "./correction/correctReceipt.ts";
export type { CorrectionOutcome, FieldChange, ReceiptCorrection, ReceiptCorrectionLine } from "./correction/correctReceipt.ts";

type QrModule = typeof import("./qr/extractEArchiveQr.ts");
type EArchiveQr = import("./qr/extractEArchiveQr.ts").EArchiveQr;
type EArchiveQrScan = import("./qr/extractEArchiveQr.ts").EArchiveQrScan;

let qrScanner: Promise<QrModule["scanEArchiveQrs"] | null> | undefined;

async function scanImageQrs(page: MusePage): Promise<EArchiveQrScan> {
  qrScanner ??= import("./qr/extractEArchiveQr.ts").then(({ scanEArchiveQrs }) => scanEArchiveQrs, (error: NodeJS.ErrnoException) => {
    // Backend-only installs can continue to use Core with Muse until QR dependencies are installed.
    if (error.code === "MODULE_NOT_FOUND" || error.code === "ERR_MODULE_NOT_FOUND") return null;
    throw error;
  });
  return (await (await qrScanner)?.(page)) ?? { receipts: [], qrOnly: false };
}

const toMusePage = (page: PreparedPage): MusePage => ({ imageBase64: page.bytes.toString("base64"), mimeType: page.mimeType });

type AnalysisDocument = Pick<PreparedDocument, "qrPayloads"> & Partial<Pick<PreparedDocument, "kind" | "pagesNeedingAi">> & { pages: MusePage[] };

/** Hazırlanmış belge verilmediyse girişteki dosya hazırlanır; tanınmayan içerik eskisi gibi doğrudan Muse'a gider. */
async function analysisDocument(input: CoreAnalyzeInput, prepared?: PreparedDocument): Promise<AnalysisDocument> {
  const document = prepared ?? await (async () => {
    const bytes = Buffer.from(input.imageBase64.replace(/\s/g, ""), "base64");
    return sniffDocument(bytes) ? prepareReceiptDocument(bytes) : null;
  })();
  if (!document) return { pages: [{ imageBase64: input.imageBase64, mimeType: input.mimeType }], qrPayloads: [] };
  return { ...document, pages: document.pages.map(toMusePage) };
}

/**
 * Yüklemedeki e-Arşiv karekodları ve yapay zekânın gerekip gerekmediği. PDF'te karekodsuz sayfalar yalnızca faturanın
 * devamıysa ya da görsel yalnızca karekoddan oluşuyorsa belgede başka fiş yoktur; aksi hâlde aynı belgedeki karekodsuz
 * fişler için yapay zekâ da çalışır.
 */
async function documentQrs(document: AnalysisDocument): Promise<{ qrs: EArchiveQr[]; needsAi: boolean }> {
  let qrs = document.qrPayloads.map(parseEArchiveQr).filter((qr) => qr !== null);
  let needsAi: boolean;
  if (document.kind === "pdf") {
    needsAi = qrs.length === 0 || (document.pagesNeedingAi ?? document.pages.length - 1) > 0;
  } else {
    const scan = document.pages.length === 1 ? await scanImageQrs(document.pages[0]) : { receipts: [], qrOnly: false };
    qrs = scan.receipts;
    needsAi = !scan.qrOnly;
  }
  return { qrs: qrs.filter((qr, index) => qrs.findIndex((other) => other.receipt.receiptNo === qr.receipt.receiptNo) === index), needsAi };
}

const alphanumeric = (value: string | null | undefined) => (value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const digits = (value: string | null | undefined) => (value ?? "").replace(/\D/g, "");

/** Yapay zekânın okuduğu fiş, karekodu okunan faturanın kendisi mi (aynı belge iki kez kaydedilmesin). */
function sameDocument(qr: ExtractedReceipt, ai: ExtractedReceipt) {
  if (alphanumeric(ai.receiptNo) && alphanumeric(ai.receiptNo) === alphanumeric(qr.receiptNo)) return true;
  const sameVkn = !!digits(ai.merchantVkn) && digits(ai.merchantVkn) === digits(qr.merchantVkn);
  const sameTotal = ai.grandTotal !== null && qr.grandTotal !== null && Math.abs(ai.grandTotal - qr.grandTotal) <= 0.05;
  const sameDate = !!ai.receiptDate && ai.receiptDate === qr.receiptDate;
  return (sameVkn && (sameTotal || sameDate)) || (sameTotal && sameDate);
}

/** Tutarlar, KDV grupları, VKN, numara ve tarih karekoddan; karekodda olmayan bilgiler fotoğraftan alınır. */
function enrichQrReceipt(qr: ExtractedReceipt, ai: ExtractedReceipt): ExtractedReceipt {
  return {
    ...qr,
    merchantName: ai.merchantName ?? qr.merchantName,
    plateDetected: ai.plateDetected,
    paymentMethod: ai.paymentMethod,
    cardLast4: ai.cardLast4,
    naceFit: ai.naceFit,
    shortTurkishExplanation: `${ai.shortTurkishExplanation} Tutarlar ve KDV GİB karekodundan doğrulandı.`.trim(),
  };
}

function result(input: CoreAnalyzeInput, receipt: ExtractedReceipt | null, extra: Partial<ReceiptAnalysisResult>,
  evidence?: Parameters<typeof evaluateReceipt>[3]): ReceiptAnalysisResult {
  return {
    id: `rcp_${randomUUID()}`,
    // Upload metadata is supplied by the API layer, which owns storage and request source.
    source: "web_upload",
    imageUrl: "",
    createdAt: new Date().toISOString(),
    ...evaluateReceipt(input, receipt, undefined, evidence),
    ...extra,
  };
}

/**
 * Bir yüklemedeki tüm fişleri analiz eder: fotoğrafta yan yana çekilmiş fişler veya çok sayfalı PDF.
 * e-Arşiv karekodu belgenin tamamını kapsıyorsa yapay zekâ çağrılmaz; karekodlu bir fatura başka fişlerle aynı
 * fotoğraftaysa yapay zekâ tüm fişleri okur ve karekodlu fatura karekod verisiyle birleştirilir.
 * Her fiş vergi motorunda ayrı değerlendirilir.
 */
export async function analyzeReceiptsWithCore(input: CoreAnalyzeInput, prepared?: PreparedDocument): Promise<ReceiptAnalysisResult[]> {
  const duplicate = findImageDuplicate(input);
  if (duplicate) {
    return [{ id: `rcp_${randomUUID()}`, source: "web_upload", imageUrl: "", createdAt: new Date().toISOString(),
      ...evaluateReceipt(input, null, duplicate) }];
  }

  const document = await analysisDocument(input, prepared);
  const { qrs, needsAi } = await documentQrs(document);
  const qrOnly = () => qrs.map((qr) => result(input, qr.receipt, { extractionMethod: "qr", aiUsage: null }, qr));
  if (qrs.length > 0 && !needsAi) return qrOnly();

  const usages: MuseUsage[] = [];
  let receipts: ExtractedReceipt[];
  try {
    receipts = await extractReceiptsWithMuseGlimmer(input, document.pages, (usage) => usages.push(usage));
  } catch (error) {
    // Karekoddan okunan faturalar yapay zekâ hatasında kaybolmaz.
    if (qrs.length > 0) return qrOnly();
    throw error;
  }

  type Planned = { receipt: ExtractedReceipt | null; qr?: EArchiveQr; method: "qr" | "ai" | "qr+ai" };
  const unmatched = [...qrs];
  const planned: Planned[] = receipts.map((receipt) => {
    const index = unmatched.findIndex((qr) => sameDocument(qr.receipt, receipt));
    if (index < 0) return { receipt, method: "ai" };
    const [qr] = unmatched.splice(index, 1);
    return { receipt: enrichQrReceipt(qr.receipt, receipt), qr, method: "qr+ai" };
  });
  planned.push(...unmatched.map((qr): Planned => ({ receipt: qr.receipt, qr, method: "qr" })));
  if (planned.length === 0) planned.push({ receipt: null, method: "ai" });

  // Yapay zekâ maliyeti, onun okuduğu fişlere paylaştırılır (hiçbiri değilse tüm fişlere).
  const usedAi = planned.filter(({ method }) => method !== "qr");
  const payers = usedAi.length > 0 ? usedAi : planned;
  const share = (key: "promptTokens" | "completionTokens") => Math.round(usages.reduce((sum, usage) => sum + (usage[key] ?? 0), 0) / payers.length);
  const aiUsage = usages.length > 0
    ? { promptTokens: share("promptTokens"), completionTokens: share("completionTokens"), latencyMs: usages.reduce((sum, usage) => sum + usage.latencyMs, 0) }
    : null;
  return planned.map((item) => result(input, item.receipt, {
    extractionMethod: item.method, aiUsage: payers.includes(item) ? aiUsage : null,
  }, item.qr));
}

export interface EInvoiceDocument {
  /** Dosya adı (ZIP içindeki ad); hata mesajlarında kullanılır. */
  name: string;
  /** XML baytlarının SHA-256'sı: aynı dosya ikinci kez yüklenirse mükerrer yakalanır. */
  hash: string;
  xml: string;
}

export interface EInvoiceAnalysis {
  results: ReceiptAnalysisResult[];
  /** Okunamayan dosyalar ve nedenleri (ör. dövizli fatura, bozuk XML). */
  errors: Array<{ name: string; message: string }>;
}

/**
 * e-Fatura / e-Arşiv XML'leri (UBL-TR): yapay zekâ çağrılmaz, tutarlar faturadan birebir alınır ve vergi motorunda
 * karekodlu fatura gibi değerlendirilir. Aynı yüklemedeki faturalar birbirinin mükerreri olarak da yakalanır.
 */
export function analyzeEInvoicesWithCore(input: CoreAnalyzeInput, documents: EInvoiceDocument[]): EInvoiceAnalysis {
  const results: ReceiptAnalysisResult[] = [];
  const errors: EInvoiceAnalysis["errors"] = [];
  const fingerprints = [...input.existingFingerprints];
  for (const doc of documents) {
    const docInput: CoreAnalyzeInput = { ...input, imageHash: doc.hash, existingFingerprints: fingerprints };
    const duplicate = findImageDuplicate(docInput);
    let analysis: ReceiptAnalysisResult;
    if (duplicate) {
      analysis = { id: `rcp_${randomUUID()}`, source: "web_upload", imageUrl: "", createdAt: new Date().toISOString(),
        ...evaluateReceipt(docInput, null, duplicate), extractionMethod: "xml", aiUsage: null };
    } else {
      let parsed;
      try {
        parsed = parseUblInvoice(doc.xml);
      } catch (error) {
        errors.push({ name: doc.name, message: error instanceof EInvoiceError ? error.message : "XML okunamadı." });
        continue;
      }
      analysis = result(docInput, parsed.receipt, { extractionMethod: "xml", aiUsage: null }, parsed);
      if (parsed.supplierTaxId && parsed.supplierTaxId === input.company.vkn.replace(/\s/g, "")) {
        analysis.flags = [...analysis.flags, { code: "OWN_SALES_INVOICE", severity: "warning",
          message: "Bu fatura mükellefin kendi düzenlediği satış faturası; gider olarak işlenmez." }];
        if (analysis.status === "pre_approved") analysis.status = "needs_review";
      }
    }
    results.push(analysis);
    fingerprints.push({ receiptId: analysis.id, imageHash: doc.hash, merchantVkn: analysis.merchantVkn,
      receiptDate: analysis.receiptDate, receiptNo: analysis.receiptNo, grandTotal: analysis.grandTotal });
  }
  return { results, errors };
}

/** API sözleşmesindeki tek fişlik giriş noktası: yüklemedeki ilk fişi döner. */
export async function analyzeReceiptWithCore(input: CoreAnalyzeInput): Promise<ReceiptAnalysisResult> {
  const [first] = await analyzeReceiptsWithCore(input);
  return first;
}
