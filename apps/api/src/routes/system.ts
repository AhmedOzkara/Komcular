import { Router } from "express";
import { config, isWhatsAppConfigured } from "../config";
import { activeAdapter } from "../core/adapter";
import { resetDemoData } from "../db";
import { HttpError } from "../http";
import { authMode, currentUser, hasRegisteredOffice, requireOwner } from "../office";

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
  else if (currentUser(req).role === "staff") throw new HttpError(403, "Örnek verileri yalnız büro sahibi ya da mali müşavir sıfırlayabilir.");
  // Sıfırlama tüm mükellefleri, belgeleri ve kullanıcıları siler: kayıtlı büroda gerçek veriyi ve sahibinin hesabını
  // silerdi. Örnek veriler yalnız kayıt olmadan önce (deneme turunda) sıfırlanır.
  if (hasRegisteredOffice()) {
    throw new HttpError(409, "Bu kurulumda kayıtlı bir büro var; örnek veriler sıfırlanamaz (gerçek mükellefleriniz ve hesabınız silinirdi).");
  }
  resetDemoData();
  res.json({ ok: true, message: "Demo veritabanı sıfırlandı." });
});
