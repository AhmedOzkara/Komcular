import { randomUUID } from "node:crypto";
import { prepareReceiptDocument, sniffDocument, type PreparedDocument, type PreparedPage } from "./media/prepareDocument.ts";
import { extractReceiptsWithMuseGlimmer, type MusePage, type MuseUsage } from "./museGlimmerClient.ts";
import { parseEArchiveQr } from "./qr/parseEArchiveQr.ts";
import { evaluateReceipt, findImageDuplicate } from "./taxEngine.ts";
import type { CoreAnalyzeInput, ExtractedReceipt, ReceiptAnalysisResult } from "./types.ts";

export type { CoreAnalyzeInput, ReceiptAnalysisResult } from "./types.ts";
export { MAX_PDF_PAGES, UnsupportedDocumentError, prepareReceiptDocument, sniffDocument } from "./media/prepareDocument.ts";
export type { DocumentKind, PreparedDocument, PreparedPage } from "./media/prepareDocument.ts";

type ExtractEArchiveQr = typeof import("./qr/extractEArchiveQr.ts").extractEArchiveQr;

let qrExtractor: Promise<ExtractEArchiveQr | null> | undefined;

async function extractReceiptFromQr(page: MusePage) {
  qrExtractor ??= import("./qr/extractEArchiveQr.ts").then(({ extractEArchiveQr }) => extractEArchiveQr, (error: NodeJS.ErrnoException) => {
    // Backend-only installs can continue to use Core with Muse until QR dependencies are installed.
    if (error.code === "MODULE_NOT_FOUND" || error.code === "ERR_MODULE_NOT_FOUND") return null;
    throw error;
  });
  return (await qrExtractor)?.(page) ?? null;
}

const toMusePage = (page: PreparedPage): MusePage => ({ imageBase64: page.bytes.toString("base64"), mimeType: page.mimeType });

/** Hazırlanmış belge verilmediyse girişteki dosya hazırlanır; tanınmayan içerik eskisi gibi doğrudan Muse'a gider. */
async function analysisPages(input: CoreAnalyzeInput, prepared?: PreparedDocument): Promise<{ pages: MusePage[]; qrPayloads: string[] }> {
  if (prepared) return { pages: prepared.pages.map(toMusePage), qrPayloads: prepared.qrPayloads };
  const bytes = Buffer.from(input.imageBase64.replace(/\s/g, ""), "base64");
  if (!sniffDocument(bytes)) return { pages: [{ imageBase64: input.imageBase64, mimeType: input.mimeType }], qrPayloads: [] };
  const document = await prepareReceiptDocument(bytes);
  return { pages: document.pages.map(toMusePage), qrPayloads: document.qrPayloads };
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
 * e-Arşiv karekodu okunursa yapay zekâ çağrılmaz. Her fiş vergi motorunda ayrı değerlendirilir.
 */
export async function analyzeReceiptsWithCore(input: CoreAnalyzeInput, prepared?: PreparedDocument): Promise<ReceiptAnalysisResult[]> {
  const duplicate = findImageDuplicate(input);
  if (duplicate) {
    return [{ id: `rcp_${randomUUID()}`, source: "web_upload", imageUrl: "", createdAt: new Date().toISOString(),
      ...evaluateReceipt(input, null, duplicate) }];
  }

  const { pages, qrPayloads } = await analysisPages(input, prepared);
  const fromPdf = qrPayloads.map(parseEArchiveQr).filter((qr) => qr !== null);
  const qrs = fromPdf.length > 0 ? fromPdf : pages.length === 1 ? [await extractReceiptFromQr(pages[0])].filter((qr) => qr !== null) : [];
  const uniqueQrs = qrs.filter((qr, index) => qrs.findIndex((other) => other.receipt.receiptNo === qr.receipt.receiptNo) === index);
  if (uniqueQrs.length > 0) {
    return uniqueQrs.map((qr) => result(input, qr.receipt, { extractionMethod: "qr", aiUsage: null }, qr));
  }

  const usages: MuseUsage[] = [];
  const receipts = await extractReceiptsWithMuseGlimmer(input, pages, (usage) => usages.push(usage));
  const count = Math.max(1, receipts.length);
  const share = (key: "promptTokens" | "completionTokens") => Math.round(usages.reduce((sum, usage) => sum + (usage[key] ?? 0), 0) / count);
  const aiUsage = usages.length > 0
    ? { promptTokens: share("promptTokens"), completionTokens: share("completionTokens"), latencyMs: usages.reduce((sum, usage) => sum + usage.latencyMs, 0) }
    : null;
  if (receipts.length === 0) return [result(input, null, { extractionMethod: "ai", aiUsage })];
  return receipts.map((receipt) => result(input, receipt, { extractionMethod: "ai", aiUsage }));
}

/** API sözleşmesindeki tek fişlik giriş noktası: yüklemedeki ilk fişi döner. */
export async function analyzeReceiptWithCore(input: CoreAnalyzeInput): Promise<ReceiptAnalysisResult> {
  const [first] = await analyzeReceiptsWithCore(input);
  return first;
}
