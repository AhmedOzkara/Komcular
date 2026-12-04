import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { parseEnv } from "node:util";
import { receiptExtractionPrompt } from "./prompts/receiptExtraction.ts";
import { documentTypes, lineCategories, paymentMethods } from "./types.ts";
import type { CoreAnalyzeInput, ExtractedLine, ExtractedReceipt } from "./types.ts";

const DEFAULT_API_URL = "https://integrate.api.nvidia.com/v1";
const DEFAULT_MODEL = "meta/muse-glimmer-30b";
const TIMEOUT_MS = 25_000;
const MUSE_ENV_NAMES = ["MUSE_GLIMMER_API_URL", "MUSE_GLIMMER_API_KEY", "MUSE_GLIMMER_MODEL"] as const;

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

function museSettings() {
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

function parseReceipt(content: unknown): ExtractedReceipt {
  if (typeof content !== "string") throw new Error("Muse Glimmer metin yanıtı eksik.");
  const cleaned = content.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, "$1");
  const receipt = jsonObject(JSON.parse(cleaned));
  const readabilityScore = nullableNumber(receipt.readabilityScore);
  if (!Array.isArray(receipt.lineItems) || typeof receipt.hasNonFiscalNotice !== "boolean" ||
      readabilityScore === null || readabilityScore < 0 || readabilityScore > 100) {
    throw new Error("Fiş JSON yapısı geçersiz.");
  }
  const merchantVkn = nullableText(receipt.merchantVkn)?.replace(/\s/g, "");
  const cardLast4 = nullableText(receipt.cardLast4);
  return {
    documentType: enumValue(receipt.documentType, documentTypes),
    hasNonFiscalNotice: receipt.hasNonFiscalNotice,
    merchantName: nullableText(receipt.merchantName),
    merchantVkn: merchantVkn && /^\d{10,11}$/.test(merchantVkn) ? merchantVkn : null,
    receiptNo: nullableText(receipt.receiptNo),
    receiptDate: nullableText(receipt.receiptDate),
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

async function waitForCompletion(response: Response, nvidia: boolean, authorization: string, signal: AbortSignal) {
  const requestId = response.headers.get("NVCF-REQID");
  while (response.status === 202) {
    if (!nvidia || !requestId || !/^[\w-]+$/.test(requestId)) {
      throw new Error("Muse Glimmer isteği henüz tamamlanmadı ve durum adresi belirlenemedi.");
    }
    await response.body?.cancel();
    await delay(250, undefined, { signal });
    const url = `https://api.nvcf.nvidia.com/v2/nvcf/pexec/status/${requestId}`;
    response = await fetch(url, { method: "GET", headers: { Authorization: authorization }, signal, redirect: "error" });
  }
  return response;
}

export async function extractReceiptWithMuseGlimmer(input: CoreAnalyzeInput): Promise<ExtractedReceipt> {
  const mimeType = input.mimeType.trim().toLowerCase().replace(/^image\/jpg$/, "image/jpeg");
  const base64 = input.imageBase64.replace(/\s/g, "");
  if (!/^image\/(jpeg|png|webp)$/.test(mimeType) || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
    throw new Error("JPEG, PNG veya WebP biçiminde base64 fiş fotoğrafı gerekli.");
  }
  const { model, key, url } = museSettings();
  const nvidia = url.origin === "https://integrate.api.nvidia.com";
  const authorization = `Bearer ${key}`;
  const body = JSON.stringify({
    model,
    max_tokens: 4096,
    ...(nvidia && model === DEFAULT_MODEL ? { chat_template_kwargs: { reasoning_strength: "low" } } : {}),
    messages: [
      { role: "system", content: receiptExtractionPrompt },
      { role: "user", content: [
        { type: "text", text: `Mükellef faaliyeti: ${JSON.stringify({ naceCode: input.company.naceCode, naceDescription: input.company.naceDescription })}` },
        { type: "image_url", image_url: { url: `data:${mimeType};base64,${base64}` } },
      ] },
    ],
  });

  for (let attempt = 0; attempt < 2; attempt++) {
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    try {
      const submitted = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: authorization },
        body,
        signal,
        redirect: "error",
      });
      const response = await waitForCompletion(submitted, nvidia, authorization, signal);
      if (!response.ok) {
        const detail = shortProviderError(await response.text().catch(() => ""), key);
        throw new Error(`Muse Glimmer HTTP ${response.status} hatası${detail ? `: ${detail}` : "."}`);
      }
      try {
        const completion = await response.json() as { choices?: Array<{ message?: { content?: unknown } }> } | null;
        return parseReceipt(completion?.choices?.[0]?.message?.content);
      } catch (error) {
        if (signal.aborted) throw error;
        if (attempt === 1) throw new Error("Muse Glimmer okunabilir fiş JSON'u döndürmedi.");
      }
    } catch (error) {
      if (signal.aborted) throw new Error("Muse Glimmer isteği zaman aşımına uğradı.");
      throw error;
    }
  }
  throw new Error("Muse Glimmer fiş okuması tamamlanamadı.");
}
