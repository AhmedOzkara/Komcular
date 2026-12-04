import { Router } from "express";
import multer from "multer";
import { badRequest, notFound } from "../http";
import { decodeCsv, loadDemoStatement, parseStatementCsv, reconcileCompany, replaceStatement } from "../reconcile";
import { getCompanyProfile } from "../repo";

export const reconciliationRouter = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1 },
});

const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

// POST /api/statements/upload
//   multipart/form-data: companyId, file (CSV)
//   VEYA JSON: { "companyId": "...", "useDemoStatement": true }
// Yeni ekstre, mükellefin önceki ekstresinin yerine geçer.
reconciliationRouter.post("/statements/upload", upload.single("file"), (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const companyId = text(body.companyId);
  if (!companyId) throw badRequest("companyId zorunludur.");
  const company = getCompanyProfile(companyId);
  if (!company) throw notFound(`Mükellef bulunamadı: ${companyId}`);

  const useDemo = body.useDemoStatement === true || body.useDemoStatement === "true";
  let csv: string;
  if (req.file?.buffer?.length) csv = decodeCsv(req.file.buffer);
  else if (useDemo) csv = loadDemoStatement(company.id);
  else throw badRequest("CSV dosyası ('file' alanı) veya { \"useDemoStatement\": true } gönderilmeli.");

  const { rows, skipped } = parseStatementCsv(csv, company.companyCardLast4);
  if (rows.length === 0) {
    throw badRequest(`Ekstrede işlenebilir harcama satırı bulunamadı (${skipped.length} satır atlandı).`);
  }

  replaceStatement(company.id, rows);
  const result = reconcileCompany(company.id);
  res.json({
    ok: true,
    message: `${rows.length} ekstre satırı yüklendi ve mutabakat yapıldı.`,
    imported: rows.length,
    skipped,
    ...result,
  });
});

// GET /api/reconciliation?companyId=cmp_teknoyildiz
// Her çağrıda güncel fişlerle yeniden eşleştirir (yeni gelen fiş eksik belgeyi kapatabilir).
reconciliationRouter.get("/reconciliation", (req, res) => {
  const companyId = text(req.query.companyId);
  if (!companyId) throw badRequest("companyId zorunludur.");
  res.json(reconcileCompany(companyId));
});
