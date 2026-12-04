import type { ReceiptAnalysisResult } from "@/lib/types";

export const INVALID_RECEIPT_APPROVAL_MESSAGE = "Hatalı fiş onaylanamaz. Geçerli belgeyi yeniden yükleyin.";

export function isInvalidReceipt(receipt: Pick<ReceiptAnalysisResult, "status" | "flags">): boolean {
  return receipt.status === "invalid" || receipt.flags.some((flag) => flag.severity === "error");
}

export function canBulkApproveReceipt(receipt: Pick<ReceiptAnalysisResult, "status" | "flags">): boolean {
  return receipt.status === "pre_approved" && !isInvalidReceipt(receipt);
}
