// Ekstre dosyası → ayrıştırma → kayıt → mutabakat. Hem web yüklemesi (POST /api/statements/upload) hem WhatsApp'tan
// gelen ekstre bu akışı kullanır.
import { extractPdfTextLines, UnsupportedUploadError } from "./core/adapter";
import { badRequest, HttpError } from "./http";
import {
  decodeCsv,
  parseStatementCsv,
  parseStatementPdf,
  parseStatementSheets,
  reconcileCompany,
  saveStatement,
  STATEMENT_RETENTION_HOURS,
  type ParsedStatement,
} from "./reconcile";
import { detectSpreadsheet, readSpreadsheet, SpreadsheetError } from "./spreadsheet";
import type { CompanyProfile, ReconciliationResult, StatementInfo } from "./types";

export const isPdf = (buf: Buffer) => buf.subarray(0, 5).toString("latin1") === "%PDF-";

/** Dosya içeriğine göre (uzantıya değil): dijital PDF, Excel (xlsx / xls / HTML / XML 2003) veya CSV. */
export async function parseUploadedStatement(buf: Buffer, companyCardLast4: string[]): Promise<ParsedStatement> {
  if (detectSpreadsheet(buf)) {
    let sheets;
    try {
      sheets = readSpreadsheet(buf);
    } catch (err) {
      if (err instanceof SpreadsheetError) throw new HttpError(415, err.message);
      throw err;
    }
    return parseStatementSheets(sheets, companyCardLast4);
  }
  if (!isPdf(buf)) return parseStatementCsv(decodeCsv(buf), companyCardLast4);
  let lines;
  try {
    lines = await extractPdfTextLines(buf);
  } catch (err) {
    if (err instanceof UnsupportedUploadError) throw new HttpError(415, err.message);
    throw err;
  }
  if (!lines) throw new HttpError(415, "PDF ekstre okuma için services/core kurulu olmalı; şimdilik CSV veya Excel yükleyin.");
  return parseStatementPdf(lines, companyCardLast4);
}

const SOURCE_FORMAT = { csv: "CSV", pdf: "PDF", excel: "Excel" } as const;

export interface ImportedStatement {
  parsed: ParsedStatement;
  statement: StatementInfo;
  previous: StatementInfo | null;
  result: ReconciliationResult;
  /** Müşaviri bilgilendiren özet ("Garanti BBVA PDF ekstresinden 12 satır yüklendi..."). */
  message: string;
}

/** Ayrıştırılmış ekstreyi geçerli ekstre yapar (önceki 48 saat arşivde kalır) ve mutabakatı yeniler. */
export function importParsedStatement(company: CompanyProfile, parsed: ParsedStatement, fileName: string | null): ImportedStatement {
  const { rows, skipped, source } = parsed;
  if (rows.length === 0) {
    throw badRequest(`Ekstrede işlenebilir harcama satırı bulunamadı (${skipped.length} satır atlandı).`);
  }
  const { statement, previous } = saveStatement(company.id, parsed, fileName);
  const result = reconcileCompany(company.id);
  const from = [source.bank, SOURCE_FORMAT[source.format]].filter(Boolean).join(" ");
  const keepNote = previous ? ` Önceki ekstre ${STATEMENT_RETENTION_HOURS} saat saklanıyor; gerekirse geri alabilirsiniz.` : "";
  return {
    parsed,
    statement: result.statement ?? statement,
    previous,
    result,
    message: `${from} ekstresinden ${rows.length} satır yüklendi ve mutabakat yapıldı.${source.totalMessage ? ` ${source.totalMessage}` : ""}${keepNote}`,
  };
}

export async function importStatementFile(company: CompanyProfile, buf: Buffer, fileName: string | null): Promise<ImportedStatement> {
  return importParsedStatement(company, await parseUploadedStatement(buf, company.companyCardLast4), fileName);
}
