"use client";

import { ChevronDown, CircleCheck, OctagonX, Sparkles, TriangleAlert, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { useApp } from "@/components/app-provider";
import { Badge, Button, Card, CardHeader, ErrorBanner, Spinner } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { cn, formatDateTime, formatTL } from "@/lib/format";
import type { AiCompanySummary, CompanySummary } from "@/lib/types";
import { useApiData } from "@/lib/use-api-data";

const STATE: Record<CompanySummary["state"], { icon: LucideIcon; className: string; label: string }> = {
  ok: { icon: CircleCheck, className: "bg-basari-zemin text-basari-yazi ring-basari-cizgi", label: "Yolunda" },
  attention: { icon: TriangleAlert, className: "bg-uyari-zemin text-uyari-yazi ring-uyari-cizgi", label: "İş bekliyor" },
  urgent: { icon: OctagonX, className: "bg-hata-zemin text-hata-yazi ring-hata-cizgi", label: "Acil" },
};

/**
 * Mükellef özeti (yol haritası 2.2): tek bakışta durum, istenirse detay. Rakamlar API'de kodla hesaplanır.
 * "Yapay zekâ özeti" Muse Glimmer'ı yalnızca butona basınca çağırır; yazdığı her rakam koddan gelen rakamlarla denetlenir.
 */
export function CompanySummaryCard({ companyId, className }: { companyId: string; className?: string }) {
  const { version, toast } = useApp();
  const query = useApiData(companyId, () => api.getCompanySummary(companyId), { version });
  const [detail, setDetail] = useState(false);
  const [writing, setWriting] = useState(false);
  const [fresh, setFresh] = useState<{ companyId: string; ai: AiCompanySummary } | null>(null);

  if (query.missing) return null;
  const s = query.data;
  // Yeni yazılan özet, sunucudan aynı ya da daha yeni kayıt gelene kadar gösterilir (sunucudaki "stale" bilgisi esastır).
  const mine = fresh?.companyId === companyId ? fresh.ai : null;
  const ai = s?.aiSummary && (!mine || s.aiSummary.createdAt >= mine.createdAt) ? s.aiSummary : mine;

  async function writeAi() {
    if (writing) return;
    setWriting(true);
    try {
      const result = await api.writeAiSummary(companyId);
      setFresh({ companyId, ai: result });
      query.reload();
      if (result.source === "template") toast({ tone: "info", title: "Özet kurallarla yazıldı", description: result.note ?? undefined });
    } catch (e) {
      toast({ tone: "error", title: "Özet yazılamadı", description: errorText(e) });
    } finally {
      setWriting(false);
    }
  }

  const state = s ? STATE[s.state] : null;
  return (
    <Card className={className}>
      <CardHeader
        icon={Sparkles}
        title="Mükellef özeti"
        description={s ? `${s.kdvPeriodLabel} dönemi · son gün ${s.kdvDueDate.split("-").reverse().join(".")}` : undefined}
        actions={
          <Button size="sm" variant="secondary" icon={Sparkles} loading={writing} disabled={!s} onClick={writeAi}>
            {ai && !ai.stale ? "Yeniden yaz" : "Yapay zekâ özeti"}
          </Button>
        }
      />
      {query.error && (
        <div className="px-5 pt-4">
          <ErrorBanner message={query.error} onRetry={query.reload} />
        </div>
      )}
      {!s ? (
        query.loading && <Spinner />
      ) : (
        <div className="p-5">
          <div className="flex items-start gap-3">
            {state && (
              <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[13px] font-semibold ring-1 ring-inset", state.className)}>
                <state.icon className="size-4" aria-hidden /> {state.label}
              </span>
            )}
            <p className="text-[17px] font-semibold leading-snug text-lacivert-950">{s.headline}</p>
          </div>

          {ai ? (
            <div className="mt-4 rounded-lg bg-lacivert-50/70 p-4 ring-1 ring-inset ring-lacivert-100">
              <div className="flex flex-wrap items-center gap-2 text-[13px]">
                {ai.source === "muse" ? (
                  <Badge tone="violet" icon={Sparkles}>Muse Glimmer yazdı</Badge>
                ) : (
                  <Badge tone="neutral">Kurallarla yazıldı</Badge>
                )}
                <span className="text-gri-600">
                  {formatDateTime(ai.createdAt)}
                  {ai.source === "muse" && " · rakamlar koddan, yapay zekâ yalnız metni yazdı"}
                </span>
                {ai.stale && <Badge tone="warning">Rakamlar değişti; yeniden yazdırın</Badge>}
              </div>
              <p className="mt-2 text-[15px] leading-relaxed text-lacivert-950">{ai.summary}</p>
              {ai.nextSteps.length > 0 && (
                <ul className="mt-2 list-disc space-y-0.5 pl-5 text-[15px] text-lacivert-950">
                  {ai.nextSteps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ul>
              )}
              {ai.note && <p className="mt-2 text-[13px] text-gri-600">{ai.note}</p>}
            </div>
          ) : (
            <ul className="mt-3 space-y-1 text-[15px] text-gri-700">
              {s.highlights.map((h) => (
                <li key={h}>• {h}</li>
              ))}
            </ul>
          )}

          <button
            type="button"
            className="mt-4 inline-flex items-center gap-1 text-sm font-semibold text-lacivert-700 hover:underline"
            onClick={() => setDetail((v) => !v)}
            aria-expanded={detail}
          >
            {detail ? "Detayı gizle" : "Detayı göster"}
            <ChevronDown className={cn("size-4 transition", detail && "rotate-180")} aria-hidden />
          </button>
          {detail && <SummaryDetail s={s} showHighlights={!!ai} />}
        </div>
      )}
    </Card>
  );
}

function SummaryDetail({ s, showHighlights }: { s: CompanySummary; showHighlights: boolean }) {
  const d = s.documents;
  const groups: Array<{ title: string; rows: Array<[string, string]> }> = [
    {
      title: "Belgeler",
      rows: [
        ["Toplam", String(d.total)],
        ["Ön onaylı", String(d.preApproved)],
        ["İnceleme bekliyor", String(d.needsReview)],
        ["Hatalı", String(d.invalid)],
        ["Onaylandı / reddedildi", `${d.approved} / ${d.rejected}`],
        ["WhatsApp / panel", `${d.fromWhatsapp} / ${d.fromWeb}`],
        ["Karekod / e-Fatura XML / yapay zekâ", `${d.readByQr} / ${d.readByXml} / ${d.readByAi}`],
      ],
    },
    {
      title: "Tutarlar (reddedilen ve hatalı hariç)",
      rows: [
        ["Belge toplamı", formatTL(s.amounts.grandTotal)],
        ["Gider yazılabilir", formatTL(s.amounts.deductibleExpense)],
        ["İndirilecek KDV", formatTL(s.amounts.deductibleVat)],
        ["KKEG", formatTL(s.amounts.kkegTotal)],
      ],
    },
    {
      title: "Ekstre ve WhatsApp",
      rows: [
        ...(s.statement
          ? ([
              ["Ekstre satırı", String(s.statement.totalTransactions)],
              ["Eşleşen / olası", `${s.statement.matched} / ${s.statement.possibleMatch}`],
              ["Belgesi eksik", String(s.statement.missingReceipt)],
              ["Belgeyle kapanan", `%${s.statement.coveragePercent}`],
            ] as Array<[string, string]>)
          : ([["Ekstre", "Yüklenmedi"]] as Array<[string, string]>)),
        ["Tanımlı numara", String(s.whatsapp.phoneCount)],
        ["Son gelen mesaj", s.whatsapp.lastInboundAt ? formatDateTime(s.whatsapp.lastInboundAt) : "—"],
      ],
    },
  ];
  return (
    <div className="mt-3 space-y-4">
      {showHighlights && (
        <ul className="space-y-1 text-[15px] text-gri-700">
          {s.highlights.map((h) => (
            <li key={h}>• {h}</li>
          ))}
        </ul>
      )}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {groups.map((g) => (
          <div key={g.title} className="rounded-lg bg-gri-50 p-3 ring-1 ring-inset ring-gri-200">
            <p className="text-[13px] font-semibold text-gri-600">{g.title}</p>
            <dl className="mt-1.5 space-y-1 text-sm">
              {g.rows.map(([k, v]) => (
                <div key={k} className="flex justify-between gap-3">
                  <dt className="text-gri-600">{k}</dt>
                  <dd className="font-semibold text-lacivert-950 tabular">{v}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
      {s.topIssues.length > 0 && (
        <div>
          <p className="text-[13px] font-semibold text-gri-600">Açık belgelerdeki uyarılar</p>
          <ul className="mt-1 space-y-1 text-sm text-gri-700">
            {s.topIssues.map((i) => (
              <li key={i.code}>
                <span className="font-semibold text-lacivert-950">{i.count}×</span> {i.message}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
