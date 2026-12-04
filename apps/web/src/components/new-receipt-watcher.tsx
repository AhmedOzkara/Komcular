"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { api } from "@/lib/api";
import type { Company } from "@/lib/types";
import { useApp } from "./app-provider";

/** Sekme açıkken mükellef sayaçlarına bakma aralığı. Yalnızca GET /api/companies; Muse Glimmer çağrılmaz. */
export const NEW_RECEIPT_POLL_MS = 20_000;
/** Bu panelden yapılan bir işlemin hemen ardından gelen artış "yeni fiş" sayılmaz (kendi yüklememiz). */
const LOCAL_CHANGE_GRACE_MS = 5_000;

/** Mükellefe ulaşmış toplam belge (reddedilenler hariç). Yeni fiş bu kovalardan birine düşer. */
function receivedTotals(companies: Company[]): Map<string, number> {
  return new Map(
    companies.map((c) => [c.id, c.counts.preApproved + c.counts.needsReview + c.counts.invalid + c.counts.approved]),
  );
}

/**
 * WhatsApp'tan (ya da başka bir pencereden) yeni fiş geldiğinde bildirim gösterir ve sayfaları yeniler.
 * Arka plandaki sekmede sorgu yapmaz; sekmeye dönülünce hemen bir kez bakar.
 */
export function NewReceiptWatcher() {
  const { companies, version, refresh, toast, setCompanyId } = useApp();
  const router = useRouter();
  const baseline = useRef<Map<string, number> | null>(null);
  const lastLocalChange = useRef(0);

  // Panelin kendi yüklediği liste her değiştiğinde karşılaştırma noktası güncellenir.
  useEffect(() => {
    if (companies.length > 0) baseline.current = receivedTotals(companies);
  }, [companies]);

  useEffect(() => {
    lastLocalChange.current = Date.now();
  }, [version]);

  useEffect(() => {
    let running = false;
    async function check() {
      if (running || document.hidden || !baseline.current) return;
      if (Date.now() - lastLocalChange.current < LOCAL_CHANGE_GRACE_MS) return;
      running = true;
      try {
        const fresh = await api.getCompanies();
        const before = baseline.current;
        if (!before) return;
        const after = receivedTotals(fresh);
        baseline.current = after;
        const arrived = fresh
          .map((c) => ({ company: c, count: (after.get(c.id) ?? 0) - (before.get(c.id) ?? 0) }))
          .filter((x) => x.count > 0);
        if (arrived.length === 0) return;
        const total = arrived.reduce((sum, x) => sum + x.count, 0);
        const first = arrived[0].company;
        toast({
          tone: "info",
          title: total === 1 ? "Yeni fiş geldi" : `${total} yeni fiş geldi`,
          description: arrived.map((x) => (x.count > 1 ? `${x.company.name} (${x.count})` : x.company.name)).join(", "),
          duration: 12_000,
          action: {
            label: "Fişlere git",
            onClick: () => {
              setCompanyId(first.id);
              router.push("/fisler");
            },
          },
        });
        refresh();
      } catch {
        // Sessiz: ağ hatasında bir sonraki turda yeniden denenir; ekranda zaten hata bandı var.
      } finally {
        running = false;
      }
    }
    const timer = window.setInterval(check, NEW_RECEIPT_POLL_MS);
    const onVisible = () => {
      if (!document.hidden) void check();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [toast, refresh, setCompanyId, router]);

  return null;
}
