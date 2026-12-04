// Veri erişim katmanı: şirketler ve fişler.
import fs from "node:fs";
import path from "node:path";
import { config } from "./config";
import { applyFullKkeg } from "./core/journal";
import { db, insertCompany, insertReceipt, nowIso } from "./db";
import { HttpError } from "./http";
import type {
  Company,
  CompanyCounts,
  CompanyProfile,
  LedgerType,
  ReceiptAnalysisResult,
  ReceiptFingerprint,
  ReceiptSource,
  ReceiptStatus,
  StoredReceipt,
  Vehicle,
} from "./types";

// ---------------------------------------------------------------- Şirketler

interface CompanyRow {
  id: string;
  name: string;
  vkn: string;
  nace_code: string;
  nace_description: string;
  ledger_type: LedgerType;
  whatsapp_phone: string | null;
  company_card_last4: string;
  vehicles: string;
}

const rowToProfile = (r: CompanyRow): CompanyProfile => ({
  id: r.id,
  name: r.name,
  vkn: r.vkn,
  naceCode: r.nace_code,
  naceDescription: r.nace_description,
  ledgerType: r.ledger_type,
  whatsappPhone: r.whatsapp_phone,
  companyCardLast4: JSON.parse(r.company_card_last4) as string[],
  vehicles: JSON.parse(r.vehicles) as Vehicle[],
});

export function getCompanyProfile(id: string): CompanyProfile | undefined {
  const row = db.prepare("SELECT * FROM companies WHERE id = ?").get(id) as CompanyRow | undefined;
  return row && rowToProfile(row);
}

export function findCompanyByVkn(vkn: string): CompanyProfile | undefined {
  const row = db.prepare("SELECT * FROM companies WHERE vkn = ?").get(vkn) as CompanyRow | undefined;
  return row && rowToProfile(row);
}

export const companyIdExists = (id: string): boolean => !!db.prepare("SELECT 1 FROM companies WHERE id = ?").get(id);

/**
 * KDV kapanış yüzdesi = müşavirin karara bağladığı (onay/red) fişler
 * / (tüm fişler + fişi gelmemiş ekstre satırları).
 */
function summarize(profile: CompanyProfile, byStatus: Map<ReceiptStatus, number>, missing: number): Company {
  const count = (s: ReceiptStatus) => byStatus.get(s) ?? 0;
  const counts: CompanyCounts = {
    preApproved: count("pre_approved"),
    needsReview: count("needs_review"),
    invalid: count("invalid"),
    approved: count("approved"),
    missingStatements: missing,
  };
  const closed = count("approved") + count("rejected");
  const total = [...byStatus.values()].reduce((a, b) => a + b, 0) + missing;
  return { ...profile, kdvClosingPercent: total ? Math.round((closed * 100) / total) : 0, counts };
}

export function listCompanies(): Company[] {
  const rows = db.prepare("SELECT * FROM companies ORDER BY created_at, rowid").all() as CompanyRow[];
  const statusRows = db
    .prepare("SELECT company_id, status, COUNT(*) AS n FROM receipts GROUP BY company_id, status")
    .all() as Array<{ company_id: string; status: ReceiptStatus; n: number }>;
  const missingRows = db
    .prepare(
      `SELECT company_id, COUNT(*) AS n FROM statement_transactions
       WHERE reconciliation_status = 'missing_receipt' GROUP BY company_id`,
    )
    .all() as Array<{ company_id: string; n: number }>;

  const byCompany = new Map<string, Map<ReceiptStatus, number>>();
  for (const r of statusRows) {
    if (!byCompany.has(r.company_id)) byCompany.set(r.company_id, new Map());
    byCompany.get(r.company_id)!.set(r.status, r.n);
  }
  const missing = new Map(missingRows.map((r) => [r.company_id, r.n]));

  return rows.map((row) =>
    summarize(rowToProfile(row), byCompany.get(row.id) ?? new Map(), missing.get(row.id) ?? 0),
  );
}

export function getCompany(id: string): Company | undefined {
  return listCompanies().find((c) => c.id === id);
}

export function createCompany(profile: CompanyProfile): void {
  insertCompany(profile);
}

export function updateCompany(profile: CompanyProfile): void {
  db.prepare(
    `UPDATE companies SET name = @name, nace_code = @naceCode, nace_description = @naceDescription,
       ledger_type = @ledgerType, whatsapp_phone = @whatsappPhone,
       company_card_last4 = @companyCardLast4, vehicles = @vehicles
     WHERE id = @id`,
  ).run({
    ...profile,
    companyCardLast4: JSON.stringify(profile.companyCardLast4),
    vehicles: JSON.stringify(profile.vehicles),
  });
}

// ---------------------------------------------------------------- Fişler

interface ReceiptRow {
  seq: number;
  id: string;
  company_id: string;
  status: ReceiptStatus;
  data: string;
  original_data: string;
  accountant_note: string | null;
  decided_at: string | null;
}

const rowToReceipt = (r: ReceiptRow): StoredReceipt => ({
  ...(JSON.parse(r.data) as ReceiptAnalysisResult),
  id: r.id,
  companyId: r.company_id,
  status: r.status,
  accountantNote: r.accountant_note,
  decidedAt: r.decided_at,
});

export function listReceipts(filter: { companyId?: string; statuses?: ReceiptStatus[]; excludeOriginallyInvalid?: boolean }): StoredReceipt[] {
  const where: string[] = [];
  const params: Record<string, string> = {};
  if (filter.companyId) {
    where.push("company_id = @companyId");
    params.companyId = filter.companyId;
  }
  if (filter.statuses?.length) {
    where.push(`status IN (${filter.statuses.map((_, i) => `@s${i}`).join(", ")})`);
    filter.statuses.forEach((s, i) => (params[`s${i}`] = s));
  }
  if (filter.excludeOriginallyInvalid) {
    where.push("json_extract(original_data, '$.status') IS NOT 'invalid'");
  }
  const sql = `SELECT * FROM receipts ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
               ORDER BY created_at DESC, seq DESC`;
  return (db.prepare(sql).all(params) as ReceiptRow[]).map(rowToReceipt);
}

export function getReceipt(id: string): StoredReceipt | undefined {
  const row = db.prepare("SELECT * FROM receipts WHERE id = ?").get(id) as ReceiptRow | undefined;
  return row && rowToReceipt(row);
}

export function fingerprintsFor(companyId: string): ReceiptFingerprint[] {
  const rows = db
    .prepare(
      `SELECT id, image_hash, merchant_vkn, receipt_date, receipt_no, grand_total
       FROM receipts WHERE company_id = ? ORDER BY seq`,
    )
    .all(companyId) as Array<{
    id: string;
    image_hash: string;
    merchant_vkn: string | null;
    receipt_date: string | null;
    receipt_no: string | null;
    grand_total: number;
  }>;
  return rows.map((r) => ({
    receiptId: r.id,
    imageHash: r.image_hash,
    merchantVkn: r.merchant_vkn ?? "",
    receiptDate: r.receipt_date ?? "",
    receiptNo: r.receipt_no ?? "",
    grandTotal: r.grand_total,
  }));
}

/** Analiz sonucunu kaydeder: rcp_<seq> kimliğini ayırır, görseli uploads/ altına yazar. */
export function createReceipt(args: {
  analysis: ReceiptAnalysisResult;
  companyId: string;
  source: ReceiptSource;
  imageHash: string;
  image: Buffer;
  ext: string;
}): StoredReceipt {
  return db.transaction(() => {
    const { next } = db.prepare("SELECT COALESCE(MAX(seq), 1000) + 1 AS next FROM receipts").get() as { next: number };
    const id = `rcp_${next}`;
    const fileName = `${id}.${args.ext}`;
    const receipt: ReceiptAnalysisResult = {
      ...args.analysis,
      id,
      companyId: args.companyId,
      source: args.source,
      imageUrl: `/uploads/${fileName}`,
      imageHash: args.imageHash,
      currency: args.analysis.currency || "TRY",
      createdAt: nowIso(),
    };
    insertReceipt(next, receipt, { status: receipt.status, accountantNote: null, decidedAt: null });
    // Dosya en son yazılır: yazma hata verirse kayıt da geri alınır.
    fs.mkdirSync(config.uploadsDir, { recursive: true });
    fs.writeFileSync(path.join(config.uploadsDir, fileName), args.image);
    return { ...receipt, accountantNote: null, decidedAt: null };
  })();
}

const invalidApprovalMessage = "Hatalı fiş onaylanamaz. Geçerli belgeyi yeniden yükleyin.";

/**
 * Müşavir kararı. overrideKkeg=true → belgenin tamamı 689 KKEG; false → motorun ilk çıktısına dönülür
 * (böylece "KKEG Yap" kararı geri alınabilir).
 */
export function decideReceipt(
  id: string,
  decision: "approved" | "rejected",
  overrideKkeg: boolean,
  accountantNote: string | null,
): StoredReceipt | undefined {
  const row = db.prepare("SELECT * FROM receipts WHERE id = ?").get(id) as ReceiptRow | undefined;
  if (!row) return undefined;
  const original = JSON.parse(row.original_data) as ReceiptAnalysisResult;
  if (decision === "approved" && (row.status === "invalid" || original.status === "invalid")) {
    throw new HttpError(409, invalidApprovalMessage);
  }
  const company = getCompanyProfile(row.company_id)!;
  const data = decision === "approved" && overrideKkeg ? applyFullKkeg(original, company.ledgerType, company.companyCardLast4) : original;

  db.prepare(
    `UPDATE receipts SET status = @status, data = @data, accountant_note = @note, decided_at = @decidedAt
     WHERE id = @id`,
  ).run({ id, status: decision, data: JSON.stringify(data), note: accountantNote, decidedAt: nowIso() });
  return getReceipt(id);
}

export interface BulkApproveResult {
  ok: true;
  approvedCount: number;
  approvedIds: string[];
  skipped: Array<{ id: string; reason: string }>;
}

/** Sadece ilgili şirkete ait ve "pre_approved" durumdaki fişler onaylanır. */
export function bulkApprove(companyId: string, receiptIds: string[]): BulkApproveResult {
  return db.transaction(() => {
    const result: BulkApproveResult = { ok: true, approvedCount: 0, approvedIds: [], skipped: [] };
    const select = db.prepare(
      "SELECT company_id, status, json_extract(original_data, '$.status') AS original_status FROM receipts WHERE id = ?",
    );
    const approve = db.prepare(
      `UPDATE receipts SET status = 'approved', accountant_note = @note, decided_at = @decidedAt WHERE id = @id`,
    );
    const decidedAt = nowIso();
    for (const id of new Set(receiptIds)) {
      const row = select.get(id) as (Pick<ReceiptRow, "company_id" | "status"> & { original_status: ReceiptStatus | null }) | undefined;
      if (!row || row.company_id !== companyId) {
        result.skipped.push({ id, reason: "Bu mükellefe ait fiş bulunamadı." });
      } else if (row.status === "invalid" || row.original_status === "invalid") {
        result.skipped.push({ id, reason: invalidApprovalMessage });
      } else if (row.status !== "pre_approved") {
        result.skipped.push({ id, reason: `Sadece ön onaylı fişler toplu onaylanabilir (mevcut durum: ${row.status}).` });
      } else {
        approve.run({ id, note: "Ön onaylı havuzdan toplu onaylandı.", decidedAt });
        result.approvedIds.push(id);
      }
    }
    result.approvedCount = result.approvedIds.length;
    return result;
  })();
}
