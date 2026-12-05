"use client";

import { CircleCheck, Info, OctagonX, TriangleAlert, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { createContext, use, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { browser } from "react-dom";
import { api } from "@/lib/api";
import { cn } from "@/lib/format";
import { SESSION_EXPIRED_EVENT } from "@/lib/session";
import type { Company, HealthResponse, OfficeInfo, OfficeUser } from "@/lib/types";
import { useApiData } from "@/lib/use-api-data";

type ToastTone = "success" | "error" | "info" | "warning";
interface Toast {
  id: number;
  tone: ToastTone;
  title: string;
  description?: string;
  /** Ekranda kalma süresi (ms); varsayılan 5 sn. */
  duration?: number;
  /** Bildirimdeki düğme (ör. "Fişlere git"). Basınca bildirim kapanır. */
  action?: { label: string; onClick: () => void };
}

interface AppContextValue {
  companies: Company[];
  companiesLoading: boolean;
  companiesError: string | null;
  company: Company | null;
  companyId: string | null;
  setCompanyId: (id: string) => void;
  /** Bir işlem sonrası artırılır; tüm sayfa verileri yeniden yüklenir. */
  version: number;
  refresh: () => void;
  health: HealthResponse | undefined;
  healthError: string | null;
  toast: (toast: Omit<Toast, "id">) => void;
  /** Oturumdaki kullanıcı (deneme modunda token yoksa büro sahibi örnek profili). */
  me: OfficeUser | null;
  office: OfficeInfo | null;
  /** Oturum tokenıyla mı çalışılıyor (false: deneme modunda varsayılan profil). */
  signedIn: boolean;
  /** Kesin onay / ret yetkisi: büro sahibi ve mali müşavir (eleman değil). */
  canDecide: boolean;
}

const AppContext = createContext<AppContextValue | null>(null);
const COMPANY_KEY = "komcular.selectedCompany";

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp, AppProvider içinde kullanılmalı");
  return ctx;
}

export function AppProvider({ children }: { children: ReactNode }) {
  // Mock veri ve seçili şirket localStorage'da: yalnızca tarayıcıda render et.
  use(browser("Mock durum ve seçili mükellef localStorage'dan okunur."));

  const [version, setVersion] = useState(0);
  const [storedCompanyId, setStoredCompanyId] = useState<string | null>(() => localStorage.getItem(COMPANY_KEY));
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastSeq = useRef(0);

  const companiesQuery = useApiData("companies", api.getCompanies, { version });
  const healthQuery = useApiData("health", api.health, { version });
  const meQuery = useApiData("me", api.me, { version });
  const router = useRouter();

  const companies = useMemo(() => companiesQuery.data ?? [], [companiesQuery.data]);
  const company = companies.find((c) => c.id === storedCompanyId) ?? companies[0] ?? null;

  const setCompanyId = useCallback((id: string) => {
    localStorage.setItem(COMPANY_KEY, id);
    setStoredCompanyId(id);
  }, []);

  const refresh = useCallback(() => setVersion((v) => v + 1), []);

  // Oturum düştü (401): veriler varsayılan profille ya da giriş ekranında yeniden yüklenir.
  useEffect(() => {
    const onExpired = () => setVersion((v) => v + 1);
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
  }, []);
  const me = meQuery.data?.user ?? null;
  const mustSignIn = !!meQuery.data && !meQuery.data.user;
  useEffect(() => {
    if (mustSignIn) router.replace("/giris");
  }, [mustSignIn, router]);

  const toast = useCallback((t: Omit<Toast, "id">) => {
    const id = ++toastSeq.current;
    setToasts((list) => [...list.slice(-3), { ...t, id }]);
    window.setTimeout(() => setToasts((list) => list.filter((x) => x.id !== id)), t.duration ?? 5000);
  }, []);

  const value: AppContextValue = {
    companies,
    companiesLoading: companiesQuery.loading,
    companiesError: companiesQuery.error,
    company,
    companyId: company?.id ?? null,
    setCompanyId,
    version,
    refresh,
    health: healthQuery.data,
    healthError: healthQuery.error,
    toast,
    me,
    office: meQuery.data?.office ?? null,
    signedIn: meQuery.data?.signedIn ?? false,
    canDecide: !me || me.role !== "staff",
  };

  return (
    <AppContext value={value}>
      {children}
      <ToastViewport toasts={toasts} onDismiss={(id) => setToasts((l) => l.filter((t) => t.id !== id))} />
    </AppContext>
  );
}

const TOAST_STYLE: Record<ToastTone, { icon: typeof Info; className: string }> = {
  success: { icon: CircleCheck, className: "border-emerald-200 [&_svg.lead]:text-emerald-700" },
  error: { icon: OctagonX, className: "border-red-200 [&_svg.lead]:text-red-700" },
  warning: { icon: TriangleAlert, className: "border-amber-300 [&_svg.lead]:text-amber-600" },
  info: { icon: Info, className: "border-blue-200 [&_svg.lead]:text-blue-700" },
};

function ToastViewport({ toasts, onDismiss }: { toasts: Toast[]; onDismiss: (id: number) => void }) {
  return (
    // Fiş panelinin karar çubuğunu örtmesin diye çubuğun üstünde durur (telefonda çubuk iki satır).
    <div className="pointer-events-none fixed bottom-40 right-5 z-[70] sm:bottom-24 flex w-[min(420px,calc(100vw-2.5rem))] flex-col gap-2" aria-live="polite">
      {toasts.map((t) => {
        const style = TOAST_STYLE[t.tone];
        const Icon = style.icon;
        return (
          <div
            key={t.id}
            className={cn("animate-toast-in pointer-events-auto flex items-start gap-3 rounded-xl border bg-white p-4 shadow-lg", style.className)}
          >
            <Icon className="lead mt-0.5 size-5 shrink-0" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-slate-900">{t.title}</p>
              {t.description && <p className="mt-0.5 text-sm text-slate-600">{t.description}</p>}
              {t.action && (
                <button
                  type="button"
                  onClick={() => {
                    t.action?.onClick();
                    onDismiss(t.id);
                  }}
                  className="mt-2 text-sm font-semibold text-lacivert-700 hover:underline"
                >
                  {t.action.label} →
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => onDismiss(t.id)}
              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              aria-label="Bildirimi kapat"
            >
              <X className="size-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
