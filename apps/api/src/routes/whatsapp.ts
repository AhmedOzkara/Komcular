import { Router } from "express";
import multer from "multer";
import { config } from "../config";
import { HttpError, badRequest, notFound, type RawBodyRequest } from "../http";
import { companyIdExists, getCompanyProfile } from "../repo";
import { WHATSAPP_BUTTON_ACTIONS, type WhatsAppButtonAction } from "../types";
import {
  applyButtonAction,
  handleWebhookPayload,
  listMessages,
  simulateIncomingDocument,
  verifyWebhookChallenge,
  verifyWebhookSignature,
} from "../whatsapp";

export const whatsappRouter = Router();

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxUploadBytes, files: 1 } });

const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

// GET /api/webhook/whatsapp — Meta webhook doğrulaması (hub.challenge düz metin olarak döner)
whatsappRouter.get("/webhook/whatsapp", (req, res) => {
  const challenge = verifyWebhookChallenge(req.query as Record<string, unknown>);
  if (challenge === null) throw new HttpError(403, "Webhook doğrulaması başarısız (hub.verify_token eşleşmedi).");
  res.type("text/plain").send(challenge);
});

// POST /api/webhook/whatsapp — gelen fotoğraf / buton / metin mesajları.
// Meta'ya hemen 200 döner; fiş analizi (AI) arka planda yapılır ve yanıt WhatsApp'tan gönderilir.
whatsappRouter.post("/webhook/whatsapp", (req, res) => {
  if (!verifyWebhookSignature((req as RawBodyRequest).rawBody, req.get("x-hub-signature-256"))) {
    throw new HttpError(401, "Geçersiz webhook imzası.");
  }
  res.status(200).json({ ok: true });
  void handleWebhookPayload(req.body);
});

// GET /api/whatsapp/messages?companyId=cmp_teknoyildiz — simülatör / mesaj günlüğü
whatsappRouter.get("/whatsapp/messages", (req, res) => {
  const companyId = text(req.query.companyId);
  if (!companyId) throw badRequest("companyId zorunludur.");
  if (!companyIdExists(companyId)) throw notFound(`Mükellef bulunamadı: ${companyId}`);
  res.json({ messages: listMessages(companyId) });
});

// POST /api/whatsapp/simulate-button { companyId, transactionId, action }
whatsappRouter.post("/whatsapp/simulate-button", async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const companyId = text(body.companyId);
  const transactionId = text(body.transactionId);
  const action = body.action as WhatsAppButtonAction;
  if (!companyId) throw badRequest("companyId zorunludur.");
  if (!transactionId) throw badRequest("transactionId zorunludur.");
  if (!WHATSAPP_BUTTON_ACTIONS.includes(action)) {
    throw badRequest(`action şunlardan biri olmalı: ${WHATSAPP_BUTTON_ACTIONS.join(", ")}`);
  }
  if (!companyIdExists(companyId)) throw notFound(`Mükellef bulunamadı: ${companyId}`);
  res.json(await applyButtonAction(companyId, transactionId, action, { simulated: true }));
});

// POST /api/whatsapp/simulate-document (multipart: companyId, file) — ekip onayı bekliyor.
// Simülatörden gönderilen dosya, gerçek WhatsApp'taki gibi içeriğine göre fiş, e-Fatura veya ekstre olarak işlenir.
whatsappRouter.post("/whatsapp/simulate-document", upload.single("file"), async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const companyId = text(body.companyId);
  if (!companyId) throw badRequest("companyId zorunludur.");
  const company = getCompanyProfile(companyId);
  if (!company) throw notFound(`Mükellef bulunamadı: ${companyId}`);
  if (!req.file?.buffer?.length) throw badRequest("Dosya 'file' alanında gönderilmeli.");
  const fileName = Buffer.from(req.file.originalname || "belge", "latin1").toString("utf8").replace(/[\\/]/g, "_").slice(0, 200);
  // İsteğe bağlı: simülatörde hangi numaradan gönderildiği (ör. şoför); mükellefe tanımlı numara olmalı.
  const senderDigits = (text(body.senderPhone) ?? "").replace(/\D/g, "");
  const sender = senderDigits ? company.whatsappPhones.find((p) => p.phone.replace(/\D/g, "") === senderDigits) : undefined;
  if (senderDigits && !sender) throw badRequest("senderPhone bu mükellefe tanımlı bir numara olmalı.");
  const result = await simulateIncomingDocument(company, req.file.buffer, fileName, sender?.label ?? null);
  res.json({ ok: result.kind !== "failed" && result.kind !== "unsupported", ...result });
});
