"use client";

import { ArrowLeftRight, Download, FileSpreadsheet, FileUp, Landmark, MessageCircle, Send, Sparkles } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { useApp } from "@/components/app-provider";
import { Badge, Button, Card, CardHeader, EmptyState, ErrorBanner, PageHeader, RECON_ICONS, ReconStatusBadge, Spinner } from "@/components/ui";
import { api, errorText, saveFile } from "@/lib/api";
import { cn, formatDate, formatTL } from "@/lib/format";
import { RECON_STATUS, TONE_CLASSES, TONE_ICON_CLASSES } from "@/lib/labels";
import type { ReconciliationStatus, ReconciliationTransaction } from "@/lib/types";
import { useApiData } from "@/lib/use-api-data";

type Filter = "all" | ReconciliationStatus;

const SUMMARY_TILES: Array<{ status: ReconciliationStatus; hint: string }> = [
  { status: "matched", hint: "Tutar + ±3 gün + satıcı eşleşti" },
  { status: "possible_match", hint: "Müşavir onayı gerekli" },
  { status: "missing_receipt", hint: "WhatsApp'tan sorulabilir" },
  { status: "personal_card_331", hint: "Ortaklara Borçlar" },
  { status: "cash_100", hint: "Ekstre aranmaz" },
];

const SAMPLE_CSV = [
  "date,description,amount,cardLast4,installmentInfo,paymentType",
  "2026-12-05,OPET ISTANBUL 142,2400.00,4821,,company_card",
  "2026-12-04,TEKNOSA A.S. (1/3 TAKSIT),3000.00,4821,1/3,company_card",
  "2026-12-08,STARBUCKS NISANTASI,385.00,5512,,personal_card",
].join("\n");

export default function ReconciliationPage() {
  const { company, version, refresh, toast } = useApp();
  const companyId = company?.id ?? null;
  const [busy, setBusy] = useState<null | "demo" | "csv">(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const fileRef = useRef<HTMLInputElement>(null);

  // Mükellef WhatsApp'tan yanıtladığında ekran canlı güncellensin (GET polling, AI çağrısı değil).
  const recon = useApiData(companyId, () => api.getReconciliation(companyId!), { version, pollMs: 4000 });
  const receipts = useApiData(companyId, () => api.getReceipts(companyId!, "all"), { version });
  const messages = useApiData(companyId, () => api.getWhatsappMessages(companyId!), { version, pollMs: 4000 });

  if (!company) return null;

  const transactions = recon.data?.transactions ?? [];
  const receiptById = new Map((receipts.data ?? []).map((r) => [r.id, r]));
  const askedTx = new Set(
    (messages.data ?? []).flatMap((m) => (m.buttons ?? []).map((b) => b.id.split(":")[1]).filter(Boolean)),
  );
  const count = (s: ReconciliationStatus) => transactions.filter((t) => t.reconciliationStatus === s).length;
  const resolvedCount = count("resolved_kkeg") + count("resolved_lost");
  const visible =
    filter === "all"
      ? transactions
      : filter === "resolved_kkeg"
        ? transactions.filter((t) => t.reconciliationStatus === "resolved_kkeg" || t.reconciliationStatus === "resolved_lost")
        : transactions.filter((t) => t.reconciliationStatus === filter);

  async function loadDemo() {
    if (!companyId) return;
    setBusy("demo");
    try {
      const res = await api.loadDemoStatement(companyId);
      toast({ tone: "success", title: "Demo ekstre yüklendi", description: res.message });
      setFilter("all");
      refresh();
    } catch (e) {
      toast({ tone: "error", title: "Ekstre yüklenemedi", description: errorText(e) });
    } finally {
      setBusy(null);
    }
  }

  async function uploadCsv(file: File) {
    if (!companyId) return;
    if (!/\.(csv|txt)$/i.test(file.name)) {
      toast({ tone: "error", title: "Yalnızca CSV dosyası yükleyebilirsiniz." });
      return;
    }
    setBusy("csv");
    try {
      const res = await api.uploadStatement(companyId, file);
      toast({ tone: "success", title: `${file.name} yüklendi`, description: res.message });
      setFilter("all");
      refresh();
    } catch (e) {
      toast({ tone: "error", title: "CSV işlenemedi", description: errorText(e) });
    } finally {
      setBusy(null);
    }
  }

  async function ask(tx: ReconciliationTransaction) {
    setAsking(tx.id);
    try {
      await api.requestViaWhatsapp(tx.id);
      toast({
        tone: "success",
        title: "WhatsApp'tan soruldu",
        description: `${tx.description} (${formatTL(tx.amount)}) için 3 hızlı yanıt butonlu mesaj gönderildi.`,
      });
      refresh();
    } catch (e) {
      toast({ tone: "error", title: "Mesaj gönderilemedi", description: errorText(e) });
    } finally {
      setAsking(null);
    }
  }

  const statementActions = (
    <>
      <Button size="lg" icon={Sparkles} loading={busy === "demo"} disabled={busy !== null} onClick={loadDemo}>
        Demo Ekstre Yükle
      </Button>
      <Button size="lg" variant="secondary" icon={FileUp} loading={busy === "csv"} disabled={busy !== null} onClick={() => fileRef.current?.click()}>
        CSV Yükle
      </Button>
      <input
        ref={fileRef}
        type="file"
        accept=".csv,text/csv,text/plain"
        className="sr-only"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void uploadCsv(f);
        }}
      />
    </>
  );

  return (
    <>
      <PageHeader
        title="Ekstre Mutabakatı"
        description="Banka / kredi kartı ekstresi fişlerle otomatik eşleşir: ±3 gün provizyon kayması, taksitli harcamalar, nakit (100) ve şahsi kart (331) ayrımı."
        actions={statementActions}
      />

      {recon.error && <ErrorBanner message={recon.error} onRetry={recon.reload} />}

      {recon.loading ? (
        <Spinner label="Mutabakat yükleniyor…" />
      ) : transactions.length === 0 ? (
        <Card>
          <EmptyState
            icon={Landmark}
            title="Henüz ekstre yüklenmedi"
            description={
              <>
                {company.name} için banka / kredi kartı ekstresini CSV olarak yükleyin ya da tek tıkla demo ekstreyi kullanın. Beklenen
                sütunlar: <code className="rounded bg-slate-100 px-1 text-sm">date,description,amount,cardLast4,installmentInfo,paymentType</code>
              </>
            }
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <Button size="lg" icon={Sparkles} loading={busy === "demo"} disabled={busy !== null} onClick={loadDemo}>
                  Demo Ekstre Yükle
                </Button>
                <Button
                  size="lg"
                  variant="ghost"
                  icon={Download}
                  onClick={() => saveFile({ filename: "ornek_ekstre.csv", blob: new Blob([SAMPLE_CSV], { type: "text/csv" }) })}
                >
                  Örnek CSV indir
                </Button>
              </div>
            }
          />
        </Card>
      ) : (
        <>
          <div className="mb-5 grid gap-3 sm:grid-cols-3 xl:grid-cols-6">
            <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="flex items-center gap-2 text-sm font-semibold text-slate-600">
                <ArrowLeftRight className="size-4 text-brand-700" aria-hidden /> Toplam işlem
              </p>
              <p className="mt-2 text-4xl font-bold tabular">{recon.data?.summary.totalTransactions ?? transactions.length}</p>
              <p className="text-sm text-slate-500">{resolvedCount > 0 ? `${resolvedCount} kalem WhatsApp'tan çözüldü` : "Ekstre + nakit fişler"}</p>
            </div>
            {SUMMARY_TILES.map(({ status, hint }) => {
              const meta = RECON_STATUS[status];
              const Icon = RECON_ICONS[status];
              const value =
                status === "matched"
                  ? recon.data?.summary.matched
                  : status === "possible_match"
                    ? recon.data?.summary.possibleMatch
                    : status === "missing_receipt"
                      ? recon.data?.summary.missingReceipt
                      : status === "personal_card_331"
                        ? recon.data?.summary.personalCard331
                        : count(status);
              return (
                <button
                  key={status}
                  type="button"
                  onClick={() => setFilter(filter === status ? "all" : status)}
                  className={cn(
                    "rounded-xl border bg-white p-4 text-left shadow-sm transition hover:shadow-md",
                    filter === status ? "border-brand-500 ring-2 ring-brand-200" : "border-slate-200",
                  )}
                >
                  <span className={cn("inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-sm font-semibold ring-1 ring-inset", TONE_CLASSES[meta.tone])}>
                    <Icon className={cn("size-4", TONE_ICON_CLASSES[meta.tone])} aria-hidden />
                    {meta.label}
                  </span>
                  <p className="mt-2 text-4xl font-bold tabular">{value ?? count(status)}</p>
                  <p className="text-sm text-slate-500">{hint}</p>
                </button>
              );
            })}
          </div>

          <Card>
            <CardHeader
              icon={FileSpreadsheet}
              title="Ekstre satırları"
              description="Durum kutucuklarına tıklayarak filtreleyin · mükellef yanıtları birkaç saniye içinde canlı yansır"
              actions={
                <div className="flex flex-wrap gap-1.5">
                  {(["all", "matched", "possible_match", "missing_receipt", "personal_card_331", "cash_100", "resolved_kkeg"] as Filter[]).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setFilter(f)}
                      className={cn(
                        "rounded-full px-3 py-1.5 text-sm font-semibold ring-1 ring-inset",
                        filter === f ? "bg-brand-900 text-white ring-brand-900" : "bg-white text-slate-700 ring-slate-300 hover:bg-slate-50",
                      )}
                    >
                      {f === "all" ? "Tümü" : f === "resolved_kkeg" ? "WhatsApp ile çözülen" : RECON_STATUS[f].label}
                    </button>
                  ))}
                </div>
              }
            />
            {visible.length === 0 ? (
              <EmptyState icon={FileSpreadsheet} title="Bu filtrede işlem yok" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1100px] text-[15px]">
                  <thead className="bg-slate-50 text-left text-[13px] font-semibold uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-5 py-3">Tarih</th>
                      <th className="px-3 py-3">Açıklama</th>
                      <th className="px-3 py-3">Kart</th>
                      <th className="px-3 py-3 text-right">Tutar</th>
                      <th className="px-3 py-3">Durum</th>
                      <th className="px-3 py-3">Eşleşme gerekçesi</th>
                      <th className="px-5 py-3 text-right">Aksiyon</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visible.map((tx) => {
                      const receipt = tx.matchedReceiptId ? receiptById.get(tx.matchedReceiptId) : undefined;
                      const asked = askedTx.has(tx.id);
                      return (
                        <tr key={tx.id} className={cn(tx.reconciliationStatus === "missing_receipt" && "bg-red-50/40")}>
                          <td className="whitespace-nowrap px-5 py-3.5 align-top tabular">{formatDate(tx.date)}</td>
                          <td className="px-3 py-3.5 align-top">
                            <p className="font-semibold text-slate-900">{tx.description}</p>
                            <div className="mt-1 flex flex-wrap gap-1.5">
                              <span className="font-mono text-xs text-slate-400">{tx.id}</span>
                              {tx.installmentInfo && <Badge tone="brand">Taksit {tx.installmentInfo}</Badge>}
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-3 py-3.5 align-top font-mono text-sm">
                            {tx.cardLast4 ? `****${tx.cardLast4}` : "—"}
                          </td>
                          <td className="whitespace-nowrap px-3 py-3.5 text-right align-top font-semibold tabular">{formatTL(tx.amount)}</td>
                          <td className="px-3 py-3.5 align-top">
                            <ReconStatusBadge status={tx.reconciliationStatus} />
                            {tx.matchScore > 0 && <p className="mt-1 text-xs text-slate-500 tabular">Skor {tx.matchScore}/100</p>}
                          </td>
                          <td className="max-w-[420px] px-3 py-3.5 align-top text-sm text-slate-700">
                            {tx.matchReason}
                            {tx.matchedReceiptId && (
                              <Link
                                href={`/fisler?id=${encodeURIComponent(tx.matchedReceiptId)}`}
                                className="mt-1 block font-semibold text-brand-700 hover:underline"
                              >
                                →{" "}
                                {receipt ? (
                                  <>
                                    {receipt.merchantName} · <span className="tabular">{formatTL(receipt.grandTotal)}</span>
                                  </>
                                ) : (
                                  tx.matchedReceiptId
                                )}
                              </Link>
                            )}
                          </td>
                          <td className="px-5 py-3.5 text-right align-top">
                            {tx.reconciliationStatus === "missing_receipt" ? (
                              <div className="flex flex-col items-end gap-1">
                                <Button
                                  size="sm"
                                  variant={asked ? "secondary" : "success"}
                                  icon={asked ? Send : MessageCircle}
                                  loading={asking === tx.id}
                                  disabled={asking !== null}
                                  onClick={() => ask(tx)}
                                >
                                  {asked ? "Tekrar Sor" : "WhatsApp'tan Sor"}
                                </Button>
                                {asked && <span className="text-xs font-medium text-amber-700">Yanıt bekleniyor…</span>}
                              </div>
                            ) : (
                              <span className="text-sm text-slate-400">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
    </>
  );
}
