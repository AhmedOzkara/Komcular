// services/core bağlantı noktası. CORE_MODE:
//   auto (varsayılan) → services/core/index.ts varsa analyzeReceiptWithCore, yoksa mock
//   core              → sadece gerçek core; yoksa sunucu başlamaz
//   mock              → her zaman mock (ör. demo sırasında Muse Glimmer kotası biterse)
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { config } from "../config";
import type { StatementPdfLine } from "../statementParser";
import type { CoreAnalyzeInput, PreparedUpload, ReceiptAnalysisResult, ReceiptStatus } from "../types";
import { defterBeyanJournal, type CoreDefterBeyanEntry } from "./journal";
import { ConcurrencyLimiter } from "./limiter";
import { analyzeReceiptMock } from "./mockCore";

type CoreAnalyzeFn = (input: CoreAnalyzeInput) => Promise<ReceiptAnalysisResult>;
type CoreAnalyzeManyFn = (input: CoreAnalyzeInput, prepared?: PreparedUpload) => Promise<ReceiptAnalysisResult[]>;
type CorePrepareFn = (bytes: Buffer) => Promise<PreparedUpload>;
export type AdapterKind = "core" | "mock";

let coreFn: CoreAnalyzeFn | null = null;
let coreManyFn: CoreAnalyzeManyFn | null = null;
let activeKind: AdapterKind = "mock";
let coreModule: Promise<Record<string, unknown> | null> | undefined;

/** services/core modülü tek sefer yüklenir; belge hazırlama (PDF/HEIC) mock modda da bu modülü kullanır. */
function loadCoreModule(): Promise<Record<string, unknown> | null> {
  coreModule ??= fs.existsSync(config.coreModulePath)
    ? import(pathToFileURL(config.coreModulePath).href).then((mod) => (mod.default?.analyzeReceiptWithCore ? mod.default : mod))
    : Promise.resolve(null);
  return coreModule;
}

export async function initCoreAdapter(): Promise<AdapterKind> {
  coreFn = null;
  coreManyFn = null;
  activeKind = "mock";
  coreModule = undefined;
  if (config.coreMode === "mock") return activeKind;

  if (!fs.existsSync(config.coreModulePath)) {
    if (config.coreMode === "core") {
      throw new Error(`CORE_MODE=core ancak core modülü bulunamadı: ${config.coreModulePath}`);
    }
    return activeKind;
  }

  try {
    const mod = await loadCoreModule();
    const fn = mod?.analyzeReceiptWithCore;
    if (typeof fn !== "function") throw new Error("analyzeReceiptWithCore export'u bulunamadı.");
    coreFn = fn as CoreAnalyzeFn;
    coreManyFn = typeof mod?.analyzeReceiptsWithCore === "function" ? (mod.analyzeReceiptsWithCore as CoreAnalyzeManyFn) : null;
    activeKind = "core";
  } catch (err) {
    coreModule = undefined;
    if (config.coreMode === "core") throw err;
    console.warn(`[core] services/core yüklenemedi, mock adapter kullanılacak: ${(err as Error).message}`);
  }
  return activeKind;
}

/** Yüklenen dosya desteklenmiyor veya açılamıyor (API 415 döner). */
export class UnsupportedUploadError extends Error {}

/**
 * Yüklenen dosyayı core ile analize hazırlar. Core yüklenemiyorsa null döner (yalnız JPG/PNG/WEBP işlenir).
 * Desteklenmeyen veya bozuk dosyada UnsupportedUploadError atar.
 */
export async function prepareUpload(bytes: Buffer): Promise<PreparedUpload | null> {
  const mod = await loadCoreModule().catch((err: Error) => {
    console.warn(`[core] Belge hazırlama yüklenemedi: ${err.message}`);
    return null;
  });
  const prepare = mod?.prepareReceiptDocument;
  if (typeof prepare !== "function") return null;
  try {
    return await (prepare as CorePrepareFn)(bytes);
  } catch (err) {
    if (err instanceof Error && err.name === "UnsupportedDocumentError") throw new UnsupportedUploadError(err.message);
    throw err;
  }
}

/**
 * Dijital PDF'in (banka ekstresi) metni satır satır (services/core extractPdfTextLines). Core yüklenemiyorsa null.
 * PDF açılamıyorsa UnsupportedUploadError atar.
 */
export async function extractPdfTextLines(bytes: Buffer): Promise<StatementPdfLine[] | null> {
  const mod = await loadCoreModule().catch(() => null);
  const extract = mod?.extractPdfTextLines;
  if (typeof extract !== "function") return null;
  try {
    return await (extract as (bytes: Buffer) => Promise<StatementPdfLine[]>)(bytes);
  } catch (err) {
    if (err instanceof Error && err.name === "UnsupportedDocumentError") throw new UnsupportedUploadError(err.message);
    throw err;
  }
}

export interface EInvoiceAnalysis {
  results: ReceiptAnalysisResult[];
  errors: Array<{ name: string; message: string }>;
}

/**
 * e-Fatura / e-Arşiv XML'leri (services/core analyzeEInvoicesWithCore). Yapay zekâ çağrılmaz; bu yüzden mock modda da
 * gerçek core'un deterministik okuyucusu kullanılır. Core yüklenemiyorsa null.
 */
export async function analyzeEInvoices(
  input: CoreAnalyzeInput,
  documents: Array<{ name: string; hash: string; xml: string }>,
): Promise<EInvoiceAnalysis | null> {
  const mod = await loadCoreModule().catch(() => null);
  const analyze = mod?.analyzeEInvoicesWithCore;
  if (typeof analyze !== "function") return null;
  const out = (analyze as (i: CoreAnalyzeInput, d: typeof documents) => EInvoiceAnalysis)(input, documents);
  return { results: out.results.map((r) => sanitize(r, input)), errors: out.errors };
}

export interface CoreCorrectionOutcome {
  result: ReceiptAnalysisResult;
  changes: Array<{ field: string; from: unknown; to: unknown }>;
}

/** Düzeltme geçersiz (API 400 döner). */
export class CorrectionRejectedError extends Error {}

/**
 * Müşavir düzeltmesi (#33, services/core correctReceiptWithCore): vergi motoru düzeltilmiş veriyle yeniden çalışır,
 * yapay zekâ çağrılmaz; bu yüzden mock modda da gerçek core'un deterministik motoru kullanılır. Core yoksa null.
 */
export async function correctReceipt(input: CoreAnalyzeInput, previous: ReceiptAnalysisResult, correction: unknown): Promise<CoreCorrectionOutcome | null> {
  const mod = await loadCoreModule().catch(() => null);
  const correct = mod?.correctReceiptWithCore;
  if (typeof correct !== "function") return null;
  try {
    const out = (correct as (i: CoreAnalyzeInput, p: ReceiptAnalysisResult, c: unknown) => CoreCorrectionOutcome)(input, previous, correction);
    return { result: sanitize(out.result, input), changes: out.changes };
  } catch (err) {
    if (err instanceof Error && err.name === "CorrectionError") throw new CorrectionRejectedError(err.message);
    throw err;
  }
}

export const activeAdapter = (): AdapterKind => activeKind;

export interface AiSummaryText {
  summary: string;
  nextSteps: string[];
}

/** Yapay zekânın yazdığı özet rakam denetiminden geçmedi veya biçimi bozuk (çağıran şablon özete döner). */
export class SummaryRejectedError extends Error {}

/**
 * Mükellef özeti (services/core writeCompanySummaryWithMuse): yalnız metin, rakamlar koddan gelir. Yalnızca gerçek
 * core etkinken ve Muse eşzamanlılık sınırından geçerek çağrılır. Core yoksa null.
 */
export async function writeCompanySummary(facts: unknown): Promise<AiSummaryText | null> {
  if (activeKind !== "core") return null;
  const mod = await loadCoreModule().catch(() => null);
  const write = mod?.writeCompanySummaryWithMuse;
  if (typeof write !== "function") return null;
  try {
    return await museLimiter.run(() => (write as (f: unknown) => Promise<AiSummaryText>)(facts));
  } catch (err) {
    if (err instanceof Error && err.name === "SummaryRejectedError") throw new SummaryRejectedError(err.message);
    throw err;
  }
}

/** Web yükleme ve WhatsApp webhook'u aynı sınırlayıcıyı paylaşır (tek giriş noktası: analyzeReceipt). */
export const museLimiter = new ConcurrencyLimiter(config.museMaxConcurrency, config.museQueueTimeoutMs);

/** Yüklemedeki tüm fişler (bir fotoğrafta birden çok fiş veya çok sayfalı PDF). Mock tek fiş döner. */
export async function analyzeReceipts(input: CoreAnalyzeInput, fileName?: string, prepared?: PreparedUpload): Promise<ReceiptAnalysisResult[]> {
  const core = coreFn;
  const many = coreManyFn;
  const results = !core ? [await analyzeReceiptMock(input, fileName)]
    : many ? await callCore(input, () => many(input, prepared))
    : [await callCore(input, () => core(input))];
  return results.map((result) => sanitize(result, input));
}

/**
 * Mükerrer kontrolü sıradan ÖNCE: aynı görsel bu mükellefe daha önce yüklendiyse core, Muse'u çağırmadan
 * mükerrer sonucu döner; bu istek sırada beklemez. Diğer tüm analizler eşzamanlılık sınırından geçer.
 */
function callCore<T>(input: CoreAnalyzeInput, run: () => Promise<T>): Promise<T> {
  const hash = input.imageHash.trim().toLowerCase(); // core'daki findImageDuplicate ile aynı karşılaştırma
  const sameImage = hash !== "" && input.existingFingerprints.some((f) => f.imageHash.trim().toLowerCase() === hash);
  return sameImage ? run() : museLimiter.run(run);
}

const AI_STATUSES = new Set<ReceiptStatus>(["pre_approved", "needs_review", "invalid"]);

/**
 * VUK Mük. Md. 227: AI hiçbir belgeyi kesin onaylayamaz/reddedemez; eksik diziler boş gelir.
 * İşletme defterinde core yevmiye yerine `defterBeyanEntries` döner; bunlar DB.* kayıtlarına çevrilir
 * (aksi halde müşavir onaylasa bile fiş muhasebe programına aktarılamaz).
 */
function sanitize(r: ReceiptAnalysisResult, input: CoreAnalyzeInput): ReceiptAnalysisResult {
  // Gerçek core okuyamadığı KDV oranı / miktar için null döner; arayüzde boş "%" görünmesin.
  const lineItems = (Array.isArray(r.lineItems) ? r.lineItems : []).map((l) => ({
    ...l,
    vatRate: l.vatRate ?? 0,
    quantity: l.quantity ?? 1,
  }));
  let journalEntries = Array.isArray(r.journalEntries) ? r.journalEntries : [];
  const defterBeyan = (r as { defterBeyanEntries?: unknown }).defterBeyanEntries;
  if (input.company.ledgerType === "isletme" && journalEntries.length === 0 && Array.isArray(defterBeyan)) {
    const { companyCardLast4 } = input.company;
    journalEntries = defterBeyanJournal(defterBeyan as CoreDefterBeyanEntry[], lineItems, r.paymentMethod, r.cardLast4, companyCardLast4);
  }
  return {
    ...r,
    status: AI_STATUSES.has(r.status) ? r.status : r.status === "approved" ? "pre_approved" : "needs_review",
    lineItems,
    flags: Array.isArray(r.flags) ? r.flags : [],
    journalEntries,
  };
}
