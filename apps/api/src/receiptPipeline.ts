// Fiş görseli / PDF → (Muse Glimmer / mock) analiz → kayıt → ekstre mutabakatını yenile.
// Hem POST /api/receipts/analyze hem WhatsApp webhook'u bu akışı kullanır.
import { createHash } from "node:crypto";
import { UnsupportedUploadError, analyzeEInvoices, analyzeReceipts, prepareUpload } from "./core/adapter";
import { toCoreCompany } from "./db";
import { HttpError } from "./http";
import { eInvoiceFiles, eInvoicePreviewSvg, type EInvoiceFile } from "./incomingDocument";
import { reconcileCompany } from "./reconcile";
import { createReceipt, fingerprintsFor } from "./repo";
import type { CompanyProfile, ReceiptSource, StoredReceipt } from "./types";

export const SUPPORTED_UPLOADS_TEXT = "JPG, PNG, WEBP, HEIC (iPhone) fotoğraf, PDF veya e-Fatura / e-Arşiv XML (ZIP)";

/** Dosya uzantısına/Content-Type'a güvenmeden içerikten dosya türünü tespit eder. */
export function sniffImage(buf: Buffer): { mime: string; ext: string } | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: "image/jpeg", ext: "jpg" };
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { mime: "image/png", ext: "png" };
  }
  if (buf.length >= 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
    return { mime: "image/webp", ext: "webp" };
  }
  // iPhone fotoğrafı (HEIC/HEIF) ve PDF: services/core görsele çevirir.
  if (buf.length >= 12 && buf.toString("ascii", 4, 8) === "ftyp") return { mime: "image/heic", ext: "heic" };
  if (buf.subarray(0, 1024).includes("%PDF-")) return { mime: "application/pdf", ext: "pdf" };
  return null;
}

const extensions: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

/**
 * Yüklemedeki tüm fişleri analiz edip kaydeder. Bir fotoğrafta birden çok fiş veya çok sayfalı PDF birden çok
 * kayıt üretebilir; ilk kayıt yüklemenin ana fişidir. Kayıtların hepsi aynı önizleme görselini paylaşır.
 */
export async function analyzeAndStoreReceipts(args: {
  company: CompanyProfile;
  image: Buffer;
  /** Mock adapter senaryo ipucu olarak kullanır (dosya adı veya WhatsApp açıklaması). */
  fileName?: string;
  source: ReceiptSource;
}): Promise<StoredReceipt[]> {
  const { company, image, source } = args;
  const einvoices = eInvoiceFiles(image, args.fileName);
  if (einvoices) return storeEInvoices(company, einvoices, source);
  const kind = sniffImage(image);
  if (!kind) throw new HttpError(415, `Sadece ${SUPPORTED_UPLOADS_TEXT} yüklenebilir.`);

  let prepared;
  try {
    prepared = await prepareUpload(image);
  } catch (err) {
    if (err instanceof UnsupportedUploadError) throw new HttpError(415, err.message);
    throw err;
  }
  if (!prepared && !extensions[kind.mime]) {
    throw new HttpError(415, "PDF ve HEIC dosyaları için services/core kurulu olmalı; fişin JPG/PNG fotoğrafını yükleyin.");
  }
  // Saklanan ve arayüzde gösterilen görsel: PDF'in ilk sayfası, HEIC'in JPEG'i ya da düzeltilmiş fotoğraf.
  const preview = prepared?.pages[0] ?? { bytes: image, mimeType: kind.mime };

  const imageHash = createHash("sha256").update(image).digest("hex");
  let analyses;
  try {
    analyses = await analyzeReceipts(
      {
        imageBase64: preview.bytes.toString("base64"),
        mimeType: preview.mimeType,
        imageHash,
        company: toCoreCompany(company),
        existingFingerprints: fingerprintsFor(company.id),
      },
      args.fileName,
      prepared ?? undefined,
    );
  } catch (err) {
    if (err instanceof HttpError) throw err; // ör. Muse sırası dolu → 503
    console.error("[core] Fiş analizi başarısız:", err instanceof Error ? err.message : String(err));
    throw new HttpError(502, "Fiş analizi şu an yapılamadı (AI servisi yanıt vermedi). Lütfen tekrar deneyin.");
  }

  const ext = extensions[preview.mimeType] ?? "jpg";
  const receipts = analyses.map((analysis) =>
    createReceipt({ analysis, companyId: company.id, source, imageHash, image: preview.bytes, ext }),
  );
  reconcileCompany(company.id); // yeni fiş, ekstredeki "eksik belge" satırını kapatabilir
  return receipts;
}

/**
 * e-Fatura / e-Arşiv XML (veya ZIP içindeki XML'ler): yapay zekâ çağrılmaz, Muse kuyruğuna da girmez. Her fatura ayrı
 * kayıt olur; önizleme görseli faturadan üretilen SVG'dir. Okunamayan dosyalar ilk kaydın uyarılarında listelenir.
 */
async function storeEInvoices(company: CompanyProfile, files: EInvoiceFile[], source: ReceiptSource): Promise<StoredReceipt[]> {
  const analysis = await analyzeEInvoices(
    {
      imageBase64: "",
      mimeType: "application/xml",
      imageHash: "",
      company: toCoreCompany(company),
      existingFingerprints: fingerprintsFor(company.id),
    },
    files,
  );
  if (!analysis) throw new HttpError(415, "e-Fatura XML okuma için services/core kurulu olmalı.");
  if (analysis.results.length === 0) {
    const reasons = analysis.errors.map((e) => `${e.name}: ${e.message}`).slice(0, 3).join(" · ");
    throw new HttpError(415, `e-Fatura okunamadı. ${reasons}`);
  }
  if (analysis.errors.length > 0) {
    const first = analysis.results[0];
    const names = analysis.errors.map((e) => `${e.name} (${e.message})`).slice(0, 5).join(", ");
    first.flags = [
      ...first.flags,
      { code: "EINVOICE_FILES_SKIPPED", severity: "warning", message: `Pakette okunamayan ${analysis.errors.length} dosya var: ${names}.` },
    ];
    if (first.status === "pre_approved") first.status = "needs_review";
  }
  const receipts = analysis.results.map((result) =>
    createReceipt({ analysis: result, companyId: company.id, source, imageHash: result.imageHash, image: eInvoicePreviewSvg(result), ext: "svg" }),
  );
  reconcileCompany(company.id); // yeni fatura ekstredeki "eksik belge" satırını kapatabilir
  return receipts;
}
