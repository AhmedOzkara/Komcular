"use client";

import { BookOpenCheck, CircleCheck, Download, FileCode2, FileSpreadsheet, FileDown, Info, OctagonX } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useApp } from "@/components/app-provider";
import { Badge, Button, Card, CardHeader, EmptyState, ErrorBanner, Spinner, PageHeader } from "@/components/ui";
import { api, errorText, saveFile } from "@/lib/api";
import { cn, formatDate, formatTL, round2 } from "@/lib/format";
import { CATEGORY_LABEL, EXPORT_FORMATS, LEDGER_LABEL, labelOf } from "@/lib/labels";
import type { ExportFormat } from "@/lib/types";
import { useApiData } from "@/lib/use-api-data";

const PROGRAM_STYLE: Record<ExportFormat, string> = {
  luca_csv: "bg-sky-50 text-sky-800 ring-sky-200",
  logo_xml: "bg-rose-50 text-rose-800 ring-rose-200",
  mikro_csv: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  zirve_csv: "bg-violet-50 text-violet-800 ring-violet-200",
};

export default function ExportPage() {
  const { company, version, toast } = useApp();
  const companyId = company?.id ?? null;
  const [includePreApproved, setIncludePreApproved] = useState(false);
  const [downloading, setDownloading] = useState<ExportFormat | null>(null);
  const receiptsQuery = useApiData(companyId, () => api.getReceipts(companyId!, "all"), { version });

  if (!company) return null;

  const receipts = receiptsQuery.data ?? [];
  const approved = receipts.filter((r) => r.status === "approved");
  const preApproved = receipts.filter((r) => r.status === "pre_approved");
  const selected = [...approved, ...(includePreApproved ? preApproved : [])].sort((a, b) => a.receiptDate.localeCompare(b.receiptDate));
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

  async function download(format: ExportFormat) {
    if (!companyId) return;
    setDownloading(format);
    try {
      const file = await api.exportFile(companyId, format, includePreApproved);
      saveFile(file);
      toast({ tone: "success", title: `${file.filename} indirildi`, description: `${selected.length} belge aktarıldı.` });
    } catch (e) {
      toast({ tone: "error", title: "Aktarım dosyası oluşturulamadı", description: errorText(e) });
    } finally {
      setDownloading(null);
    }
  }

  return (
    <>
      <PageHeader
        title="Muhasebe Aktarım"
        description={
          bilanco
            ? "Onaylanan belgelerin TDHP yevmiye satırları (770 / 191 / 689 ↔ 100 / 102 / 309 / 331) Borç = Alacak doğrulanarak tek tıkla indirilir."
            : "İşletme defteri mükellefi: onaylanan belgeler Defter-Beyan gider özeti olarak indirilir."
        }
      />

      {receiptsQuery.error && <ErrorBanner message={receiptsQuery.error} onRetry={receiptsQuery.reload} />}

      <Card className="mb-5 p-5">
        <div className="flex flex-wrap items-center gap-x-8 gap-y-4">
          <Stat label="Onaylanan belge" value={String(approved.length)} />
          <Stat label="Ön onaylı (bekleyen)" value={String(preApproved.length)} />
          <Stat label="Aktarılacak belge" value={String(selected.length)} strong />
          <Stat label="Belge toplamı" value={formatTL(totals.gross)} />
          {bilanco ? (
            <div>
              <p className="text-sm text-slate-500">Borç / Alacak</p>
              <p className="flex items-center gap-2 text-xl font-bold tabular">
                {formatTL(totalDebit)} / {formatTL(totalCredit)}
                {selected.length > 0 &&
                  (balanced ? (
                    <Badge tone="good" icon={CircleCheck}>
                      Denk
                    </Badge>
                  ) : (
                    <Badge tone="critical" icon={OctagonX}>
                      Dengesiz
                    </Badge>
                  ))}
              </p>
            </div>
          ) : (
            <Stat label="KKEG (gider yazılmaz)" value={formatTL(totals.kkeg)} />
          )}
          <label className="ml-auto flex cursor-pointer items-center gap-3 rounded-lg bg-slate-50 px-4 py-3 ring-1 ring-inset ring-slate-200">
            <input
              type="checkbox"
              className="size-5 accent-brand-800"
              checked={includePreApproved}
              onChange={(e) => setIncludePreApproved(e.target.checked)}
            />
            <span className="text-[15px] font-semibold text-slate-800">
              Ön onaylıları da dahil et
              <span className="block text-xs font-normal text-slate-500">includePreApproved=true</span>
            </span>
          </label>
        </div>
      </Card>

      <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {EXPORT_FORMATS.map((f) => (
          <Card key={f.format} className="flex flex-col p-5">
            <div className="flex items-center justify-between">
              <span className={cn("grid size-12 place-items-center rounded-xl text-lg font-black ring-1 ring-inset", PROGRAM_STYLE[f.format])}>
                {f.program[0]}
              </span>
              <Badge tone="neutral" icon={f.format === "logo_xml" ? FileCode2 : FileSpreadsheet}>
                {f.fileType}
              </Badge>
            </div>
            <h3 className="mt-4 text-xl font-bold text-slate-900">{f.program}</h3>
            <p className="mt-1 flex-1 text-sm text-slate-600">
              {bilanco ? f.description : `${LEDGER_LABEL.isletme}: Defter-Beyan gider özeti (${f.fileType})`}
            </p>
            <p className="mt-2 font-mono text-xs text-slate-400">format={f.format}</p>
            <Button
              className="mt-4 w-full"
              size="lg"
              icon={Download}
              loading={downloading === f.format}
              disabled={downloading !== null || selected.length === 0}
              onClick={() => download(f.format)}
            >
              {f.program} dosyasını indir
            </Button>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader
          icon={BookOpenCheck}
          title={bilanco ? "Aktarılacak yevmiye satırları" : "Aktarılacak Defter-Beyan gider kayıtları"}
          description="İndirilecek dosyanın önizlemesi"
        />
        {receiptsQuery.loading ? (
          <Spinner />
        ) : selected.length === 0 ? (
          <EmptyState
            icon={FileDown}
            title="Aktarılacak onaylı belge yok"
            description="VUK Mük. Md. 227 gereği yalnızca mali müşavirin onayladığı belgeler aktarılır. Fiş havuzundan onaylayın veya ön onaylıları dahil edin."
            action={
              <Link href="/fisler?status=pre_approved" className="font-semibold text-brand-700 hover:underline">
                Ön onaylı fişlere git →
              </Link>
            }
          />
        ) : bilanco ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-[15px]">
              <thead className="bg-slate-50 text-left text-[13px] font-semibold uppercase tracking-wide text-slate-500">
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
              <thead className="bg-slate-50 text-left text-[13px] font-semibold uppercase tracking-wide text-slate-500">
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
        <p className="flex items-start gap-2 border-t border-slate-100 px-5 py-3 text-sm text-slate-500">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          CSV dosyaları UTF-8 BOM ve noktalı virgül ayraçla üretilir; Excel&apos;de Türkçe karakterler bozulmadan açılır. Borç ≠ Alacak olan belge
          varsa aktarım durdurulur.
        </p>
      </Card>
    </>
  );
}

function Stat({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div>
      <p className="text-sm text-slate-500">{label}</p>
      <p className={cn("text-xl font-bold tabular", strong && "text-brand-800")}>{value}</p>
    </div>
  );
}
