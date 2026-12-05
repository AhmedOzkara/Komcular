"use client";

import {
  Ban,
  BookOpenCheck,
  Bot,
  Car,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Info,
  MessageCircle,
  OctagonX,
  QrCode,
  RotateCcw,
  Scale,
  TriangleAlert,
  UserX,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { api, errorText } from "@/lib/api";
import { cn, formatDate, formatDateTime, formatTL, round2 } from "@/lib/format";
import { CATEGORY_LABEL, DOCUMENT_LABEL, PAYMENT_LABEL, SOURCE_LABEL, labelOf } from "@/lib/labels";
import { INVALID_RECEIPT_APPROVAL_MESSAGE, isInvalidReceipt } from "@/lib/receipt-approval";
import type { Company, ReceiptAnalysisResult, ReceiptFlag } from "@/lib/types";
import { useApp } from "../app-provider";
import { Badge, Button, IconTile, ReceiptStatusBadge } from "../ui";
import { CorrectionHistory, ReceiptCorrectionButton } from "./receipt-correction";
import { CekimTarget } from "../cekim/target";
import { ReceiptPhoto } from "./receipt-photo";
import { useUndoDecision } from "./use-undo-decision";

type Decision = "approve" | "kkeg" | "reject";

export function ReceiptDrawer({
  receipt,
  company,
  onClose,
  position,
  onPrev,
  onNext,
  onDecided,
}: {
  receipt: ReceiptAnalysisResult;
  company: Company;
  onClose: () => void;
  /** Listede kaçıncı fiş (0 tabanlı) ve toplam; verilirse Önceki/Sonraki gösterilir. */
  position?: { index: number; total: number };
  onPrev?: () => void;
  onNext?: () => void;
  /** Karar kaydedilince çağrılır (sıradaki fişe geçmek için). Verilmezse panel kendi bildirimini gösterir. */
  onDecided?: (receipt: ReceiptAnalysisResult, kind: Decision) => void;
}) {
  const canNavigate = !!position && position.total > 1;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") return onClose();
      const target = e.target as HTMLElement | null;
      const typing = target?.closest("input, textarea, select, [contenteditable=true]");
      if (typing || !canNavigate || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === "ArrowLeft") onPrev?.();
      if (e.key === "ArrowRight") onNext?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, onPrev, onNext, canNavigate]);

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label={`${receipt.merchantName} fiş incelemesi`}>
      <button type="button" className="absolute inset-0 bg-slate-950/45" onClick={onClose} aria-label="Paneli kapat" />
      <div className="animate-drawer-in relative flex h-full w-full max-w-[1320px] flex-col bg-zemin shadow-2xl">
        <DrawerHeader receipt={receipt} onClose={onClose} position={canNavigate ? position : undefined} onPrev={onPrev} onNext={onNext} />
        <div className="flex-1 overflow-y-auto">
          <div className="grid grid-cols-1 gap-6 p-4 sm:p-5 lg:grid-cols-[minmax(300px,380px)_1fr] lg:p-6">
            {/* Gap ile dizilir: çekim modunun işaretleri (display: contents) aralıkları bozmaz. */}
            <div className="flex flex-col gap-4">
              <CekimTarget id="fis-foto">
                <ReceiptPhoto key={receipt.id} receipt={receipt} />
              </CekimTarget>
              <CekimTarget id="fis-bilgi">
                <MetaList receipt={receipt} company={company} />
              </CekimTarget>
            </div>
            <div className="flex min-w-0 flex-col gap-5">
              <CekimTarget id="fis-uyarilar">
                <Flags flags={receipt.flags} />
              </CekimTarget>
              {receipt.corrections && <CorrectionHistory corrections={receipt.corrections} />}
              <CekimTarget id="fis-aciklama">
                <Explanation text={receipt.aiExplanation} />
              </CekimTarget>
              <CekimTarget id="fis-kalemler">
                <LineItemsTable receipt={receipt} />
              </CekimTarget>
              <CekimTarget id="fis-ayrim">
                <SplitSummary receipt={receipt} />
              </CekimTarget>
              <CekimTarget id="fis-kayit">
                {company.ledgerType === "bilanco" ? <JournalTable receipt={receipt} /> : <DefterBeyanTable receipt={receipt} />}
              </CekimTarget>
              {receipt.whatsappAutoReply && (
                <CekimTarget id="fis-whatsapp">
                  <WhatsappPreview text={receipt.whatsappAutoReply} />
                </CekimTarget>
              )}
            </div>
          </div>
        </div>
        <DecisionBar key={receipt.id} receipt={receipt} onDecided={onDecided} />
      </div>
    </div>
  );
}

function DrawerHeader({
  receipt,
  onClose,
  position,
  onPrev,
  onNext,
}: {
  receipt: ReceiptAnalysisResult;
  onClose: () => void;
  position?: { index: number; total: number };
  onPrev?: () => void;
  onNext?: () => void;
}) {
  const navBtn = "grid size-9 place-items-center rounded-lg text-gri-700 ring-1 ring-inset ring-gri-200 hover:bg-gri-50 hover:text-lacivert-950";
  return (
    <div className="relative z-10 flex items-start justify-between gap-4 border-b border-cizgi bg-white px-5 py-4 shadow-kart lg:px-6">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="truncate text-2xl font-bold tracking-tight text-lacivert-950">{receipt.merchantName}</h2>
          <ReceiptStatusBadge status={receipt.status} className="text-sm" />
        </div>
        <p className="mt-1 text-[15px] text-slate-600">
          {labelOf(DOCUMENT_LABEL, receipt.documentType)} · No {receipt.receiptNo || "—"} · {formatDate(receipt.receiptDate)} ·{" "}
          <span className="font-semibold text-slate-900 tabular">{formatTL(receipt.grandTotal)}</span>
        </p>
        <ExtractionBadge receipt={receipt} />
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {position && (
          <div className="flex items-center gap-1.5" aria-label="Fişler arasında gezinme">
            <button type="button" onClick={onPrev} className={navBtn} aria-label="Önceki fiş" title="Önceki fiş (←)">
              <ChevronLeft className="size-5" aria-hidden />
            </button>
            <span className="hidden min-w-12 text-center text-sm font-medium text-gri-600 tabular sm:inline">
              {position.index + 1} / {position.total}
            </span>
            <button type="button" onClick={onNext} className={navBtn} aria-label="Sonraki fiş" title="Sonraki fiş (→)">
              <ChevronRight className="size-5" aria-hidden />
            </button>
            <span className="mx-1 h-6 w-px bg-gri-200" aria-hidden />
          </div>
        )}
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-2 text-gri-600 hover:bg-gri-100 hover:text-lacivert-950"
          aria-label="Kapat"
          title="Kapat (Esc)"
        >
          <X className="size-6" aria-hidden />
        </button>
      </div>
    </div>
  );
}

/** Fiş karekoddan veya e-Fatura XML'inden okunduysa bunu söyler; yapay zekâ ile okunanlarda rozet yok. */
function ExtractionBadge({ receipt }: { receipt: ReceiptAnalysisResult }) {
  const method = receipt.extractionMethod;
  if (method !== "qr" && method !== "qr+ai" && method !== "xml") return null;
  return (
    <p className="mt-2 inline-flex items-center gap-1.5 rounded-md bg-bilgi-zemin px-2 py-1 text-[13px] font-medium text-bilgi-yazi ring-1 ring-inset ring-bilgi-cizgi">
      <QrCode className="size-4" aria-hidden />
      {method === "qr"
        ? "Karekoddan okundu · yapay zekâ kullanılmadı"
        : method === "xml"
          ? "e-Fatura XML'inden okundu · yapay zekâ kullanılmadı"
          : "Tutarlar karekoddan, kalemler yapay zekâdan"}
    </p>
  );
}

function MetaList({ receipt, company }: { receipt: ReceiptAnalysisResult; company: Company }) {
  const plate = receipt.plateDetected;
  const vehicle = plate
    ? company.vehicles.find((v) => v.plate.replace(/\s+/g, "").toUpperCase() === plate.replace(/\s+/g, "").toUpperCase())
    : undefined;
  const companyCard = receipt.cardLast4 ? company.companyCardLast4.includes(receipt.cardLast4) : false;
  const readability = Math.max(0, Math.min(100, receipt.readabilityScore));

  const rows: Array<[string, React.ReactNode]> = [
    ["Belge türü", labelOf(DOCUMENT_LABEL, receipt.documentType)],
    ["Satıcı VKN", receipt.merchantVkn || "—"],
    ["Fiş / belge no", receipt.receiptNo || "—"],
    ["Belge tarihi", formatDate(receipt.receiptDate)],
    [
      "Plaka",
      plate ? (
        <span className="flex flex-wrap items-center justify-end gap-1.5">
          <span className="font-mono">{plate}</span>
          {vehicle ? (
            <Badge tone={vehicle.vehicleType === "binek" ? "serious" : "good"} icon={Car}>
              Kayıtlı {vehicle.vehicleType === "binek" ? "binek" : "ticari"}
            </Badge>
          ) : (
            <Badge tone="warning" icon={TriangleAlert}>
              Kayıtsız
            </Badge>
          )}
        </span>
      ) : (
        "—"
      ),
    ],
    ["Ödeme", labelOf(PAYMENT_LABEL, receipt.paymentMethod)],
    [
      "Kart",
      receipt.cardLast4 ? (
        <span>
          ****{receipt.cardLast4}{" "}
          <span className={cn("text-sm", companyCard ? "text-basari-yazi" : "text-lacivert-700")}>
            ({companyCard ? "şirket kartı" : "şahsi kart"})
          </span>
        </span>
      ) : (
        "—"
      ),
    ],
    ["Nereden geldi", labelOf(SOURCE_LABEL, receipt.source)],
  ];

  return (
    <div className="rounded-xl border border-cizgi bg-white shadow-kart p-4">
      <dl className="divide-y divide-slate-100 text-[15px]">
        {rows.map(([k, v]) => (
          <div key={k} className="flex items-center justify-between gap-3 py-2">
            <dt className="shrink-0 text-slate-500">{k}</dt>
            <dd className="text-right font-medium text-slate-900">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-3">
        <div className="flex items-center justify-between text-sm">
          <span className="text-slate-500">Fotoğraf netliği</span>
          <span className="font-semibold tabular">%{readability}</span>
        </div>
        <div className="mt-1.5 h-2 rounded-full bg-slate-100">
          <div
            className={cn("h-2 rounded-full", readability < 55 ? "bg-hata-dolgu" : readability < 80 ? "bg-uyari-dolgu" : "bg-basari-dolgu")}
            style={{ width: `${readability}%` }}
          />
        </div>
      </div>
    </div>
  );
}

const FLAG_STYLE: Record<string, { icon: typeof Info; className: string }> = {
  error: { icon: OctagonX, className: "border-hata-cizgi bg-hata-zemin text-hata-yazi [&_svg]:text-hata-dolgu" },
  warning: { icon: TriangleAlert, className: "border-uyari-cizgi bg-uyari-zemin text-uyari-yazi [&_svg]:text-uyari-dolgu" },
  info: { icon: Info, className: "border-bilgi-cizgi bg-bilgi-zemin text-bilgi-yazi [&_svg]:text-bilgi-dolgu" },
};

function Flags({ flags }: { flags: ReceiptFlag[] }) {
  if (flags.length === 0) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-basari-cizgi bg-basari-zemin px-4 py-3 text-[15px] text-basari-yazi">
        <CircleCheck className="size-5 text-basari-dolgu" aria-hidden /> Vergi kurallarına uygun, sorun bulunmadı.
      </div>
    );
  }
  return (
    <ul className="space-y-2">
      {flags.map((f, i) => {
        const style = FLAG_STYLE[f.severity] ?? FLAG_STYLE.info;
        const Icon = style.icon;
        return (
          <li key={`${f.code}-${i}`} className={cn("flex items-start gap-3 rounded-xl border px-4 py-3", style.className)}>
            <Icon className="mt-0.5 size-5 shrink-0" aria-hidden />
            <p className="min-w-0 text-[15px] font-medium" title={f.code}>
              {f.message}
            </p>
          </li>
        );
      })}
    </ul>
  );
}

function Explanation({ text }: { text: string }) {
  return (
    <div className="rounded-xl border border-cizgi bg-white shadow-kart p-4">
      <h3 className="flex items-center gap-2.5 text-base font-semibold text-lacivert-950">
        <IconTile icon={Bot} className="size-8" /> DefterdarAI&apos;ın açıklaması
      </h3>
      <p className="mt-3 text-[15px] leading-relaxed text-gri-800">{text || "—"}</p>
    </div>
  );
}

function SectionTitle({ icon: Icon, children, right }: { icon: typeof Info; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gri-100 px-4 py-3">
      <h3 className="flex items-center gap-2.5 text-base font-semibold text-lacivert-950">
        <IconTile icon={Icon} className="size-8" />
        {children}
      </h3>
      {right}
    </div>
  );
}

/** Ayrıntı bölümü: başlığa tıklayınca açılır, ilk bakışta sade görünüm. */
function Collapsible({
  icon: Icon,
  title,
  right,
  children,
}: {
  icon: typeof Info;
  title: string;
  right?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <details className="group overflow-hidden rounded-xl border border-cizgi bg-white shadow-kart">
      <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-slate-50 [&::-webkit-details-marker]:hidden">
        <span className="flex items-center gap-2.5 text-base font-semibold text-lacivert-950">
          <IconTile icon={Icon} className="size-8" />
          {title}
        </span>
        <span className="flex items-center gap-2">
          {right}
          <ChevronDown className="size-5 text-slate-500 transition-transform group-open:rotate-180" aria-hidden />
        </span>
      </summary>
      <div className="border-t border-gri-100">{children}</div>
    </details>
  );
}

function LineItemsTable({ receipt }: { receipt: ReceiptAnalysisResult }) {
  return (
    <div className="overflow-hidden rounded-xl border border-cizgi bg-white shadow-kart">
      <SectionTitle icon={BookOpenCheck}>Fişteki kalemler</SectionTitle>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-[15px]">
          <thead className="border-b border-gri-200 bg-gri-50 text-left text-[13px] font-semibold text-gri-600">
            <tr>
              <th className="px-4 py-2.5">Kalem</th>
              <th className="px-3 py-2.5 text-right">Miktar</th>
              <th className="px-3 py-2.5 text-right">Matrah</th>
              <th className="px-3 py-2.5 text-right">KDV</th>
              <th className="px-3 py-2.5 text-right">Brüt</th>
              <th className="px-4 py-2.5">Vergi ayrımı</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {receipt.lineItems.map((l, i) => {
              const partial = !l.isKkeg && l.kkegRatio > 0;
              return (
                <tr key={i} data-cekim={l.isKkeg ? "fis-kkeg-satiri" : undefined} className={cn(l.isKkeg && "bg-hata-zemin/60")}>
                  <td className="px-4 py-3 align-top">
                    <p className="font-semibold text-slate-900">{l.description}</p>
                    <p className="text-xs text-slate-500">{labelOf(CATEGORY_LABEL, String(l.category))}</p>
                    {l.reason && <p className="mt-1 text-[13px] leading-snug text-slate-600">{l.reason}</p>}
                  </td>
                  <td className="px-3 py-3 text-right align-top tabular">{l.quantity}</td>
                  <td className="px-3 py-3 text-right align-top tabular">{formatTL(l.netAmount)}</td>
                  <td className="px-3 py-3 text-right align-top tabular">
                    {formatTL(l.vatAmount)}
                    <span className="block text-xs text-slate-500">%{l.vatRate}</span>
                  </td>
                  <td className="px-3 py-3 text-right align-top font-semibold tabular">{formatTL(l.grossAmount)}</td>
                  <td className="px-4 py-3 align-top">
                    {l.isKkeg ? (
                      <Badge tone="critical" icon={Ban}>
                        {l.category === "alcohol" ? "ALKOL · KKEG" : "KKEG"}
                      </Badge>
                    ) : partial ? (
                      <Badge tone="serious" icon={Car}>
                        %{Math.round((1 - l.kkegRatio) * 100)} gider · %{Math.round(l.kkegRatio * 100)} KKEG
                      </Badge>
                    ) : (
                      <Badge tone="good" icon={CircleCheck}>
                        %100 gider
                      </Badge>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot className="border-t-2 border-slate-200 bg-slate-50 font-semibold">
            <tr>
              <td className="px-4 py-2.5" colSpan={2}>
                Toplam
              </td>
              <td className="px-3 py-2.5 text-right tabular">{formatTL(receipt.subtotal)}</td>
              <td className="px-3 py-2.5 text-right tabular">{formatTL(receipt.vatTotal)}</td>
              <td className="px-3 py-2.5 text-right tabular">{formatTL(receipt.grandTotal)}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

function SplitSummary({ receipt }: { receipt: ReceiptAnalysisResult }) {
  const total = receipt.grandTotal;
  const parts = [
    { key: "expense", label: "Gider (770)", value: receipt.deductibleExpense, color: "bg-split-expense" },
    { key: "vat", label: "İndirilecek KDV (191)", value: receipt.deductibleVat, color: "bg-split-vat" },
    { key: "kkeg", label: "Gider yazılamaz · KKEG (689)", value: receipt.kkegTotal, color: "bg-split-kkeg" },
  ];
  const binek = receipt.lineItems.some((l) => !l.isKkeg && l.kkegRatio > 0 && l.kkegRatio < 1);
  const sum = parts.reduce((s, p) => s + p.value, 0);

  return (
    <div className="overflow-hidden rounded-xl border border-cizgi bg-white shadow-kart">
      <SectionTitle icon={Scale}>{binek ? "Binek araç: %70 gider, %30 gider yazılamaz" : "Tutarın dağılımı"}</SectionTitle>
      <div className="p-4">
        {receipt.status === "invalid" || sum <= 0 ? (
          <p className="text-[15px] text-slate-600">Hatalı belgelerde vergi ayrımı yapılmaz; mükelleften düzeltilmiş belge beklenir.</p>
        ) : (
          <>
            <div
              className="flex h-3 w-full gap-[2px] overflow-hidden rounded-full"
              role="img"
              aria-label={parts.map((p) => `${p.label}: ${formatTL(p.value)}`).join(", ")}
            >
              {parts
                .filter((p) => p.value > 0)
                .map((p) => (
                  <div
                    key={p.key}
                    className={cn("h-full first:rounded-l-full last:rounded-r-full", p.color)}
                    style={{ width: `${(p.value / total) * 100}%` }}
                    title={`${p.label}: ${formatTL(p.value)}`}
                  />
                ))}
            </div>
            <dl className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-4">
              {parts.map((p) => (
                <div key={p.key} className="rounded-lg bg-slate-50 px-3 py-2.5">
                  <dt className="flex items-center gap-2 text-[13px] text-slate-600">
                    <span className={cn("size-2.5 rounded-sm", p.color)} aria-hidden />
                    {p.label}
                  </dt>
                  <dd className="mt-0.5 text-lg font-bold text-slate-900 tabular">{formatTL(p.value)}</dd>
                  <dd className="text-xs text-slate-500 tabular">%{total > 0 ? Math.round((p.value / total) * 100) : 0} pay</dd>
                </div>
              ))}
              <div className="rounded-lg bg-brand-50 px-3 py-2.5">
                <dt className="text-[13px] text-brand-800">Belge toplamı</dt>
                <dd className="mt-0.5 text-lg font-bold text-brand-950 tabular">{formatTL(total)}</dd>
                <dd className="text-xs text-brand-700">Gider + KDV + KKEG</dd>
              </div>
            </dl>
          </>
        )}
      </div>
    </div>
  );
}

function JournalTable({ receipt }: { receipt: ReceiptAnalysisResult }) {
  const entries = receipt.journalEntries;
  const debit = round2(entries.reduce((s, e) => s + e.debit, 0));
  const credit = round2(entries.reduce((s, e) => s + e.credit, 0));
  const balanced = entries.length > 0 && Math.abs(debit - credit) < 0.005;

  return (
    <Collapsible
      icon={BookOpenCheck}
      title="Muhasebe kaydı (TDHP yevmiye)"
      right={
          entries.length > 0 &&
          (balanced ? (
            <Badge tone="good" icon={CircleCheck}>
              Borç = Alacak
            </Badge>
          ) : (
            <Badge tone="critical" icon={OctagonX}>
              Dengesiz kayıt
            </Badge>
          ))
      }
    >
      {entries.length === 0 ? (
        <p className="p-4 text-[15px] text-slate-600">
          Bu belge için yevmiye kaydı üretilmedi{receipt.status === "invalid" ? " (Hatalı belge)." : "."}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-[15px]">
            <thead className="border-b border-gri-200 bg-gri-50 text-left text-[13px] font-semibold text-gri-600">
              <tr>
                <th className="px-4 py-2.5">Hesap</th>
                <th className="px-3 py-2.5">Hesap adı</th>
                <th className="px-3 py-2.5 text-right">Borç</th>
                <th className="px-4 py-2.5 text-right">Alacak</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {entries.map((e, i) => (
                <tr key={i} className={cn(e.accountCode.startsWith("689") && "bg-uyari-zemin/60")}>
                  <td className="px-4 py-2.5 font-mono font-semibold">{e.accountCode}</td>
                  <td className={cn("px-3 py-2.5", e.credit > 0 && "pl-8")}>{e.accountName}</td>
                  <td className="px-3 py-2.5 text-right tabular">{e.debit ? formatTL(e.debit) : ""}</td>
                  <td className="px-4 py-2.5 text-right tabular">{e.credit ? formatTL(e.credit) : ""}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t-2 border-slate-200 bg-slate-50 font-bold">
              <tr>
                <td className="px-4 py-2.5" colSpan={2}>
                  Toplam
                </td>
                <td className="px-3 py-2.5 text-right tabular">{formatTL(debit)}</td>
                <td className="px-4 py-2.5 text-right tabular">{formatTL(credit)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </Collapsible>
  );
}

function DefterBeyanTable({ receipt }: { receipt: ReceiptAnalysisResult }) {
  const rows = [
    ["Gider kaydı (matrah)", receipt.deductibleExpense],
    ["İndirilecek KDV", receipt.deductibleVat],
    ["KKEG (gider yazılmaz)", receipt.kkegTotal],
  ] as const;
  return (
    <Collapsible icon={BookOpenCheck} title="Defter-Beyan Gider Özeti" right={<Badge tone="violet">İşletme Defteri</Badge>}>
      {receipt.status === "invalid" ? (
        <p className="p-4 text-[15px] text-slate-600">Hatalı belge Defter-Beyan&apos;a aktarılmaz.</p>
      ) : (
        <table className="w-full text-[15px]">
          <tbody className="divide-y divide-slate-100">
            <tr>
              <td className="px-4 py-2.5 text-slate-500">Kayıt türü</td>
              <td className="px-4 py-2.5 text-right font-medium">Gider (Defter-Beyan Sistemi)</td>
            </tr>
            <tr>
              <td className="px-4 py-2.5 text-slate-500">Belge</td>
              <td className="px-4 py-2.5 text-right font-medium">
                {labelOf(DOCUMENT_LABEL, receipt.documentType)} · {receipt.receiptNo} · {formatDate(receipt.receiptDate)}
              </td>
            </tr>
            {rows.map(([label, value]) => (
              <tr key={label}>
                <td className="px-4 py-2.5 text-slate-500">{label}</td>
                <td className="px-4 py-2.5 text-right font-semibold tabular">{formatTL(value)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t-2 border-slate-200 bg-slate-50 font-bold">
            <tr>
              <td className="px-4 py-2.5">Belge toplamı</td>
              <td className="px-4 py-2.5 text-right tabular">{formatTL(receipt.grandTotal)}</td>
            </tr>
          </tfoot>
        </table>
      )}
    </Collapsible>
  );
}

function WhatsappPreview({ text }: { text: string }) {
  return (
    <Collapsible icon={MessageCircle} title="Mükellefe giden WhatsApp mesajı">
      <div className="wa-wallpaper m-4 rounded-lg p-3">
        <p className="max-w-[85%] rounded-lg rounded-tl-none bg-white px-3 py-2 text-[15px] text-slate-900 shadow-sm">{text}</p>
      </div>
    </Collapsible>
  );
}

function DecisionBar({
  receipt,
  onDecided,
}: {
  receipt: ReceiptAnalysisResult;
  onDecided?: (receipt: ReceiptAnalysisResult, kind: Decision) => void;
}) {
  const { refresh, toast, canDecide } = useApp();
  const { undo } = useUndoDecision();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<null | Decision | "undo">(null);
  const final = receipt.status === "approved" || receipt.status === "rejected";
  const approvalBlocked = isInvalidReceipt(receipt);

  async function decide(kind: Decision) {
    if (kind !== "reject" && approvalBlocked) return;
    setBusy(kind);
    const defaults = {
      approve: "Müşavir tarafından kontrol edilip onaylandı.",
      kkeg: "Müşavir kararıyla belgenin tamamı KKEG yapıldı.",
      reject: "Müşavir tarafından reddedildi.",
    };
    try {
      await api.decideReceipt(receipt.id, {
        decision: kind === "reject" ? "rejected" : "approved",
        overrideKkeg: kind === "kkeg",
        accountantNote: note.trim() || defaults[kind],
      });
      if (onDecided) onDecided(receipt, kind);
      else toast({
        duration: 10_000,
        action: { label: "Geri al", onClick: () => void undo(receipt) },
        tone: kind === "reject" ? "info" : "success",
        title:
          kind === "approve"
            ? "Fiş onaylandı · aktarıma hazır"
            : kind === "kkeg"
              ? "Fiş KKEG olarak onaylandı"
              : "Fiş reddedildi",
        description: `${receipt.merchantName} · ${formatTL(receipt.grandTotal)}`,
      });
      refresh();
    } catch (e) {
      toast({ tone: "error", title: "Karar kaydedilemedi", description: errorText(e) });
    } finally {
      setBusy(null);
    }
  }

  // Kısayollar: O onayla · K KKEG · R reddet. Yazı yazarken ya da fotoğraf görüntüleyici açıkken çalışmaz;
  // yanlış karar bildirimdeki "Geri al" ile döner.
  useEffect(() => {
    if (final || !canDecide) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || busy !== null) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable=true]")) return;
      const key = e.key.toLocaleLowerCase("tr-TR");
      if (key === "o" && !approvalBlocked) void decide("approve");
      else if (key === "k" && !approvalBlocked) void decide("kkeg");
      else if (key === "r") void decide("reject");
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  async function undoDecision() {
    setBusy("undo");
    await undo(receipt);
    setBusy(null);
  }

  if (final) {
    return (
      <div className="flex items-center gap-3 relative border-t border-cizgi bg-white px-5 py-4 shadow-[0_-4px_12px_-6px_rgb(11_21_48/0.12)] text-[15px] lg:px-6">
        <ReceiptStatusBadge status={receipt.status} className="text-sm" />
        <span className="min-w-0 text-slate-600">
          {receipt.status === "rejected"
            ? "Mali müşavir bu belgeyi reddetti."
            : approvalBlocked
              ? "İlk analizi hatalı olan belge aktarım dışında tutulur."
              : "Mali müşavir onayladı. Belge Luca / Logo / Mikro / Zirve aktarımına dahil edilir."}
          {receipt.accountantNote && (
            <span className="mt-0.5 block text-sm text-slate-500">
              Not: “{receipt.accountantNote}”{receipt.decidedBy && ` · ${receipt.decidedBy}`}{receipt.decidedAt && ` · ${formatDateTime(receipt.decidedAt)}`}
            </span>
          )}
        </span>
        <Button variant="secondary" icon={RotateCcw} className="ml-auto" loading={busy === "undo"} disabled={busy !== null || !canDecide} onClick={undoDecision}>
          Kararı geri al
        </Button>
      </div>
    );
  }

  if (!canDecide) {
    return (
      <div className="relative border-t border-cizgi bg-white px-5 py-4 text-[15px] text-slate-600 shadow-[0_-4px_12px_-6px_rgb(11_21_48/0.12)] lg:px-6">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-lacivert-950">Kesin onay mali müşavirdedir.</p>
            <p className="text-sm">Eleman profiliyle belgeyi inceleyebilir, yanlış okunan alanı düzeltebilir, mükelleften eksik belge isteyebilirsiniz; onay ve ret büro sahibi ya da mali müşavirdedir (VUK Mük. Md. 227).</p>
          </div>
          <ReceiptCorrectionButton receipt={receipt} />
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-3 relative border-t border-cizgi bg-white px-5 py-4 shadow-[0_-4px_12px_-6px_rgb(11_21_48/0.12)] lg:px-6">
      <input
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="Müşavir notu (opsiyonel)"
        className="h-11 min-w-0 basis-full flex-1 rounded-lg sm:basis-auto sm:min-w-[220px] border border-slate-300 px-3 text-[15px] focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-200"
      />
      <ReceiptCorrectionButton receipt={receipt} />
      {/* Telefonda üç karar düğmesi tek satırda eşit genişlikte. */}
      <div className="grid w-full grid-cols-3 gap-2 sm:flex sm:w-auto sm:gap-3">
        <Button
          variant="success"
          size="lg"
          className="min-w-0 px-2 sm:px-5"
          icon={CircleCheck}
          title="Onayla (O)"
          loading={busy === "approve"}
          disabled={busy !== null || approvalBlocked}
          onClick={() => decide("approve")}
        >
          Onayla
        </Button>
        <Button
          variant="warning"
          size="lg"
          className="min-w-0 px-2 sm:px-5"
          icon={UserX}
          loading={busy === "kkeg"}
          disabled={busy !== null || approvalBlocked}
          title={approvalBlocked ? undefined : "Belgenin tamamını KKEG (689) olarak onayla (K)"}
          onClick={() => decide("kkeg")}
        >
          KKEG Yap
        </Button>
        <Button variant="danger" size="lg" className="min-w-0 px-2 sm:px-5" title="Reddet (R)" icon={Ban} loading={busy === "reject"} disabled={busy !== null} onClick={() => decide("reject")}>
          Reddet
        </Button>
      </div>
      {approvalBlocked && <p className="basis-full text-sm text-slate-600">{INVALID_RECEIPT_APPROVAL_MESSAGE}</p>}
    </div>
  );
}
