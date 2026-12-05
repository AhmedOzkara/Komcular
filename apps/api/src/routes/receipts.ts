import { Router } from "express";
import multer from "multer";
import { config } from "../config";
import { HttpError, badRequest, notFound } from "../http";
import { SUPPORTED_UPLOADS_TEXT, analyzeAndStoreReceipts } from "../receiptPipeline";
import { reconcileCompany } from "../reconcile";
import { CorrectionRejectedError, correctReceipt } from "../core/adapter";
import { toCoreCompany } from "../db";
import { currentUser, requireDecisionRole } from "../office";
import {
  bulkApprove, companyIdExists, decideReceipt, fingerprintsFor, getCompanyProfile, getReceipt, listReceipts, saveCorrectedReceipt, undoDecision,
} from "../repo";
import {
  RECEIPT_SOURCES, RECEIPT_STATUSES, type CorrectionField, type ReceiptAnalysisResult, type ReceiptCorrectionEntry, type ReceiptFlag,
  type ReceiptSource, type ReceiptStatus,
} from "../types";
import { notifyReceiptAnalyzed } from "../whatsapp";

export const receiptsRouter = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxUploadBytes, files: 1 },
});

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
  if (!file?.buffer?.length) throw badRequest(`Fiş 'file' alanında gönderilmeli (${SUPPORTED_UPLOADS_TEXT}).`);

  const [receipt, ...additionalReceipts] = await analyzeAndStoreReceipts({ company, image: file.buffer, fileName: file.originalname, source });
  for (const stored of [receipt, ...additionalReceipts]) await notifyReceiptAnalyzed(stored, company); // WhatsApp sohbeti / otomatik uyarı
  // Bir fotoğrafta birden çok fiş veya çok sayfalı PDF: ilk fiş yanıtın kendisidir, diğerleri additionalReceipts'te.
  res.json(additionalReceipts.length > 0 ? { ...receipt, additionalReceipts } : receipt);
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
  const user = requireDecisionRole(req);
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

  const updated = decideReceipt(req.params.id, decision, body.overrideKkeg === true, note ?? null, user.name);
  if (!updated) throw notFound(`Fiş bulunamadı: ${req.params.id}`);
  reconcileCompany(updated.companyId); // reddedilen fiş eşleşme adayı olmaktan çıkar
  res.json(updated);
});

// ---------------------------------------------------------------- müşavir düzeltmesi (#33)

const FIELD_LABEL: Record<CorrectionField, string> = {
  documentType: "belge türü",
  merchantName: "satıcı adı",
  merchantVkn: "satıcı VKN",
  receiptNo: "fiş no",
  receiptDate: "tarih",
  plateDetected: "plaka",
  paymentMethod: "ödeme şekli",
  cardLast4: "kart",
  lineItems: "kalemler",
};
const CORRECTION_FIELDS = Object.keys(FIELD_LABEL) as CorrectionField[];

function nonEmpty(v: unknown, label: string, max: number): string {
  if (typeof v !== "string" || !v.trim()) throw badRequest(`${label} boş olamaz.`);
  if (v.trim().length > max) throw badRequest(`${label} en fazla ${max} karakter olabilir.`);
  return v.trim();
}

const optionalNumber = (v: unknown, label: string): number | undefined => {
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "number" || !Number.isFinite(v)) throw badRequest(`${label} sayı olmalı.`);
  return v;
};

/** Biçim denetimi burada; anlam denetimi (KDV oranı, kategori, karekod alanları) core'da. */
function parseCorrection(body: Record<string, unknown>): Record<string, unknown> {
  const unknown = Object.keys(body).filter((k) => k !== "accountantNote" && !CORRECTION_FIELDS.includes(k as CorrectionField));
  if (unknown.length) throw badRequest(`Bilinmeyen alan: ${unknown.join(", ")}. Düzeltilebilen alanlar: ${CORRECTION_FIELDS.join(", ")}`);
  const out: Record<string, unknown> = {};
  if (body.documentType !== undefined) out.documentType = nonEmpty(body.documentType, "Belge türü", 20);
  if (body.merchantName !== undefined) out.merchantName = nonEmpty(body.merchantName, "Satıcı adı", 200);
  if (body.merchantVkn !== undefined) {
    const vkn = nonEmpty(body.merchantVkn, "Satıcı VKN", 20).replace(/\s/g, "");
    if (!/^\d{10,11}$/.test(vkn)) throw badRequest("Satıcı VKN 10 haneli VKN ya da 11 haneli TCKN olmalı.");
    out.merchantVkn = vkn;
  }
  if (body.receiptNo !== undefined) out.receiptNo = nonEmpty(body.receiptNo, "Fiş no", 50);
  if (body.receiptDate !== undefined) {
    const date = nonEmpty(body.receiptDate, "Tarih", 10);
    const parsed = new Date(`${date}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
      throw badRequest("Tarih YYYY-AA-GG biçiminde geçerli bir gün olmalı.");
    }
    out.receiptDate = date;
  }
  if (body.plateDetected !== undefined) {
    const plate = body.plateDetected === null ? "" : nonEmpty(body.plateDetected, "Plaka", 15);
    out.plateDetected = plate ? plate.toLocaleUpperCase("tr-TR").replace(/\s+/g, " ") : null;
  }
  if (body.paymentMethod !== undefined) out.paymentMethod = nonEmpty(body.paymentMethod, "Ödeme şekli", 20);
  if (body.cardLast4 !== undefined) {
    if (body.cardLast4 !== null && (typeof body.cardLast4 !== "string" || !/^\d{4}$/.test(body.cardLast4))) {
      throw badRequest("cardLast4 4 haneli olmalı ya da null.");
    }
    out.cardLast4 = body.cardLast4;
  }
  if (body.lineItems !== undefined) {
    if (!Array.isArray(body.lineItems) || body.lineItems.length === 0 || body.lineItems.length > 100) {
      throw badRequest("lineItems 1 ile 100 arasında satır içermeli.");
    }
    out.lineItems = body.lineItems.map((raw, i) => {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw badRequest(`${i + 1}. satır nesne olmalı.`);
      const line = raw as Record<string, unknown>;
      const at = `${i + 1}. satır`;
      const quantity = optionalNumber(line.quantity, `${at} miktar`);
      if (quantity !== undefined && quantity <= 0) throw badRequest(`${at}: miktar sıfırdan büyük olmalı.`);
      const grossAmount = optionalNumber(line.grossAmount, `${at} tutar`);
      const netAmount = optionalNumber(line.netAmount, `${at} net tutar`);
      if (grossAmount === undefined && netAmount === undefined) throw badRequest(`${at}: grossAmount (KDV dahil) ya da netAmount verilmeli.`);
      const vatRate = optionalNumber(line.vatRate, `${at} KDV oranı`);
      if (vatRate === undefined) throw badRequest(`${at}: vatRate zorunlu.`);
      return {
        description: nonEmpty(line.description, `${at} açıklama`, 200),
        quantity: quantity ?? null,
        ...(grossAmount !== undefined ? { grossAmount } : { netAmount }),
        vatRate,
        category: nonEmpty(line.category, `${at} kategori`, 20),
      };
    });
  }
  return out;
}

// PATCH /api/receipts/:id/fields?preview=true  { ...düzeltilen alanlar, accountantNote? }
// Vergi motoru düzeltilmiş veriyle yeniden çalışır; Muse çağrılmaz. preview=true kaydetmeden sonucu döner.
receiptsRouter.patch("/:id/fields", async (req, res) => {
  const user = currentUser(req);
  const body = (req.body ?? {}) as Record<string, unknown>;
  if (typeof body !== "object" || Array.isArray(body)) throw badRequest("JSON gövde bekleniyor.");
  const previous = getReceipt(req.params.id);
  if (!previous) throw notFound(`Fiş bulunamadı: ${req.params.id}`);
  if (previous.status === "approved" || previous.status === "rejected") {
    throw new HttpError(409, "Karar verilmiş fiş düzeltilemez; önce kararı geri alın.");
  }
  if (body.accountantNote != null && typeof body.accountantNote !== "string") throw badRequest("accountantNote metin olmalı.");
  const note = text(body.accountantNote) ?? null;
  if (note && note.length > 500) throw badRequest("accountantNote en fazla 500 karakter olabilir.");
  const correction = parseCorrection(body);
  if (Object.keys(correction).length === 0) throw badRequest("Düzeltilecek en az bir alan gönderin.");

  const company = getCompanyProfile(previous.companyId)!;
  const { accountantNote: _note, decidedAt: _at, decidedBy: _by, ...analysis } = previous;
  let outcome;
  try {
    outcome = await correctReceipt(
      {
        imageBase64: "",
        mimeType: "",
        imageHash: previous.imageHash,
        company: toCoreCompany(company),
        existingFingerprints: fingerprintsFor(company.id).filter((f) => f.receiptId !== previous.id),
      },
      analysis as ReceiptAnalysisResult,
      correction,
    );
  } catch (err) {
    if (err instanceof CorrectionRejectedError) throw badRequest(err.message);
    throw err;
  }
  if (!outcome) throw new HttpError(503, "Düzeltme için services/core kurulu olmalı.");

  const at = new Date().toISOString();
  const corrections: ReceiptCorrectionEntry[] = [
    ...(previous.corrections ?? []),
    ...outcome.changes.map((c) => ({ field: c.field as CorrectionField, from: c.from, to: c.to, at, by: user.name, note })),
  ];
  const fields = [...new Set(corrections.map((c) => c.field))].map((f) => FIELD_LABEL[f]);
  const flag: ReceiptFlag = { code: "MANUAL_CORRECTION", severity: "info", message: `Müşavir düzeltti: ${fields.join(", ")}.` };
  const corrected: ReceiptAnalysisResult = { ...outcome.result, flags: [...outcome.result.flags, flag], corrections };

  if (req.query.preview === "true") {
    res.json({ ...corrected, accountantNote: previous.accountantNote, decidedAt: null, decidedBy: null });
    return;
  }
  const saved = saveCorrectedReceipt(corrected);
  reconcileCompany(saved.companyId); // tarih, tutar veya kart değiştiyse ekstre eşleşmesi yenilenir
  res.json(saved);
});

// POST /api/receipts/:id/undo-decision  (gövde yok)
// Müşavirin son kararını (onay / KKEG / ret) geri alır; fiş karardan önceki haline döner.
receiptsRouter.post("/:id/undo-decision", (req, res) => {
  requireDecisionRole(req);
  const result = undoDecision(req.params.id);
  if (!result.ok && result.reason === "not_found") throw notFound(`Fiş bulunamadı: ${req.params.id}`);
  if (!result.ok) throw new HttpError(409, "Bu fişte geri alınacak bir karar yok.");
  reconcileCompany(result.receipt.companyId); // geri alınan ret, fişi yeniden eşleşme adayı yapar
  res.json(result.receipt);
});

// POST /api/receipts/bulk-approve  { companyId, receiptIds[] }
receiptsRouter.post("/bulk-approve", (req, res) => {
  const user = requireDecisionRole(req);
  const body = (req.body ?? {}) as Record<string, unknown>;
  const companyId = text(body.companyId);
  if (!companyId) throw badRequest("companyId zorunludur.");
  if (!companyIdExists(companyId)) throw notFound(`Mükellef bulunamadı: ${companyId}`);

  const ids = body.receiptIds;
  if (!Array.isArray(ids) || ids.length === 0 || ids.some((id) => typeof id !== "string")) {
    throw badRequest("receiptIds boş olmayan bir fiş kimliği dizisi olmalı.");
  }
  if (ids.length > 1000) throw badRequest("Tek seferde en fazla 1000 fiş onaylanabilir.");

  res.json(bulkApprove(companyId, ids as string[], user.name));
});
