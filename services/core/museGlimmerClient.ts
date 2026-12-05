import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { parseEnv } from "node:util";
import { receiptExtractionPrompt } from "./prompts/receiptExtraction.ts";
import { documentTypes, lineCategories, paymentMethods } from "./types.ts";
import type { CoreAnalyzeInput, ExtractedLine, ExtractedReceipt } from "./types.ts";

const DEFAULT_API_URL = "https://integrate.api.nvidia.com/v1";
const DEFAULT_MODEL = "meta/muse-glimmer-30b";
// Uzun fişlerde Muse Glimmer yanıtı 25 saniyeyi aşabiliyor (gerçek fiş ölçümü: medyan ~12 sn, uzun fişlerde 25 sn üstü).
const TIMEOUT_MS = 45_000;
const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);
const RETRY_DELAYS_MS = [1000, 3000];
const MAX_ATTEMPTS = 3;
const MUSE_ENV_NAMES = ["MUSE_GLIMMER_API_URL", "MUSE_GLIMMER_API_KEY", "MUSE_GLIMMER_MODEL"] as const;

export interface MuseUsage {
  promptTokens: number | null;
  completionTokens: number | null;
  costUsd: number | null;
  latencyMs: number;
}

interface ChatCompletion {
  choices?: Array<{ message?: { content?: unknown }; finish_reason?: unknown }>;
  usage?: { prompt_tokens?: unknown; completion_tokens?: unknown; cost?: unknown };
}

function readDotEnv() {
  // The API can be launched from the repository root or its own package.
  let directory = process.cwd();
  while (true) {
    try {
      return parseEnv(readFileSync(join(directory, ".env"), "utf8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    const parent = dirname(directory);
    if (parent === directory) return {};
    directory = parent;
  }
}

export function museSettings() {
  const fileEnv: Partial<Record<typeof MUSE_ENV_NAMES[number], string>> =
    MUSE_ENV_NAMES.some((name) => process.env[name] === undefined) ? readDotEnv() : {};
  const getEnv = (name: typeof MUSE_ENV_NAMES[number]) => (process.env[name] ?? fileEnv[name])?.trim();
  const key = getEnv("MUSE_GLIMMER_API_KEY");
  if (!key) throw new Error("MUSE_GLIMMER_API_KEY yapılandırılmamış.");
  const url = new URL(getEnv("MUSE_GLIMMER_API_URL") || DEFAULT_API_URL);
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("MUSE_GLIMMER_API_URL bir HTTP(S) adresi olmalı.");
  }
  const path = url.pathname.replace(/\/+$/, "");
  url.pathname = path.endsWith("/chat/completions") ? path : `${path}/chat/completions`;
  return { key, url, model: getEnv("MUSE_GLIMMER_MODEL") || DEFAULT_MODEL };
}

function jsonObject(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("JSON nesnesi bekleniyor.");
  }
  return value as Record<string, unknown>;
}

function nullableText(value: unknown) {
  if (value === null) return null;
  if (typeof value !== "string") throw new Error("Metin alanı geçersiz.");
  return value.trim() || null;
}

function nullableNumber(value: unknown) {
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error("Sayı alanı geçersiz.");
  return value;
}

function enumValue<T extends string>(value: unknown, options: readonly T[]): T {
  const match = options.find((option) => value === option);
  if (match === undefined) throw new Error("JSON seçim alanı geçersiz.");
  return match;
}

function parseLine(value: unknown): ExtractedLine {
  const row = jsonObject(value);
  const description = nullableText(row.description);
  const vatRate = nullableNumber(row.vatRate);
  if (!description || typeof row.isAlcoholOrPersonal !== "boolean" ||
      (vatRate !== null && (vatRate < 0 || vatRate > 100))) {
    throw new Error("Fiş satırı geçersiz.");
  }
  return {
    description,
    quantity: nullableNumber(row.quantity),
    grossAmount: nullableNumber(row.grossAmount),
    vatRate,
    category: enumValue(row.category, lineCategories),
    isAlcoholOrPersonal: row.isAlcoholOrPersonal,
  };
}

function optionalText(value: unknown) {
  return value === undefined ? null : nullableText(value);
}

/** Türk belgelerindeki gün/ay/yıl tarihini kodla ISO biçimine çevirir; ay ile gün yer değiştirmez. */
export function normalizeReceiptDate(value: string | null): string | null {
  if (!value) return null;
  const text = value.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const turkish = /^(\d{1,2})\s*[./-]\s*(\d{1,2})\s*[./-]\s*(\d{4}|\d{2})(?!\d)/.exec(text);
  const [year, month, day] = iso ? [iso[1], iso[2], iso[3]]
    : turkish ? [turkish[3].length === 2 ? `20${turkish[3]}` : turkish[3], turkish[2].padStart(2, "0"), turkish[1].padStart(2, "0")]
    : [];
  if (!year) return null;
  const date = `${year}-${month}-${day}`;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : null;
}

/** Bir görselde en fazla bu kadar fiş işlenir; fazlası yanlış bölünmüş bir yanıttır. */
const MAX_RECEIPTS_PER_UPLOAD = 10;

/** Yanıt `{ "receipts": [...] }` biçimindedir; eski tek fiş nesnesi biçimi de kabul edilir. */
function parseReceipts(content: unknown): ExtractedReceipt[] {
  if (typeof content !== "string") throw new Error("Muse Glimmer metin yanıtı eksik.");
  const cleaned = content.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, "$1");
  const payload = jsonObject(JSON.parse(cleaned));
  if (!("receipts" in payload)) return [parseReceipt(payload)];
  if (!Array.isArray(payload.receipts) || payload.receipts.length > MAX_RECEIPTS_PER_UPLOAD) {
    throw new Error("Fiş JSON yapısı geçersiz.");
  }
  return payload.receipts.map((receipt) => parseReceipt(jsonObject(receipt)));
}

function parseReceipt(receipt: Record<string, unknown>): ExtractedReceipt {
  const readabilityScore = nullableNumber(receipt.readabilityScore);
  if (!Array.isArray(receipt.lineItems) || typeof receipt.hasNonFiscalNotice !== "boolean" ||
      readabilityScore === null || readabilityScore < 0 || readabilityScore > 100) {
    throw new Error("Fiş JSON yapısı geçersiz.");
  }
  const merchantVkn = nullableText(receipt.merchantVkn)?.replace(/[\s.-]/g, "");
  const mersis = optionalText(receipt.merchantMersisNo)?.replace(/[\s.-]/g, "");
  const cardLast4 = nullableText(receipt.cardLast4);
  return {
    documentType: enumValue(receipt.documentType, documentTypes),
    documentTitle: optionalText(receipt.documentTitle),
    hasNonFiscalNotice: receipt.hasNonFiscalNotice,
    merchantName: nullableText(receipt.merchantName),
    merchantVkn: merchantVkn && /^\d{10,11}$/.test(merchantVkn) ? merchantVkn : null,
    merchantMersisNo: mersis && /^\d{15,16}$/.test(mersis) ? mersis : null,
    receiptNo: nullableText(receipt.receiptNo),
    receiptDate: normalizeReceiptDate(nullableText(receipt.receiptDate)),
    plateDetected: nullableText(receipt.plateDetected),
    paymentMethod: enumValue(receipt.paymentMethod, paymentMethods),
    cardLast4: cardLast4 && /^\d{4}$/.test(cardLast4) ? cardLast4 : null,
    readabilityScore,
    lineItems: receipt.lineItems.map(parseLine),
    subtotal: nullableNumber(receipt.subtotal),
    vatTotal: nullableNumber(receipt.vatTotal),
    grandTotal: nullableNumber(receipt.grandTotal),
    naceFit: enumValue(receipt.naceFit, ["fit", "suspicious", "mismatch"] as const),
    shortTurkishExplanation: nullableText(receipt.shortTurkishExplanation) ?? "",
  };
}

function shortProviderError(body: string, key: string) {
  let message = body.trim();
  try {
    const payload = JSON.parse(message) as {
      error?: string | { message?: unknown };
      message?: unknown;
      detail?: unknown;
      title?: unknown;
    } | string | null;
    if (typeof payload === "string") {
      message = payload;
    } else {
      const error = typeof payload?.error === "string" ? payload.error : payload?.error?.message;
      const detail = Array.isArray(payload?.detail) ? payload.detail[0]?.msg : payload?.detail;
      message = [error, payload?.message, detail, payload?.title]
        .find((value): value is string => typeof value === "string" && value.trim().length > 0) ?? "";
    }
  } catch {
    // Ignore gateway HTML and incomplete structured bodies.
    if (/^[<{\[]/.test(message)) return "";
  }
  const sanitized = message.replaceAll(key, "[GİZLİ]")
    .replace(/data:image\/[^\s,;]+;base64,[A-Za-z0-9+/=]+/gi, "[GÖRSEL]")
    .replace(/\s+/g, " ").trim();
  return sanitized.length > 240 ? `${sanitized.slice(0, 239)}…` : sanitized;
}

function pollNvidia(requestId: string, authorization: string, signal: AbortSignal) {
  const url = `https://api.nvcf.nvidia.com/v2/nvcf/pexec/status/${requestId}`;
  return fetch(url, { method: "GET", headers: { Authorization: authorization }, signal, redirect: "error" });
}

async function waitForCompletion(response: Response, requestId: string | null, authorization: string, signal: AbortSignal) {
  while (response.status === 202) {
    if (!requestId) {
      throw new Error("Muse Glimmer isteği henüz tamamlanmadı ve durum adresi belirlenemedi.");
    }
    await response.body?.cancel();
    await delay(250, undefined, { signal });
    response = await pollNvidia(requestId, authorization, signal);
  }
  return response;
}

function retryAfterMs(header: string | null, fallbackMs: number) {
  const value = header?.trim();
  if (!value) return fallbackMs;
  if (/^\d+(?:\.\d+)?$/.test(value)) return Number(value) * 1000;
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : fallbackMs;
}

function tokenCount(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export interface MusePage {
  imageBase64: string;
  mimeType: string;
}

/** Tek fiş bekleyen çağıranlar için: görseldeki ilk fiş. */
export async function extractReceiptWithMuseGlimmer(
  input: CoreAnalyzeInput,
  onUsage?: (usage: MuseUsage) => void,
): Promise<ExtractedReceipt> {
  const [receipt] = await extractReceiptsWithMuseGlimmer(input, undefined, onUsage);
  if (!receipt) throw new Error("Muse Glimmer görselde fiş bulamadı.");
  return receipt;
}

/**
 * Görseldeki (veya PDF sayfalarındaki) her fişi ayrı ayrı okur. `pages` verilmezse girişteki tek görsel kullanılır.
 * Görselde fiş yoksa boş dizi döner.
 */
export async function extractReceiptsWithMuseGlimmer(
  input: CoreAnalyzeInput,
  pages: MusePage[] = [{ imageBase64: input.imageBase64, mimeType: input.mimeType }],
  onUsage?: (usage: MuseUsage) => void,
): Promise<ExtractedReceipt[]> {
  const images = pages.map((page) => {
    const mimeType = page.mimeType.trim().toLowerCase().replace(/^image\/jpg$/, "image/jpeg");
    const base64 = page.imageBase64.replace(/\s/g, "");
    if (!/^image\/(jpeg|png|webp)$/.test(mimeType) || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
      throw new Error("JPEG, PNG veya WebP biçiminde base64 fiş fotoğrafı gerekli.");
    }
    return { type: "image_url", image_url: { url: `data:${mimeType};base64,${base64}` } };
  });
  if (images.length === 0) throw new Error("Okunacak görsel yok.");
  const { model, key, url } = museSettings();
  const nvidia = url.origin === "https://integrate.api.nvidia.com";
  const openRouter = url.origin === "https://openrouter.ai";
  const authorization = `Bearer ${key}`;
  const body = JSON.stringify({
    model,
    temperature: 0,
    // Akıl yürütme token'ları da bu sınırdan harcanır; uzun market fişlerinde 4096 token JSON bitmeden tükeniyordu.
    max_tokens: 8192,
    ...(nvidia && model === DEFAULT_MODEL ? { chat_template_kwargs: { reasoning_strength: "low" } } : {}),
    messages: [
      { role: "system", content: receiptExtractionPrompt },
      { role: "user", content: [
        { type: "text", text: `Mükellef faaliyeti: ${JSON.stringify({ naceCode: input.company.naceCode, naceDescription: input.company.naceDescription })}` },
        ...(images.length > 1
          ? [{ type: "text", text: `Aşağıdaki ${images.length} görsel aynı PDF dosyasının sırayla sayfalarıdır.` }]
          : []),
        ...images,
      ] },
    ],
  });

  const startedAt = performance.now();
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let transientRetries = 0;
  let retriedInvalidJson = false;
  let requestId: string | null = null;
  let requestStartedAt = startedAt;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      if (!requestId) requestStartedAt = performance.now();
      const submitted: Response = requestId ? await pollNvidia(requestId, authorization, signal) : await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: authorization },
        body,
        signal,
        redirect: "error",
      });
      if (submitted.status === 202 && nvidia && requestId === null) {
        const id: string | null = submitted.headers.get("NVCF-REQID");
        if (id && /^[\w-]+$/.test(id)) requestId = id;
      }
      const response = await waitForCompletion(submitted, requestId, authorization, signal);
      if (!response.ok) {
        let waitExceedsDeadline = false;
        if (attempt < MAX_ATTEMPTS && RETRYABLE_STATUS.has(response.status)) {
          const waitMs = retryAfterMs(response.headers.get("Retry-After"), RETRY_DELAYS_MS[transientRetries]);
          waitExceedsDeadline = performance.now() - startedAt + waitMs >= TIMEOUT_MS;
          if (!waitExceedsDeadline) {
            await response.body?.cancel();
            if (waitMs > 0) await delay(waitMs, undefined, { signal });
            transientRetries++;
            continue;
          }
        }
        const detail = shortProviderError(await response.text().catch(() => ""), key);
        const message = `Muse Glimmer HTTP ${response.status} hatası${detail ? `: ${detail}` : "."}`;
        throw new Error(waitExceedsDeadline ? `${message} Sağlayıcının bekleme süresi ${TIMEOUT_MS / 1000} saniyelik istek sınırını aşıyor.` : message);
      }
      requestId = null;
      const completion = await response.json().catch(() => null) as ChatCompletion | null;
      signal.throwIfAborted();
      const cost = completion?.usage?.cost;
      onUsage?.({
        promptTokens: tokenCount(completion?.usage?.prompt_tokens),
        completionTokens: tokenCount(completion?.usage?.completion_tokens),
        costUsd: openRouter && typeof cost === "number" && Number.isFinite(cost) && cost >= 0 ? cost : null,
        latencyMs: Math.round(performance.now() - requestStartedAt),
      });
      try {
        return parseReceipts(completion?.choices?.[0]?.message?.content);
      } catch {
        // Token sınırında kesilen yanıt aynı istekle tekrarlanınca yine kesilir; süre ve kota boşa harcanmaz.
        if (completion?.choices?.[0]?.finish_reason === "length") {
          throw new Error("Muse Glimmer yanıtı uzunluk sınırında kesildi; fişin daha yakından çekilmiş fotoğrafını gönderin.");
        }
        if (retriedInvalidJson || attempt === MAX_ATTEMPTS) throw new Error("Muse Glimmer okunabilir fiş JSON'u döndürmedi.");
        retriedInvalidJson = true;
      }
    } catch (error) {
      if (signal.aborted) throw new Error("Muse Glimmer isteği zaman aşımına uğradı.");
      throw error;
    }
  }
  throw new Error("Muse Glimmer fiş okuması tamamlanamadı.");
}
