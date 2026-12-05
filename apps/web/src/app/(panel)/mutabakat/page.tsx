"use client";

import {
  ArchiveRestore,
  CircleCheck,
  Download,
  Eye,
  FileSpreadsheet,
  FileUp,
  FileX,
  History,
  Landmark,
  MessageCircle,
  Receipt,
  Send,
  Sparkles,
  TriangleAlert,
} from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { useApp } from "@/components/app-provider";
import { Badge, Button, Card, CardHeader, EmptyState, ErrorBanner, PageHeader, ReconStatusBadge, Spinner } from "@/components/ui";
import { api, deliveryOutcome, errorText, saveFile } from "@/lib/api";
import { cn, formatDate, formatDateTime, formatTL } from "@/lib/format";
import { TONE_ICON_CLASSES, type Tone } from "@/lib/labels";
import type { ReconciliationStatus, ReconciliationTransaction, StatementInfo } from "@/lib/types";
import { useApiData } from "@/lib/use-api-data";

/** Sade filtre grupları: 7 teknik durum yerine 4 anlaşılır grup + tümü. */
type Filter = "all" | "matched" | "check" | "missing" | "other";

const GROUPS: Record<Exclude<Filter, "all">, ReconciliationStatus[]> = {
  matched: ["matched"],
  check: ["possible_match"],
  missing: ["missing_receipt"],
  other: ["personal_card_331", "cash_100", "resolved_kkeg", "resolved_lost", "no_receipt_needed"],
};

const TILES: Array<{ key: Filter; label: string; hint: string; tone: Tone }> = [
  { key: "all", label: "Tüm harcamalar", hint: "Ekstre ve nakit fişler", tone: "neutral" },
  { key: "matched", label: "Eşleşti", hint: "Fişi bulundu, sorun yok", tone: "good" },
  { key: "check", label: "Kontrol edin", hint: "Benzer fiş var, emin değiliz", tone: "warning" },
  { key: "missing", label: "Fişi yok", hint: "Mükellefe sorabilirsiniz", tone: "critical" },
  { key: "other", label: "Diğer", hint: "Şahsi kart, nakit, banka masrafı, yanıtlanan", tone: "neutral" },
];

const KIND_LABEL = { bank_fee: "Banka masrafı", cash_advance: "Nakit avans", refund: "İade" } as const;

const FORMAT_LABEL: Record<StatementInfo["format"], string> = { csv: "CSV", pdf: "PDF", excel: "Excel" };
const ACCEPTED_FILE = /\.(csv|txt|pdf|xlsx|xlsm|xls)$/i;

/** "Örnek ekstre · Akbank PDF · 05.12.2026 14:30" */
const describeStatement = (s: StatementInfo) =>
  [s.fileName, [s.bank, FORMAT_LABEL[s.format]].filter(Boolean).join(" "), formatDateTime(s.uploadedAt)].filter(Boolean).join(" · ");

/** Arşivdeki ekstrenin silinmesine kalan süre (saat, yukarı yuvarlanır). */
const hoursLeft = (expiresAt: string | null) =>
  expiresAt ? Math.max(0, Math.ceil((Date.parse(expiresAt) - Date.now()) / 3_600_000)) : 0;

const SAMPLE_CSV = [
  "date,description,amount,cardLast4,installmentInfo,paymentType",
  "2026-12-05,OPET ISTANBUL 142,2400.00,4821,,company_card",
  "2026-12-04,TEKNOSA A.S. (1/3 TAKSIT),3000.00,4821,1/3,company_card",
  "2026-12-08,STARBUCKS NISANTASI,385.00,5512,,personal_card",
].join("\n");

export default function ReconciliationPage() {
  const { company, version, refresh, toast } = useApp();
  const companyId = company?.id ?? null;
  const [busy, setBusy] = useState<null | "demo" | "csv" | "restore">(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const fileRef = useRef<HTMLInputElement>(null);

  // Mükellef WhatsApp'tan yanıtladığında ekran canlı güncellensin (GET polling, AI çağrısı değil).
  const recon = useApiData(companyId, () => api.getReconciliation(companyId!), { version, pollMs: 4000 });
  const receipts = useApiData(companyId, () => api.getReceipts(companyId!, "all"), { version });
  const messages = useApiData(companyId, () => api.getWhatsappMessages(companyId!), { version, pollMs: 4000 });

  if (!company) return null;

  const transactions = recon.data?.transactions ?? [];
  const statement = recon.data?.statement ?? null;
  const archived = recon.data?.archivedStatements ?? [];
  const notInStatement = recon.data?.receiptsWithoutTransaction ?? [];
  const receiptById = new Map((receipts.data ?? []).map((r) => [r.id, r]));
  const askedTx = new Set(
    (messages.data ?? []).flatMap((m) => (m.buttons ?? []).map((b) => b.id.split(":")[1]).filter(Boolean)),
  );
  const inFilter = (f: Filter, s: ReconciliationStatus) => f === "all" || GROUPS[f].includes(s);
  const count = (f: Filter) => transactions.filter((t) => inFilter(f, t.reconciliationStatus)).length;
  const visible = transactions.filter((t) => inFilter(filter, t.reconciliationStatus));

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
    if (!ACCEPTED_FILE.test(file.name)) {
      toast({
        tone: "error",
        title: "Ekstreyi PDF, Excel veya CSV olarak yükleyin.",
        description: "Bankanın internet şubesinden indirdiğiniz hesap özeti (PDF veya Excel) olduğu gibi yüklenebilir.",
      });
      return;
    }
    setBusy("csv");
    try {
      const res = await api.uploadStatement(companyId, file);
      toast({ tone: "success", title: `${file.name} yüklendi`, description: res.message });
      setFilter("all");
      refresh();
    } catch (e) {
      toast({ tone: "error", title: "Ekstre işlenemedi", description: errorText(e) });
    } finally {
      setBusy(null);
    }
  }

  async function restore(s: StatementInfo) {
    if (!companyId) return;
    setBusy("restore");
    try {
      const res = await api.restoreStatement(companyId, s.id);
      toast({ tone: "success", title: "Önceki ekstre geri alındı", description: res.message });
      setFilter("all");
      refresh();
    } catch (e) {
      toast({ tone: "error", title: "Ekstre geri alınamadı", description: errorText(e) });
    } finally {
      setBusy(null);
    }
  }

  async function ask(tx: ReconciliationTransaction) {
    setAsking(tx.id);
    try {
      const res = await api.requestViaWhatsapp(tx.id);
      const outcome = deliveryOutcome(res.message);
      toast(
        outcome.failed
          ? { tone: "error", title: "Mesaj mükellefe ulaşmadı", description: `${tx.description} (${formatTL(tx.amount)}): ${outcome.note}` }
          : { tone: "success", title: "WhatsApp'tan soruldu", description: `${tx.description} (${formatTL(tx.amount)}). ${outcome.note}` },
      );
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
        Örnek ekstre yükle
      </Button>
      <Button size="lg" variant="secondary" icon={FileUp} loading={busy === "csv"} disabled={busy !== null} onClick={() => fileRef.current?.click()}>
        Ekstre dosyası yükle
      </Button>
      <input
        ref={fileRef}
        type="file"
        accept=".pdf,.xlsx,.xlsm,.xls,.csv,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv,text/plain"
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
        title="Ekstre Kontrolü"
        description="Banka ve kart ekstresindeki harcamalar, gelen fişlerle otomatik eşleştirilir. Fişi olmayanları mükellefe WhatsApp'tan sorabilirsiniz."
        actions={statementActions}
      />

      {recon.error && <ErrorBanner message={recon.error} onRetry={recon.reload} />}

      {recon.loading ? (
        <Spinner label="Ekstre yükleniyor…" />
      ) : transactions.length === 0 ? (
        <Card tour="ekstre-bos">
          <EmptyState
            icon={Landmark}
            title="Henüz ekstre yüklenmedi"
            description={
              <>
                {company.name} için bankadan aldığınız ekstreyi (internet şubesinden indirilen PDF, Excel veya CSV) yükleyin ya da örnek ekstreyle deneyin. Dosyanın biçimini görmek
                için örnek dosyayı indirebilirsiniz.
              </>
            }
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <Button size="lg" icon={Sparkles} loading={busy === "demo"} disabled={busy !== null} onClick={loadDemo}>
                  Örnek ekstre yükle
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
          {statement && (
            <div className="mb-4 rounded-xl border border-gri-200 bg-white px-4 py-3 text-sm text-gri-600">
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <FileSpreadsheet className="size-4 text-gri-400" aria-hidden />
                <span className="font-semibold text-lacivert-950">Geçerli ekstre:</span>
                <span>{describeStatement(statement)}</span>
                {statement.periodEnd && <span>· hesap kesim {formatDate(statement.periodEnd)}</span>}
              </p>
              {statement.totalMessage && (
                <p className={cn("mt-1 flex items-start gap-1.5", statement.totalCheck === "mismatch" ? "font-semibold text-uyari-yazi" : "text-basari-yazi")}>
                  {statement.totalCheck === "mismatch" ? (
                    <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                  ) : (
                    <CircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
                  )}
                  {statement.totalMessage}
                </p>
              )}
            </div>
          )}

          {archived.length > 0 && (
            <div className="mb-4 rounded-xl border border-gri-200 bg-gri-50 px-4 py-3" role="region" aria-label="Önceki ekstreler">
              <p className="flex items-center gap-2 text-sm font-semibold text-lacivert-950">
                <History className="size-4 text-gri-500" aria-hidden />
                Önceki ekstre{archived.length > 1 ? "ler" : ""} 48 saat saklanır; bir sorun varsa geri dönebilirsiniz.
              </p>
              <ul className="mt-2 space-y-2">
                {archived.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 text-sm text-gri-600">
                    <span>
                      {describeStatement(s)} · {s.rowCount} satır ·{" "}
                      <span className="font-medium">{hoursLeft(s.expiresAt)} saat sonra silinecek</span>
                    </span>
                    <Button size="sm" variant="secondary" icon={ArchiveRestore} loading={busy === "restore"} disabled={busy !== null} onClick={() => restore(s)}>
                      Bu ekstreye geri dön
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div data-tour="ekstre-kutulari" className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-3 xl:grid-cols-5" role="tablist" aria-label="Harcama filtresi">
            {TILES.map((t) => {
              const active = filter === t.key;
              const n = count(t.key);
              const Icon = t.key === "matched" ? CircleCheck : t.key === "check" ? Eye : t.key === "missing" ? FileX : FileSpreadsheet;
              return (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setFilter(t.key)}
                  className={cn(
                    "rounded-xl border bg-white p-4 text-left transition-colors hover:bg-gri-50",
                    active ? "border-lacivert-950 ring-1 ring-lacivert-950" : "border-gri-200",
                  )}
                >
                  <p className="flex items-center gap-2 text-[15px] font-semibold text-lacivert-950">
                    <Icon className={cn("size-4", n > 0 ? TONE_ICON_CLASSES[t.tone] : "text-gri-400")} aria-hidden />
                    {t.label}
                  </p>
                  <p className="mt-1 text-3xl font-bold tabular text-lacivert-950">{n}</p>
                  <p className="text-sm text-gri-600">{t.hint}</p>
                </button>
              );
            })}
          </div>

          <Card tour="ekstre-listesi">
            <CardHeader icon={Landmark} title={TILES.find((t) => t.key === filter)?.label ?? "Harcamalar"} description="Mükellef WhatsApp'tan yanıt verince bu liste kendiliğinden güncellenir." />
            {visible.length === 0 ? (
              <EmptyState icon={FileSpreadsheet} title="Bu filtrede işlem yok" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[860px] text-[15px]">
                  <thead className="border-b border-gri-200 bg-gri-50 text-left text-[13px] font-semibold text-gri-600">
                    <tr>
                      <th className="px-5 py-3">Tarih</th>
                      <th className="px-3 py-3">Harcama</th>
                      <th className="px-3 py-3 text-right">Tutar</th>
                      <th className="px-3 py-3">Durum</th>
                      <th className="px-3 py-3">Açıklama</th>
                      <th className="px-5 py-3 text-right" aria-label="İşlem" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visible.map((tx) => {
                      const receipt = tx.matchedReceiptId ? receiptById.get(tx.matchedReceiptId) : undefined;
                      const asked = askedTx.has(tx.id);
                      return (
                        <tr key={tx.id} className={cn(tx.reconciliationStatus === "missing_receipt" && "bg-hata-zemin/40")}>
                          <td className="whitespace-nowrap px-5 py-3.5 align-top tabular">{formatDate(tx.date)}</td>
                          <td className="px-3 py-3.5 align-top">
                            <p className="font-semibold text-slate-900">{tx.description}</p>
                            <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-sm text-gri-600">
                              {tx.cardLast4 ? `Kart ****${tx.cardLast4}` : tx.paymentType === "bank_transfer" ? "Banka hesabı" : "Nakit"}
                              {tx.installmentInfo && (
                                <Badge tone="brand">
                                  Taksit {tx.installmentInfo}
                                  {tx.installmentTotal ? ` · toplam ${formatTL(tx.installmentTotal)}` : ""}
                                </Badge>
                              )}
                              {tx.transactionKind && tx.transactionKind !== "purchase" && (
                                <Badge tone="neutral">{KIND_LABEL[tx.transactionKind]}</Badge>
                              )}
                            </p>
                          </td>
                          <td className="whitespace-nowrap px-3 py-3.5 text-right align-top font-semibold tabular">{formatTL(tx.amount)}</td>
                          <td className="px-3 py-3.5 align-top">
                            <ReconStatusBadge status={tx.reconciliationStatus} />
                          </td>
                          <td className="max-w-[420px] px-3 py-3.5 align-top text-sm text-slate-700">
                            {tx.matchReason}
                            {tx.matchedReceiptId && (
                              <Link
                                href={`/fisler?id=${encodeURIComponent(tx.matchedReceiptId)}`}
                                className="mt-1 block font-semibold text-lacivert-700 hover:underline"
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
                                  {asked ? "Tekrar sor" : "WhatsApp'tan sor"}
                                </Button>
                                {asked && <span className="text-xs font-medium text-uyari-yazi">Yanıt bekleniyor…</span>}
                              </div>
                            ) : (
                              null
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

          {notInStatement.length > 0 && (
            <Card className="mt-6">
              <CardHeader
                icon={Receipt}
                title={`Ekstrede bulunmayan kartlı fişler (${notInStatement.length})`}
                description="Şirket kartıyla ödenmiş görünen, ekstre döneminde olduğu hâlde ekstrede karşılığı olmayan fişler. Başka kartla / nakit ödenmiş ya da başka mükellefe ait olabilir."
              />
              <ul className="divide-y divide-slate-100">
                {notInStatement.map((r) => (
                  <li key={r.receiptId} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-[15px]">
                    <Link href={`/fisler?id=${encodeURIComponent(r.receiptId)}`} className="font-semibold text-lacivert-700 hover:underline">
                      {r.merchantName ?? r.receiptId}
                    </Link>
                    <span className="text-sm text-gri-600">
                      {formatDate(r.receiptDate)}
                      {r.cardLast4 ? ` · Kart ****${r.cardLast4}` : ""} · <span className="font-semibold tabular text-slate-900">{formatTL(r.grandTotal)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}
    </>
  );
}
