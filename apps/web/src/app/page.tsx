"use client";

import {
  ArrowLeftRight,
  ArrowRight,
  BookOpenCheck,
  CalendarClock,
  Car,
  CreditCard,
  Eye,
  FileDown,
  FileX,
  Gavel,
  Users,
  OctagonX,
  ReceiptText,
  ShieldCheck,
  Upload,
  Wine,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useApp } from "@/components/app-provider";
import { Badge, Card, CardHeader, EmptyState, ErrorBanner, PageHeader, ReceiptStatusBadge, Spinner } from "@/components/ui";
import { api } from "@/lib/api";
import { cn, formatDate, formatTL } from "@/lib/format";
import { LEDGER_LABEL, TONE_CLASSES, TONE_ICON_CLASSES, type Tone } from "@/lib/labels";
import type { Company } from "@/lib/types";
import { useApiData } from "@/lib/use-api-data";

export default function DashboardPage() {
  const { company, companies, setCompanyId, version } = useApp();
  const receipts = useApiData(company?.id ?? null, () => api.getReceipts(company!.id, "all"), { version });

  if (!company) {
    return <EmptyState icon={ReceiptText} title="Mükellef bulunamadı" description="Backend'den mükellef listesi gelmedi." />;
  }

  const recent = (receipts.data ?? []).slice(0, 6);

  return (
    <>
      <PageHeader
        title="Genel Bakış"
        description={
          <>
            Aralık 2026 KDV dönemi · <strong className="text-slate-900">{company.name}</strong> · {LEDGER_LABEL[company.ledgerType]}
          </>
        }
        actions={
          <>
            <QuickLink href="/fisler" icon={Upload}>
              Fiş Yükle
            </QuickLink>
            <QuickLink href="/mutabakat" icon={ArrowLeftRight}>
              Ekstre Mutabakatı
            </QuickLink>
            <QuickLink href="/aktarim" icon={FileDown}>
              Aktarım
            </QuickLink>
          </>
        }
      />

      <div className="grid gap-5 xl:grid-cols-[minmax(340px,1fr)_2fr]">
        <KdvClosingCard company={company} />
        <div className="grid gap-4 sm:grid-cols-2">
          <KpiCard
            href="/fisler?status=pre_approved"
            label="Ön Onaylı"
            value={company.counts.preApproved}
            hint="VUK Mük. Md. 227 · müşavir onayı bekliyor"
            icon={ShieldCheck}
            tone="brand"
          />
          <KpiCard
            href="/fisler?status=needs_review"
            label="İnceleme Bekliyor"
            value={company.counts.needsReview}
            hint="Kayıtsız plaka, NACE uyumsuzluğu, KKEG şüphesi"
            icon={Eye}
            tone="warning"
          />
          <KpiCard
            href="/fisler?status=invalid"
            label="Hatalı"
            value={company.counts.invalid}
            hint="12.000 TL üstü ÖKC, mükerrer, bulanık · WhatsApp uyarısı gitti"
            icon={OctagonX}
            tone="critical"
          />
          <KpiCard
            href="/mutabakat"
            label="Eksik Ekstre"
            value={company.counts.missingStatements}
            hint="Ekstrede harcama var, fiş/fatura yok"
            icon={FileX}
            tone="serious"
          />
        </div>
      </div>

      <div className="mt-5 grid gap-5 xl:grid-cols-[2fr_3fr]">
        <RulesCard company={company} />
        <Card>
          <CardHeader
            icon={ReceiptText}
            title="Son Belgeler"
            description="WhatsApp ve web üzerinden gelen son fiş/faturalar"
            actions={
              <Link href="/fisler" className="inline-flex items-center gap-1 text-sm font-semibold text-brand-700 hover:text-brand-900">
                Tümünü gör <ArrowRight className="size-4" aria-hidden />
              </Link>
            }
          />
          {receipts.error && <div className="px-5 pt-4"><ErrorBanner message={receipts.error} onRetry={receipts.reload} /></div>}
          {receipts.loading ? (
            <Spinner />
          ) : recent.length === 0 ? (
            <EmptyState icon={ReceiptText} title="Henüz belge yok" description="Fiş & Fatura Havuzu'ndan ilk fişi yükleyin." />
          ) : (
            <ul className="divide-y divide-slate-100">
              {recent.map((r) => (
                <li key={r.id}>
                  <Link
                    href={`/fisler?id=${encodeURIComponent(r.id)}`}
                    className="flex items-center gap-4 px-5 py-3.5 transition-colors hover:bg-slate-50"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold text-slate-900">{r.merchantName}</p>
                      <p className="text-sm text-slate-500">
                        {formatDate(r.receiptDate)} · {r.receiptNo || "—"}
                        {r.flags[0] && <span className="text-slate-600"> · {r.flags[0].code}</span>}
                      </p>
                    </div>
                    <span className="hidden text-right font-semibold tabular sm:block">{formatTL(r.grandTotal)}</span>
                    <ReceiptStatusBadge status={r.status} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <PortfolioCard companies={companies} activeId={company.id} onSelect={setCompanyId} />
    </>
  );
}

function QuickLink({ href, icon: Icon, children }: { href: string; icon: LucideIcon; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className="inline-flex h-11 items-center gap-2 rounded-lg bg-white px-4 text-[15px] font-semibold text-slate-800 ring-1 ring-inset ring-slate-300 hover:bg-slate-50"
    >
      <Icon className="size-4" aria-hidden />
      {children}
    </Link>
  );
}

function KdvClosingCard({ company }: { company: Company }) {
  const pct = Math.max(0, Math.min(100, company.kdvClosingPercent));
  const done = company.counts.approved;
  const open = company.counts.preApproved + company.counts.needsReview + company.counts.invalid + company.counts.missingStatements;
  return (
    <Card className="flex flex-col p-6">
      <p className="flex items-center gap-2 text-[15px] font-semibold text-slate-600">
        <CalendarClock className="size-5 text-brand-700" aria-hidden /> Aylık KDV Kapanış Oranı
      </p>
      <p className="mt-3 text-[64px] font-bold leading-none tracking-tight text-brand-950 tabular">%{pct}</p>
      <div
        className="mt-5 h-4 w-full rounded-full bg-brand-100"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        aria-label="KDV kapanış oranı"
      >
        <div className="h-4 rounded-full bg-brand-700 transition-[width] duration-500" style={{ width: `${pct}%` }} />
      </div>
      <div className="mt-4 flex flex-wrap gap-x-6 gap-y-1 text-[15px] text-slate-600">
        <span>
          <strong className="text-slate-900 tabular">{done}</strong> belge onaylandı
        </span>
        <span>
          <strong className="text-slate-900 tabular">{open}</strong> açık kalem
        </span>
      </div>
      <p className="mt-auto pt-4 text-sm text-slate-500">Aralık 2026 KDV beyannamesi son gün: 28.01.2027</p>
    </Card>
  );
}

function KpiCard({
  href,
  label,
  value,
  hint,
  icon: Icon,
  tone,
}: {
  href: string;
  label: string;
  value: number;
  hint: string;
  icon: LucideIcon;
  tone: Tone;
}) {
  return (
    <Link
      href={href}
      className="group flex flex-col rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-brand-300 hover:shadow-md"
    >
      <div className="flex items-center justify-between">
        <span className={cn("inline-flex items-center gap-2 rounded-md px-2.5 py-1 text-[15px] font-semibold ring-1 ring-inset", TONE_CLASSES[tone])}>
          <Icon className={cn("size-4", TONE_ICON_CLASSES[tone])} aria-hidden />
          {label}
        </span>
        <ArrowRight className="size-5 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-brand-600" aria-hidden />
      </div>
      <p className="mt-3 text-5xl font-bold tracking-tight text-slate-900 tabular">{value}</p>
      <p className="mt-2 text-sm text-slate-600">{hint}</p>
    </Link>
  );
}

function RulesCard({ company }: { company: Company }) {
  const rules: Array<{ icon: LucideIcon; tone: Tone; title: string; text: string }> = [];

  if (company.vehicles.length === 0) {
    rules.push({
      icon: Car,
      tone: "neutral",
      title: "Kayıtlı araç yok",
      text: "Fişte plaka okunursa araç gideri İnceleme Bekliyor'a düşer.",
    });
  }
  for (const v of company.vehicles) {
    rules.push(
      v.vehicleType === "binek"
        ? {
            icon: Car,
            tone: "serious",
            title: `${v.plate} · Binek araç`,
            text: "Yakıt/bakım matrah + KDV: %70 gider (770 / 191), %30 KKEG (689) — KDVK Md. 30/d.",
          }
        : {
            icon: Car,
            tone: "good",
            title: `${v.plate} · Ticari araç`,
            text: "Yakıt/bakım giderinde %100 gider + %100 KDV indirimi.",
          },
    );
  }
  rules.push(
    company.ledgerType === "bilanco"
      ? {
          icon: BookOpenCheck,
          tone: "brand",
          title: "Bilanço esası · TDHP",
          text: "770 / 191 / 689 borç ↔ 100 / 102 / 309 / 331 alacak; Borç = Alacak kuruşu kuruşuna.",
        }
      : {
          icon: BookOpenCheck,
          tone: "violet",
          title: "İşletme defteri · Defter-Beyan",
          text: "TDHP yevmiyesi yerine Defter-Beyan gider özeti üretilir.",
        },
    {
      icon: CreditCard,
      tone: "neutral",
      title: `Ticari kart ****${company.companyCardLast4.join(", ****")}`,
      text: "Şirket kartı → 309; diğer kartlar → 331 Ortaklara Borçlar; nakit → 100 Kasa; havale → 102.",
    },
    {
      icon: OctagonX,
      tone: "critical",
      title: "12.000,00 ₺ ÖKC sınırı",
      text: "Üzerindeki ÖKC fişi Hatalı + otomatik WhatsApp uyarısı (588 Sıra No.lu VUK Tebliği).",
    },
    {
      icon: Wine,
      tone: "critical",
      title: "Satır bazlı alkol / KKEG",
      text: "Alkol satırının matrah + KDV'si 689 KKEG'ye; yemek satırı normal gider.",
    },
    {
      icon: Gavel,
      tone: "brand",
      title: `NACE ${company.naceCode} · VUK Mük. Md. 227`,
      text: `${company.naceDescription} dışı harcama İnceleme'ye düşer. AI kesin kayıt atmaz; son onay müşavirde.`,
    },
  );

  return (
    <Card>
      <CardHeader icon={Gavel} title="Bu mükellefe uygulanan kurallar" description="Şirket değiştirince kural seti dinamik değişir" />
      <ul className="divide-y divide-slate-100">
        {rules.map((r) => (
          <li key={r.title} className="flex gap-3 px-5 py-3">
            <span className={cn("mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg ring-1 ring-inset", TONE_CLASSES[r.tone])}>
              <r.icon className={cn("size-4", TONE_ICON_CLASSES[r.tone])} aria-hidden />
            </span>
            <div className="min-w-0">
              <p className="font-semibold text-slate-900">{r.title}</p>
              <p className="text-sm text-slate-600">{r.text}</p>
            </div>
          </li>
        ))}
      </ul>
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
    <Card className="mt-5">
      <CardHeader icon={Users} title="Mükellef Portföyü" description="Tüm mükelleflerin KDV kapanış durumu · satıra tıklayıp geçiş yapın" />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[820px] text-[15px]">
          <thead className="bg-slate-50 text-left text-[13px] font-semibold uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-5 py-2.5">Mükellef</th>
              <th className="px-3 py-2.5">Defter</th>
              <th className="px-3 py-2.5">KDV kapanış</th>
              <th className="px-3 py-2.5 text-right">Ön Onaylı</th>
              <th className="px-3 py-2.5 text-right">İnceleme</th>
              <th className="px-3 py-2.5 text-right">Hatalı</th>
              <th className="px-3 py-2.5 text-right">Onaylandı</th>
              <th className="px-5 py-2.5 text-right">Eksik Ekstre</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {companies.map((c) => (
              <tr
                key={c.id}
                onClick={() => onSelect(c.id)}
                className={cn("cursor-pointer transition-colors hover:bg-slate-50", c.id === activeId && "bg-brand-50/70")}
              >
                <td className="px-5 py-3">
                  <button type="button" className="text-left font-semibold text-slate-900 hover:underline" onClick={() => onSelect(c.id)}>
                    {c.name}
                  </button>
                  <p className="text-sm text-slate-500">
                    VKN {c.vkn} · NACE {c.naceCode}
                  </p>
                </td>
                <td className="px-3 py-3">
                  <Badge tone={c.ledgerType === "bilanco" ? "brand" : "violet"}>{LEDGER_LABEL[c.ledgerType]}</Badge>
                </td>
                <td className="px-3 py-3">
                  <div className="flex items-center gap-2">
                    <div className="h-2 w-28 rounded-full bg-brand-100">
                      <div className="h-2 rounded-full bg-brand-700" style={{ width: `${Math.min(100, c.kdvClosingPercent)}%` }} />
                    </div>
                    <span className="font-semibold tabular">%{c.kdvClosingPercent}</span>
                  </div>
                </td>
                <td className="px-3 py-3 text-right tabular">{c.counts.preApproved}</td>
                <td className="px-3 py-3 text-right tabular">{c.counts.needsReview}</td>
                <td className="px-3 py-3 text-right tabular">{c.counts.invalid}</td>
                <td className="px-3 py-3 text-right tabular">{c.counts.approved}</td>
                <td className="px-5 py-3 text-right tabular">{c.counts.missingStatements}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
