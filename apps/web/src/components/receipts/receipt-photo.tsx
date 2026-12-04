"use client";

import { useState } from "react";
import { resolveImageUrl } from "@/lib/api";
import { cn, formatAmount, formatDate, formatTime } from "@/lib/format";
import type { ReceiptAnalysisResult } from "@/lib/types";

/** Fiş fotoğrafı; görsel yoksa (mock seed) fiş verisinden termal fiş görünümü çizer. */
export function ReceiptPhoto({ receipt, className }: { receipt: ReceiptAnalysisResult; className?: string }) {
  const src = resolveImageUrl(receipt.imageUrl);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  if (src && failedSrc !== src) {
    return (
      <div className={cn("overflow-hidden rounded-lg bg-slate-900/90 p-2", className)}>
        {/* eslint-disable-next-line @next/next/no-img-element -- data:/blob:/API görselleri */}
        <img
          src={src}
          alt={`${receipt.merchantName} fiş fotoğrafı`}
          className="mx-auto max-h-[640px] w-full rounded object-contain"
          onError={() => setFailedSrc(src)}
        />
      </div>
    );
  }
  return <SyntheticReceipt receipt={receipt} className={className} />;
}

function SyntheticReceipt({ receipt, className }: { receipt: ReceiptAnalysisResult; className?: string }) {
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
    <div className={cn("rounded-xl border border-cizgi bg-gri-100 p-4 shadow-kart", className)}>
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
            <span>Z NO: 0{receipt.receiptNo.slice(-2) || "01"}</span>
            <span className="rounded border border-slate-500 px-1 font-bold text-slate-700">MF</span>
            <span>EKU NO: 0001</span>
          </div>
        )}
      </div>
      <p className="mt-2 text-center text-xs text-slate-500">Örnek fiş görseli (mock veriden çizildi)</p>
    </div>
  );
}
