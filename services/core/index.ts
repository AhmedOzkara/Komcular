import { randomUUID } from "node:crypto";
import { extractReceiptWithMuseGlimmer } from "./museGlimmerClient.ts";
import { evaluateReceipt, findImageDuplicate } from "./taxEngine.ts";
import type { CoreAnalyzeInput, ReceiptAnalysisResult } from "./types.ts";

export type { CoreAnalyzeInput, ReceiptAnalysisResult } from "./types.ts";

export async function analyzeReceiptWithCore(input: CoreAnalyzeInput): Promise<ReceiptAnalysisResult> {
  const duplicate = findImageDuplicate(input);
  const receipt = duplicate ? null : await extractReceiptWithMuseGlimmer(input);

  return {
    id: `rcp_${randomUUID()}`,
    // Upload metadata is supplied by the API layer, which owns storage and request source.
    source: "web_upload",
    imageUrl: "",
    createdAt: new Date().toISOString(),
    ...evaluateReceipt(input, receipt, duplicate),
  };
}
