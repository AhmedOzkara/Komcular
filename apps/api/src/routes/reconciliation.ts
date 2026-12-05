import { Router } from "express";
import multer from "multer";
import { extractPdfTextLines, UnsupportedUploadError } from "../core/adapter";
import { badRequest, HttpError, notFound } from "../http";
import {
  decodeCsv,
  loadDemoStatement,
  parseStatementCsv,
  parseStatementPdf,
  reconcileCompany,
  replaceStatement,
  type ParsedStatement,
} from "../reconcile";
import { getCompanyProfile } from "../repo";
import { requestMissingReceipt } from "../whatsapp";

export const reconciliationRouter = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
});

const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

const isPdf = (buf: Buffer) => buf.subarray(0, 5).toString("latin1") === "%PDF-";
/** .xlsx (zip) ve eski .xls (OLE) dosyaları. */
const isExcel = (buf: Buffer) =>
  buf.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])) || buf.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0]));

/** Dosya içeriğine göre: dijital PDF ekstre veya CSV. Excel için anlaşılır yönlendirme. */
async function parseUploadedStatement(buf: Buffer, companyCardLast4: string[]): Promise<ParsedStatement> {
  if (isExcel(buf)) {
    throw new HttpError(415, "Excel dosyası henüz desteklenmiyor. Ekstreyi bankanın internet şubesinden PDF veya CSV olarak indirin (Excel'de 'Farklı Kaydet → CSV' de olur).");
  }
  if (!isPdf(buf)) return parseStatementCsv(decodeCsv(buf), companyCardLast4);
  let lines;
  try {
    lines = await extractPdfTextLines(buf);
  } catch (err) {
    if (err instanceof UnsupportedUploadError) throw new HttpError(415, err.message);
    throw err;
  }
  if (!lines) throw new HttpError(415, "PDF ekstre okuma için services/core kurulu olmalı; şimdilik CSV yükleyin.");
  return parseStatementPdf(lines, companyCardLast4);
}

const SOURCE_FORMAT = { csv: "CSV", pdf: "PDF" } as const;

// POST /api/statements/upload
//   multipart/form-data: companyId, file (CSV veya dijital PDF ekstre)
//   VEYA JSON: { "companyId": "...", "useDemoStatement": true }
// Yeni ekstre, mükellefin önceki ekstresinin yerine geçer.
reconciliationRouter.post("/statements/upload", upload.single("file"), async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const companyId = text(body.companyId);
  if (!companyId) throw badRequest("companyId zorunludur.");
  const company = getCompanyProfile(companyId);
  if (!company) throw notFound(`Mükellef bulunamadı: ${companyId}`);

  const useDemo = body.useDemoStatement === true || body.useDemoStatement === "true";
  let parsed: ParsedStatement;
  if (req.file?.buffer?.length) parsed = await parseUploadedStatement(req.file.buffer, company.companyCardLast4);
  else if (useDemo) parsed = parseStatementCsv(loadDemoStatement(company.id), company.companyCardLast4);
  else throw badRequest("Ekstre dosyası ('file' alanı, CSV veya PDF) veya { \"useDemoStatement\": true } gönderilmeli.");

  const { rows, skipped, source } = parsed;
  if (rows.length === 0) {
    throw badRequest(`Ekstrede işlenebilir harcama satırı bulunamadı (${skipped.length} satır atlandı).`);
  }

  replaceStatement(company.id, rows);
  const result = reconcileCompany(company.id);
  const from = [source.bank, SOURCE_FORMAT[source.format]].filter(Boolean).join(" ");
  res.json({
    ok: true,
    message: `${from} ekstresinden ${rows.length} satır yüklendi ve mutabakat yapıldı.${source.totalMessage ? ` ${source.totalMessage}` : ""}`,
    imported: rows.length,
    skipped,
    statement: source,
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
