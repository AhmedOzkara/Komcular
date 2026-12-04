// Fiş görseli → (Muse Glimmer / mock) analiz → kayıt → ekstre mutabakatını yenile.
// Hem POST /api/receipts/analyze hem WhatsApp webhook'u bu akışı kullanır.
import { createHash } from "node:crypto";
import { analyzeReceipt } from "./core/adapter";
import { toCoreCompany } from "./db";
import { HttpError } from "./http";
import { reconcileCompany } from "./reconcile";
import { createReceipt, fingerprintsFor } from "./repo";
import type { CompanyProfile, ReceiptSource, StoredReceipt } from "./types";

/** Dosya uzantısına/Content-Type'a güvenmeden içerikten görsel türünü tespit eder. */
export function sniffImage(buf: Buffer): { mime: string; ext: string } | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: "image/jpeg", ext: "jpg" };
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { mime: "image/png", ext: "png" };
  }
  if (buf.length >= 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
    return { mime: "image/webp", ext: "webp" };
  }
  return null;
}

export async function analyzeAndStoreReceipt(args: {
  company: CompanyProfile;
  image: Buffer;
  /** Mock adapter senaryo ipucu olarak kullanır (dosya adı veya WhatsApp açıklaması). */
  fileName?: string;
  source: ReceiptSource;
}): Promise<StoredReceipt> {
  const { company, image, source } = args;
  const kind = sniffImage(image);
  if (!kind) throw new HttpError(415, "Sadece JPG, PNG veya WEBP görsel yüklenebilir.");

  const imageHash = createHash("sha256").update(image).digest("hex");
  let analysis;
  try {
    analysis = await analyzeReceipt(
      {
        imageBase64: image.toString("base64"),
        mimeType: kind.mime,
        imageHash,
        company: toCoreCompany(company),
        existingFingerprints: fingerprintsFor(company.id),
      },
      args.fileName,
    );
  } catch (err) {
    if (err instanceof HttpError) throw err; // ör. Muse sırası dolu → 503
    console.error("[core] Fiş analizi başarısız:", err instanceof Error ? err.message : String(err));
    throw new HttpError(502, "Fiş analizi şu an yapılamadı (AI servisi yanıt vermedi). Lütfen tekrar deneyin.");
  }

  const receipt = createReceipt({ analysis, companyId: company.id, source, imageHash, image, ext: kind.ext });
  reconcileCompany(company.id); // yeni fiş, ekstredeki "eksik belge" satırını kapatabilir
  return receipt;
}
