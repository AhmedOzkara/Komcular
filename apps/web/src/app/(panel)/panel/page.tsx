"use client";

import { ArrowRight, Building2, CalendarCheck, Eye, FileX, Inbox, ListTodo, OctagonX, ReceiptText, ShieldCheck, Upload, Users, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useApp } from "@/components/app-provider";
import { Card, CardHeader, EmptyState, ErrorBanner, PageHeader, ReceiptStatusBadge, Spinner } from "@/components/ui";
import { api } from "@/lib/api";
import { cn, formatDate, formatTL } from "@/lib/format";
import { LEDGER_LABEL, TONE_CLASSES, TONE_ICON_CLASSES, type Tone } from "@/lib/labels";
import type { Company } from "@/lib/types";
import { useApiData } from "@/lib/use-api-data";

export default function DashboardPage() {
  const { company, companies, setCompanyId, version } = useApp();
  const receipts = useApiData(company?.id ?? null, () => api.getReceipts(company!.id, "all"), { version });

  if (!company) {
    return <EmptyState icon={ReceiptText} title="Mükellef bulunamadı" description="Sunucudan mükellef listesi gelmedi." />;
  }

  const recent = (receipts.data ?? []).slice(0, 5);

  return (
    <>
      <PageHeader
        title="Genel Bakış"
        description={`${company.name} · Aralık 2026 KDV dönemi`}
        actions={
          <Link
            href="/fisler?yukle=1"
            className="inline-flex h-11 items-center gap-2 rounded-lg bg-lacivert-950 px-5 text-[15px] font-semibold text-white shadow-kart hover:bg-lacivert-800"
          >
            <Upload className="size-4" aria-hidden /> Fiş yükle
          </Link>
        }
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_1.4fr]">
        <ClosingCard company={company} />
        <TodoCard company={company} />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHeader
            icon={Inbox}
            title="Son gelen belgeler"
            actions={
              <Link href="/fisler" className="inline-flex items-center gap-1 text-sm font-semibold text-lacivert-700 hover:underline">
                Tümü <ArrowRight className="size-4" aria-hidden />
              </Link>
            }
          />
          {receipts.error && (
            <div className="px-5 pt-4">
              <ErrorBanner message={receipts.error} onRetry={receipts.reload} />
            </div>
          )}
          {receipts.loading ? (
            <Spinner />
          ) : recent.length === 0 ? (
            <EmptyState icon={ReceiptText} title="Henüz belge yok" description="İlk fişi yükleyerek başlayın." />
          ) : (
            <ul className="divide-y divide-gri-100">
              {recent.map((r) => (
                <li key={r.id}>
                  <Link href={`/fisler?id=${encodeURIComponent(r.id)}`} className="flex items-center gap-4 px-5 py-3.5 hover:bg-gri-50">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold text-lacivert-950">{r.merchantName}</p>
                      <p className="text-sm text-gri-600">{formatDate(r.receiptDate)}</p>
                    </div>
                    <span className="hidden font-semibold tabular sm:block">{formatTL(r.grandTotal)}</span>
                    <ReceiptStatusBadge status={r.status} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <CompanyCard company={company} />
      </div>

      {companies.length > 1 && <PortfolioCard companies={companies} activeId={company.id} onSelect={setCompanyId} />}
    </>
  );
}

function ClosingCard({ company }: { company: Company }) {
  const pct = Math.max(0, Math.min(100, company.kdvClosingPercent));
  const open = company.counts.preApproved + company.counts.needsReview + company.counts.invalid + company.counts.missingStatements;
  return (
    <Card className="flex flex-col">
      <CardHeader icon={CalendarCheck} title="Bu ayın KDV işleri" description="Aralık 2026 dönemi" />
      <div className="flex flex-1 flex-col p-5">
        <div className="flex flex-1 flex-col justify-center py-2">
          <div className="flex items-baseline gap-2">
            <p className="text-6xl font-bold tracking-tight text-lacivert-950 tabular">%{pct}</p>
            <p className="text-[15px] font-medium text-gri-600">tamamlandı</p>
          </div>
          <div
            className="mt-4 h-2.5 w-full rounded-full bg-gri-100 ring-1 ring-inset ring-gri-200"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
            aria-label="KDV kapanış oranı"
          >
            <div className="h-2.5 rounded-full bg-lacivert-600 transition-[width] duration-500" style={{ width: `${pct}%` }} />
          </div>
        </div>
        <dl className="mt-5 grid grid-cols-3 divide-x divide-gri-200 rounded-lg bg-gri-50 ring-1 ring-inset ring-gri-200">
          {[
            ["Onaylanan", String(company.counts.approved)],
            ["Bekleyen iş", String(open)],
            ["Son gün", "28.01.2027"],
          ].map(([k, v]) => (
            <div key={k} className="px-4 py-3">
              <dt className="text-[13px] font-medium text-gri-600">{k}</dt>
              <dd className="mt-0.5 text-lg font-bold text-lacivert-950 tabular">{v}</dd>
            </div>
          ))}
        </dl>
      </div>
    </Card>
  );
}

function TodoCard({ company }: { company: Company }) {
  const rows: Array<{ href: string; icon: LucideIcon; tone: Tone; label: string; text: string; count: number }> = [
    {
      href: "/fisler?status=pre_approved",
      icon: ShieldCheck,
      tone: "brand",
      label: "Onayınızı bekleyen",
      text: "DefterdarAI kontrol etti, sorun bulmadı.",
      count: company.counts.preApproved,
    },
    {
      href: "/fisler?status=needs_review",
      icon: Eye,
      tone: "warning",
      label: "Bakmanız gereken",
      text: "Kayıtsız plaka veya işle ilgisi şüpheli harcama.",
      count: company.counts.needsReview,
    },
    {
      href: "/fisler?status=invalid",
      icon: OctagonX,
      tone: "critical",
      label: "Hatalı belge",
      text: "Sınırı aşan, mükerrer veya okunamayan fiş.",
      count: company.counts.invalid,
    },
    {
      href: "/mutabakat",
      icon: FileX,
      tone: "critical",
      label: "Fişi gelmeyen harcama",
      text: "Ekstrede var ama belgesi yok.",
      count: company.counts.missingStatements,
    },
  ];
  return (
    <Card>
      <CardHeader icon={ListTodo} title="Sırada ne var?" description="Tıklayınca ilgili listeye gider" />
      <ul className="divide-y divide-gri-100">
        {rows.map((r) => (
          <li key={r.label}>
            <Link href={r.href} className="group flex items-center gap-4 px-5 py-4 hover:bg-gri-50">
              <span className={cn("grid size-10 shrink-0 place-items-center rounded-full ring-1 ring-inset", r.count > 0 ? TONE_CLASSES[r.tone] : TONE_CLASSES.neutral)}>
                <r.icon className={cn("size-5", r.count > 0 ? TONE_ICON_CLASSES[r.tone] : TONE_ICON_CLASSES.neutral)} aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-lacivert-950">{r.label}</p>
                <p className="text-sm text-gri-600">{r.text}</p>
              </div>
              <span className={cn("text-2xl font-bold tabular", r.count > 0 ? "text-lacivert-950" : "text-gri-400")}>{r.count}</span>
              <ArrowRight className="size-5 text-gri-400 transition group-hover:translate-x-0.5 group-hover:text-lacivert-700" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Mükellef hakkında bilmeniz gereken birkaç şey — sade dille. */
function CompanyCard({ company }: { company: Company }) {
  const facts: Array<[string, string]> = [
    ["Defter türü", LEDGER_LABEL[company.ledgerType]],
    ["Vergi no", company.vkn],
    ["Faaliyet", company.naceDescription],
    [
      "Araçlar",
      company.vehicles.length === 0
        ? "Kayıtlı araç yok"
        : company.vehicles
            .map((v) => `${v.plate} (${v.vehicleType === "binek" ? "binek: %70 gider" : "ticari: %100 gider"})`)
            .join(", "),
    ],
    ["Şirket kartı", company.companyCardLast4.map((c) => `****${c}`).join(", ") || "—"],
  ];
  return (
    <Card>
      <CardHeader icon={Building2} title="Mükellef bilgisi" />
      <dl className="divide-y divide-gri-100">
        {facts.map(([k, v]) => (
          <div key={k} className="grid grid-cols-[110px_1fr] gap-3 px-5 py-3 text-[15px]">
            <dt className="text-gri-600">{k}</dt>
            <dd className="font-medium text-lacivert-950">{v}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

function PortfolioCard({
  companies,
  activeId,
  onSelect,
}: {
  companies: Company[];
  activeId: string;
  onSelect: (id: string) => void;
}) {
  return (
    <Card className="mt-6">
      <CardHeader icon={Users} title="Tüm mükellefler" description="Geçiş yapmak için satıra tıklayın" />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-[15px]">
          <thead className="border-b border-gri-200 bg-gri-50 text-left text-[13px] font-semibold text-gri-600">
            <tr>
              <th className="px-5 py-2.5">Mükellef</th>
              <th className="px-3 py-2.5">KDV işleri</th>
              <th className="px-5 py-2.5 text-right">Bekleyen iş</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gri-100">
            {companies.map((c) => {
              const open = c.counts.preApproved + c.counts.needsReview + c.counts.invalid + c.counts.missingStatements;
              return (
                <tr
                  key={c.id}
                  onClick={() => onSelect(c.id)}
                  className={cn("cursor-pointer hover:bg-gri-50", c.id === activeId && "bg-lacivert-50")}
                >
                  <td className="px-5 py-3">
                    <button type="button" className="text-left font-semibold text-lacivert-950 hover:underline" onClick={() => onSelect(c.id)}>
                      {c.name}
                    </button>
                    <p className="text-sm text-gri-600">{LEDGER_LABEL[c.ledgerType]}</p>
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex items-center gap-3">
                      <div className="h-2 w-32 rounded-full bg-gri-100">
                        <div className="h-2 rounded-full bg-lacivert-600" style={{ width: `${Math.min(100, c.kdvClosingPercent)}%` }} />
                      </div>
                      <span className="font-semibold tabular">%{c.kdvClosingPercent}</span>
                    </div>
                  </td>
                  <td className="px-5 py-3 text-right font-semibold tabular">{open}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
