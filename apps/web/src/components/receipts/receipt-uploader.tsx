"use client";

import { Camera, ChevronDown, FileText, ImageUp, ScanLine, SlidersHorizontal, X } from "lucide-react";
import { useEffect, useRef, useState, type DragEvent } from "react";
import { MOCK_SCENARIOS, USE_MOCK, api, errorText, type MockScenarioKey } from "@/lib/api";
import { cn } from "@/lib/format";
import { RECEIPT_STATUS } from "@/lib/labels";
import type { ReceiptAnalysisResult } from "@/lib/types";
import { useApp } from "../app-provider";
import { Button } from "../ui";

// iPhone fotoğrafları (HEIC) ve e-Arşiv PDF'leri backend'de görsele çevrilir; e-Fatura XML / ZIP yapay zekâsız okunur.
const ACCEPTED = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
  "application/pdf",
  "application/xml",
  "text/xml",
  "application/zip",
  "application/x-zip-compressed",
];
const ACCEPTED_EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif", ".pdf", ".xml", ".zip"];
const MAX_BYTES = 20 * 1024 * 1024;
/** Dosya seçicinin kabul listesi: bazı tarayıcılar HEIC için boş tür verdiğinden uzantılar da eklenir. */
export const ACCEPT_ATTR = [...ACCEPTED, ".heic", ".heif", ".pdf", ".xml", ".zip"].join(",");

/** WhatsApp simülatörü: fişlere ek olarak ekstre (Excel / CSV) de gönderilebilir. */
const STATEMENT_EXTENSIONS = [".xlsx", ".xlsm", ".xls", ".csv"];
export const DOCUMENT_ACCEPT_ATTR = [ACCEPT_ATTR, ...STATEMENT_EXTENSIONS].join(",");

/** Belge e-Fatura XML / ZIP ya da ekstre dosyası mı (fotoğraf değil)? */
export function isDocumentFile(file: File): boolean {
  const name = file.name.toLowerCase();
  return [".xml", ".zip", ...STATEMENT_EXTENSIONS].some((ext) => name.endsWith(ext));
}

export function validateDocument(file: File): string | null {
  if (file.size > MAX_BYTES) return "Dosya 20 MB sınırını aşıyor.";
  if (isDocumentFile(file)) return null;
  return validateImage(file);
}

export const ANALYSIS_STEPS = [
  "Fotoğraf yükleniyor…",
  "Fiş satır satır okunuyor…",
  "Vergi kuralları kontrol ediliyor…",
  "Muhasebe kaydı hazırlanıyor…",
];

export function validateImage(file: File): string | null {
  const name = file.name.toLowerCase();
  if (!ACCEPTED.includes(file.type) && !ACCEPTED_EXTENSIONS.some((ext) => name.endsWith(ext))) {
    return "JPG, PNG, WEBP, HEIC (iPhone) fotoğraf, PDF veya e-Fatura XML / ZIP yükleyebilirsiniz.";
  }
  if (file.size > MAX_BYTES) return "Dosya 20 MB sınırını aşıyor.";
  return null;
}

/** Tarayıcının kendisi gösterebildiği görsel mi (PDF ve çoğu tarayıcıda HEIC gösterilemez). */
export function canPreview(file: File): boolean {
  return ["image/jpeg", "image/png", "image/webp"].includes(file.type);
}

/** Bir fotoğrafta birden çok fiş veya çok sayfalı PDF: kaç fiş işlendiğini anlatan kısa not. */
export function multiReceiptNote(receipt: ReceiptAnalysisResult): string | null {
  const count = 1 + (receipt.additionalReceipts?.length ?? 0);
  if (count <= 1) return null;
  return receipt.extractionMethod === "xml"
    ? `Pakette ${count} e-Fatura bulundu; her biri ayrı kaydedildi.`
    : `Belgede ${count} fiş bulundu; her biri ayrı işlendi.`;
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
  const content = <MockScenarioContent value={value} onChange={onChange} disabled={disabled} compact={compact} showRealHint={!USE_MOCK && health?.coreAdapter === "mock"} />;
  if (!USE_MOCK && health?.coreAdapter !== "mock") return null;
  return (
    <details className="group rounded-lg border border-gri-200 bg-gri-50">
      <summary className={cn("flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 font-semibold text-gri-700 hover:text-lacivert-950 [&::-webkit-details-marker]:hidden", compact ? "text-xs" : "text-sm")}>
        <span className="flex items-center gap-1.5">
          <SlidersHorizontal className="size-4" aria-hidden /> Demo ayarları
        </span>
        <ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="border-t border-gri-200 p-3">{content}</div>
    </details>
  );
}

function MockScenarioContent({
  value,
  onChange,
  disabled,
  compact,
  showRealHint,
}: {
  value: MockScenarioKey;
  onChange: (v: MockScenarioKey) => void;
  disabled?: boolean;
  compact?: boolean;
  showRealHint: boolean;
}) {
  if (showRealHint) {
    // Gerçek API ama backend'in core adaptörü mock: senaryoyu dosya adından seçer.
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
      <span className="font-semibold text-gri-700">Örnek senaryo</span>
      <span className="text-gri-600">Demo modunda fotoğraf gerçekten okunmaz; sonuç bu senaryoya göre üretilir.</span>
      <select
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value as MockScenarioKey)}
        className={cn(
          "w-full min-w-0 rounded-lg border border-gri-300 bg-white px-2 font-medium text-lacivert-950",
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

export function ReceiptUploader({
  onAnalyzed,
  onBusyChange,
}: {
  onAnalyzed: (receipt: ReceiptAnalysisResult) => void;
  onBusyChange?: (busy: boolean) => void;
}) {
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
    const url = canPreview(next) ? URL.createObjectURL(next) : null;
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
    onBusyChange?.(true);
    setStep(0);
    const timer = window.setInterval(() => setStep((s) => Math.min(s + 1, ANALYSIS_STEPS.length - 1)), 650);
    try {
      const receipt = await api.analyzeReceipt({ companyId, file, source: "web_upload", mockScenario: scenario });
      const meta = RECEIPT_STATUS[receipt.status];
      const note = multiReceiptNote(receipt);
      toast({
        tone: receipt.status === "invalid" ? "error" : receipt.status === "needs_review" ? "warning" : "success",
        title: note ?? `${receipt.merchantName}: ${meta?.label ?? receipt.status}`,
        description: note
          ? [receipt, ...(receipt.additionalReceipts ?? [])].map((r) => `${r.merchantName}: ${RECEIPT_STATUS[r.status]?.label ?? r.status}`).join(" · ")
          : receipt.status === "invalid" ? "Mükellefe WhatsApp'tan otomatik uyarı gönderildi." : receipt.aiExplanation,
      });
      pick(null);
      refresh();
      onAnalyzed(receipt);
    } catch (e) {
      toast({ tone: "error", title: "Analiz başarısız", description: errorText(e) });
    } finally {
      window.clearInterval(timer);
      setAnalyzing(false);
      onBusyChange?.(false);
    }
  }

  return (
    <div className="grid grid-cols-1 gap-4 p-5">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!analyzing) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={cn(
          "relative flex min-h-[168px] items-center gap-5 rounded-xl border-2 border-dashed p-5 transition-colors",
          dragging ? "border-lacivert-500 bg-lacivert-50" : "border-gri-300 bg-gri-50",
        )}
      >
        {file ? (
          <>
            {preview ? (
              // eslint-disable-next-line @next/next/no-img-element -- yerel önizleme (blob:)
              <img src={preview} alt="Seçilen fiş önizlemesi" className="h-32 w-24 shrink-0 rounded-md object-cover shadow" />
            ) : (
              <span className="grid h-32 w-24 shrink-0 place-items-center rounded-md bg-white text-brand-800 shadow ring-1 ring-slate-200">
                <FileText className="size-8" aria-hidden />
                <span className="sr-only">Önizlemesi olmayan dosya</span>
              </span>
            )}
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
            <span className="text-base font-semibold text-slate-900">Fiş fotoğrafını, PDF&apos;ini veya e-Fatura dosyasını buraya bırakın</span>
            <span className="text-sm text-slate-600">ya da tıklayıp seçin (JPG, PNG, WEBP, iPhone HEIC, PDF, e-Fatura XML / ZIP · en fazla 20 MB)</span>
            <span className="text-xs text-slate-500">
              Bir fotoğrafta birden çok fiş varsa her biri ayrı kaydedilir. e-Fatura XML&apos;i yapay zekâ kullanılmadan okunur.
            </span>
          </button>
        )}
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT_ATTR}
          className="sr-only"
          onChange={(e) => {
            pick(e.target.files?.[0] ?? null);
            e.target.value = "";
          }}
        />
      </div>

      <div className="flex flex-col gap-3">
        <MockScenarioSelect value={scenario} onChange={setScenario} disabled={analyzing} />
        <div className="space-y-2">
          <Button size="lg" className="w-full" icon={ScanLine} loading={analyzing} disabled={!file} onClick={analyze}>
            {analyzing ? "Kontrol ediliyor…" : "Fişi kontrol et"}
          </Button>
          {analyzing ? (
            <p className="flex items-start gap-2 text-sm text-brand-800" role="status">
              <span className="mt-1.5 size-2 shrink-0 animate-pulse rounded-full bg-brand-600" />
              {ANALYSIS_STEPS[step]}
            </p>
          ) : (
            <p className="flex items-center gap-1.5 text-xs text-slate-500">
              <Camera className="size-3.5" aria-hidden /> Kontrol yalnızca bu düğmeye basınca başlar.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
