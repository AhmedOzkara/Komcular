// Banka / kredi kartı ekstre mutabakatı: CSV ayrıştırma + puanlamalı fiş eşleştirme.
// Tamamen deterministik koddur; AI'a matematik yaptırılmaz.
//
// Puanlama (en fazla 100):
//   Tutar birebir +50  |  taksit tutarı × taksit sayısı ≈ fiş toplamı +45
//   Tarih aynı gün +30 |  1–3 gün provizyon kayması +20 (taksitte n. ay kaydırılır)
//   Satıcı adı eşleşmesi +20
//   ≥ 80 → matched, 50–79 → possible_match, eşleşme yok → missing_receipt
// Ödeme tipi: nakit satır → cash_100; şahsi kart / şirkete kayıtsız kart → personal_card_331.
import fs from "node:fs";
import path from "node:path";
import { config } from "./config";
import { formatTL, toKurus } from "./core/journal";
import { db, nowIso } from "./db";
import { badRequest, notFound } from "./http";
import { getCompanyProfile, listReceipts } from "./repo";
import type {
  ReconciliationResolution,
  ReconciliationResult,
  ReconciliationStatus,
  ReconciliationSummary,
  StatementPaymentType,
  StatementTransaction,
  StoredReceipt,
} from "./types";

export const MATCHED_MIN_SCORE = 80;
export const POSSIBLE_MIN_SCORE = 50;
const DATE_WINDOW_DAYS = 3;
const MAX_ROWS = 5000;

// ================================================================ CSV ayrıştırma

export interface ParsedStatementRow {
  date: string;
  description: string;
  amount: number;
  cardLast4: string | null;
  installmentInfo: string | null;
  paymentType: StatementPaymentType;
}

export interface SkippedRow {
  line: number;
  reason: string;
}

/** UTF-8 (BOM'lu/BOM'suz); geçersizse Türkçe Excel'in Windows-1254 kodlaması. */
export function decodeCsv(buf: Buffer): string {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    text = new TextDecoder("windows-1254").decode(buf);
  }
  return text.replace(/^﻿/, "");
}

const TR_LOWER: Record<string, string> = { ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u" };
const normKey = (s: string) =>
  s
    .toLocaleLowerCase("tr-TR")
    .replace(/[çğıöşü]/g, (ch) => TR_LOWER[ch])
    .replace(/[^a-z0-9]/g, "");

type Column = "date" | "description" | "amount" | "cardLast4" | "installmentInfo" | "paymentType";

const HEADER_ALIASES: Record<Column, string[]> = {
  date: ["date", "tarih", "islemtarihi"],
  description: ["description", "aciklama", "islemaciklamasi", "merchant", "isyeri"],
  amount: ["amount", "tutar", "islemtutari"],
  cardLast4: ["cardlast4", "kart", "kartno", "kartnumarasi", "kartson4"],
  installmentInfo: ["installmentinfo", "installment", "taksit", "taksitbilgisi"],
  paymentType: ["paymenttype", "odemetipi", "odemesekli", "odemeturu"],
};

const PAYMENT_ALIASES: Record<StatementPaymentType, string[]> = {
  company_card: ["companycard", "sirketkarti", "ticarikart", "ticarikredikarti", "kurumsalkart"],
  personal_card: ["personalcard", "sahsikart", "bireyselkart", "kisiselkart"],
  bank_transfer: ["banktransfer", "havale", "eft", "fast", "banka", "debit", "bankakarti"],
  cash: ["cash", "nakit"],
};

function detectDelimiter(headerLine: string): string {
  const counts = [",", ";", "\t"].map((d) => [d, headerLine.split(d).length - 1] as const);
  const [best, count] = counts.reduce((a, b) => (b[1] > a[1] ? b : a));
  return count > 0 ? best : ",";
}

/** RFC 4180: tırnaklı alanlar, "" kaçışı, alan içinde satır sonu. */
function parseCsvRecords(text: string, delimiter: string): Array<{ line: number; fields: string[] }> {
  const records: Array<{ line: number; fields: string[] }> = [];
  let fields: string[] = [];
  let field = "";
  let inQuotes = false;
  let line = 1;
  let recordLine = 1;

  const endRecord = () => {
    fields.push(field);
    if (fields.some((f) => f.trim() !== "")) records.push({ line: recordLine, fields });
    fields = [];
    field = "";
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else {
        if (ch === "\n") line++;
        field += ch;
      }
    } else if (ch === '"' && field.trim() === "") {
      field = "";
      inQuotes = true;
    } else if (ch === delimiter) {
      fields.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      endRecord();
      line++;
      recordLine = line;
    } else {
      field += ch;
    }
  }
  if (field !== "" || fields.length > 0) endRecord();
  return records;
}

/** "2026-12-05", "05.12.2026", "05/12/2026" → "2026-12-05" */
function parseDate(raw: string): string | null {
  let y: number, m: number, d: number;
  let match = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (match) [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  else if ((match = raw.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})/))) {
    [d, m, y] = [Number(match[1]), Number(match[2]), Number(match[3])];
  } else return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

/** "2400.00", "2.400,00", "1,185.40", "-500,00", "(500)" , "2.400 TL" → sayı */
function parseAmount(raw: string): number | null {
  let s = raw.replace(/\s|TL|TRY|₺/gi, "");
  if (!s) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  if (s.startsWith("-")) {
    negative = true;
    s = s.slice(1);
  } else if (s.endsWith("-")) {
    negative = true;
    s = s.slice(0, -1);
  } else if (s.startsWith("+")) s = s.slice(1);
  if (!/^[\d.,]+$/.test(s)) return null;

  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma >= 0 && lastDot >= 0) {
    // Son ayraç ondalıktır.
    s = lastComma > lastDot ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  } else if (lastComma >= 0) {
    const decimals = s.length - lastComma - 1;
    s = s.split(",").length === 2 && decimals !== 3 ? s.replace(",", ".") : s.replace(/,/g, "");
  } else if (lastDot >= 0) {
    const decimals = s.length - lastDot - 1;
    if (s.split(".").length > 2 || decimals === 3) s = s.replace(/\./g, ""); // "2.400" = 2400 TL
  }
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  const rounded = Math.round(n * 100) / 100;
  return negative ? -rounded : rounded;
}

function parseCard(raw: string): string | null {
  const digits = raw.replace(/\D/g, "");
  return digits.length >= 4 ? digits.slice(-4) : null;
}

function normalizeInstallment(n: number, total: number): string | null {
  return total > 1 && total <= 36 && n >= 1 && n <= total ? `${n}/${total}` : null;
}

function parseInstallment(raw: string, description: string): string | null {
  const fromColumn = raw.match(/(\d{1,2})\s*\/\s*(\d{1,2})/);
  if (fromColumn) return normalizeInstallment(Number(fromColumn[1]), Number(fromColumn[2]));
  const fromText = description.match(/(\d{1,2})\s*\/\s*(\d{1,2})\s*TAKS/i);
  return fromText ? normalizeInstallment(Number(fromText[1]), Number(fromText[2])) : null;
}

function parsePaymentType(raw: string): StatementPaymentType | null {
  const key = normKey(raw);
  if (!key) return null;
  for (const [type, aliases] of Object.entries(PAYMENT_ALIASES) as Array<[StatementPaymentType, string[]]>) {
    if (aliases.includes(key)) return type;
  }
  return null;
}

/** KVKK: açıklamalardaki IBAN, kart numarası ve TCKN maskelenir (son 4 hane kalır). */
export function maskPii(text: string): string {
  return text
    .replace(/\bTR\d{2}(?:\s?\d{4}){5}\s?\d{2}\b/gi, (m) => `TR** **** ${m.replace(/\D/g, "").slice(-4)}`)
    .replace(/\b\d{4}[ -]?\d{4}[ -]?\d{4}[ -]?\d{4}\b/g, (m) => `**** ${m.replace(/\D/g, "").slice(-4)}`)
    .replace(/\b[1-9]\d{10}\b/g, (m) => `*******${m.slice(-4)}`);
}

/**
 * Beklenen başlık: date,description,amount,cardLast4,installmentInfo,paymentType
 * (Türkçe başlıklar, ";" ayraç, ondalık virgül ve gg.aa.yyyy tarih de kabul edilir.)
 */
export function parseStatementCsv(
  text: string,
  companyCardLast4: string[],
): { rows: ParsedStatementRow[]; skipped: SkippedRow[] } {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const records = parseCsvRecords(text, detectDelimiter(firstLine));
  if (records.length === 0) throw badRequest("CSV dosyası boş.");

  const header = records[0].fields.map(normKey);
  const col = {} as Record<Column, number>;
  for (const key of Object.keys(HEADER_ALIASES) as Column[]) {
    col[key] = header.findIndex((h) => HEADER_ALIASES[key].includes(h));
  }
  const missing = (["date", "description", "amount"] as const).filter((k) => col[k] < 0);
  if (missing.length) {
    throw badRequest(
      `CSV başlığında zorunlu sütunlar eksik (${missing.join(", ")}). ` +
        "Beklenen başlık: date,description,amount,cardLast4,installmentInfo,paymentType",
    );
  }
  if (records.length - 1 > MAX_ROWS) throw badRequest(`Tek ekstrede en fazla ${MAX_ROWS} satır yüklenebilir.`);

  const skipped: SkippedRow[] = [];
  const drafts: Array<ParsedStatementRow & { line: number; explicitType: StatementPaymentType | null }> = [];
  for (const rec of records.slice(1)) {
    const get = (k: Column) => (col[k] >= 0 ? (rec.fields[col[k]] ?? "").trim() : "");
    const date = parseDate(get("date"));
    if (!date) {
      skipped.push({ line: rec.line, reason: `Geçersiz tarih: "${get("date").slice(0, 20)}"` });
      continue;
    }
    const description = maskPii(get("description").replace(/\s+/g, " ")).slice(0, 200);
    if (!description) {
      skipped.push({ line: rec.line, reason: "Açıklama boş." });
      continue;
    }
    const amount = parseAmount(get("amount"));
    if (amount === null || amount === 0) {
      skipped.push({ line: rec.line, reason: `Geçersiz tutar: "${get("amount").slice(0, 20)}"` });
      continue;
    }
    const cardLast4 = parseCard(get("cardLast4"));
    drafts.push({
      line: rec.line,
      date,
      description,
      amount,
      cardLast4,
      installmentInfo: parseInstallment(get("installmentInfo"), description),
      explicitType: parsePaymentType(get("paymentType")),
      paymentType: cardLast4 ? (companyCardLast4.includes(cardLast4) ? "company_card" : "personal_card") : "bank_transfer",
    });
  }

  // Bazı bankalar harcamaları eksi yazar: satırların çoğu negatifse işaretler çevrilir.
  const negatives = drafts.filter((d) => d.amount < 0).length;
  const flip = negatives > drafts.length - negatives;

  const rows: ParsedStatementRow[] = [];
  for (const d of drafts) {
    const amount = flip ? -d.amount : d.amount;
    if (amount <= 0) {
      skipped.push({ line: d.line, reason: "Alacak / iade / kart ödemesi satırı (harcama değil)." });
      continue;
    }
    rows.push({
      date: d.date,
      description: d.description,
      amount,
      cardLast4: d.cardLast4,
      installmentInfo: d.installmentInfo,
      paymentType: d.explicitType ?? d.paymentType,
    });
  }
  return { rows, skipped };
}

// ================================================================ Eşleştirme motoru

export interface TransactionInput {
  id: string;
  date: string;
  description: string;
  amount: number;
  cardLast4: string | null;
  installmentInfo: string | null;
  paymentType: StatementPaymentType;
  resolution: ReconciliationResolution | null;
}

const TR_UPPER: Record<string, string> = { Ç: "C", Ğ: "G", İ: "I", Ö: "O", Ş: "S", Ü: "U" };
const MERCHANT_STOPWORDS = new Set([
  "LTD", "STI", "TIC", "SAN", "TICARET", "SANAYI", "ANONIM", "SIRKETI", "LIMITED", "PAZARLAMA",
  "MAGAZACILIK", "PETROLCULUK", "HIZMET", "HIZMETI", "HIZMETLERI", "ISTANBUL", "ANKARA", "IZMIR",
  "TAKSIT", "NAKIT", "ODEME", "SUBE", "POS", "AVM",
]);

function merchantTokens(name: string): string[] {
  return name
    .toLocaleUpperCase("tr-TR")
    .replace(/[ÇĞİÖŞÜ]/g, (ch) => TR_UPPER[ch])
    .replace(/[^A-Z0-9]+/g, " ")
    .split(" ")
    .filter((t) => t.length >= 3 && !/^\d+$/.test(t) && !MERCHANT_STOPWORDS.has(t));
}

/** Ortak anlamlı kelime (veya ≥4 harfli ön ek): "OPET ISTANBUL 142" ~ "OPET PETROLCULUK A.S." */
export function merchantMatches(statementText: string, merchantName: string | null): boolean {
  if (!merchantName) return false;
  const a = merchantTokens(statementText);
  const b = merchantTokens(merchantName);
  return a.some((x) => b.some((y) => x === y || (Math.min(x.length, y.length) >= 4 && (x.startsWith(y) || y.startsWith(x)))));
}

const dayNumber = (iso: string) =>
  Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / 86_400_000;

function addMonths(iso: string, months: number): string {
  const dt = new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1 + months, Number(iso.slice(8, 10))));
  return dt.toISOString().slice(0, 10);
}

interface PairScore {
  score: number;
  absDays: number;
  installment: { n: number; total: number } | null;
  reason: string;
}

export function scorePair(tx: TransactionInput, receipt: StoredReceipt): PairScore {
  const txK = toKurus(tx.amount);
  const grandK = toKurus(receipt.grandTotal);
  const inst = tx.installmentInfo?.match(/^(\d+)\/(\d+)$/);
  const installment = inst ? { n: Number(inst[1]), total: Number(inst[2]) } : null;

  let amountPts = 0;
  let amountText = `Tutar farklı (ekstre ${formatTL(tx.amount)}, fiş ${formatTL(receipt.grandTotal)})`;
  let usedInstallment: PairScore["installment"] = null;
  if (Math.abs(txK - grandK) <= 1) {
    amountPts = 50;
    amountText = `Tutar birebir (${formatTL(tx.amount)})`;
  } else if (installment && Math.abs(txK * installment.total - grandK) <= 100) {
    amountPts = 45;
    usedInstallment = installment;
    amountText = `Taksit ${installment.n}/${installment.total}: ${formatTL(tx.amount)} × ${installment.total} = fiş toplamı ${formatTL(receipt.grandTotal)}`;
  }

  // Taksitli harcamada n. taksit, fiş tarihinden (n-1) ay sonra ekstreye düşer.
  const expectedDate = usedInstallment ? addMonths(receipt.receiptDate!, usedInstallment.n - 1) : receipt.receiptDate!;
  const dayDiff = Math.round(dayNumber(tx.date) - dayNumber(expectedDate));
  const absDays = Math.abs(dayDiff);
  let datePts = 0;
  let dateText = `tarih farkı ${dayDiff > 0 ? "+" : ""}${dayDiff} gün (±${DATE_WINDOW_DAYS} gün penceresi dışında)`;
  if (absDays === 0) {
    datePts = 30;
    dateText = "aynı gün";
  } else if (absDays <= DATE_WINDOW_DAYS) {
    datePts = 20;
    dateText = `tarih ${dayDiff > 0 ? "+" : ""}${dayDiff} gün provizyon kayması`;
  }

  const merchant = merchantMatches(tx.description, receipt.merchantName);
  return {
    score: amountPts + datePts + (merchant ? 20 : 0),
    absDays,
    installment: usedInstallment,
    reason: `${amountText}, ${dateText}, ${merchant ? "satıcı eşleşti" : "satıcı adı farklı"}.`,
  };
}

/** Nakit satır yalnızca nakit fişle; kart/havale satırı nakit veya şahsi kart fişiyle eşleşmez. */
function compatible(tx: TransactionInput, receipt: StoredReceipt): boolean {
  if (tx.paymentType === "cash") return receipt.paymentMethod === "cash" || receipt.paymentMethod === "unknown";
  if (receipt.paymentMethod === "cash") return false;
  return tx.paymentType === "personal_card" || receipt.paymentMethod !== "personal_card";
}

const isCandidate = (r: StoredReceipt) =>
  r.status !== "rejected" &&
  !!r.receiptDate &&
  r.grandTotal > 0 &&
  !r.flags.some((f) => f.code === "DUPLICATE_RECEIPT");

const RESOLUTION_REASONS: Record<ReconciliationResolution, string> = {
  resolved_kkeg: "Mükellef WhatsApp'tan 'Şahsi Harcama / KKEG' seçti: gider/KDV indirimi yapılmaz (689 KKEG).",
  resolved_lost: "Mükellef WhatsApp'tan 'Fiş Kayıp' seçti: belge olmadan gider/KDV indirimi yapılamaz.",
};

/**
 * Saf fonksiyon: ekstre satırlarını fişlerle puanlar ve açgözlü (en yüksek puan önce) eşleştirir.
 * Bir fiş tek bir satıra bağlanır; taksitli fişin her taksit satırı ayrı ayrı bağlanabilir.
 */
export function matchTransactions(
  transactions: TransactionInput[],
  receipts: StoredReceipt[],
  companyCardLast4: string[],
): StatementTransaction[] {
  const candidates = receipts.filter(isCandidate);
  const pairs: Array<{ tx: TransactionInput; receipt: StoredReceipt; m: PairScore }> = [];
  for (const tx of transactions) {
    if (tx.resolution) continue;
    for (const receipt of candidates) {
      if (!compatible(tx, receipt)) continue;
      const m = scorePair(tx, receipt);
      if (m.score >= POSSIBLE_MIN_SCORE) pairs.push({ tx, receipt, m });
    }
  }
  pairs.sort((a, b) => b.m.score - a.m.score || a.m.absDays - b.m.absDays || a.tx.id.localeCompare(b.tx.id));

  const assigned = new Map<string, (typeof pairs)[number]>();
  const fullUse = new Set<string>();
  const installmentUse = new Map<string, Set<number>>();
  for (const p of pairs) {
    if (assigned.has(p.tx.id)) continue;
    const used = installmentUse.get(p.receipt.id);
    if (fullUse.has(p.receipt.id)) continue;
    if (p.m.installment) {
      if (used?.has(p.m.installment.n)) continue;
      installmentUse.set(p.receipt.id, (used ?? new Set()).add(p.m.installment.n));
    } else {
      if (used?.size) continue;
      fullUse.add(p.receipt.id);
    }
    assigned.set(p.tx.id, p);
  }

  return transactions.map((tx) => {
    const base = {
      id: tx.id,
      date: tx.date,
      description: tx.description,
      amount: tx.amount,
      cardLast4: tx.cardLast4,
      installmentInfo: tx.installmentInfo,
      paymentType: tx.paymentType,
    };
    const result = (
      reconciliationStatus: ReconciliationStatus,
      matchReason: string,
      p?: (typeof pairs)[number],
    ): StatementTransaction => ({
      ...base,
      reconciliationStatus,
      matchScore: p?.m.score ?? 0,
      matchedReceiptId: p?.receipt.id ?? null,
      matchReason,
    });

    if (tx.resolution) return result(tx.resolution, RESOLUTION_REASONS[tx.resolution]);

    const p = assigned.get(tx.id);
    const matchInfo = p ? ` Eşleşen fiş ${p.receipt.id}: ${p.m.reason}` : "";

    if (tx.paymentType === "cash") {
      return result("cash_100", `Nakit ödeme (100 Kasa): banka/kart ekstresinde aranmaz.${matchInfo}`, p);
    }
    const unregisteredCard = !!tx.cardLast4 && !companyCardLast4.includes(tx.cardLast4);
    if (tx.paymentType === "personal_card" || unregisteredCard) {
      const why = unregisteredCard
        ? `Şirkete kayıtlı olmayan kart (****${tx.cardLast4})`
        : "Şahsi kart ile ödeme";
      return result("personal_card_331", `${why}: 331 Ortaklara Borçlar.${matchInfo}`, p);
    }
    if (!p) return result("missing_receipt", "Ekstrede harcama var ancak eşleşen fiş/fatura bulunamadı.");

    if (p.receipt.status === "invalid") {
      const problem = p.receipt.flags.find((f) => f.severity === "error")?.message ?? "belge hatalı";
      return result("possible_match", `${p.m.reason} Ancak eşleşen fiş (${p.receipt.id}) Hatalı: ${problem}`, p);
    }
    if (p.m.score >= MATCHED_MIN_SCORE) return result("matched", p.m.reason, p);
    return result("possible_match", `${p.m.reason} Müşavir onayı gerekli.`, p);
  });
}

export function summarize(transactions: StatementTransaction[]): ReconciliationSummary {
  const count = (s: ReconciliationStatus) => transactions.filter((t) => t.reconciliationStatus === s).length;
  return {
    totalTransactions: transactions.length,
    matched: count("matched"),
    possibleMatch: count("possible_match"),
    missingReceipt: count("missing_receipt"),
    personalCard331: count("personal_card_331"),
    cash100: count("cash_100"),
    resolvedKkeg: count("resolved_kkeg"),
    resolvedLost: count("resolved_lost"),
  };
}

// ================================================================ Veritabanı

interface TransactionRow {
  id: string;
  date: string;
  description: string;
  amount: number;
  card_last4: string | null;
  installment_info: string | null;
  payment_type: StatementPaymentType;
  resolution: ReconciliationResolution | null;
}

/** Şirketin önceki ekstresini yenisiyle değiştirir (aynı dosyayı tekrar yüklemek mükerrer satır üretmez). */
export function replaceStatement(companyId: string, rows: ParsedStatementRow[]): void {
  db.transaction(() => {
    // Kimlikler silinen satırlardan önce hesaplanır: eski ekranlardaki tx_ kimlikleri yeni satırlara denk gelmez.
    const { maxId } = db
      .prepare("SELECT COALESCE(MAX(CAST(SUBSTR(id, 4) AS INTEGER)), 500) AS maxId FROM statement_transactions")
      .get() as { maxId: number };
    db.prepare("DELETE FROM statement_transactions WHERE company_id = ?").run(companyId);
    const insert = db.prepare(
      `INSERT INTO statement_transactions (id, company_id, date, description, amount, card_last4, installment_info,
                                           payment_type, reconciliation_status, created_at)
       VALUES (@id, @companyId, @date, @description, @amount, @cardLast4, @installmentInfo,
               @paymentType, 'missing_receipt', @createdAt)`,
    );
    const createdAt = nowIso();
    rows.forEach((r, i) => insert.run({ ...r, id: `tx_${maxId + i + 1}`, companyId, createdAt }));
  })();
}

/** Eşleştirmeyi güncel fişlerle yeniden çalıştırır, sonucu kaydeder ve döner. */
export function reconcileCompany(companyId: string): ReconciliationResult {
  const company = getCompanyProfile(companyId);
  if (!company) throw notFound(`Mükellef bulunamadı: ${companyId}`);

  const rows = db
    .prepare(
      `SELECT id, date, description, amount, card_last4, installment_info, payment_type, resolution
       FROM statement_transactions WHERE company_id = ? ORDER BY CAST(SUBSTR(id, 4) AS INTEGER)`,
    )
    .all(companyId) as TransactionRow[];
  if (rows.length === 0) return { summary: summarize([]), transactions: [] };

  const transactions = matchTransactions(
    rows.map((r) => ({
      id: r.id,
      date: r.date,
      description: r.description,
      amount: r.amount,
      cardLast4: r.card_last4,
      installmentInfo: r.installment_info,
      paymentType: r.payment_type,
      resolution: r.resolution,
    })),
    listReceipts({ companyId }),
    company.companyCardLast4,
  );

  const update = db.prepare(
    `UPDATE statement_transactions SET reconciliation_status = @status, match_score = @score,
       matched_receipt_id = @receiptId, match_reason = @reason WHERE id = @id`,
  );
  db.transaction(() => {
    for (const t of transactions) {
      update.run({
        id: t.id,
        status: t.reconciliationStatus,
        score: t.matchScore,
        receiptId: t.matchedReceiptId,
        reason: t.matchReason,
      });
    }
  })();

  return { summary: summarize(transactions), transactions };
}

interface StoredTransactionRow extends TransactionRow {
  company_id: string;
  reconciliation_status: ReconciliationStatus;
  match_score: number;
  matched_receipt_id: string | null;
  match_reason: string | null;
}

/** Son mutabakat sonucuyla birlikte tek bir ekstre satırı. */
export function getStatementTransaction(txId: string): (StatementTransaction & { companyId: string }) | undefined {
  const r = db.prepare("SELECT * FROM statement_transactions WHERE id = ?").get(txId) as StoredTransactionRow | undefined;
  if (!r) return undefined;
  return {
    id: r.id,
    companyId: r.company_id,
    date: r.date,
    description: r.description,
    amount: r.amount,
    cardLast4: r.card_last4,
    installmentInfo: r.installment_info,
    paymentType: r.payment_type,
    reconciliationStatus: r.reconciliation_status,
    matchScore: r.match_score,
    matchedReceiptId: r.matched_receipt_id,
    matchReason: r.match_reason ?? "",
  };
}

/** Mükellefin WhatsApp kararı (null = kararı kaldır, normal eşleştirmeye dön). */
export function setTransactionResolution(txId: string, resolution: ReconciliationResolution | null): void {
  db.prepare("UPDATE statement_transactions SET resolution = ? WHERE id = ?").run(resolution, txId);
}

/** Jüri demosu için hazır ekstre: assets/demo-statements/<companyId>.csv */
export function loadDemoStatement(companyId: string): string {
  const file = path.join(config.assetsDir, "demo-statements", `${companyId}.csv`);
  if (!/^cmp_[a-z0-9_]+$/.test(companyId) || !fs.existsSync(file)) {
    throw notFound(`Bu mükellef için hazır demo ekstresi yok (${companyId}).`);
  }
  return decodeCsv(fs.readFileSync(file));
}
