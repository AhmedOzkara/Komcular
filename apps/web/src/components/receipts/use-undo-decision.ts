"use client";

import { useCallback } from "react";
import { api, errorText, isEndpointMissing } from "@/lib/api";
import { RECEIPT_STATUS } from "@/lib/labels";
import type { ReceiptAnalysisResult } from "@/lib/types";
import { useApp } from "../app-provider";

type ReceiptRef = Pick<ReceiptAnalysisResult, "id" | "merchantName">;

const MISSING = {
  tone: "warning" as const,
  title: "Geri alma henüz kullanılamıyor",
  description: "Sunucuda kararı geri alma özelliği yok (#23). Fişi açıp yeni karar verebilirsiniz.",
};

/** Müşavirin kararını geri alır (POST /api/receipts/:id/undo-decision). Fiş ilk karardan önceki durumuna döner. */
export function useUndoDecision() {
  const { refresh, toast } = useApp();

  /** Tek fiş. Başarılıysa geri dönen fişi verir. */
  const undo = useCallback(
    async (receipt: ReceiptRef): Promise<ReceiptAnalysisResult | null> => {
      try {
        const restored = await api.undoDecision(receipt.id);
        toast({
          tone: "info",
          title: "Karar geri alındı",
          description: `${receipt.merchantName} yeniden “${RECEIPT_STATUS[restored.status]?.label ?? restored.status}”.`,
        });
        refresh();
        return restored;
      } catch (e) {
        toast(isEndpointMissing(e) ? MISSING : { tone: "error", title: "Karar geri alınamadı", description: errorText(e) });
        return null;
      }
    },
    [refresh, toast],
  );

  /** Toplu onayı ya da reddi geri alır; kararı olmayan (409) fişler sessizce atlanır. */
  const undoMany = useCallback(
    async (ids: string[]): Promise<number> => {
      let restored = 0;
      for (const id of ids) {
        try {
          await api.undoDecision(id);
          restored++;
        } catch (e) {
          if (isEndpointMissing(e)) {
            toast(MISSING);
            return restored;
          }
        }
      }
      toast({ tone: "info", title: `${restored} fişin kararı geri alındı`, description: "Fişler kararı verilmeden önceki durumuna döndü." });
      refresh();
      return restored;
    },
    [refresh, toast],
  );

  return { undo, undoMany };
}
