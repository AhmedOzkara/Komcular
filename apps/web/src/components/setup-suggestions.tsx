"use client";

import { Car, CreditCard, Lightbulb } from "lucide-react";
import { useState } from "react";
import { useApp } from "@/components/app-provider";
import { Button } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { formatTL } from "@/lib/format";
import type { VehicleType } from "@/lib/types";
import { useApiData } from "@/lib/use-api-data";

/**
 * Kurulum önerileri (yol haritası 3.5): ekstrede görülen ama tanımlı olmayan kart, fişlerde görülen kayıtsız plaka.
 * Müşavir tek tıkla ekler; öneri yoksa hiçbir şey gösterilmez.
 */
export function SetupSuggestionsPanel({ companyId }: { companyId: string }) {
  const { version, refresh, toast, me } = useApp();
  const query = useApiData(companyId, () => api.getSetupSuggestions(companyId), { version });
  const [busy, setBusy] = useState<string | null>(null);
  const data = query.data;
  if (query.missing || !data || (data.cards.length === 0 && data.plates.length === 0)) return null;
  const canEdit = me?.role !== "staff";

  async function add(key: string, input: { companyCardLast4?: string[]; vehicles?: Array<{ plate: string; vehicleType: VehicleType }> }, title: string) {
    setBusy(key);
    try {
      await api.saveCompany({ id: companyId, ...input });
      toast({ tone: "success", title, description: "Yeni gelen belgeler bu bilgiyle değerlendirilir." });
      refresh();
    } catch (e) {
      toast({ tone: "error", title: "Eklenemedi", description: errorText(e) });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="border-t border-gri-100 px-5 py-4">
      <p className="flex items-center gap-2 text-sm font-semibold text-lacivert-950">
        <Lightbulb className="size-4 text-altin-500" aria-hidden /> Kurulum önerileri
      </p>
      <ul className="mt-2 space-y-2">
        {data.cards.map((c) => (
          <li key={c.last4} className="flex flex-wrap items-center gap-2 text-sm text-gri-700">
            <CreditCard className="size-4 shrink-0 text-gri-500" aria-hidden />
            <span className="min-w-0 flex-1">
              Ekstrede <strong>****{c.last4}</strong> kartıyla {c.transactions} harcama ({formatTL(c.total)}). Şirket kartıysa ekleyin; değilse ortak
              harcaması (331) sayılır.
            </span>
            {canEdit && (
              <Button size="sm" variant="secondary" loading={busy === c.last4} disabled={busy !== null} onClick={() => add(c.last4, { companyCardLast4: [c.last4] }, `****${c.last4} şirket kartı olarak eklendi`)}>
                Şirket kartı
              </Button>
            )}
          </li>
        ))}
        {data.plates.map((p) => (
          <li key={p.plate} className="flex flex-wrap items-center gap-2 text-sm text-gri-700">
            <Car className="size-4 shrink-0 text-gri-500" aria-hidden />
            <span className="min-w-0 flex-1">
              <strong>{p.plate}</strong> plakası {p.receipts} fişte geçiyor ama kayıtlı değil{p.lastMerchant ? ` (ör. ${p.lastMerchant})` : ""}.
            </span>
            {canEdit &&
              (["binek", "ticari"] as const).map((t) => (
                <Button
                  key={t}
                  size="sm"
                  variant="secondary"
                  loading={busy === `${p.plate}:${t}`}
                  disabled={busy !== null}
                  onClick={() => add(`${p.plate}:${t}`, { vehicles: [{ plate: p.plate, vehicleType: t }] }, `${p.plate} ${t} araç olarak eklendi`)}
                >
                  {t === "binek" ? "Binek" : "Ticari"}
                </Button>
              ))}
          </li>
        ))}
      </ul>
    </div>
  );
}
