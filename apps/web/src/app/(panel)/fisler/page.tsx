"use client";

import { CheckCheck, Inbox, MessageCircle, Upload } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useState } from "react";
import { useApp } from "@/components/app-provider";
import { ReceiptDrawer } from "@/components/receipts/receipt-drawer";
import { ReceiptUploader } from "@/components/receipts/receipt-uploader";
import { Button, Card, EmptyState, ErrorBanner, Modal, PageHeader, ReceiptStatusBadge, Spinner } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { cn, formatDate, formatTL } from "@/lib/format";
import { DOCUMENT_LABEL, RECEIPT_STATUS, labelOf } from "@/lib/labels";
import type { ReceiptAnalysisResult, ReceiptFlag, ReceiptStatus } from "@/lib/types";
import { useApiData } from "@/lib/use-api-data";

/** Onaylanınca sıradaki açılacak fişler: müşavirin karar vermesi gerekenler. */
const PENDING: ReceiptStatus[] = ["pre_approved", "needs_review"];

type Filter = "all" | Extract<ReceiptStatus, "pre_approved" | "needs_review" | "invalid" | "approved">;

const FILTERS: Array<{ key: Filter; label: string }> = [
  { key: "all", label: "Tümü" },
  { key: "pre_approved", label: "Ön Onaylı" },
  { key: "needs_review", label: "İnceleme Bekliyor" },
  { key: "invalid", label: "Hatalı" },
  { key: "approved", label: "Onaylandı" },
];

const SEVERITY_ORDER: Record<string, number> = { error: 0, warning: 1, info: 2 };

/** Tabloda gösterilecek tek cümle: en önemli uyarının sade açıklaması. */
function mainNote(flags: ReceiptFlag[]): ReceiptFlag | null {
  const list = flags.filter((f) => f.code !== "ACCOUNTANT_NOTE");
  return [...list].sort((a, b) => (SEVERITY_ORDER[a.severity] ?? 3) - (SEVERITY_ORDER[b.severity] ?? 3))[0] ?? null;
}

export default function ReceiptsPage() {
  const { company, version, refresh, toast } = useApp();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const statusParam = searchParams.get("status") as Filter | null;
  const filter: Filter = FILTERS.some((f) => f.key === statusParam) ? (statusParam as Filter) : "all";
  const selectedId = searchParams.get("id");
  const uploadOpen = searchParams.get("yukle") === "1";

  const [lastAnalyzed, setLastAnalyzed] = useState<ReceiptAnalysisResult | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [uploadBusy, setUploadBusy] = useState(false);

  const receiptsQuery = useApiData(company?.id ?? null, () => api.getReceipts(company!.id, "all"), { version });
  const receipts = receiptsQuery.data ?? [];

  const setParams = useCallback(
    (next: { status?: Filter; id?: string | null; upload?: boolean }) => {
      const params = new URLSearchParams(searchParams.toString());
      if (next.upload !== undefined) {
        if (next.upload) params.set("yukle", "1");
        else params.delete("yukle");
      }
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
  const closeUpload = useCallback(() => setParams({ upload: false }), [setParams]);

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

  // Fişten fişe geçiş: görünen listedeki sıra.
  const index = selected ? visible.findIndex((r) => r.id === selected.id) : -1;
  const goTo = (offset: number) => {
    if (index < 0 || visible.length < 2) return;
    setParams({ id: visible[(index + offset + visible.length) % visible.length].id });
  };

  /** Karar verildi: sıradaki bekleyen fişi aç; kalmadıysa haber ver. */
  function handleDecided(receipt: ReceiptAnalysisResult, kind: "approve" | "kkeg" | "reject") {
    const order = index >= 0 ? [...visible.slice(index + 1), ...visible.slice(0, index)] : visible;
    const next = order.find((r) => r.id !== receipt.id && PENDING.includes(r.status));
    const done = kind === "approve" ? "onaylandı" : kind === "kkeg" ? "KKEG olarak onaylandı" : "reddedildi";
    toast({
      tone: kind === "reject" ? "info" : "success",
      title: `${receipt.merchantName} ${done}`,
      description: next ? `Sıradaki fiş açıldı: ${next.merchantName}` : "Karar bekleyen fiş kalmadı.",
    });
    if (next) setParams({ id: next.id });
  }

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
        title="Fişler ve Faturalar"
        description="DefterdarAI gelen fişleri kontrol eder; son onay sizdedir."
        actions={
          <>
            <Button variant="secondary" size="lg" icon={CheckCheck} loading={bulkBusy} disabled={counts.pre_approved === 0} onClick={approveAll}>
              Sorunsuzların hepsini onayla ({counts.pre_approved})
            </Button>
            <Button size="lg" icon={Upload} onClick={() => setParams({ upload: true })}>
              Fiş yükle
            </Button>
          </>
        }
      />

      <Modal
        open={uploadOpen}
        onClose={closeUpload}
        dismissable={!uploadBusy}
        icon={Upload}
        title="Fiş yükle"
        description={`${company.name} için fiş veya fatura fotoğrafı`}
      >
        <ReceiptUploader
          onBusyChange={setUploadBusy}
          onAnalyzed={(r) => {
            setLastAnalyzed(r);
            setParams({ id: r.id, status: "all", upload: false });
          }}
        />
      </Modal>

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
                  active ? "bg-lacivert-950 text-white ring-lacivert-950" : "bg-white text-gri-700 ring-gri-300 hover:bg-gri-50",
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
            description="“Fiş yükle” düğmesiyle fotoğraf yükleyin ya da WhatsApp ekranından mükellef olarak gönderin."
            action={filter === "all" ? <Button icon={Upload} onClick={() => setParams({ upload: true })}>Fiş yükle</Button> : undefined}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-[15px]">
              <thead className="border-b border-gri-200 bg-gri-50 text-left text-[13px] font-semibold text-gri-600">
                <tr>
                  <th className="px-5 py-3">Tarih</th>
                  <th className="px-3 py-3">Satıcı</th>
                  <th className="px-3 py-3 text-right">Tutar</th>
                  <th className="px-3 py-3">Durum</th>
                  <th className="px-5 py-3">Not</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visible.map((r) => (
                  <tr
                    key={r.id}
                    onClick={() => setParams({ id: r.id })}
                    className={cn("cursor-pointer transition-colors hover:bg-gri-50", r.id === selectedId && "bg-lacivert-50")}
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
                      <p className="flex items-center gap-1.5 text-sm text-gri-600">
                        {labelOf(DOCUMENT_LABEL, r.documentType)}
                        {r.source !== "web_upload" && (
                          <>
                            · <MessageCircle className="size-3.5" aria-hidden /> WhatsApp
                          </>
                        )}
                      </p>
                    </td>
                    <td className="px-3 py-3.5 text-right font-semibold tabular">{formatTL(r.grandTotal)}</td>
                    <td className="px-3 py-3.5">
                      <ReceiptStatusBadge status={r.status} />
                    </td>
                    <td className="max-w-[360px] px-5 py-3.5 text-sm text-gri-700">
                      {(() => {
                        const note = mainNote(r.flags);
                        return note ? (
                          <span className="line-clamp-2" title={note.message}>
                            {note.message}
                          </span>
                        ) : (
                          <span className="text-gri-500">Sorun yok</span>
                        );
                      })()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="border-t border-gri-100 px-5 py-3 text-sm text-gri-600">Ayrıntıları görmek için bir satıra tıklayın.</p>
      </Card>

      {selected && (
        <ReceiptDrawer
          receipt={selected}
          company={company}
          onClose={closeDrawer}
          position={index >= 0 ? { index, total: visible.length } : undefined}
          onPrev={() => goTo(-1)}
          onNext={() => goTo(1)}
          onDecided={handleDecided}
        />
      )}
    </>
  );
}
