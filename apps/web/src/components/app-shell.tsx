"use client";

import { ArrowLeftRight, BadgePercent, Building, FileDown, LayoutDashboard, MessageCircle, ReceiptText, RotateCcw, Search, Users, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { API_URL, USE_MOCK, api, errorText } from "@/lib/api";
import { PRODUCT_TAGLINE } from "@/lib/config";
import { cn } from "@/lib/format";
import { LEDGER_LABEL } from "@/lib/labels";
import { useApp } from "./app-provider";
import { CommandPalette } from "./command-palette";
import { LogoMark, Wordmark } from "./logo";
import { NewReceiptWatcher } from "./new-receipt-watcher";
import { Button, ErrorBanner, Spinner } from "./ui";
import { TourGuide, TourTarget, resetTourSeen } from "./tour";
import { UserMenu } from "./user-avatar";

interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  badge?: (c: NonNullable<ReturnType<typeof useApp>["company"]>) => number;
}

const NAV: NavItem[] = [
  { href: "/mukellefler", label: "Mükellefler", icon: Users },
  { href: "/panel", label: "Genel Bakış", icon: LayoutDashboard },
  {
    href: "/fisler",
    label: "Fişler ve Faturalar",
    icon: ReceiptText,
    badge: (c) => c.counts.preApproved + c.counts.needsReview + c.counts.invalid,
  },
  { href: "/mutabakat", label: "Ekstre Kontrolü", icon: ArrowLeftRight, badge: (c) => c.counts.missingStatements },
  { href: "/whatsapp", label: "WhatsApp", icon: MessageCircle },
  { href: "/aktarim", label: "Programa Aktar", icon: FileDown },
  { href: "/buro", label: "Büro ve Kullanıcılar", icon: Building },
  { href: "/paketler", label: "Paketler", icon: BadgePercent },
];

function isActive(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function AppShell({ children }: { children: ReactNode }) {
  const { companiesError, companiesLoading, companies, refresh } = useApp();
  const [paletteOpen, setPaletteOpen] = useState(false);

  // Ctrl+K / ⌘K: her sayfadan hızlı arama.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLocaleLowerCase("en") === "k") {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="flex min-h-screen bg-zemin">
      <a
        href="#icerik"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[80] focus:rounded-lg focus:bg-white focus:px-4 focus:py-2.5 focus:font-semibold focus:text-lacivert-950 focus:shadow-kart-ust"
      >
        İçeriğe atla
      </a>
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar onSearch={() => setPaletteOpen(true)} />
        <NewReceiptWatcher />
        <TourGuide />
        <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} links={NAV.map(({ href, label, icon }) => ({ href, label, icon }))} />
        <main id="icerik" tabIndex={-1} className="odak-kapsayici mx-auto w-full max-w-[1400px] flex-1 px-4 py-8 sm:px-6 lg:px-10">
          {companiesError && <ErrorBanner message={`Mükellefler yüklenemedi: ${companiesError}`} onRetry={refresh} />}
          {companiesLoading && companies.length === 0 ? <Spinner label="Mükellefler yükleniyor…" /> : children}
        </main>
      </div>
    </div>
  );
}

function Sidebar() {
  const pathname = usePathname();
  const { company } = useApp();
  return (
    <aside className="sticky top-0 hidden h-screen w-[248px] shrink-0 flex-col bg-lacivert-950 text-white lg:flex">
      <Link href="/" className="flex items-center gap-3 px-5 pb-8 pt-6" title="Giriş ekranına dön">
        <LogoMark size={36} />
        <div className="leading-tight">
          <Wordmark onDark className="text-lg" />
          <p className="text-[13px] text-gri-400">{PRODUCT_TAGLINE}</p>
        </div>
      </Link>

      <nav data-tour="menu" className="flex-1 space-y-1 px-3" aria-label="Ana menü">
        {NAV.map((item) => {
          const active = isActive(pathname, item.href);
          const count = company && item.badge ? item.badge(company) : 0;
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex items-center gap-3 rounded-lg px-3 py-2.5 text-[15px] font-medium transition-colors",
                active
                  ? "bg-white/[0.12] font-semibold text-white shadow-[inset_3px_0_0_0_#fff]"
                  : "text-gri-300 hover:bg-white/[0.06] hover:text-white",
              )}
            >
              <item.icon className="size-5 shrink-0" aria-hidden />
              <span className="flex-1">{item.label}</span>
              {count > 0 && (
                <span
                  className={cn(
                    "min-w-6 rounded-full px-2 py-0.5 text-center text-xs font-bold tabular",
                    active ? "bg-white text-lacivert-950" : "bg-white/15 text-white",
                  )}
                  aria-label={`${count} bekleyen iş`}
                >
                  {count}
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      <ConnectionStatus className="border-t border-white/10 px-5 py-4 text-gri-400" />
    </aside>
  );
}

/** Tek satır bağlantı durumu; teknik ayrıntı (model, adres) yalnızca üzerine gelince görünür. */
function ConnectionStatus({ className }: { className?: string }) {
  const { health, healthError } = useApp();
  const detail = [
    `Model: ${health?.model ?? "muse-glimmer"}`,
    health?.coreAdapter && `Okuma motoru: ${health.coreAdapter}`,
    !USE_MOCK && `Adres: ${API_URL}`,
  ]
    .filter(Boolean)
    .join(" · ");
  const [dot, text] = USE_MOCK
    ? ["bg-altin-300", "Örnek verilerle çalışıyor"]
    : healthError
      ? ["bg-hata-dolgu", "Sunucuya ulaşılamıyor"]
      : health
        ? ["bg-basari-dolgu", "Sunucuya bağlı"]
        : ["bg-gri-500", "Bağlanıyor…"];
  return (
    <p className={cn("flex items-center gap-2 text-[13px]", className)} title={detail}>
      <span className={cn("size-2 shrink-0 rounded-full", dot)} aria-hidden />
      {text}
    </p>
  );
}

function Topbar({ onSearch }: { onSearch: () => void }) {
  const pathname = usePathname();
  const { companies, company, setCompanyId, refresh, toast, me } = useApp();
  const [resetting, setResetting] = useState(false);
  // Örnekleri sıfırlamak tüm mükellefleri, belgeleri ve kullanıcıları siler: yalnız deneme (örnek profil) modunda ve
  // karar yetkisi olan profilde gösterilir. Kayıtlı büroda backend de reddeder (409).
  const canReset = USE_MOCK || !me || (me.isDemo && me.role !== "staff");

  async function handleReset() {
    if (
      !window.confirm(
        "Tüm mükellefler, belgeler, ekstreler ve mesajlar silinip 3 örnek mükellefe dönülecek. Bu işlem geri alınamaz. Devam edilsin mi?",
      )
    ) {
      return;
    }
    setResetting(true);
    try {
      const res = await api.resetDemo();
      resetTourSeen();
      toast({ tone: "success", title: res.message ?? "Örnek veriler sıfırlandı.", description: "3 örnek mükellef ve kayıtları yeniden yüklendi." });
      refresh();
    } catch (e) {
      toast({ tone: "error", title: "Sıfırlanamadı", description: errorText(e) });
    } finally {
      setResetting(false);
    }
  }

  return (
    <header className="sticky top-0 z-30 border-b border-cizgi bg-white/90 shadow-kart backdrop-blur">
      <div className="mx-auto flex max-w-[1400px] items-center gap-3 px-4 py-3 sm:px-6 lg:px-10">
        <Link href="/" className="lg:hidden" aria-label="Giriş ekranı">
          <LogoMark size={32} />
        </Link>
        <label data-tour="mukellef-secimi" className="flex min-w-0 flex-1 items-center gap-3">
          <span className="hidden text-sm font-medium text-gri-600 sm:inline">Mükellef</span>
          <select
            value={company?.id ?? ""}
            onChange={(e) => setCompanyId(e.target.value)}
            className="h-10 min-w-0 max-w-md flex-1 rounded-lg border border-gri-300 bg-white px-3 text-[15px] font-semibold text-lacivert-950 shadow-kart hover:border-gri-400"
            aria-label="Mükellef seçimi"
          >
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          {company && <span className="hidden text-sm text-gri-600 md:inline">{LEDGER_LABEL[company.ledgerType]}</span>}
        </label>

        <button
          type="button"
          data-tour="hizli-arama"
          onClick={onSearch}
          className="flex h-10 items-center gap-2 rounded-lg border border-gri-300 bg-white px-3 text-[15px] text-gri-600 shadow-kart hover:border-gri-400 hover:text-lacivert-950"
          aria-label="Hızlı arama (Ctrl K)"
        >
          <Search className="size-4" aria-hidden />
          <span className="hidden md:inline">Ara</span>
          <kbd className="hidden rounded border border-gri-200 bg-gri-50 px-1.5 text-xs font-medium text-gri-600 md:inline">Ctrl K</kbd>
        </button>

        {canReset && (
          <Button
            variant="ghost"
            size="sm"
            icon={RotateCcw}
            loading={resetting}
            onClick={handleReset}
            title="Örnek mükellefleri ve kayıtları ilk haline getirir"
            aria-label="Örnekleri sıfırla"
          >
            <span className="hidden sm:inline">Örnekleri sıfırla</span>
          </Button>
        )}
        <TourTarget id="kullanici-menusu">
          <UserMenu />
        </TourTarget>
      </div>

      {/* Mobil / dar ekran menüsü */}
      <nav data-tour="menu-mobil" className="flex gap-1 overflow-x-auto border-t border-gri-100 px-3 py-2 lg:hidden" aria-label="Ana menü">
        {NAV.map((item) => {
          const active = isActive(pathname, item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold",
                active ? "bg-lacivert-950 text-white" : "text-gri-700 hover:bg-gri-100",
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
