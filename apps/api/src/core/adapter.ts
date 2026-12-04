// services/core bağlantı noktası. CORE_MODE:
//   auto (varsayılan) → services/core/index.ts varsa analyzeReceiptWithCore, yoksa mock
//   core              → sadece gerçek core; yoksa sunucu başlamaz
//   mock              → her zaman mock (ör. demo sırasında Muse Glimmer kotası biterse)
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { config } from "../config";
import type { CoreAnalyzeInput, ReceiptAnalysisResult, ReceiptStatus } from "../types";
import { defterBeyanJournal, type CoreDefterBeyanEntry } from "./journal";
import { analyzeReceiptMock } from "./mockCore";

type CoreAnalyzeFn = (input: CoreAnalyzeInput) => Promise<ReceiptAnalysisResult>;
export type AdapterKind = "core" | "mock";

let coreFn: CoreAnalyzeFn | null = null;
let activeKind: AdapterKind = "mock";

export async function initCoreAdapter(): Promise<AdapterKind> {
  coreFn = null;
  activeKind = "mock";
  if (config.coreMode === "mock") return activeKind;

  if (!fs.existsSync(config.coreModulePath)) {
    if (config.coreMode === "core") {
      throw new Error(`CORE_MODE=core ancak core modülü bulunamadı: ${config.coreModulePath}`);
    }
    return activeKind;
  }

  try {
    const mod = await import(pathToFileURL(config.coreModulePath).href);
    const fn = mod.analyzeReceiptWithCore ?? mod.default?.analyzeReceiptWithCore;
    if (typeof fn !== "function") throw new Error("analyzeReceiptWithCore export'u bulunamadı.");
    coreFn = fn;
    activeKind = "core";
  } catch (err) {
    if (config.coreMode === "core") throw err;
    console.warn(`[core] services/core yüklenemedi, mock adapter kullanılacak: ${(err as Error).message}`);
  }
  return activeKind;
}

export const activeAdapter = (): AdapterKind => activeKind;

export async function analyzeReceipt(input: CoreAnalyzeInput, fileName?: string): Promise<ReceiptAnalysisResult> {
  const result = coreFn ? await coreFn(input) : await analyzeReceiptMock(input, fileName);
  return sanitize(result, input);
}

const AI_STATUSES = new Set<ReceiptStatus>(["pre_approved", "needs_review", "invalid"]);

/**
 * VUK Mük. Md. 227: AI hiçbir belgeyi kesin onaylayamaz/reddedemez; eksik diziler boş gelir.
 * İşletme defterinde core yevmiye yerine `defterBeyanEntries` döner; bunlar DB.* kayıtlarına çevrilir
 * (aksi halde müşavir onaylasa bile fiş muhasebe programına aktarılamaz).
 */
function sanitize(r: ReceiptAnalysisResult, input: CoreAnalyzeInput): ReceiptAnalysisResult {
  const lineItems = Array.isArray(r.lineItems) ? r.lineItems : [];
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
