"use client";

import { ArrowRight, Building2, CalendarCheck, Eye, FileX, Inbox, ListTodo, OctagonX, ReceiptText, ShieldCheck, Upload, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useApp } from "@/components/app-provider";
import { CompanySummaryCard } from "@/components/company-summary-card";
import { RemindersCard } from "@/components/reminders-card";
import { SetupSuggestionsPanel } from "@/components/setup-suggestions";
import { TourTarget } from "@/components/tour";
import { WhatsappPhonesEditor } from "@/components/whatsapp-phones-editor";
import { Card, CardHeader, EmptyState, ErrorBanner, PageHeader, ReceiptStatusBadge, Spinner } from "@/components/ui";
import { api } from "@/lib/api";
import { daysUntil, kdvPeriod, openWork } from "@/lib/company";
import { cn, formatDate, formatPhone, formatTL } from "@/lib/format";
import { LEDGER_LABEL, TONE_CLASSES, TONE_ICON_CLASSES, type Tone } from "@/lib/labels";
import type { Company, ReceiptAnalysisResult } from "@/lib/types";
import { useApiData } from "@/lib/use-api-data";

export default function DashboardPage() {
  const { company, version } = useApp();
  const receipts = useApiData(company?.id ?? null, () => api.getReceipts(company!.id, "all"), { version });

  if (!company) {
    return <EmptyState icon={ReceiptText} title="Mükellef bulunamadı" description="Sunucudan mükellef listesi gelmedi." />;
  }

  const recent = (receipts.data ?? []).slice(0, 5);
  const reading = readingSummary(receipts.data ?? []);

  return (
    <>
      <PageHeader
        title="Genel Bakış"
        description={`${company.name} · ${kdvPeriod().label} KDV dönemi`}
        actions={
          <Link
            href="/fisler?yukle=1"
            className="inline-flex h-11 items-center gap-2 rounded-lg bg-lacivert-950 px-5 text-[15px] font-semibold text-white shadow-kart hover:bg-lacivert-800"
          >
            <Upload className="size-4" aria-hidden /> Fiş yükle
          </Link>
        }
      />

      <div className="mb-6 grid grid-cols-1 items-start gap-6 lg:grid-cols-[1.4fr_1fr]">
        <TourTarget id="mukellef-ozeti">
          <CompanySummaryCard companyId={company.id} />
        </TourTarget>
        <TourTarget id="mukellef-hatirlatmalari">
          <RemindersCard companyId={company.id} />
        </TourTarget>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_1.4fr]">
        <TourTarget id="kdv-isleri">
          <ClosingCard company={company} />
        </TourTarget>
        <TourTarget id="sirada-ne-var">
          <TodoCard company={company} />
        </TourTarget>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[1.4fr_1fr]">
        <Card tour="son-belgeler">
          <CardHeader
            icon={Inbox}
            title="Son gelen belgeler"
            description={reading}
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
        <TourTarget id="mukellef-bilgisi">
          <CompanyCard company={company} />
        </TourTarget>
      </div>

    </>
  );
}

/** "9 belge okundu · 2 tanesi karekoddan" — karekodla ve e-Fatura XML'inden okunanlarda yapay zekâ kullanılmaz. */
function readingSummary(list: ReceiptAnalysisResult[]): string | undefined {
  if (list.length === 0) return undefined;
  const qr = list.filter((r) => r.extractionMethod === "qr").length;
  const xml = list.filter((r) => r.extractionMethod === "xml").length;
  const tokens = list.reduce((sum, r) => sum + (r.aiUsage ? r.aiUsage.promptTokens + r.aiUsage.completionTokens : 0), 0);
  const parts = [`${list.length} belge okundu`];
  if (qr > 0) parts.push(`${qr} tanesi karekoddan, yapay zekâsız`);
  if (xml > 0) parts.push(`${xml} tanesi e-Fatura XML'inden, yapay zekâsız`);
  if (tokens > 0) parts.push(`yapay zekâ: ${tokens.toLocaleString("tr-TR")} token`);
  return parts.join(" · ");
}

function ClosingCard({ company }: { company: Company }) {
  const pct = Math.max(0, Math.min(100, company.kdvClosingPercent));
  const open = openWork(company);
  // AppProvider yalnızca tarayıcıda render eder; bugünün tarihi güvenle okunur.
  const period = kdvPeriod();
  const daysLeft = daysUntil(period.dueDate);
  return (
    <Card className="flex flex-col">
      <CardHeader icon={CalendarCheck} title="Bu ayın KDV işleri" description={`${period.label} dönemi`} />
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
            ["Son gün", formatDate(period.dueDate)],
          ].map(([k, v]) => (
            <div key={k} className="px-4 py-3">
              <dt className="text-[13px] font-medium text-gri-600">{k}</dt>
              <dd className="mt-0.5 text-lg font-bold text-lacivert-950 tabular">{v}</dd>
              {k === "Son gün" && (
                <p className={cn("text-[13px] font-medium", daysLeft <= 7 ? "text-hata-yazi" : "text-gri-600")}>
                  {daysLeft > 0 ? `${daysLeft} gün kaldı` : daysLeft === 0 ? "Bugün son gün" : "Süre geçti"}
                </p>
              )}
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
    [
      "WhatsApp",
      (company.whatsappPhones?.length ? company.whatsappPhones : company.whatsappPhone ? [{ phone: company.whatsappPhone, label: null }] : [])
        .map((p) => `${formatPhone(p.phone)}${p.label ? ` (${p.label})` : ""}`)
        .join(", ") || "Numara yok",
    ],
  ];
  return (
    <Card>
      <CardHeader
        icon={Building2}
        title="Mükellef bilgisi"
        actions={
          <>
            <WhatsappPhonesEditor company={company} />
            <Link href="/mukellefler" className="inline-flex items-center gap-1 text-sm font-semibold text-lacivert-700 hover:underline">
              Tüm mükellefler <ArrowRight className="size-4" aria-hidden />
            </Link>
          </>
        }
      />
      <dl className="divide-y divide-gri-100">
        {facts.map(([k, v]) => (
          <div key={k} className="grid grid-cols-[110px_1fr] gap-3 px-5 py-3 text-[15px]">
            <dt className="text-gri-600">{k}</dt>
            <dd className="font-medium text-lacivert-950">{v}</dd>
          </div>
        ))}
      </dl>
      <SetupSuggestionsPanel companyId={company.id} />
    </Card>
  );
}
