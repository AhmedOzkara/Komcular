"use client";

import { ChevronDown, CircleCheck, Download, FileDown, ListChecks, MonitorDown, OctagonX } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useApp } from "@/components/app-provider";
import { Badge, Card, CardHeader, EmptyState, ErrorBanner, Spinner, PageHeader } from "@/components/ui";
import { ApiError, api, errorText, saveFile } from "@/lib/api";
import { periodLabel } from "@/lib/company";
import { cn, formatDate, formatTL, round2 } from "@/lib/format";
import { CATEGORY_LABEL, EXPORT_FORMATS, labelOf } from "@/lib/labels";
import type { ExportFormat } from "@/lib/types";
import { useApiData } from "@/lib/use-api-data";

export default function ExportPage() {
  const { company, version, toast } = useApp();
  const companyId = company?.id ?? null;
  const [includePreApproved, setIncludePreApproved] = useState(false);
  /** "" = tüm dönemler; "2026-12" = yalnız o ayın belgeleri (aynı belgeyi programa iki kez aktarmamak için). */
  const [period, setPeriod] = useState("");
  const [downloading, setDownloading] = useState<ExportFormat | null>(null);
  const receiptsQuery = useApiData(companyId, () => api.getReceipts(companyId!, "all"), { version });

  if (!company) return null;

  const receipts = receiptsQuery.data ?? [];
  const approved = receipts.filter((r) => r.status === "approved");
  const preApproved = receipts.filter((r) => r.status === "pre_approved");
  const months = [...new Set([...approved, ...preApproved].map((r) => (r.receiptDate ?? "").slice(0, 7)).filter(Boolean))].sort().reverse();
  const selected = [...approved, ...(includePreApproved ? preApproved : [])]
    .filter((r) => !period || (r.receiptDate ?? "").startsWith(`${period}-`))
    .sort((a, b) => (a.receiptDate ?? "").localeCompare(b.receiptDate ?? ""));
  const bilanco = company.ledgerType === "bilanco";
  const lines = selected.flatMap((r) => r.journalEntries.map((e) => ({ receipt: r, entry: e })));
  const totalDebit = round2(lines.reduce((s, l) => s + l.entry.debit, 0));
  const totalCredit = round2(lines.reduce((s, l) => s + l.entry.credit, 0));
  const balanced = Math.abs(totalDebit - totalCredit) < 0.005;
  const totals = {
    expense: round2(selected.reduce((s, r) => s + r.deductibleExpense, 0)),
    vat: round2(selected.reduce((s, r) => s + r.deductibleVat, 0)),
    kkeg: round2(selected.reduce((s, r) => s + r.kkegTotal, 0)),
    gross: round2(selected.reduce((s, r) => s + r.grandTotal, 0)),
  };

  async function download(format: ExportFormat, skipUnbalanced = false) {
    if (!companyId) return;
    setDownloading(format);
    try {
      const file = await api.exportFile(companyId, format, includePreApproved, { period: period || null, skipUnbalanced });
      saveFile(file);
      const skipped = file.skippedCount ?? 0;
      toast(
        skipped > 0
          ? {
              tone: "warning",
              title: `${file.filename} indirildi`,
              description: `${selected.length - skipped} belge aktarıldı; borç ve alacağı tutmayan ${skipped} belge dosyaya alınmadı. Onları fiş ekranından düzeltin.`,
            }
          : { tone: "success", title: `${file.filename} indirildi`, description: `${selected.length} belge aktarıldı.` },
      );
    } catch (e) {
      // Tek bir dengesiz belge dosyayı durdurur; müşavir isterse o belgeler atlanarak dosya alınabilir.
      const unbalanced = e instanceof ApiError && e.code === "EXPORT_UNBALANCED" && !skipUnbalanced;
      toast({
        tone: "error",
        title: "Aktarım dosyası oluşturulamadı",
        description: errorText(e),
        ...(unbalanced && { duration: 15_000, action: { label: "Sorunlu belgeleri atlayarak indir", onClick: () => void download(format, true) } }),
      });
    } finally {
      setDownloading(null);
    }
  }

  return (
    <>
      <PageHeader
        title="Programa Aktar"
        description="Onayladığınız belgeleri muhasebe programınıza aktarın: programınızı seçin, dosyayı indirin ve programınızda içe aktarın."
      />

      {receiptsQuery.error && <ErrorBanner message={receiptsQuery.error} onRetry={receiptsQuery.reload} />}

      <div className="mb-6 grid grid-cols-1 gap-6 lg:grid-cols-[1fr_1.6fr]">
        <Card tour="aktarim-belgeler">
          <CardHeader icon={ListChecks} title="1. Hangi belgeler aktarılacak?" />
          <div className="space-y-4 p-5">
            <div className="flex items-end gap-6">
              <div>
                <p className="text-sm text-gri-600">Aktarılacak belge</p>
                <p className="text-4xl font-bold tabular text-lacivert-950">{selected.length}</p>
              </div>
              <div>
                <p className="text-sm text-gri-600">Toplam tutar</p>
                <p className="text-xl font-bold tabular text-lacivert-950">{formatTL(totals.gross)}</p>
              </div>
            </div>
            {bilanco && selected.length > 0 && (
              <p className="text-sm text-gri-700">
                {balanced ? (
                  <Badge tone="good" icon={CircleCheck}>
                    Borç ve alacak eşit
                  </Badge>
                ) : (
                  <Badge tone="critical" icon={OctagonX}>
                    Borç ve alacak eşit değil
                  </Badge>
                )}
              </p>
            )}
            {!bilanco && totals.kkeg > 0 && (
              <p className="text-sm text-gri-700">
                Bunun <strong className="tabular">{formatTL(totals.kkeg)}</strong> kadarı gider yazılamaz (KKEG).
              </p>
            )}
            {months.length > 0 && (
              <label className="flex flex-wrap items-center gap-3 text-[15px] text-lacivert-950">
                <span className="font-semibold">Dönem</span>
                <select
                  value={period}
                  onChange={(e) => setPeriod(e.target.value)}
                  className="h-10 rounded-lg border border-gri-300 bg-white px-3 text-[15px]"
                >
                  <option value="">Tüm dönemler</option>
                  {months.map((m) => (
                    <option key={m} value={m}>
                      {periodLabel(m)}
                    </option>
                  ))}
                </select>
                <span className="text-sm text-gri-600">Aynı belgeyi programa iki kez aktarmamak için ay seçin.</span>
              </label>
            )}
            <label className="flex cursor-pointer items-start gap-3 rounded-lg bg-gri-50 px-4 py-3 ring-1 ring-inset ring-gri-200">
              <input
                type="checkbox"
                className="mt-0.5 size-5 accent-lacivert-950"
                checked={includePreApproved}
                onChange={(e) => setIncludePreApproved(e.target.checked)}
              />
              <span className="text-[15px] text-lacivert-950">
                <span className="font-semibold">Onay bekleyenleri de ekle</span>
                <span className="block text-sm text-gri-600">
                  {approved.length} onaylı belge var; işaretlerseniz {preApproved.length} ön onaylı belge de eklenir.
                </span>
              </span>
            </label>
          </div>
        </Card>

        <Card tour="aktarim-programlar">
          <CardHeader icon={MonitorDown} title="2. Programınızı seçin" description={bilanco ? "Muhasebe kaydı (yevmiye) dosyası iner." : "Defter-Beyan gider özeti dosyası iner."} />
          <ul className="grid grid-cols-1 gap-3 p-5 sm:grid-cols-2">
            {EXPORT_FORMATS.map((f) => (
              <li key={f.format}>
                <button
                  type="button"
                  disabled={downloading !== null || selected.length === 0}
                  onClick={() => download(f.format)}
                  className="flex w-full items-center gap-3 rounded-xl border border-gri-300 bg-white px-4 py-3.5 text-left transition-colors hover:border-lacivert-950 hover:bg-gri-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-lg font-bold text-lacivert-950">{f.program}</span>
                    <span className="block text-sm text-gri-600">{f.fileType} dosyası</span>
                  </span>
                  {downloading === f.format ? (
                    <span className="text-sm font-semibold text-gri-600">İniyor…</span>
                  ) : (
                    <Download className="size-5 text-lacivert-700" aria-label={`${f.program} dosyasını indir`} />
                  )}
                </button>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <details data-cekim="aktarim-onizleme" className="group rounded-xl border border-cizgi bg-white shadow-kart">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-5 py-4 hover:bg-gri-50 [&::-webkit-details-marker]:hidden">
          <span>
            <span className="block text-lg font-bold text-lacivert-950">Dosyanın önizlemesi</span>
            <span className="block text-sm text-gri-600">İndirmeden önce satırları kontrol etmek isterseniz açın.</span>
          </span>
          <ChevronDown className="size-5 text-gri-500 transition-transform group-open:rotate-180" aria-hidden />
        </summary>
        <div className="border-t border-gri-100">
        {receiptsQuery.loading ? (
          <Spinner />
        ) : selected.length === 0 ? (
          <EmptyState
            icon={FileDown}
            title="Aktarılacak onaylı belge yok"
            description="Yalnızca sizin onayladığınız belgeler aktarılır. Fişler ekranından onaylayın ya da onay bekleyenleri ekleyin."
            action={
              <Link href="/fisler?status=pre_approved" className="font-semibold text-lacivert-700 hover:underline">
                Onay bekleyen fişlere git →
              </Link>
            }
          />
        ) : bilanco ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-[15px]">
              <thead className="border-b border-gri-200 bg-gri-50 text-left text-[13px] font-semibold text-gri-600">
                <tr>
                  <th className="px-5 py-2.5">Fiş</th>
                  <th className="px-3 py-2.5">Tarih</th>
                  <th className="px-3 py-2.5">Hesap</th>
                  <th className="px-3 py-2.5">Hesap adı</th>
                  <th className="px-3 py-2.5">Açıklama</th>
                  <th className="px-3 py-2.5 text-right">Borç</th>
                  <th className="px-5 py-2.5 text-right">Alacak</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {selected.map((r, i) =>
                  r.journalEntries.map((e, j) => (
                    <tr key={`${r.id}-${j}`} className={cn(j === 0 && i > 0 && "border-t-2 border-slate-200")}>
                      <td className="px-5 py-2 tabular">{j === 0 ? i + 1 : ""}</td>
                      <td className="px-3 py-2 tabular">{j === 0 ? formatDate(r.receiptDate) : ""}</td>
                      <td className="px-3 py-2 font-mono font-semibold">{e.accountCode}</td>
                      <td className={cn("px-3 py-2", e.credit > 0 && "pl-8")}>{e.accountName}</td>
                      <td className="px-3 py-2 text-sm text-slate-500">
                        {j === 0 ? `${r.merchantName} · ${r.receiptNo}` : ""}
                        {j === 0 && r.status === "pre_approved" && (
                          <Badge tone="brand" className="ml-2">
                            Ön onaylı
                          </Badge>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right tabular">{e.debit ? formatTL(e.debit) : ""}</td>
                      <td className="px-5 py-2 text-right tabular">{e.credit ? formatTL(e.credit) : ""}</td>
                    </tr>
                  )),
                )}
              </tbody>
              <tfoot className="border-t-2 border-slate-300 bg-slate-50 font-bold">
                <tr>
                  <td className="px-5 py-3" colSpan={5}>
                    Genel toplam
                  </td>
                  <td className="px-3 py-3 text-right tabular">{formatTL(totalDebit)}</td>
                  <td className="px-5 py-3 text-right tabular">{formatTL(totalCredit)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-[15px]">
              <thead className="border-b border-gri-200 bg-gri-50 text-left text-[13px] font-semibold text-gri-600">
                <tr>
                  <th className="px-5 py-2.5">No</th>
                  <th className="px-3 py-2.5">Tarih</th>
                  <th className="px-3 py-2.5">Satıcı / Belge</th>
                  <th className="px-3 py-2.5">Gider türü</th>
                  <th className="px-3 py-2.5 text-right">Matrah</th>
                  <th className="px-3 py-2.5 text-right">İnd. KDV</th>
                  <th className="px-3 py-2.5 text-right">KKEG</th>
                  <th className="px-5 py-2.5 text-right">Toplam</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {selected.map((r, i) => (
                  <tr key={r.id}>
                    <td className="px-5 py-2.5 tabular">{i + 1}</td>
                    <td className="px-3 py-2.5 tabular">{formatDate(r.receiptDate)}</td>
                    <td className="px-3 py-2.5">
                      <p className="font-semibold">{r.merchantName}</p>
                      <p className="text-sm text-slate-500">{r.receiptNo}</p>
                    </td>
                    <td className="px-3 py-2.5">{labelOf(CATEGORY_LABEL, String(r.lineItems[0]?.category ?? "other"))}</td>
                    <td className="px-3 py-2.5 text-right tabular">{formatTL(r.deductibleExpense)}</td>
                    <td className="px-3 py-2.5 text-right tabular">{formatTL(r.deductibleVat)}</td>
                    <td className="px-3 py-2.5 text-right tabular">{formatTL(r.kkegTotal)}</td>
                    <td className="px-5 py-2.5 text-right font-semibold tabular">{formatTL(r.grandTotal)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t-2 border-slate-300 bg-slate-50 font-bold">
                <tr>
                  <td className="px-5 py-3" colSpan={4}>
                    Genel toplam
                  </td>
                  <td className="px-3 py-3 text-right tabular">{formatTL(totals.expense)}</td>
                  <td className="px-3 py-3 text-right tabular">{formatTL(totals.vat)}</td>
                  <td className="px-3 py-3 text-right tabular">{formatTL(totals.kkeg)}</td>
                  <td className="px-5 py-3 text-right tabular">{formatTL(totals.gross)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
        <p className="border-t border-gri-100 px-5 py-3 text-sm text-gri-600">
          Dosya Excel&apos;de Türkçe karakterler bozulmadan açılır. Borç ve alacağı eşit olmayan belge varsa aktarım yapılmaz.
        </p>
        </div>
      </details>
    </>
  );
}

