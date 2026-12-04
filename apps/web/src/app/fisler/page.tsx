"use client";

import { CheckCheck, ImageUp, Inbox, MessageCircle, ReceiptText, TriangleAlert } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useState } from "react";
import { useApp } from "@/components/app-provider";
import { ReceiptDrawer } from "@/components/receipts/receipt-drawer";
import { ReceiptUploader } from "@/components/receipts/receipt-uploader";
import { Button, Card, CardHeader, EmptyState, ErrorBanner, PageHeader, ReceiptStatusBadge, Spinner } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { cn, formatDate, formatTL } from "@/lib/format";
import { DOCUMENT_LABEL, PAYMENT_LABEL, RECEIPT_STATUS, labelOf } from "@/lib/labels";
import type { ReceiptAnalysisResult, ReceiptStatus } from "@/lib/types";
import { useApiData } from "@/lib/use-api-data";

type Filter = "all" | Extract<ReceiptStatus, "pre_approved" | "needs_review" | "invalid" | "approved">;

const FILTERS: Array<{ key: Filter; label: string }> = [
  { key: "all", label: "Tümü" },
  { key: "pre_approved", label: "Ön Onaylı" },
  { key: "needs_review", label: "İnceleme Bekliyor" },
  { key: "invalid", label: "Hatalı" },
  { key: "approved", label: "Onaylandı" },
];

const FILTER_ACTIVE: Record<Filter, string> = {
  all: "bg-brand-900 text-white ring-brand-900",
  pre_approved: "bg-blue-700 text-white ring-blue-700",
  needs_review: "bg-amber-500 text-amber-950 ring-amber-500",
  invalid: "bg-red-700 text-white ring-red-700",
  approved: "bg-emerald-700 text-white ring-emerald-700",
};

export default function ReceiptsPage() {
  const { company, version, refresh, toast } = useApp();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const statusParam = searchParams.get("status") as Filter | null;
  const filter: Filter = FILTERS.some((f) => f.key === statusParam) ? (statusParam as Filter) : "all";
  const selectedId = searchParams.get("id");

  const [lastAnalyzed, setLastAnalyzed] = useState<ReceiptAnalysisResult | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);

  const receiptsQuery = useApiData(company?.id ?? null, () => api.getReceipts(company!.id, "all"), { version });
  const receipts = receiptsQuery.data ?? [];

  const setParams = useCallback(
    (next: { status?: Filter; id?: string | null }) => {
      const params = new URLSearchParams(searchParams.toString());
      if (next.status !== undefined) {
        if (next.status === "all") params.delete("status");
        else params.set("status", next.status);
      }
      if (next.id !== undefined) {
        if (next.id) params.set("id", next.id);
        else params.delete("id");
      }
      const qs = params.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [pathname, router, searchParams],
  );

  const closeDrawer = useCallback(() => setParams({ id: null }), [setParams]);

  if (!company) return null;

  const counts: Record<Filter, number> = {
    all: receipts.length,
    pre_approved: receipts.filter((r) => r.status === "pre_approved").length,
    needs_review: receipts.filter((r) => r.status === "needs_review").length,
    invalid: receipts.filter((r) => r.status === "invalid").length,
    approved: receipts.filter((r) => r.status === "approved").length,
  };
  const visible = filter === "all" ? receipts : receipts.filter((r) => r.status === filter);
  const selected =
    receipts.find((r) => r.id === selectedId) ??
    (lastAnalyzed && lastAnalyzed.id === selectedId && lastAnalyzed.companyId === company.id ? lastAnalyzed : null);

  async function approveAll() {
    const ids = receipts.filter((r) => r.status === "pre_approved").map((r) => r.id);
    if (ids.length === 0 || !company) return;
    setBulkBusy(true);
    try {
      const res = await api.bulkApprove(company.id, ids);
      toast({ tone: "success", title: res.message ?? `${ids.length} ön onaylı fiş onaylandı`, description: "Belgeler aktarıma hazır." });
      refresh();
    } catch (e) {
      toast({ tone: "error", title: "Toplu onay başarısız", description: errorText(e) });
    } finally {
      setBulkBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Fiş & Fatura Havuzu"
        description="Muse Glimmer satır bazlı okur, deterministik 2026 vergi motoru sınıflandırır. Son onay mali müşavirdedir (VUK Mük. Md. 227)."
        actions={
          <Button size="lg" variant="success" icon={CheckCheck} loading={bulkBusy} disabled={counts.pre_approved === 0} onClick={approveAll}>
            Tüm Ön Onaylıları Onayla ({counts.pre_approved})
          </Button>
        }
      />

      <Card className="mb-5">
        <CardHeader icon={ImageUp} title="Hızlı Fiş Fotoğrafı Yükleme" description={`${company.name} adına web'den belge yükleyin`} />
        <ReceiptUploader
          onAnalyzed={(r) => {
            setLastAnalyzed(r);
            setParams({ id: r.id, status: "all" });
          }}
        />
      </Card>

      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-5 py-4" role="tablist" aria-label="Durum filtresi">
          {FILTERS.map((f) => {
            const active = filter === f.key;
            return (
              <button
                key={f.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setParams({ status: f.key })}
                className={cn(
                  "inline-flex items-center gap-2 rounded-full px-4 py-2 text-[15px] font-semibold ring-1 ring-inset transition-colors",
                  active ? FILTER_ACTIVE[f.key] : "bg-white text-slate-700 ring-slate-300 hover:bg-slate-50",
                )}
              >
                {f.label}
                <span className={cn("rounded-full px-2 text-sm tabular", active ? "bg-white/25" : "bg-slate-100")}>{counts[f.key]}</span>
              </button>
            );
          })}
        </div>

        {receiptsQuery.error && (
          <div className="px-5 pt-4">
            <ErrorBanner message={receiptsQuery.error} onRetry={receiptsQuery.reload} />
          </div>
        )}

        {receiptsQuery.loading ? (
          <Spinner label="Fişler yükleniyor…" />
        ) : visible.length === 0 ? (
          <EmptyState
            icon={Inbox}
            title={filter === "all" ? "Henüz belge yok" : `"${RECEIPT_STATUS[filter as ReceiptStatus]?.label}" durumunda belge yok`}
            description="Yukarıdan fiş yükleyin veya WhatsApp Simülatörü'nden mükellef olarak fotoğraf gönderin."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] text-[15px]">
              <thead className="bg-slate-50 text-left text-[13px] font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3">Tarih</th>
                  <th className="px-3 py-3">Satıcı / Belge</th>
                  <th className="px-3 py-3">Ödeme</th>
                  <th className="px-3 py-3 text-right">Toplam</th>
                  <th className="px-3 py-3 text-right">KKEG</th>
                  <th className="px-3 py-3">Durum</th>
                  <th className="px-5 py-3">Kontrol</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visible.map((r) => (
                  <tr
                    key={r.id}
                    onClick={() => setParams({ id: r.id })}
                    className={cn("cursor-pointer transition-colors hover:bg-brand-50/60", r.id === selectedId && "bg-brand-50")}
                  >
                    <td className="whitespace-nowrap px-5 py-3.5 tabular">{formatDate(r.receiptDate)}</td>
                    <td className="px-3 py-3.5">
                      <button
                        type="button"
                        className="text-left font-semibold text-slate-900 hover:underline"
                        onClick={(e) => {
                          e.stopPropagation();
                          setParams({ id: r.id });
                        }}
                      >
                        {r.merchantName}
                      </button>
                      <p className="flex items-center gap-1.5 text-sm text-slate-500">
                        {labelOf(DOCUMENT_LABEL, r.documentType)} · {r.receiptNo || "—"}
                        {r.source !== "web_upload" && <MessageCircle className="size-3.5 text-emerald-600" aria-label="WhatsApp" />}
                        {r.plateDetected && <span className="font-mono">· {r.plateDetected}</span>}
                      </p>
                    </td>
                    <td className="px-3 py-3.5 text-sm text-slate-700">{labelOf(PAYMENT_LABEL, r.paymentMethod)}</td>
                    <td className="px-3 py-3.5 text-right font-semibold tabular">{formatTL(r.grandTotal)}</td>
                    <td className={cn("px-3 py-3.5 text-right tabular", r.kkegTotal > 0 ? "font-semibold text-orange-700" : "text-slate-400")}>
                      {r.kkegTotal > 0 ? formatTL(r.kkegTotal) : "—"}
                    </td>
                    <td className="px-3 py-3.5">
                      <ReceiptStatusBadge status={r.status} />
                    </td>
                    <td className="px-5 py-3.5">
                      {r.flags.filter((f) => f.code !== "ACCOUNTANT_NOTE").length === 0 ? (
                        <span className="text-sm text-slate-400">Uyarı yok</span>
                      ) : (
                        <div className="flex flex-wrap gap-1">
                          {r.flags
                            .filter((f) => f.code !== "ACCOUNTANT_NOTE")
                            .slice(0, 2)
                            .map((f) => (
                              <span
                                key={f.code}
                                title={f.message}
                                className={cn(
                                  "inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[11.5px] font-bold",
                                  f.severity === "error"
                                    ? "bg-red-100 text-red-800"
                                    : f.severity === "warning"
                                      ? "bg-amber-100 text-amber-900"
                                      : "bg-blue-100 text-blue-900",
                                )}
                              >
                                {f.severity !== "info" && <TriangleAlert className="size-3" aria-hidden />}
                                {f.code}
                              </span>
                            ))}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="flex items-center gap-2 border-t border-slate-100 px-5 py-3 text-sm text-slate-500">
          <ReceiptText className="size-4" aria-hidden /> Satıra tıklayınca fiş fotoğrafı, satır bazlı kalemler, %70/%30 özeti ve TDHP yevmiye fişi açılır.
        </p>
      </Card>

      {selected && <ReceiptDrawer receipt={selected} company={company} onClose={closeDrawer} />}
    </>
  );
}
