"use client";

import {
  ArrowLeftRight,
  Building2,
  Car,
  FileDown,
  LayoutDashboard,
  MessageCircle,
  ReceiptText,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { API_URL, USE_MOCK, api, errorText } from "@/lib/api";
import { PRODUCT_NAME, PRODUCT_TAGLINE } from "@/lib/config";
import { cn } from "@/lib/format";
import { LEDGER_LABEL } from "@/lib/labels";
import { useApp } from "./app-provider";
import { Badge, Button, ErrorBanner, Spinner } from "./ui";

interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  badge?: (c: NonNullable<ReturnType<typeof useApp>["company"]>) => number;
}

const NAV: NavItem[] = [
  { href: "/", label: "Genel Bakış", icon: LayoutDashboard },
  {
    href: "/fisler",
    label: "Fiş & Fatura Havuzu",
    icon: ReceiptText,
    badge: (c) => c.counts.preApproved + c.counts.needsReview + c.counts.invalid,
  },
  { href: "/mutabakat", label: "Ekstre Mutabakatı", icon: ArrowLeftRight, badge: (c) => c.counts.missingStatements },
  { href: "/whatsapp", label: "WhatsApp Simülatör", icon: MessageCircle },
  { href: "/aktarim", label: "Muhasebe Aktarım", icon: FileDown },
];

function isActive(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname.startsWith(href);
}

export function AppShell({ children }: { children: ReactNode }) {
  const { companiesError, companiesLoading, companies, refresh } = useApp();
  return (
    <div className="flex min-h-screen">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar />
        <main className="mx-auto w-full max-w-[1500px] flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {companiesError && <ErrorBanner message={`Mükellefler yüklenemedi: ${companiesError}`} onRetry={refresh} />}
          {companiesLoading && companies.length === 0 ? <Spinner label="Mükellefler yükleniyor…" /> : children}
        </main>
      </div>
    </div>
  );
}

function Sidebar() {
  const pathname = usePathname();
  const { company, health, healthError } = useApp();
  return (
    <aside className="sticky top-0 hidden h-screen w-[272px] shrink-0 flex-col bg-brand-950 text-white lg:flex">
      <div className="flex items-center gap-3 px-5 pb-5 pt-6">
        <span className="grid size-10 place-items-center rounded-xl bg-white text-brand-900">
          <ShieldCheck className="size-6" aria-hidden />
        </span>
        <div>
          <p className="text-lg font-bold leading-tight">{PRODUCT_NAME}</p>
          <p className="text-[13px] text-brand-200">{PRODUCT_TAGLINE}</p>
        </div>
      </div>

      <nav className="flex-1 space-y-1 px-3" aria-label="Ana menü">
        {NAV.map((item) => {
          const active = isActive(pathname, item.href);
          const count = company && item.badge ? item.badge(company) : 0;
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex items-center gap-3 rounded-lg px-3 py-3 text-[15px] font-medium transition-colors",
                active ? "bg-white text-brand-950" : "text-brand-100 hover:bg-white/10 hover:text-white",
              )}
            >
              <item.icon className="size-5 shrink-0" aria-hidden />
              <span className="flex-1">{item.label}</span>
              {count > 0 && (
                <span
                  className={cn(
                    "min-w-6 rounded-full px-2 py-0.5 text-center text-xs font-bold tabular",
                    active ? "bg-brand-900 text-white" : "bg-white/15 text-white",
                  )}
                >
                  {count}
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      <div className="space-y-3 border-t border-white/10 px-5 py-5 text-[13px]">
        <div className="flex items-center gap-2">
          <Sparkles className="size-4 text-brand-200" aria-hidden />
          <span className="text-brand-100">
            Model: <strong className="text-white">{health?.model ?? "muse-glimmer"}</strong>
            {health?.coreAdapter && <span className="text-brand-300"> · core: {health.coreAdapter}</span>}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={cn("size-2.5 rounded-full", healthError ? "bg-red-400" : health ? "bg-emerald-400" : "bg-slate-400")}
            aria-hidden
          />
          <span className="text-brand-100">
            {USE_MOCK ? "Mock modu (tarayıcı içi)" : healthError ? `API erişilemiyor` : `Canlı API · ${API_URL.replace(/^https?:\/\//, "")}`}
          </span>
        </div>
        <p className="leading-snug text-brand-300">
          KVKK: TCKN/IBAN, AI&apos;a gitmeden maskelenir. Muse Glimmer yerel sunucuda sıfır veri çıkışıyla çalışabilir.
        </p>
      </div>
    </aside>
  );
}

function Topbar() {
  const pathname = usePathname();
  const { companies, company, setCompanyId, refresh, toast } = useApp();
  const [resetting, setResetting] = useState(false);

  async function handleReset() {
    setResetting(true);
    try {
      const res = await api.resetDemo();
      toast({ tone: "success", title: res.message ?? "Demo sıfırlandı.", description: "3 hazır mükellef ve örnek kayıtlar yüklendi." });
      refresh();
    } catch (e) {
      toast({ tone: "error", title: "Demo sıfırlanamadı", description: errorText(e) });
    } finally {
      setResetting(false);
    }
  }

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
      <div className="mx-auto flex max-w-[1500px] flex-wrap items-center gap-3 px-4 py-3 sm:px-6 lg:px-8">
        <label className="flex min-w-0 flex-1 items-center gap-3">
          <span className="hidden size-10 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-800 sm:grid">
            <Building2 className="size-5" aria-hidden />
          </span>
          <span className="sr-only">Mükellef seçimi</span>
          <select
            value={company?.id ?? ""}
            onChange={(e) => setCompanyId(e.target.value)}
            className="h-11 min-w-0 max-w-full flex-1 rounded-lg border border-slate-300 bg-white px-3 text-base font-semibold text-slate-900 shadow-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-200 sm:max-w-md"
          >
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>

        {company && (
          <div className="hidden items-center gap-2 xl:flex">
            <Badge tone={company.ledgerType === "bilanco" ? "brand" : "violet"}>{LEDGER_LABEL[company.ledgerType]}</Badge>
            <Badge tone="neutral">VKN {company.vkn}</Badge>
            <Badge tone="neutral">
              NACE {company.naceCode} · {company.naceDescription}
            </Badge>
            {company.vehicles.map((v) => (
              <Badge key={v.plate} tone={v.vehicleType === "binek" ? "serious" : "good"} icon={Car}>
                {v.plate} · {v.vehicleType === "binek" ? "Binek" : "Ticari"}
              </Badge>
            ))}
          </div>
        )}

        <div className="ml-auto flex items-center gap-2">
          {USE_MOCK && (
            <Badge tone="warning" title="NEXT_PUBLIC_USE_MOCK=true">
              Mock Veri
            </Badge>
          )}
          <Button variant="secondary" size="sm" icon={RotateCcw} loading={resetting} onClick={handleReset}>
            Demo Sıfırla
          </Button>
        </div>
      </div>

      {/* Mobil / dar ekran menüsü */}
      <nav className="flex gap-1 overflow-x-auto border-t border-slate-100 px-3 py-2 lg:hidden" aria-label="Ana menü">
        {NAV.map((item) => {
          const active = isActive(pathname, item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold",
                active ? "bg-brand-900 text-white" : "text-slate-700 hover:bg-slate-100",
              )}
            >
              <item.icon className="size-4" aria-hidden />
              {item.label}
            </Link>
          );
        })}
      </nav>
    </header>
  );
}
