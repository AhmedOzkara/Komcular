"use client";

import { Maximize2, Minus, Plus, RotateCcw, RotateCw, Scan, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { resolveImageUrl } from "@/lib/api";
import { cn, formatAmount, formatDate, formatTime } from "@/lib/format";
import type { ReceiptAnalysisResult } from "@/lib/types";

/** Fiş fotoğrafı; görsel yoksa (mock seed) fiş verisinden termal fiş görünümü çizer. "Büyüt" ile tam ekran açılır. */
export function ReceiptPhoto({ receipt, className }: { receipt: ReceiptAnalysisResult; className?: string }) {
  const src = resolveImageUrl(receipt.imageUrl);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [viewerOpen, setViewerOpen] = useState(false);
  const hasImage = !!src && failedSrc !== src;
  const alt = `${receipt.merchantName} fiş fotoğrafı`;

  return (
    <div className={cn("relative", className)}>
      {hasImage ? (
        <div className="overflow-hidden rounded-lg bg-slate-900/90 p-2">
          <button type="button" className="block w-full cursor-zoom-in" onClick={() => setViewerOpen(true)} aria-label="Fotoğrafı büyüt">
            {/* eslint-disable-next-line @next/next/no-img-element -- data:/blob:/API görselleri */}
            <img src={src} alt={alt} className="mx-auto max-h-[640px] w-full rounded object-contain" onError={() => setFailedSrc(src)} />
          </button>
        </div>
      ) : (
        <SyntheticReceipt receipt={receipt} />
      )}
      <button
        type="button"
        onClick={() => setViewerOpen(true)}
        className="absolute right-3 top-3 inline-flex items-center gap-1.5 rounded-lg bg-white/95 px-2.5 py-1.5 text-[13px] font-semibold text-lacivert-950 shadow-kart ring-1 ring-inset ring-gri-200 hover:bg-white"
        title="Büyüt, döndür"
      >
        <Maximize2 className="size-4" aria-hidden />
        Büyüt
      </button>
      {viewerOpen && (
        <PhotoViewer label={alt} onClose={() => setViewerOpen(false)}>
          {(rotated) =>
            hasImage ? (
              // eslint-disable-next-line @next/next/no-img-element -- data:/blob:/API görselleri
              <img
                src={src}
                alt={alt}
                draggable={false}
                className="select-none rounded object-contain"
                // 90/270 derecede genişlik ve yükseklik yer değiştirir; ekrana sığması için sınırlar da değişir.
                style={rotated ? { maxWidth: "78vh", maxHeight: "92vw" } : { maxWidth: "92vw", maxHeight: "78vh" }}
              />
            ) : (
              <SyntheticReceipt receipt={receipt} plain />
            )
          }
        </PhotoViewer>
      )}
    </div>
  );
}

const ZOOM_MIN = 0.5;
const ZOOM_MAX = 5;

/**
 * Tam ekran fotoğraf görüntüleyici: yakınlaştır (+/−, tekerlek, çift tık), döndür (R), sürükle, sığdır (0), Esc ile kapat.
 * Fiş paneli transform ile açıldığı için body'ye portal ile basılır; tuşlar paneldeki ←/→ gezinmesine sızmaz.
 */
function PhotoViewer({ label, onClose, children }: { label: string; onClose: () => void; children: (rotated: boolean) => ReactNode }) {
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);

  const zoomBy = (factor: number) => setZoom((z) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(z * factor * 100) / 100)));
  const rotate = (deg: number) => setRotation((r) => (r + deg + 360) % 360);
  const reset = () => {
    setZoom(1);
    setRotation(0);
    setOffset({ x: 0, y: 0 });
  };

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Tab") return;
      // Yakalama aşamasında durdur: arkadaki fiş paneli Esc/←/→ tuşlarını almasın.
      e.stopPropagation();
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "Escape") onClose();
      else if (e.key === "+" || e.key === "=") zoomBy(1.25);
      else if (e.key === "-") zoomBy(0.8);
      else if (e.key.toLowerCase() === "r") rotate(e.shiftKey ? -90 : 90);
      else if (e.key === "0") reset();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      previous?.focus?.();
    };
  }, [onClose]);

  const rotated = rotation % 180 !== 0;
  const tool = "grid size-10 place-items-center rounded-lg text-white/90 hover:bg-white/15 hover:text-white disabled:opacity-40";

  return createPortal(
    <div className="fixed inset-0 z-[70] flex flex-col bg-[rgb(5_9_22/0.95)] overscroll-contain" role="dialog" aria-modal="true" aria-label={`${label} (büyütülmüş)`}>
      <div className="relative z-10 flex flex-wrap items-center justify-center gap-1 border-b border-white/10 bg-slate-950/60 px-3 py-2 sm:justify-between">
        <div className="flex items-center gap-1" role="toolbar" aria-label="Fotoğraf araçları">
          <button type="button" className={tool} onClick={() => zoomBy(0.8)} disabled={zoom <= ZOOM_MIN} aria-label="Uzaklaştır" title="Uzaklaştır (−)">
            <Minus className="size-5" aria-hidden />
          </button>
          <span className="min-w-14 text-center text-sm font-semibold text-white tabular" aria-live="polite">
            %{Math.round(zoom * 100)}
          </span>
          <button type="button" className={tool} onClick={() => zoomBy(1.25)} disabled={zoom >= ZOOM_MAX} aria-label="Yakınlaştır" title="Yakınlaştır (+)">
            <Plus className="size-5" aria-hidden />
          </button>
          <span className="mx-1 h-6 w-px bg-white/20" aria-hidden />
          <button type="button" className={tool} onClick={() => rotate(-90)} aria-label="Sola döndür" title="Sola döndür (Shift R)">
            <RotateCcw className="size-5" aria-hidden />
          </button>
          <button type="button" className={tool} onClick={() => rotate(90)} aria-label="Sağa döndür" title="Sağa döndür (R)">
            <RotateCw className="size-5" aria-hidden />
          </button>
          <button type="button" className={tool} onClick={reset} aria-label="Ekrana sığdır" title="Ekrana sığdır (0)">
            <Scan className="size-5" aria-hidden />
          </button>
        </div>
        <p className="hidden text-xs text-white/60 md:block">Sürükleyerek gezinin · çift tık: yakınlaştır</p>
        <button ref={closeRef} type="button" className={tool} onClick={onClose} aria-label="Kapat" title="Kapat (Esc)">
          <X className="size-6" aria-hidden />
        </button>
      </div>
      <div
        className={cn("relative flex flex-1 touch-none items-center justify-center overflow-hidden", dragging ? "cursor-grabbing" : "cursor-grab")}
        onWheel={(e) => zoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15)}
        onDoubleClick={() => (zoom > 1 ? reset() : setZoom(2.5))}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y };
          setDragging(true);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (d) setOffset({ x: d.ox + e.clientX - d.x, y: d.oy + e.clientY - d.y });
        }}
        onPointerUp={() => {
          drag.current = null;
          setDragging(false);
        }}
        onPointerCancel={() => {
          drag.current = null;
          setDragging(false);
        }}
      >
        <div
          // Sürüklerken geçiş efekti olmasın; parmağı/fareyi gecikmesiz izlesin.
          className={cn(!dragging && "transition-transform duration-150 ease-out")}
          style={{ transform: `translate(${offset.x}px, ${offset.y}px) rotate(${rotation}deg) scale(${zoom})` }}
        >
          {children(rotated)}
        </div>
      </div>
    </div>,
    document.body,
  );
}

function SyntheticReceipt({ receipt, className, plain = false }: { receipt: ReceiptAnalysisResult; className?: string; plain?: boolean }) {
  const blurry = receipt.readabilityScore < 55;
  const isOkc = receipt.documentType === "okc_fisi";
  const payment =
    receipt.paymentMethod === "cash"
      ? "NAKIT"
      : receipt.paymentMethod === "bank_transfer"
        ? "HAVALE / EFT"
        : receipt.cardLast4
          ? `KREDI KARTI ****${receipt.cardLast4}`
          : "KREDI KARTI";

  return (
    <div className={cn(!plain && "rounded-xl border border-cizgi bg-gri-100 p-4 shadow-kart", className)}>
      <div
        className={cn(
          "receipt-paper mx-auto max-w-[330px] bg-[#fffef7] px-5 py-7 font-mono text-[12.5px] leading-[1.55] text-slate-800 shadow-md",
          blurry && "blur-[2.5px]",
        )}
        aria-label="Fiş görseli (örnek)"
      >
        <p className="text-center text-[13.5px] font-bold uppercase">{receipt.merchantName}</p>
        <p className="text-center">ISTANBUL</p>
        {receipt.merchantVkn && <p className="text-center">VKN: {receipt.merchantVkn}</p>}
        {!isOkc && (
          <p className="mt-1 text-center font-bold">{receipt.documentType === "e_arsiv" ? "e-ARSIV FATURA" : "FATURA"}</p>
        )}
        <div className="mt-2 flex justify-between">
          <span>TARIH: {formatDate(receipt.receiptDate)}</span>
          <span>SAAT: {formatTime(receipt.createdAt) || "12:00"}</span>
        </div>
        <p>
          {isOkc ? "FIS NO" : "BELGE NO"}: {receipt.receiptNo || "—"}
        </p>
        {receipt.plateDetected && <p className="font-bold">PLAKA: {receipt.plateDetected}</p>}
        <div className="my-2 border-t border-dashed border-slate-500" />
        {receipt.lineItems.map((l, i) => (
          <div key={i} className="mb-1">
            <div className="flex justify-between gap-2">
              <span className="truncate">{l.description}</span>
              <span className="shrink-0">%{l.vatRate}</span>
            </div>
            <div className="flex justify-between gap-2 text-slate-600">
              <span>{l.quantity} AD</span>
              <span className="text-slate-800">*{formatAmount(l.grossAmount)}</span>
            </div>
          </div>
        ))}
        <div className="my-2 border-t border-dashed border-slate-500" />
        <div className="flex justify-between">
          <span>TOPKDV</span>
          <span>*{formatAmount(receipt.vatTotal)}</span>
        </div>
        <div className="flex justify-between text-[14px] font-bold">
          <span>TOPLAM</span>
          <span>*{formatAmount(receipt.grandTotal)}</span>
        </div>
        <p className="mt-2">{payment}</p>
        {isOkc && (
          <div className="mt-3 flex items-center justify-between text-[11px] text-slate-500">
            <span>Z NO: 0{(receipt.receiptNo ?? "").slice(-2) || "01"}</span>
            <span className="rounded border border-slate-500 px-1 font-bold text-slate-700">MF</span>
            <span>EKU NO: 0001</span>
          </div>
        )}
      </div>
      {!plain && <p className="mt-2 text-center text-xs text-slate-500">Örnek fiş görseli (mock veriden çizildi)</p>}
    </div>
  );
}
