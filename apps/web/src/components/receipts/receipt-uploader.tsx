"use client";

import { Camera, ImageUp, ScanLine, X } from "lucide-react";
import { useEffect, useRef, useState, type DragEvent } from "react";
import { MOCK_SCENARIOS, USE_MOCK, api, errorText, type MockScenarioKey } from "@/lib/api";
import { cn } from "@/lib/format";
import { RECEIPT_STATUS } from "@/lib/labels";
import type { ReceiptAnalysisResult } from "@/lib/types";
import { useApp } from "../app-provider";
import { Button } from "../ui";

const ACCEPTED = ["image/jpeg", "image/png", "image/webp"];
const MAX_BYTES = 10 * 1024 * 1024;

export const ANALYSIS_STEPS = [
  "Görsel yükleniyor ve SHA-256 parmak izi alınıyor…",
  "Muse Glimmer fişi satır satır okuyor…",
  "2026 VUK / KDV kuralları deterministik motorda uygulanıyor…",
  "TDHP yevmiye kaydı ve WhatsApp yanıtı hazırlanıyor…",
];

export function validateImage(file: File): string | null {
  if (!ACCEPTED.includes(file.type)) return "Yalnızca JPG, PNG veya WEBP fotoğraf yükleyebilirsiniz.";
  if (file.size > MAX_BYTES) return "Dosya 10 MB sınırını aşıyor.";
  return null;
}

export function MockScenarioSelect({
  value,
  onChange,
  disabled,
  compact,
}: {
  value: MockScenarioKey;
  onChange: (v: MockScenarioKey) => void;
  disabled?: boolean;
  compact?: boolean;
}) {
  const { health } = useApp();
  if (!USE_MOCK) {
    // Gerçek API ama backend'in core adaptörü mock: senaryoyu dosya adından seçer.
    if (health?.coreAdapter !== "mock") return null;
    return (
      <p className={cn("rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900", compact ? "text-xs" : "text-sm")}>
        <strong>Backend mock core:</strong> görsel okunmaz, senaryo dosya adından seçilir. Örnek:{" "}
        <code className="font-mono">opet_akaryakit.jpg</code>, <code className="font-mono">restoran_alkol.jpg</code>,{" "}
        <code className="font-mono">limit_laptop.jpg</code>, <code className="font-mono">plaka_kayitsiz.jpg</code>,{" "}
        <code className="font-mono">bulanik.jpg</code>, <code className="font-mono">kirtasiye.jpg</code>.
      </p>
    );
  }
  return (
    <label className={cn("flex flex-col gap-1", compact ? "text-xs" : "text-sm")}>
      <span className="font-semibold text-slate-700">Mock senaryo (gerçek görsel okunmaz)</span>
      <select
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value as MockScenarioKey)}
        className={cn(
          "rounded-lg border border-amber-300 bg-amber-50 px-2 font-medium text-amber-950 focus:outline-none focus:ring-2 focus:ring-amber-300",
          compact ? "h-9 text-sm" : "h-10 text-[15px]",
        )}
      >
        {MOCK_SCENARIOS.map((s) => (
          <option key={s.key} value={s.key}>
            {s.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function ReceiptUploader({ onAnalyzed }: { onAnalyzed: (receipt: ReceiptAnalysisResult) => void }) {
  const { companyId, company, refresh, toast } = useApp();
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [step, setStep] = useState(0);
  const [scenario, setScenario] = useState<MockScenarioKey>("auto");
  const inputRef = useRef<HTMLInputElement>(null);
  const previewRef = useRef<string | null>(null);

  useEffect(
    () => () => {
      if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    },
    [],
  );

  function pick(next: File | null) {
    if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    previewRef.current = null;
    if (!next) {
      setFile(null);
      setPreview(null);
      return;
    }
    const problem = validateImage(next);
    if (problem) {
      toast({ tone: "error", title: "Dosya kabul edilmedi", description: problem });
      return;
    }
    const url = URL.createObjectURL(next);
    previewRef.current = url;
    setFile(next);
    setPreview(url);
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    if (analyzing) return;
    pick(e.dataTransfer.files?.[0] ?? null);
  }

  // Muse Glimmer YALNIZCA bu buton tıklandığında çağrılır (kota koruması).
  async function analyze() {
    if (!file || !companyId || analyzing) return;
    setAnalyzing(true);
    setStep(0);
    const timer = window.setInterval(() => setStep((s) => Math.min(s + 1, ANALYSIS_STEPS.length - 1)), 650);
    try {
      const receipt = await api.analyzeReceipt({ companyId, file, source: "web_upload", mockScenario: scenario });
      const meta = RECEIPT_STATUS[receipt.status];
      toast({
        tone: receipt.status === "invalid" ? "error" : receipt.status === "needs_review" ? "warning" : "success",
        title: `${receipt.merchantName}: ${meta?.label ?? receipt.status}`,
        description: receipt.status === "invalid" ? "Mükellefe WhatsApp'tan otomatik uyarı gönderildi." : receipt.aiExplanation,
      });
      pick(null);
      refresh();
      onAnalyzed(receipt);
    } catch (e) {
      toast({ tone: "error", title: "Analiz başarısız", description: errorText(e) });
    } finally {
      window.clearInterval(timer);
      setAnalyzing(false);
    }
  }

  return (
    <div className="grid gap-4 p-5 lg:grid-cols-[1fr_320px]">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!analyzing) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={cn(
          "relative flex min-h-[168px] items-center gap-5 rounded-xl border-2 border-dashed p-5 transition-colors",
          dragging ? "border-brand-500 bg-brand-50" : "border-slate-300 bg-slate-50",
        )}
      >
        {preview ? (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element -- yerel önizleme (blob:) */}
            <img src={preview} alt="Seçilen fiş önizlemesi" className="h-32 w-24 shrink-0 rounded-md object-cover shadow" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-base font-semibold text-slate-900">{file?.name}</p>
              <p className="text-sm text-slate-600">{file ? `${(file.size / 1024).toFixed(0)} KB` : ""} · {company?.name}</p>
              {!analyzing && (
                <button
                  type="button"
                  onClick={() => pick(null)}
                  className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-slate-600 hover:text-red-700"
                >
                  <X className="size-4" aria-hidden /> Kaldır
                </button>
              )}
            </div>
          </>
        ) : (
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="flex w-full flex-col items-center justify-center gap-2 text-center"
          >
            <span className="grid size-12 place-items-center rounded-full bg-white text-brand-800 shadow-sm ring-1 ring-slate-200">
              <ImageUp className="size-6" aria-hidden />
            </span>
            <span className="text-base font-semibold text-slate-900">Fiş / fatura fotoğrafını sürükleyip bırakın</span>
            <span className="text-sm text-slate-600">veya tıklayıp seçin · JPG, PNG, WEBP · en fazla 10 MB</span>
          </button>
        )}
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPTED.join(",")}
          className="sr-only"
          onChange={(e) => {
            pick(e.target.files?.[0] ?? null);
            e.target.value = "";
          }}
        />
      </div>

      <div className="flex flex-col justify-between gap-3">
        <MockScenarioSelect value={scenario} onChange={setScenario} disabled={analyzing} />
        <div className="space-y-2">
          <Button size="lg" className="w-full" icon={ScanLine} loading={analyzing} disabled={!file} onClick={analyze}>
            {analyzing ? "Analiz ediliyor…" : "Muse Glimmer ile Analiz Et"}
          </Button>
          {analyzing ? (
            <p className="flex items-start gap-2 text-sm text-brand-800" role="status">
              <span className="mt-1.5 size-2 shrink-0 animate-pulse rounded-full bg-brand-600" />
              {ANALYSIS_STEPS[step]}
            </p>
          ) : (
            <p className="flex items-center gap-1.5 text-xs text-slate-500">
              <Camera className="size-3.5" aria-hidden /> Analiz yalnızca bu butonla başlar (API kota koruması).
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
