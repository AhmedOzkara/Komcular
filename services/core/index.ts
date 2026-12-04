import { randomUUID } from "node:crypto";
import { extractReceiptWithMuseGlimmer } from "./museGlimmerClient.ts";
import { evaluateReceipt, findImageDuplicate } from "./taxEngine.ts";
import type { CoreAnalyzeInput, ReceiptAnalysisResult } from "./types.ts";

export type { CoreAnalyzeInput, ReceiptAnalysisResult } from "./types.ts";

type ExtractEArchiveQr = typeof import("./qr/extractEArchiveQr.ts").extractEArchiveQr;

let qrExtractor: Promise<ExtractEArchiveQr | null> | undefined;

async function extractReceiptFromQr(input: CoreAnalyzeInput) {
  qrExtractor ??= import("./qr/extractEArchiveQr.ts").then(({ extractEArchiveQr }) => extractEArchiveQr, (error: NodeJS.ErrnoException) => {
    // Backend-only installs can continue to use Core with Muse until QR dependencies are installed.
    if (error.code === "MODULE_NOT_FOUND" || error.code === "ERR_MODULE_NOT_FOUND") return null;
    throw error;
  });
  return (await qrExtractor)?.(input) ?? null;
}

export async function analyzeReceiptWithCore(input: CoreAnalyzeInput): Promise<ReceiptAnalysisResult> {
  const duplicate = findImageDuplicate(input);
  const qr = duplicate ? null : await extractReceiptFromQr(input);
  const receipt = duplicate ? null : qr?.receipt ?? await extractReceiptWithMuseGlimmer(input);

  return {
    id: `rcp_${randomUUID()}`,
    // Upload metadata is supplied by the API layer, which owns storage and request source.
    source: "web_upload",
    imageUrl: "",
    createdAt: new Date().toISOString(),
    ...evaluateReceipt(input, receipt, duplicate, qr ?? undefined),
  };
}
