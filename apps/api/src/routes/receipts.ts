import { Router } from "express";
import multer from "multer";
import { config } from "../config";
import { HttpError, badRequest, notFound } from "../http";
import { SUPPORTED_UPLOADS_TEXT, analyzeAndStoreReceipts } from "../receiptPipeline";
import { reconcileCompany } from "../reconcile";
import { requireDecisionRole } from "../office";
import { bulkApprove, companyIdExists, decideReceipt, getCompanyProfile, listReceipts, undoDecision } from "../repo";
import { RECEIPT_SOURCES, RECEIPT_STATUSES, type ReceiptSource, type ReceiptStatus } from "../types";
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
