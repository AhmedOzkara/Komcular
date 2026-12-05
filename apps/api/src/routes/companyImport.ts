import { Router } from "express";
import multer from "multer";
import { importCompanies, setupSuggestions } from "../companyImport";
import { HttpError, badRequest } from "../http";
import { currentUser } from "../office";

export const companyImportRouter = Router();

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });

// POST /api/companies/import (multipart: file, dryRun=true|false) → önizleme ya da kayıt
companyImportRouter.post("/import", upload.single("file"), (req, res) => {
  if (currentUser(req).role === "staff") throw new HttpError(403, "Mükellef listesini büro sahibi ya da mali müşavir içe alır.");
  if (!req.file?.buffer?.length) throw badRequest("Excel ya da CSV dosyası ('file' alanı) gönderilmeli.");
  const dryRun = String(req.body?.dryRun ?? req.query.dryRun ?? "true") !== "false";
  res.json(importCompanies(req.file.buffer, dryRun));
});

// GET /api/companies/:id/setup-suggestions → ekstrede görülen kartlar, fişlerde görülen kayıtsız plakalar
companyImportRouter.get("/:id/setup-suggestions", (req, res) => {
  res.json(setupSuggestions(req.params.id));
});
