import { Router } from "express";
import multer from "multer";
import { badRequest, notFound } from "../http";
import {
  listStatements,
  loadDemoStatement,
  parseStatementCsv,
  reconcileCompany,
  restoreStatement,
  STATEMENT_RETENTION_HOURS,
  type ParsedStatement,
} from "../reconcile";
import { getCompanyProfile } from "../repo";
import { importParsedStatement, parseUploadedStatement } from "../statementUpload";
import { requestMissingReceipt } from "../whatsapp";

export const reconciliationRouter = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
});

const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

/** Multer dosya adını latin1 okur; tarayıcılar UTF-8 gönderir ("Hesap_Özeti.xlsx"). */
const fileNameOf = (file: Express.Multer.File | undefined) =>
  file?.originalname ? Buffer.from(file.originalname, "latin1").toString("utf8").replace(/[\\/]/g, "_") : null;

function requireCompany(companyId: string | undefined) {
  if (!companyId) throw badRequest("companyId zorunludur.");
  const company = getCompanyProfile(companyId);
  if (!company) throw notFound(`Mükellef bulunamadı: ${companyId}`);
  return company;
}

// POST /api/statements/upload
//   multipart/form-data: companyId, file (CSV, Excel veya dijital PDF ekstre)
//   VEYA JSON: { "companyId": "...", "useDemoStatement": true }
// Yeni ekstre geçerli ekstre olur; önceki 48 saat arşivde kalır (POST /api/statements/:id/restore ile geri alınır).
reconciliationRouter.post("/statements/upload", upload.single("file"), async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const company = requireCompany(text(body.companyId));

  const useDemo = body.useDemoStatement === true || body.useDemoStatement === "true";
  let parsed: ParsedStatement;
  let fileName: string | null;
  if (req.file?.buffer?.length) {
    parsed = await parseUploadedStatement(req.file.buffer, company.companyCardLast4);
    fileName = fileNameOf(req.file);
  } else if (useDemo) {
    parsed = parseStatementCsv(loadDemoStatement(company.id), company.companyCardLast4);
    fileName = "Örnek ekstre";
  } else {
    throw badRequest("Ekstre dosyası ('file' alanı: CSV, Excel veya PDF) veya { \"useDemoStatement\": true } gönderilmeli.");
  }

  const imported = importParsedStatement(company, parsed, fileName);
  res.json({
    ok: true,
    message: imported.message,
    imported: parsed.rows.length,
    skipped: parsed.skipped,
    statementId: imported.statement.id,
    previousStatement: imported.previous,
    ...imported.result,
    statement: imported.statement,
  });
});

// GET /api/statements?companyId=cmp_teknoyildiz → geçerli ekstre + geri alınabilir arşiv
reconciliationRouter.get("/statements", (req, res) => {
  const company = requireCompany(text(req.query.companyId));
  res.json({ retentionHours: STATEMENT_RETENTION_HOURS, ...listStatements(company.id) });
});

// POST /api/statements/:statementId/restore  { companyId } → arşivdeki ekstre yeniden geçerli olur
reconciliationRouter.post("/statements/:statementId/restore", (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const company = requireCompany(text(body.companyId) ?? text(req.query.companyId));
  const restored = restoreStatement(company.id, req.params.statementId);
  const result = reconcileCompany(company.id);
  const when = new Date(restored.uploadedAt).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul", dateStyle: "short", timeStyle: "short" });
  res.json({
    ok: true,
    message: `${when} tarihinde yüklenen ekstre geri alındı; mutabakat yeniden yapıldı. Yerine geçtiği ekstre ${STATEMENT_RETENTION_HOURS} saat saklanıyor.`,
    ...result,
  });
});

// POST /api/reconciliation/:txId/request-via-whatsapp
// Eksik belge için mükellefe 3 hızlı yanıt butonlu mesaj: Fatura Yükle / Şahsi Harcama - KKEG / Fiş Kayıp
reconciliationRouter.post("/reconciliation/:txId/request-via-whatsapp", async (req, res) => {
  const message = await requestMissingReceipt(req.params.txId);
  res.json({ ok: true, message });
});

// GET /api/reconciliation?companyId=cmp_teknoyildiz
// Her çağrıda güncel fişlerle yeniden eşleştirir (yeni gelen fiş eksik belgeyi kapatabilir).
reconciliationRouter.get("/reconciliation", (req, res) => {
  const companyId = text(req.query.companyId);
  if (!companyId) throw badRequest("companyId zorunludur.");
  res.json(reconcileCompany(companyId));
});
