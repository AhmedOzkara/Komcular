import { Router } from "express";
import { config, isWhatsAppConfigured } from "../config";
import { activeAdapter } from "../core/adapter";
import { resetDemoData } from "../db";
import { authMode, requireOwner } from "../office";

export const systemRouter = Router();

systemRouter.get("/health", (_req, res) => {
  res.json({
    status: "ok",
    model: config.museModel,
    whatsappConfigured: isWhatsAppConfigured(),
    // Sözleşmeye ek, bilgi amaçlı: fiş analizinde gerçek services/core mu, mock mu kullanılıyor?
    coreAdapter: activeAdapter(),
  });
});

systemRouter.post("/demo/reset", (req, res) => {
  if (authMode() === "required") requireOwner(req); // üretimde yalnız büro sahibi
  resetDemoData();
  res.json({ ok: true, message: "Demo veritabanı sıfırlandı." });
});
