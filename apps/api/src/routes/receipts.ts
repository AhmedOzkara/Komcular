import { createHash } from "node:crypto";
import { Router } from "express";
import multer from "multer";
import { config } from "../config";
import { analyzeReceipt } from "../core/adapter";
import { toCoreCompany } from "../db";
import { HttpError, badRequest, notFound } from "../http";
import { reconcileCompany } from "../reconcile";
import {
  bulkApprove,
  companyIdExists,
  createReceipt,
  decideReceipt,
  fingerprintsFor,
  getCompanyProfile,
  listReceipts,
} from "../repo";
import { RECEIPT_SOURCES, RECEIPT_STATUSES, type ReceiptSource, type ReceiptStatus } from "../types";

export const receiptsRouter = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxUploadBytes, files: 1 },
});

/** Dosya uzantısına/Content-Type'a güvenmeden içerikten görsel türünü tespit eder. */
function sniffImage(buf: Buffer): { mime: string; ext: string } | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: "image/jpeg", ext: "jpg" };
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { mime: "image/png", ext: "png" };
  }
  if (buf.length >= 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
    return { mime: "image/webp", ext: "webp" };
  }
  return null;
}

const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

// POST /api/receipts/analyze  (multipart: companyId, file, source?)
receiptsRouter.post("/analyze", upload.single("file"), async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const companyId = text(body.companyId);
  if (!companyId) throw badRequest("companyId zorunludur.");
  const company = getCompanyProfile(companyId);
  if (!company) throw notFound(`Mükellef bulunamadı: ${companyId}`);

  const source = (text(body.source) ?? "web_upload") as ReceiptSource;
  if (!RECEIPT_SOURCES.includes(source)) throw badRequest(`source şunlardan biri olmalı: ${RECEIPT_SOURCES.join(", ")}`);

  const file = req.file;
  if (!file?.buffer?.length) throw badRequest("Fiş görseli 'file' alanında gönderilmeli (jpg/png/webp).");
  const image = sniffImage(file.buffer);
  if (!image) throw new HttpError(415, "Sadece JPG, PNG veya WEBP görsel yüklenebilir.");

  const imageHash = createHash("sha256").update(file.buffer).digest("hex");
  let analysis;
  try {
    analysis = await analyzeReceipt(
      {
        imageBase64: file.buffer.toString("base64"),
        mimeType: image.mime,
        imageHash,
        company: toCoreCompany(company),
        existingFingerprints: fingerprintsFor(company.id),
      },
      file.originalname,
    );
  } catch (err) {
    console.error("[core] Fiş analizi başarısız:", err instanceof Error ? err.message : String(err));
    throw new HttpError(502, "Fiş analizi şu an yapılamadı (AI servisi yanıt vermedi). Lütfen tekrar deneyin.");
  }

  const receipt = createReceipt({ analysis, companyId: company.id, source, imageHash, image: file.buffer, ext: image.ext });
  reconcileCompany(company.id); // yeni fiş, ekstredeki "eksik belge" satırını kapatabilir
  res.json(receipt);
});

// GET /api/receipts?companyId=cmp_teknoyildiz&status=all  (status virgülle çoklu olabilir)
receiptsRouter.get("/", (req, res) => {
  const companyId = text(req.query.companyId);
  if (companyId && !companyIdExists(companyId)) throw notFound(`Mükellef bulunamadı: ${companyId}`);

  const statusParam = text(req.query.status) ?? "all";
  let statuses: ReceiptStatus[] | undefined;
  if (statusParam !== "all") {
    statuses = statusParam.split(",").map((s) => s.trim()) as ReceiptStatus[];
    const invalid = statuses.find((s) => !RECEIPT_STATUSES.includes(s));
    if (invalid) throw badRequest(`Geçersiz status: "${invalid}". Geçerli değerler: all, ${RECEIPT_STATUSES.join(", ")}`);
  }

  res.json({ receipts: listReceipts({ companyId, statuses }) });
});

// PATCH /api/receipts/:id/decision  { decision, overrideKkeg?, accountantNote? }
receiptsRouter.patch("/:id/decision", (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const decision = body.decision;
  if (decision !== "approved" && decision !== "rejected") {
    throw badRequest('decision "approved" veya "rejected" olmalı.');
  }
  if (body.overrideKkeg !== undefined && typeof body.overrideKkeg !== "boolean") {
    throw badRequest("overrideKkeg true/false olmalı.");
  }
  if (body.accountantNote != null && typeof body.accountantNote !== "string") {
    throw badRequest("accountantNote metin olmalı.");
  }
  const note = text(body.accountantNote);
  if (note && note.length > 1000) throw badRequest("accountantNote en fazla 1000 karakter olabilir.");

  const updated = decideReceipt(req.params.id, decision, body.overrideKkeg === true, note ?? null);
  if (!updated) throw notFound(`Fiş bulunamadı: ${req.params.id}`);
  reconcileCompany(updated.companyId); // reddedilen fiş eşleşme adayı olmaktan çıkar
  res.json(updated);
});

// POST /api/receipts/bulk-approve  { companyId, receiptIds[] }
receiptsRouter.post("/bulk-approve", (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const companyId = text(body.companyId);
  if (!companyId) throw badRequest("companyId zorunludur.");
  if (!companyIdExists(companyId)) throw notFound(`Mükellef bulunamadı: ${companyId}`);

  const ids = body.receiptIds;
  if (!Array.isArray(ids) || ids.length === 0 || ids.some((id) => typeof id !== "string")) {
    throw badRequest("receiptIds boş olmayan bir fiş kimliği dizisi olmalı.");
  }
  if (ids.length > 1000) throw badRequest("Tek seferde en fazla 1000 fiş onaylanabilir.");

  res.json(bulkApprove(companyId, ids as string[]));
});
