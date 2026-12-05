"use client";

import {
  Ban,
  Banknote,
  CircleCheck,
  CircleHelp,
  Eye,
  FileQuestion,
  FileX,
  Landmark,
  Link2,
  Loader2,
  OctagonX,
  ShieldCheck,
  TriangleAlert,
  UserRound,
  UserX,
  X,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useId, useRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { cn } from "@/lib/format";
import { RECEIPT_STATUS, RECON_STATUS, TONE_CLASSES, type Tone } from "@/lib/labels";
import type { ReceiptStatus, ReconciliationStatus } from "@/lib/types";

// ---------------------------------------------------------------------------

type ButtonVariant = "primary" | "secondary" | "success" | "danger" | "warning" | "ghost";

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  // Paletten: ana = lacivert-950, durum butonları *-dolgu; odak halkası globals.css'te (:focus-visible).
  primary: "bg-lacivert-950 text-white hover:bg-lacivert-800",
  secondary: "bg-white text-lacivert-950 ring-1 ring-inset ring-gri-500 hover:bg-gri-50",
  success: "bg-basari-dolgu text-white hover:bg-basari-yazi",
  danger: "bg-white text-hata-yazi ring-1 ring-inset ring-hata-cizgi hover:bg-hata-zemin",
  warning: "bg-uyari-dolgu text-white hover:bg-uyari-yazi",
  ghost: "text-gri-700 hover:bg-gri-100",
};

const BUTTON_SIZES = {
  sm: "h-9 px-3 text-sm gap-1.5",
  md: "h-11 px-4 text-[15px] gap-2",
  lg: "h-12 px-5 text-base gap-2",
};

export function Button({
  variant = "primary",
  size = "md",
  loading = false,
  icon: Icon,
  className,
  children,
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: keyof typeof BUTTON_SIZES;
  loading?: boolean;
  icon?: LucideIcon;
}) {
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(
        "inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-lg font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        BUTTON_VARIANTS[variant],
        BUTTON_SIZES[size],
        className,
      )}
    >
      {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : Icon ? <Icon className="size-4" aria-hidden /> : null}
      {children}
    </button>
  );
}

// ---------------------------------------------------------------------------

export function Badge({
  tone = "neutral",
  icon: Icon,
  children,
  className,
  title,
}: {
  tone?: Tone;
  icon?: LucideIcon;
  children: ReactNode;
  className?: string;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 text-[13px] font-semibold ring-1 ring-inset",
        TONE_CLASSES[tone],
        className,
      )}
    >
      {Icon && <Icon className="size-3.5" aria-hidden />}
      {children}
    </span>
  );
}

const RECEIPT_ICONS: Record<ReceiptStatus, LucideIcon> = {
  pre_approved: ShieldCheck,
  needs_review: Eye,
  invalid: OctagonX,
  approved: CircleCheck,
  rejected: Ban,
};

export function ReceiptStatusBadge({ status, className }: { status: ReceiptStatus; className?: string }) {
  const meta = RECEIPT_STATUS[status] ?? { label: status, tone: "neutral" as Tone, hint: "" };
  return (
    <Badge tone={meta.tone} icon={RECEIPT_ICONS[status] ?? CircleHelp} title={meta.hint} className={className}>
      {meta.label}
    </Badge>
  );
}

export const RECON_ICONS: Record<ReconciliationStatus, LucideIcon> = {
  matched: Link2,
  possible_match: CircleHelp,
  missing_receipt: FileX,
  personal_card_331: UserRound,
  cash_100: Banknote,
  resolved_kkeg: UserX,
  resolved_lost: FileQuestion,
  no_receipt_needed: Landmark,
};

export function ReconStatusBadge({ status }: { status: ReconciliationStatus }) {
  const meta = RECON_STATUS[status] ?? { label: status, tone: "neutral" as Tone };
  return (
    <Badge tone={meta.tone} icon={RECON_ICONS[status] ?? CircleHelp}>
      {meta.label}
    </Badge>
  );
}

// ---------------------------------------------------------------------------

export function Card({ className, children, tour }: { className?: string; children: ReactNode; tour?: string }) {
  return <section data-tour={tour} className={cn("rounded-xl border border-cizgi bg-white shadow-kart", className)}>{children}</section>;
}

export function CardHeader({
  title,
  description,
  icon: Icon,
  actions,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  icon?: LucideIcon;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-center justify-between gap-3 border-b border-gri-100 px-5 py-4", className)}>
      <div className="flex min-w-0 items-center gap-3">
        {Icon && <IconTile icon={Icon} />}
        <div className="min-w-0">
          <h2 className="text-[17px] font-semibold leading-snug text-lacivert-950">{title}</h2>
          {description && <p className="mt-0.5 text-sm text-gri-600">{description}</p>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Bölüm başlığındaki ikon kutusu: başlıklar tek bakışta ayrışsın. */
export function IconTile({ icon: Icon, className }: { icon: LucideIcon; className?: string }) {
  return (
    <span className={cn("grid size-9 shrink-0 place-items-center rounded-lg bg-lacivert-50 text-lacivert-700 ring-1 ring-inset ring-lacivert-100", className)}>
      <Icon className="size-[18px]" aria-hidden />
    </span>
  );
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-[28px] font-bold leading-tight tracking-tight text-lacivert-950">{title}</h1>
        {description && <p className="mt-1.5 max-w-3xl text-[15px] text-gri-600">{description}</p>}
      </div>
      {actions && (
        <div data-tour="sayfa-islemleri" className="flex flex-wrap items-center gap-2">
          {actions}
        </div>
      )}
    </div>
  );
}

export function Spinner({ label = "Yükleniyor…" }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-12 text-slate-500" role="status">
      <Loader2 className="size-5 animate-spin" aria-hidden />
      <span>{label}</span>
    </div>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: LucideIcon;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      <span className="grid size-14 place-items-center rounded-full bg-gri-100 text-gri-500 ring-1 ring-inset ring-gri-200">
        <Icon className="size-7" aria-hidden />
      </span>
      <h3 className="mt-4 text-lg font-bold text-slate-900">{title}</h3>
      {description && <p className="mt-1 max-w-md text-[15px] text-slate-600">{description}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

/**
 * Ortadaki açılır pencere. Esc ve arka plana tıklama kapatır (dismissable=false iken kapatmaz,
 * ör. işlem sürerken). Açılınca odak pencereye gelir, kapanınca önceki öğeye döner.
 */
export function Modal({
  open,
  onClose,
  title,
  description,
  icon,
  dismissable = true,
  size = "md",
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  icon?: LucideIcon;
  dismissable?: boolean;
  /** "lg": tablo içeren pencereler için geniş. */
  size?: "md" | "lg";
  children: ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  // Sayfalar onClose'u çoğu zaman satır içi fonksiyon olarak verir; efekt ona bağlı olsaydı her tuş vuruşunda
  // yeniden çalışır ve odağı pencerenin içindeki yazı alanından çekerdi. Son hali ref'te tutulur.
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    panelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && dismissable) onCloseRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      previous?.focus?.();
    };
  }, [open, dismissable]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <button
        type="button"
        tabIndex={-1}
        className="absolute inset-0 bg-lacivert-950/50"
        onClick={() => dismissable && onClose()}
        aria-label="Pencereyi kapat"
      />
      <div
        ref={panelRef}
        tabIndex={-1}
        className={`animate-toast-in relative max-h-[92vh] w-full ${size === "lg" ? "max-w-4xl" : "max-w-xl"} overflow-y-auto rounded-t-2xl border border-cizgi bg-white shadow-kart-ust odak-kapsayici sm:rounded-2xl`}
      >
        <div className="flex items-start justify-between gap-3 border-b border-gri-100 px-5 py-4">
          <div className="flex min-w-0 items-center gap-3">
            {icon && <IconTile icon={icon} />}
            <div className="min-w-0">
              <h2 id={titleId} className="text-[17px] font-semibold text-lacivert-950">
                {title}
              </h2>
              {description && <p className="mt-0.5 text-sm text-gri-600">{description}</p>}
            </div>
          </div>
          {dismissable && (
            <button type="button" onClick={onClose} className="rounded-lg p-2 text-gri-600 hover:bg-gri-100 hover:text-lacivert-950" aria-label="Kapat">
              <X className="size-5" aria-hidden />
            </button>
          )}
        </div>
        {children}
      </div>
    </div>
  );
}

/** Sakin (sarı) bilgi kutusu — ör. backend ucu henüz hazır değilken. */
export function NoticeBanner({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="mb-4 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-[15px] text-amber-900" role="status">
      <TriangleAlert className="mt-0.5 size-5 shrink-0" aria-hidden />
      <div>
        <p className="font-semibold">{title}</p>
        {children && <div className="mt-0.5 text-sm text-amber-800">{children}</div>}
      </div>
    </div>
  );
}

export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-[15px] text-red-800" role="alert">
      <span className="flex items-center gap-2">
        <OctagonX className="size-5 shrink-0" aria-hidden />
        {message}
      </span>
      {onRetry && (
        <Button size="sm" variant="danger" onClick={onRetry}>
          Tekrar dene
        </Button>
      )}
    </div>
  );
}
