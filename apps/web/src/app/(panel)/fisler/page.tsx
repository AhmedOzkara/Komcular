"use client";

import { ArrowDown, ArrowUp, ArrowUpDown, Ban, CheckCheck, Inbox, MessageCircle, Search, SearchX, Upload, X } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useState } from "react";
import { useApp } from "@/components/app-provider";
import { ReceiptDrawer } from "@/components/receipts/receipt-drawer";
import { ReceiptUploader } from "@/components/receipts/receipt-uploader";
import { useUndoDecision } from "@/components/receipts/use-undo-decision";
import { Button, Card, EmptyState, ErrorBanner, Modal, PageHeader, ReceiptStatusBadge, Spinner } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { searchKey } from "@/lib/company";
import { cn, formatDate, formatTL } from "@/lib/format";
import { DOCUMENT_LABEL, RECEIPT_STATUS, labelOf } from "@/lib/labels";
import { canBulkApproveReceipt } from "@/lib/receipt-approval";
import type { ReceiptAnalysisResult, ReceiptFlag, ReceiptStatus } from "@/lib/types";
import { useApiData } from "@/lib/use-api-data";

/** Onaylanınca sıradaki açılacak fişler: müşavirin karar vermesi gerekenler. */
const PENDING: ReceiptStatus[] = ["pre_approved", "needs_review"];
/** Kararı verilmemiş fişler toplu seçilebilir (onay için yalnızca geçerli Ön Onaylılar kullanılır). */
const UNDECIDED: ReceiptStatus[] = ["pre_approved", "needs_review", "invalid"];
const isUndecided = (r: ReceiptAnalysisResult) => UNDECIDED.includes(r.status);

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
type SortKey = "date" | "total";

function mainNote(flags: ReceiptFlag[]): ReceiptFlag | null {
  const list = flags.filter((f) => f.code !== "ACCOUNTANT_NOTE");
  return [...list].sort((a, b) => (SEVERITY_ORDER[a.severity] ?? 3) - (SEVERITY_ORDER[b.severity] ?? 3))[0] ?? null;
}

export default function ReceiptsPage() {
  const { company, version, refresh, toast, canDecide } = useApp();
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
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" }>({ key: "date", dir: "desc" });
  const [checked, setChecked] = useState<Set<string>>(() => new Set());
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectNote, setRejectNote] = useState("");
  const { undo, undoMany } = useUndoDecision();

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
  const q = searchKey(query.trim());
  const visible = (filter === "all" ? receipts : receipts.filter((r) => r.status === filter))
    .filter((r) => !q || searchKey(`${r.merchantName ?? ""} ${r.receiptNo ?? ""} ${formatTL(r.grandTotal)} ${r.grandTotal}`).includes(q))
    .sort((a, b) => {
      // Okunamayan belgenin tarihi yoktur (null): tarihe göre sıralamada en eskilerin yanında durur.
      const byDate = (a.receiptDate ?? "").localeCompare(b.receiptDate ?? "") || a.createdAt.localeCompare(b.createdAt);
      const diff = sort.key === "total" ? a.grandTotal - b.grandTotal : byDate;
      return sort.dir === "asc" ? diff : -diff;
    });
  // "Sorunsuzların hepsini onayla" yalnızca geçerli Ön Onaylılar için; kutucukla seçim karar bekleyen tüm fişlerde.
  const approvable = receipts.filter(canBulkApproveReceipt);
  const selectable = visible.filter(isUndecided);
  const checkedIds = selectable.filter((r) => checked.has(r.id)).map((r) => r.id);
  const checkedApprovable = selectable.filter((r) => checked.has(r.id) && canBulkApproveReceipt(r)).map((r) => r.id);
  const allChecked = selectable.length > 0 && checkedIds.length === selectable.length;
  const toggleCheck = (id: string) =>
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const toggleSort = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: "desc" }));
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
      duration: 10_000,
      // Yanlış karar tek tıkla geri alınır; fiş yeniden açılır.
      action: {
        label: "Geri al",
        onClick: async () => {
          if (await undo(receipt)) setParams({ id: receipt.id });
        },
      },
    });
    if (next) setParams({ id: next.id });
  }

  /** Sözleşmede toplu ret yok: her fiş için mevcut PATCH /api/receipts/:id/decision sırayla çağrılır. */
  async function rejectChecked() {
    const ids = [...checkedIds];
    if (ids.length === 0) return;
    setBulkBusy(true);
    const rejected: string[] = [];
    let lastError = "";
    for (const id of ids) {
      try {
        await api.decideReceipt(id, {
          decision: "rejected",
          overrideKkeg: false,
          accountantNote: rejectNote.trim() || "Müşavir tarafından toplu reddedildi.",
        });
        rejected.push(id);
      } catch (e) {
        lastError = errorText(e);
      }
    }
    setBulkBusy(false);
    setRejectOpen(false);
    setRejectNote("");
    setChecked(new Set());
    refresh();
    const failed = ids.length - rejected.length;
    toast({
      tone: failed === 0 ? "info" : "warning",
      title: `${rejected.length} fiş reddedildi`,
      description: failed === 0 ? "Reddedilen belgeler aktarıma girmez." : `${failed} fiş reddedilemedi: ${lastError}`,
      ...(rejected.length > 0 && {
        duration: 10_000,
        action: { label: "Geri al", onClick: () => void undoMany(rejected) },
      }),
    });
  }

  async function approveAll(only?: string[]) {
    const ids = only ?? approvable.map((r) => r.id);
    if (ids.length === 0 || !company) return;
    setBulkBusy(true);
    try {
      const res = await api.bulkApprove(company.id, ids);
      toast({
        tone: res.approvedCount > 0 ? "success" : "info",
        title: res.message ?? `${res.approvedCount} ön onaylı fiş onaylandı`,
        description: res.approvedCount > 0 ? "Onaylanan belgeler aktarıma hazır." : undefined,
        ...(res.approvedCount > 0 && {
          duration: 10_000,
          action: { label: "Geri al", onClick: () => void undoMany(ids) },
        }),
      });
      setChecked(new Set());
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
            <Button
              variant="secondary"
              size="lg"
              icon={CheckCheck}
              loading={bulkBusy}
              disabled={approvable.length === 0 || !canDecide}
              title={canDecide ? undefined : "Kesin onay mali müşavirdedir; eleman profili onaylayamaz."}
              onClick={() => approveAll()}
            >
              Sorunsuzların hepsini onayla ({approvable.length})
            </Button>
            <Button size="lg" icon={Upload} onClick={() => setParams({ upload: true })}>
              Fiş yükle
            </Button>
          </>
        }
      />

      <Modal
        open={rejectOpen}
        onClose={() => setRejectOpen(false)}
        dismissable={!bulkBusy}
        icon={Ban}
        title={`${checkedIds.length} fiş reddedilsin mi?`}
        description="Reddedilen belgeler Luca / Logo / Mikro / Zirve aktarımına girmez."
      >
        <div className="px-5 py-4">
          <label className="block text-sm font-semibold text-lacivert-950" htmlFor="toplu-ret-notu">
            Ret notu (isteğe bağlı)
          </label>
          <input
            id="toplu-ret-notu"
            value={rejectNote}
            onChange={(e) => setRejectNote(e.target.value)}
            placeholder="Ör. Mükerrer belgeler, mükelleften asılları istendi"
            className="mt-1.5 h-11 w-full rounded-lg border border-gri-300 px-3 text-[15px] placeholder:text-gri-500"
          />
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="secondary" disabled={bulkBusy} onClick={() => setRejectOpen(false)}>
              Vazgeç
            </Button>
            <Button variant="danger" icon={Ban} loading={bulkBusy} onClick={rejectChecked}>
              {checkedIds.length} fişi reddet
            </Button>
          </div>
        </div>
      </Modal>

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

      <Card tour="fis-listesi">
        <div data-tour="fis-filtreleri" className="flex flex-wrap items-center gap-3 border-b border-gri-100 px-5 py-4">
          <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Durum filtresi">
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
          <label className="relative ml-auto w-full sm:w-72">
            <span className="sr-only">Fişlerde ara</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-gri-500" aria-hidden />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Satıcı, fiş no veya tutar ara"
              className="h-10 w-full rounded-lg border border-gri-300 bg-white pl-9 pr-9 text-[15px] text-lacivert-950 placeholder:text-gri-500 hover:border-gri-400 [&::-webkit-search-cancel-button]:hidden"
            />
            {query && (
              <button type="button" onClick={() => setQuery("")} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-gri-500 hover:text-lacivert-950" aria-label="Aramayı temizle">
                <X className="size-4" aria-hidden />
              </button>
            )}
          </label>
        </div>

        {checkedIds.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 border-b border-bilgi-cizgi bg-bilgi-zemin px-5 py-3 text-[15px] text-bilgi-yazi" role="status">
            <span className="font-semibold">{checkedIds.length} fiş seçildi</span>
            <Button
              size="sm"
              icon={CheckCheck}
              loading={bulkBusy}
              disabled={checkedApprovable.length === 0 || !canDecide}
              title={canDecide ? "Seçilenlerden yalnızca geçerli Ön Onaylı fişler onaylanır" : "Kesin onay mali müşavirdedir; eleman profili onaylayamaz."}
              onClick={() => approveAll(checkedApprovable)}
            >
              Seçilenleri onayla ({checkedApprovable.length})
            </Button>
            <Button size="sm" variant="danger" icon={Ban} disabled={bulkBusy || !canDecide} onClick={() => setRejectOpen(true)}>
              Seçilenleri reddet ({checkedIds.length})
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setChecked(new Set())}>
              Seçimi temizle
            </Button>
          </div>
        )}

        {receiptsQuery.error && (
          <div className="px-5 pt-4">
            <ErrorBanner message={receiptsQuery.error} onRetry={receiptsQuery.reload} />
          </div>
        )}

        {receiptsQuery.loading ? (
          <Spinner label="Fişler yükleniyor…" />
        ) : visible.length === 0 && q ? (
          <EmptyState
            icon={SearchX}
            title={`“${query.trim()}” için sonuç yok`}
            description="Satıcı adını, fiş numarasını ya da tutarı (ör. 2400) deneyin."
            action={<Button variant="secondary" onClick={() => setQuery("")}>Aramayı temizle</Button>}
          />
        ) : visible.length === 0 ? (
          <EmptyState
            icon={Inbox}
            title={filter === "all" ? "Henüz belge yok" : `"${RECEIPT_STATUS[filter as ReceiptStatus]?.label}" durumunda belge yok`}
            description="“Fiş yükle” düğmesiyle fotoğraf yükleyin ya da WhatsApp ekranından mükellef olarak gönderin."
            action={filter === "all" ? <Button icon={Upload} onClick={() => setParams({ upload: true })}>Fiş yükle</Button> : undefined}
          />
        ) : (
          <div data-tour="fis-tablosu" className="overflow-x-auto">
            <table className="w-full min-w-[800px] text-[15px]">
              <thead className="border-b border-gri-200 bg-gri-50 text-left text-[13px] font-semibold text-gri-600">
                <tr>
                  <th className="w-12 py-3 pl-5 pr-1">
                    <input
                      type="checkbox"
                      className="size-4 accent-lacivert-700"
                      checked={allChecked}
                      disabled={selectable.length === 0}
                      onChange={() => setChecked(allChecked ? new Set() : new Set(selectable.map((r) => r.id)))}
                      aria-label="Karar bekleyen görünen fişlerin hepsini seç"
                      title="Karar bekleyen fişlerin hepsini seç"
                    />
                  </th>
                  <SortHeader label="Tarih" active={sort.key === "date"} dir={sort.dir} onClick={() => toggleSort("date")} className="px-3" />
                  <th className="px-3 py-3">Satıcı</th>
                  <SortHeader label="Tutar" active={sort.key === "total"} dir={sort.dir} onClick={() => toggleSort("total")} className="px-3" align="right" />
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
                    <td className="py-3.5 pl-5 pr-1" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        className="size-4 accent-lacivert-700 disabled:opacity-30"
                        checked={checked.has(r.id) && isUndecided(r)}
                        disabled={!isUndecided(r)}
                        onChange={() => toggleCheck(r.id)}
                        aria-label={`${r.merchantName} fişini seç`}
                        title={isUndecided(r) ? undefined : "Kararı verilmiş fiş seçilemez"}
                      />
                    </td>
                    <td className="whitespace-nowrap px-3 py-3.5 tabular">{formatDate(r.receiptDate)}</td>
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
        <p className="border-t border-gri-100 px-5 py-3 text-sm text-gri-600">
          Ayrıntılar için satıra tıklayın · Karar bekleyen fişleri kutucukla seçip birlikte onaylayabilir ya da reddedebilirsiniz.
        </p>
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

function SortHeader({
  label,
  active,
  dir,
  onClick,
  className,
  align = "left",
}: {
  label: string;
  active: boolean;
  dir: "asc" | "desc";
  onClick: () => void;
  className?: string;
  align?: "left" | "right";
}) {
  const Icon = !active ? ArrowUpDown : dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <th className={cn("py-3", className, align === "right" && "text-right")} aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : "none"}>
      <button
        type="button"
        onClick={onClick}
        className={cn("inline-flex items-center gap-1 rounded hover:text-lacivert-950", active && "text-lacivert-950", align === "right" && "flex-row-reverse")}
      >
        {label}
        <Icon className={cn("size-3.5", !active && "text-gri-400")} aria-hidden />
      </button>
    </th>
  );
}
