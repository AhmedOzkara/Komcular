// Banka / kredi kartı ekstre mutabakatı: puanlamalı fiş eşleştirme ve kayıt. Ekstre dosyası statementParser.ts'te
// ayrıştırılır. Tamamen deterministik koddur; AI'a matematik yaptırılmaz.
//
// Puanlama (en fazla 100):
//   Tutar birebir +50  |  ekstredeki taksitli işlem toplamı = fiş toplamı +50
//                      |  taksit tutarı × taksit sayısı ≈ fiş toplamı +45
//   Tarih aynı gün +30 |  1–3 gün provizyon kayması +20 (taksitte işlem tarihi veya n. ay)
//   Satıcı adı eşleşmesi +20 (ödeme aracısı önekleri ve il adları sayılmaz)
//   ≥ 80 → matched, 50–79 → possible_match, eşleşme yok → missing_receipt
// Ödeme tipi: nakit satır → cash_100; şahsi kart / şirkete kayıtsız kart → personal_card_331.
// Banka faizi/masrafı ve nakit avans → no_receipt_needed (fiş aranmaz).
import fs from "node:fs";
import path from "node:path";
import { config } from "./config";
import { formatTL, toKurus } from "./core/journal";
import { db, nowIso } from "./db";
import { notFound } from "./http";
import { getCompanyProfile, listReceipts } from "./repo";
import { decodeCsv, fold, type ParsedStatementRow } from "./statementParser";
import type {
  ReconciliationResolution,
  ReconciliationResult,
  ReconciliationStatus,
  ReconciliationSummary,
  StatementPaymentType,
  StatementTransaction,
  StatementTransactionKind,
  StoredReceipt,
} from "./types";

export { decodeCsv, maskPii, parseStatementCsv, parseStatementPdf } from "./statementParser";
export type { ParsedStatement, ParsedStatementRow, SkippedRow } from "./statementParser";

export const MATCHED_MIN_SCORE = 80;
export const POSSIBLE_MIN_SCORE = 50;
const DATE_WINDOW_DAYS = 3;

// ================================================================ Eşleştirme motoru

export interface TransactionInput {
  id: string;
  date: string;
  description: string;
  amount: number;
  cardLast4: string | null;
  installmentInfo: string | null;
  installmentTotal: number | null;
  paymentType: StatementPaymentType;
  kind: StatementTransactionKind;
  resolution: ReconciliationResolution | null;
}

/** 81 il: ekstre açıklamalarının sonundaki şehir adı satıcı eşleşmesi sayılmaz. */
const PROVINCES = (
  "ADANA ADIYAMAN AFYONKARAHISAR AFYON AGRI AKSARAY AMASYA ANKARA ANTALYA ARDAHAN ARTVIN AYDIN BALIKESIR BARTIN BATMAN " +
  "BAYBURT BILECIK BINGOL BITLIS BOLU BURDUR BURSA CANAKKALE CANKIRI CORUM DENIZLI DIYARBAKIR DUZCE EDIRNE ELAZIG " +
  "ERZINCAN ERZURUM ESKISEHIR GAZIANTEP GIRESUN GUMUSHANE HAKKARI HATAY IGDIR ISPARTA ISTANBUL IZMIR KAHRAMANMARAS " +
  "KARABUK KARAMAN KARS KASTAMONU KAYSERI KILIS KIRIKKALE KIRKLARELI KIRSEHIR KOCAELI KONYA KUTAHYA MALATYA MANISA " +
  "MARDIN MERSIN MUGLA MUS NEVSEHIR NIGDE ORDU OSMANIYE RIZE SAKARYA SAMSUN SANLIURFA SIIRT SINOP SIRNAK SIVAS " +
  "TEKIRDAG TOKAT TRABZON TUNCELI USAK VAN YALOVA YOZGAT ZONGULDAK"
).split(" ");
const MERCHANT_STOPWORDS = new Set([
  "LTD", "STI", "TIC", "SAN", "TICARET", "SANAYI", "ANONIM", "SIRKETI", "LIMITED", "PAZARLAMA",
  "MAGAZACILIK", "MAGAZASI", "MAGAZA", "PERAKENDE", "PETROLCULUK", "HIZMET", "HIZMETI", "HIZMETLERI",
  "TAKSIT", "NAKIT", "ODEME", "SUBE", "POS", "AVM", "COM", "WWW", "NET", "ORG",
  // Ödeme aracıları: satıcı adının önüne eklenir ("IYZICO/ornekpazar.com.tr", "PAYTR ÖD/ORNEKDUKKAN").
  "IYZICO", "PAYTR", "PAYCELL", "PAYNKOLAY", "PARAM", "IPARA", "PAPARA", "SIPAY", "MOKA", "ODEAL", "PAYU", "HEPSIPAY",
  ...PROVINCES,
]);

function merchantTokens(name: string): string[] {
  return fold(name)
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
  } else if (installment && tx.installmentTotal !== null && Math.abs(toKurus(tx.installmentTotal) - grandK) <= 1) {
    amountPts = 50;
    usedInstallment = installment;
    amountText = `Taksit ${installment.n}/${installment.total}: ekstredeki işlem toplamı ${formatTL(tx.installmentTotal)} = fiş toplamı`;
  } else if (installment && Math.abs(txK * installment.total - grandK) <= 100) {
    amountPts = 45;
    usedInstallment = installment;
    amountText = `Taksit ${installment.n}/${installment.total}: ${formatTL(tx.amount)} × ${installment.total} = fiş toplamı ${formatTL(receipt.grandTotal)}`;
  }

  // Taksitli harcamada bazı bankalar işlem (fiş) tarihini, bazıları n. taksidin düştüğü ayı yazar: yakın olan alınır.
  const dayDiffFrom = (expected: string) => Math.round(dayNumber(tx.date) - dayNumber(expected));
  const candidates = [dayDiffFrom(receipt.receiptDate!)];
  if (usedInstallment) candidates.push(dayDiffFrom(addMonths(receipt.receiptDate!, usedInstallment.n - 1)));
  const dayDiff = candidates.reduce((best, diff) => (Math.abs(diff) < Math.abs(best) ? diff : best));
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

const NO_RECEIPT_REASONS: Record<Exclude<StatementTransactionKind, "purchase">, string> = {
  bank_fee: "Banka faizi / masrafı: fiş veya fatura aranmaz, ekstre belge yerine geçer (780 Finansman Giderleri).",
  cash_advance: "Nakit avans / karttan havale: harcama değil, fiş aranmaz. Paranın kullanımı ayrıca belgelenmeli.",
};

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
    if (tx.resolution || tx.kind !== "purchase") continue;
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
      transactionKind: tx.kind,
      installmentTotal: tx.installmentTotal,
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
    if (tx.kind !== "purchase") return result("no_receipt_needed", NO_RECEIPT_REASONS[tx.kind]);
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
    noReceiptNeeded: count("no_receipt_needed"),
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
  installment_total: number | null;
  payment_type: StatementPaymentType;
  kind: StatementTransactionKind | null;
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
                                           installment_total, payment_type, kind, reconciliation_status, created_at)
       VALUES (@id, @companyId, @date, @description, @amount, @cardLast4, @installmentInfo,
               @installmentTotal, @paymentType, @kind, 'missing_receipt', @createdAt)`,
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
      `SELECT id, date, description, amount, card_last4, installment_info, installment_total, payment_type, kind, resolution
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
      installmentTotal: r.installment_total,
      paymentType: r.payment_type,
      kind: r.kind ?? "purchase",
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
    transactionKind: r.kind ?? "purchase",
    installmentTotal: r.installment_total,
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
