// Banka / kredi kartı ekstre mutabakatı: puanlamalı fiş eşleştirme, ekstre saklama ve kayıt. Ekstre dosyası
// statementParser.ts'te ayrıştırılır. Tamamen deterministik koddur; AI'a matematik yaptırılmaz.
//
// Puanlama (en fazla 100):
//   Tutar birebir +50  |  ekstredeki taksitli işlem toplamı = fiş toplamı +50
//                      |  taksit tutarı × taksit sayısı ≈ fiş toplamı +45
//   Tarih aynı gün +30 |  1–3 gün provizyon kayması +20 (taksitte işlem tarihi veya n. ay)
//   Satıcı adı eşleşmesi +20 (ödeme aracısı önekleri ve il adları sayılmaz)
//   Kart: fişteki kartın son 4 hanesi ekstre satırıyla aynı +10, farklı −30
//   ≥ 80 → matched, 50–79 → possible_match, eşleşme yok → missing_receipt
// Atama: toplam puanı en yüksek eşleşme kümesi seçilir (Macar algoritması); bir fiş tek satıra bağlanır, taksitli
// fişin her taksiti ayrı satıra bağlanabilir.
// Ödeme tipi: nakit satır → cash_100; şahsi kart / şirkete kayıtsız kart → personal_card_331.
// Banka faizi/masrafı, nakit avans ve iade → no_receipt_needed; iade edilen (fişsiz) harcama da belge istemez.
// Ekstre saklama: yeni ekstre öncekinin yerine geçer; önceki 48 saat arşivde kalır ve geri alınabilir.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { config } from "./config";
import { formatTL, toKurus } from "./core/journal";
import { db, nowIso } from "./db";
import { HttpError, notFound } from "./http";
import { getCompanyProfile, listReceipts } from "./repo";
import { decodeCsv, merchantMatches, type ParsedStatement, type ParsedStatementRow } from "./statementParser";
import type {
  ReceiptWithoutTransaction,
  ReconciliationResolution,
  ReconciliationResult,
  ReconciliationStatus,
  ReconciliationSummary,
  StatementInfo,
  StatementPaymentType,
  StatementSourceInfo,
  StatementTransaction,
  StatementTransactionKind,
  StoredReceipt,
} from "./types";

export { decodeCsv, maskPii, merchantMatches, parseStatementCsv, parseStatementPdf, parseStatementSheets } from "./statementParser";
export type { ParsedStatement, ParsedStatementRow, SkippedRow } from "./statementParser";

export const MATCHED_MIN_SCORE = 80;
export const POSSIBLE_MIN_SCORE = 50;
const DATE_WINDOW_DAYS = 3;
/** İade, harcamadan en fazla bu kadar gün sonra eşleştirilir. */
const REFUND_WINDOW_DAYS = 120;
/** Yeni ekstre yüklenince önceki ekstrenin arşivde kalma süresi. */
export const STATEMENT_RETENTION_HOURS = 48;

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

const dayNumber = (iso: string) =>
  Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / 86_400_000;

function addMonths(iso: string, months: number): string {
  const dt = new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1 + months, Number(iso.slice(8, 10))));
  return dt.toISOString().slice(0, 10);
}

const trDate = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;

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

  // Fişte kartın son 4 hanesi okunduysa ekstre satırının kartıyla karşılaştırılır. Aynı kart yalnızca tutar
  // tuttuğunda güçlendirir (tutarı farklı fişi olası eşleşmeye taşımaz); farklı kart her zaman zayıflatır.
  let cardPts = 0;
  let cardText = "";
  if (tx.cardLast4 && receipt.cardLast4) {
    if (tx.cardLast4 !== receipt.cardLast4) {
      cardPts = -30;
      cardText = `, ancak fişteki kart (****${receipt.cardLast4}) ekstredekinden (****${tx.cardLast4}) farklı`;
    } else if (amountPts > 0) {
      cardPts = 10;
      cardText = `, kart ****${tx.cardLast4} aynı`;
    }
  }

  return {
    score: Math.max(0, Math.min(100, amountPts + datePts + (merchant ? 20 : 0) + cardPts)),
    absDays,
    installment: usedInstallment,
    reason: `${amountText}, ${dateText}, ${merchant ? "satıcı eşleşti" : "satıcı adı farklı"}${cardText}.`,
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
  refund: "İade / iptal (alacak): fiş aranmaz.",
};

const RESOLUTION_REASONS: Record<ReconciliationResolution, string> = {
  resolved_kkeg: "Mükellef WhatsApp'tan 'Şahsi Harcama / KKEG' seçti: gider/KDV indirimi yapılmaz (689 KKEG).",
  resolved_lost: "Mükellef WhatsApp'tan 'Fiş Kayıp' seçti: belge olmadan gider/KDV indirimi yapılamaz.",
};

interface Pair {
  tx: TransactionInput;
  receipt: StoredReceipt;
  m: PairScore;
  /** Fişin kullanılan "yuvası": tamamı veya n. taksidi. */
  slot: string;
}

/** Toplam puanı en yüksek eşleşme (eşitlikte tarihi yakın olan). */
const pairWeight = (p: Pair) => p.m.score * 100 + (99 - Math.min(p.m.absDays, 99));

/**
 * Macar algoritması (en düşük maliyet, satır ≤ sütun). cost[i][j]; dönüş: satır i → sütun.
 * Karmaşıklık O(n²·m); bileşenler küçük olduğundan hızlıdır.
 */
function hungarian(cost: number[][]): number[] {
  const n = cost.length;
  const m = cost[0]?.length ?? 0;
  const u = new Array<number>(n + 1).fill(0);
  const v = new Array<number>(m + 1).fill(0);
  const p = new Array<number>(m + 1).fill(0);
  const way = new Array<number>(m + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array<number>(m + 1).fill(Infinity);
    const used = new Array<boolean>(m + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = Infinity;
      let j1 = 0;
      for (let j = 1; j <= m; j++) {
        if (used[j]) continue;
        const cur = cost[i0 - 1][j - 1] - u[i0] - v[j];
        if (cur < minv[j]) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (minv[j] < delta) {
          delta = minv[j];
          j1 = j;
        }
      }
      for (let j = 0; j <= m; j++) {
        if (used[j]) {
          u[p[j]] += delta;
          v[j] -= delta;
        } else minv[j] -= delta;
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0);
  }
  const assignment = new Array<number>(n).fill(-1);
  for (let j = 1; j <= m; j++) if (p[j] > 0) assignment[p[j] - 1] = j - 1;
  return assignment;
}

/** Bu boyutun üzerindeki bileşen açgözlü atanır (çok sayıda aynı tutarlı satır). */
const MAX_OPTIMAL_COMPONENT = 400;

/** Satır ↔ fiş yuvası en iyi atama: bağlantılı bileşenlere ayrılır, her biri Macar algoritmasıyla çözülür. */
function assignPairs(pairs: Pair[]): Map<string, Pair> {
  // Birleşim-bul: aynı satırı veya aynı fişi paylaşan adaylar aynı bileşendedir.
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let root = x;
    while (parent.get(root) !== root) root = parent.get(root)!;
    for (let cur = x; cur !== root; ) {
      const next = parent.get(cur)!;
      parent.set(cur, root);
      cur = next;
    }
    return root;
  };
  const union = (a: string, b: string) => {
    for (const k of [a, b]) if (!parent.has(k)) parent.set(k, k);
    parent.set(find(a), find(b));
  };
  for (const p of pairs) union(`t:${p.tx.id}`, `r:${p.receipt.id}`);
  const components = new Map<string, Pair[]>();
  for (const p of pairs) {
    const root = find(`t:${p.tx.id}`);
    const list = components.get(root);
    if (list) list.push(p);
    else components.set(root, [p]);
  }

  const assigned = new Map<string, Pair>();
  for (const group of components.values()) {
    const txIds = [...new Set(group.map((p) => p.tx.id))];
    const slots = [...new Set(group.map((p) => p.slot))];
    let chosen: Pair[];
    if (txIds.length * slots.length > MAX_OPTIMAL_COMPONENT * MAX_OPTIMAL_COMPONENT) {
      chosen = greedy(group);
    } else {
      const BIG = 1_000_000;
      const size = Math.max(slots.length, txIds.length);
      const cost = txIds.map(() => new Array<number>(size).fill(BIG));
      const byCell = new Map<string, Pair>();
      const txIndex = new Map(txIds.map((id, i) => [id, i]));
      const slotIndex = new Map(slots.map((slot, j) => [slot, j]));
      for (const p of group) {
        const i = txIndex.get(p.tx.id)!;
        const j = slotIndex.get(p.slot)!;
        const c = BIG - pairWeight(p);
        if (c < cost[i][j]) {
          cost[i][j] = c;
          byCell.set(`${i}:${j}`, p);
        }
      }
      chosen = hungarian(cost)
        .map((j, i) => byCell.get(`${i}:${j}`))
        .filter((p): p is Pair => !!p);
    }
    // Aynı fişin hem tamamı hem bir taksidi kullanılamaz: ağır olan kalır.
    chosen.sort((a, b) => pairWeight(b) - pairWeight(a));
    const fullUse = new Set<string>();
    const partUse = new Set<string>();
    for (const p of chosen) {
      const full = p.m.installment === null;
      if (fullUse.has(p.receipt.id) || (full && partUse.has(p.receipt.id))) continue;
      (full ? fullUse : partUse).add(p.receipt.id);
      assigned.set(p.tx.id, p);
    }
  }
  return assigned;
}

/** Açgözlü atama: en yüksek puan önce (çok büyük bileşenler için yedek). */
function greedy(pairs: Pair[]): Pair[] {
  const sorted = [...pairs].sort((a, b) => pairWeight(b) - pairWeight(a) || a.tx.id.localeCompare(b.tx.id));
  const usedTx = new Set<string>();
  const usedSlot = new Set<string>();
  const out: Pair[] = [];
  for (const p of sorted) {
    if (usedTx.has(p.tx.id) || usedSlot.has(p.slot)) continue;
    usedTx.add(p.tx.id);
    usedSlot.add(p.slot);
    out.push(p);
  }
  return out;
}

/** İade satırı ↔ iade edilen harcama: aynı tutar, aynı satıcı, harcama iadeden önce (en yakın tarihli). */
function pairRefunds(transactions: TransactionInput[]): Map<string, TransactionInput> {
  const refundOf = new Map<string, TransactionInput>(); // harcama id → iade satırı
  const purchases = transactions.filter((t) => t.kind === "purchase");
  const refunds = transactions.filter((t) => t.kind === "refund").sort((a, b) => a.date.localeCompare(b.date));
  for (const refund of refunds) {
    const match = purchases
      .filter(
        (p) =>
          !refundOf.has(p.id) &&
          Math.abs(toKurus(p.amount) - toKurus(refund.amount)) <= 1 &&
          p.date <= refund.date &&
          dayNumber(refund.date) - dayNumber(p.date) <= REFUND_WINDOW_DAYS &&
          merchantMatches(p.description, refund.description),
      )
      .sort((a, b) => b.date.localeCompare(a.date))[0];
    if (match) {
      refundOf.set(match.id, refund);
      refundOf.set(refund.id, match);
    }
  }
  return refundOf;
}

/**
 * Saf fonksiyon: ekstre satırlarını fişlerle puanlar ve toplam puanı en yüksek eşleşmeyi seçer.
 * Bir fiş tek bir satıra bağlanır; taksitli fişin her taksit satırı ayrı ayrı bağlanabilir.
 */
export function matchTransactions(
  transactions: TransactionInput[],
  receipts: StoredReceipt[],
  companyCardLast4: string[],
): StatementTransaction[] {
  return matchWithDetails(transactions, receipts, companyCardLast4).transactions;
}

/** matchTransactions + eşleşmeyen kartlı fişler (ekstrede karşılığı olmayan). */
export function matchWithDetails(
  transactions: TransactionInput[],
  receipts: StoredReceipt[],
  companyCardLast4: string[],
): { transactions: StatementTransaction[]; receiptsWithoutTransaction: ReceiptWithoutTransaction[] } {
  const candidates = receipts.filter(isCandidate);
  const pairs: Pair[] = [];
  for (const tx of transactions) {
    if (tx.resolution || tx.kind !== "purchase") continue;
    for (const receipt of candidates) {
      if (!compatible(tx, receipt)) continue;
      const m = scorePair(tx, receipt);
      if (m.score >= POSSIBLE_MIN_SCORE) {
        pairs.push({ tx, receipt, m, slot: m.installment ? `${receipt.id}#${m.installment.n}` : `${receipt.id}#full` });
      }
    }
  }
  const assigned = assignPairs(pairs);
  const refundOf = pairRefunds(transactions);

  const results = transactions.map((tx): StatementTransaction => {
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
    const result = (reconciliationStatus: ReconciliationStatus, matchReason: string, p?: Pair): StatementTransaction => ({
      ...base,
      reconciliationStatus,
      matchScore: p?.m.score ?? 0,
      matchedReceiptId: p?.receipt.id ?? null,
      matchReason,
    });

    if (tx.resolution) return result(tx.resolution, RESOLUTION_REASONS[tx.resolution]);

    const p = assigned.get(tx.id);
    const matchInfo = p ? ` Eşleşen fiş ${p.receipt.id}: ${p.m.reason}` : "";
    const counterpart = refundOf.get(tx.id);

    if (tx.kind === "refund") {
      const what = counterpart ? ` ${trDate(counterpart.date)} tarihli ${formatTL(counterpart.amount)} harcamanın (${counterpart.id}) iadesi.` : "";
      return result("no_receipt_needed", `${NO_RECEIPT_REASONS.refund}${what}`);
    }
    if (tx.paymentType === "cash") {
      return result("cash_100", `Nakit ödeme (100 Kasa): banka/kart ekstresinde aranmaz.${matchInfo}`, p);
    }
    const unregisteredCard = !!tx.cardLast4 && !companyCardLast4.includes(tx.cardLast4);
    if (tx.paymentType === "personal_card" || unregisteredCard) {
      const why = unregisteredCard ? `Şirkete kayıtlı olmayan kart (****${tx.cardLast4})` : "Şahsi kart ile ödeme";
      return result("personal_card_331", `${why}: 331 Ortaklara Borçlar.${matchInfo}`, p);
    }
    if (tx.kind !== "purchase") return result("no_receipt_needed", NO_RECEIPT_REASONS[tx.kind]);

    const refundNote = counterpart
      ? ` Dikkat: bu harcama ${trDate(counterpart.date)} tarihinde iade edilmiş (${counterpart.id}); fiş gider yazıldıysa iade belgesiyle düzeltilmeli.`
      : "";
    if (!p) {
      if (counterpart) {
        return result("no_receipt_needed", `Harcama ${trDate(counterpart.date)} tarihinde iade edilmiş (${counterpart.id}): fiş aranmaz.`);
      }
      return result("missing_receipt", "Ekstrede harcama var ancak eşleşen fiş/fatura bulunamadı.");
    }
    if (p.receipt.status === "invalid") {
      const problem = p.receipt.flags.find((f) => f.severity === "error")?.message ?? "belge hatalı";
      return result("possible_match", `${p.m.reason} Ancak eşleşen fiş (${p.receipt.id}) Hatalı: ${problem}${refundNote}`, p);
    }
    if (p.m.score >= MATCHED_MIN_SCORE) return result("matched", `${p.m.reason}${refundNote}`, p);
    return result("possible_match", `${p.m.reason} Müşavir onayı gerekli.${refundNote}`, p);
  });

  return { transactions: results, receiptsWithoutTransaction: receiptsMissingFromStatement(transactions, candidates, assigned, companyCardLast4) };
}

/**
 * Şirket kartıyla ödenmiş, ekstre dönemindeki tarihte olduğu hâlde hiçbir satıra bağlanmamış fişler. Ekstrede
 * karşılığı olmayan kartlı fiş, başka kartla / nakit ödenmiş ya da başka şirkete ait olabilir; müşavir bakmalı.
 */
function receiptsMissingFromStatement(
  transactions: TransactionInput[],
  candidates: StoredReceipt[],
  assigned: Map<string, Pair>,
  companyCardLast4: string[],
): ReceiptWithoutTransaction[] {
  // Dönem: taksitsiz şirket kartı harcamalarının tarih aralığı (taksit satırları eski tarih taşır).
  const companyRows = transactions.filter(
    (t) => t.kind === "purchase" && !t.installmentInfo && t.cardLast4 && companyCardLast4.includes(t.cardLast4),
  );
  if (companyRows.length === 0) return [];
  const cards = new Set(companyRows.map((t) => t.cardLast4!));
  const from = companyRows.reduce((min, t) => (t.date < min ? t.date : min), companyRows[0].date);
  const to = companyRows.reduce((max, t) => (t.date > max ? t.date : max), companyRows[0].date);
  const matched = new Set([...assigned.values()].map((p) => p.receipt.id));
  return candidates
    .filter(
      (r) =>
        r.paymentMethod === "company_card" &&
        !matched.has(r.id) &&
        r.receiptDate! >= from &&
        r.receiptDate! <= to &&
        (!r.cardLast4 || cards.has(r.cardLast4)),
    )
    .sort((a, b) => a.receiptDate!.localeCompare(b.receiptDate!))
    .map((r) => ({
      receiptId: r.id,
      merchantName: r.merchantName,
      receiptDate: r.receiptDate!,
      grandTotal: r.grandTotal,
      cardLast4: r.cardLast4,
      reason:
        `Fiş şirket kartıyla ödenmiş görünüyor${r.cardLast4 ? ` (****${r.cardLast4})` : ""} ancak ekstrede bu tutarda ` +
        "harcama yok: başka kartla veya nakit ödenmiş, ekstrenin başka döneminde ya da başka bir mükellefe ait olabilir.",
    }));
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

// ================================================================ Ekstre saklama (veritabanı)

interface StatementRow {
  id: string;
  company_id: string;
  file_name: string | null;
  source: string;
  row_count: number;
  uploaded_at: string;
  archived_at: string | null;
  expires_at: string | null;
}

const toStatementInfo = (r: StatementRow): StatementInfo => ({
  ...(JSON.parse(r.source) as StatementSourceInfo),
  id: r.id,
  fileName: r.file_name,
  rowCount: r.row_count,
  uploadedAt: r.uploaded_at,
  archivedAt: r.archived_at,
  expiresAt: r.expires_at,
});

const isoPlusHours = (now: Date, hours: number) =>
  new Date(now.getTime() + hours * 3_600_000).toISOString().replace(/\.\d{3}Z$/, "Z");
const isoOf = (now: Date) => now.toISOString().replace(/\.\d{3}Z$/, "Z");

/** Süresi dolan arşiv ekstrelerini satırlarıyla birlikte siler. */
export function purgeExpiredStatements(now: Date = new Date()): number {
  const at = isoOf(now);
  return db.transaction(() => {
    const expired = db
      .prepare("SELECT id FROM statements WHERE archived_at IS NOT NULL AND expires_at <= ?")
      .all(at) as Array<{ id: string }>;
    for (const { id } of expired) {
      db.prepare("DELETE FROM statement_transactions WHERE statement_id = ?").run(id);
      db.prepare("DELETE FROM statements WHERE id = ?").run(id);
    }
    return expired.length;
  })();
}

const activeStatementRow = (companyId: string) =>
  db.prepare("SELECT * FROM statements WHERE company_id = ? AND archived_at IS NULL").get(companyId) as StatementRow | undefined;

/** Geçerli ekstre ve geri alınabilir arşiv (yeniden eskiye). */
export function listStatements(companyId: string, now: Date = new Date()): { statement: StatementInfo | null; archivedStatements: StatementInfo[] } {
  purgeExpiredStatements(now);
  const active = activeStatementRow(companyId);
  const archived = db
    .prepare("SELECT * FROM statements WHERE company_id = ? AND archived_at IS NOT NULL ORDER BY archived_at DESC, uploaded_at DESC")
    .all(companyId) as StatementRow[];
  return { statement: active ? toStatementInfo(active) : null, archivedStatements: archived.map(toStatementInfo) };
}

/** Satır kimliği: tüm ekstrelerde ve WhatsApp mesajlarında kullanılanların üstü (eski butonlar yeni satıra denk gelmez). */
function nextTransactionNumber(): number {
  const { maxId } = db
    .prepare(
      `SELECT MAX(n) AS maxId FROM (
         SELECT COALESCE(MAX(CAST(SUBSTR(id, 4) AS INTEGER)), 500) AS n FROM statement_transactions
         UNION ALL
         SELECT COALESCE(MAX(CAST(SUBSTR(transaction_id, 4) AS INTEGER)), 500) FROM whatsapp_messages WHERE transaction_id LIKE 'tx_%'
       )`,
    )
    .get() as { maxId: number };
  return maxId;
}

const rowKey = (r: { date: string; amount: number; description: string; card_last4: string | null }) =>
  `${r.date}|${toKurus(r.amount)}|${r.description}|${r.card_last4 ?? ""}`;

/**
 * Mükellefin WhatsApp kararlarını (KKEG / fiş kayıp) bir ekstreden diğerine taşır: aynı tarih, tutar, açıklama ve
 * karttaki satır aynı harcamadır. Hedefte zaten karar varsa korunur.
 */
function carryResolutions(fromStatementId: string, toStatementId: string): void {
  const decided = db
    .prepare("SELECT date, amount, description, card_last4, resolution FROM statement_transactions WHERE statement_id = ? AND resolution IS NOT NULL")
    .all(fromStatementId) as Array<{ date: string; amount: number; description: string; card_last4: string | null; resolution: ReconciliationResolution }>;
  if (decided.length === 0) return;
  const pool = new Map<string, ReconciliationResolution[]>();
  for (const r of decided) pool.set(rowKey(r), [...(pool.get(rowKey(r)) ?? []), r.resolution]);
  const targets = db
    .prepare("SELECT id, date, amount, description, card_last4 FROM statement_transactions WHERE statement_id = ? AND resolution IS NULL ORDER BY CAST(SUBSTR(id, 4) AS INTEGER)")
    .all(toStatementId) as Array<{ id: string; date: string; amount: number; description: string; card_last4: string | null }>;
  const update = db.prepare("UPDATE statement_transactions SET resolution = ? WHERE id = ?");
  for (const t of targets) {
    const resolution = pool.get(rowKey(t))?.shift();
    if (resolution) update.run(resolution, t.id);
  }
}

/**
 * Yeni ekstreyi geçerli ekstre yapar. Önceki ekstre silinmez: STATEMENT_RETENTION_HOURS boyunca arşivde kalır ve
 * restoreStatement ile geri alınabilir. Önceki ekstredeki WhatsApp kararları aynı satırlara taşınır.
 */
export function saveStatement(
  companyId: string,
  parsed: Pick<ParsedStatement, "rows" | "source">,
  fileName: string | null,
  now: Date = new Date(),
): { statement: StatementInfo; previous: StatementInfo | null } {
  purgeExpiredStatements(now);
  return db.transaction(() => {
    const previous = activeStatementRow(companyId);
    if (previous) {
      db.prepare("UPDATE statements SET archived_at = ?, expires_at = ? WHERE id = ?").run(
        isoOf(now),
        isoPlusHours(now, STATEMENT_RETENTION_HOURS),
        previous.id,
      );
    }
    const id = `stm_${crypto.randomBytes(6).toString("hex")}`;
    const uploadedAt = isoOf(now);
    db.prepare(
      "INSERT INTO statements (id, company_id, file_name, source, row_count, uploaded_at) VALUES (?, ?, ?, ?, ?, ?)",
    ).run(id, companyId, fileName ? fileName.slice(0, 200) : null, JSON.stringify(parsed.source), parsed.rows.length, uploadedAt);

    const first = nextTransactionNumber() + 1;
    const insert = db.prepare(
      `INSERT INTO statement_transactions (id, company_id, statement_id, date, description, amount, card_last4, installment_info,
                                           installment_total, payment_type, kind, reconciliation_status, created_at)
       VALUES (@id, @companyId, @statementId, @date, @description, @amount, @cardLast4, @installmentInfo,
               @installmentTotal, @paymentType, @kind, 'missing_receipt', @createdAt)`,
    );
    parsed.rows.forEach((r: ParsedStatementRow, i) =>
      insert.run({ ...r, id: `tx_${first + i}`, companyId, statementId: id, createdAt: uploadedAt }),
    );
    if (previous) carryResolutions(previous.id, id);

    const saved = db.prepare("SELECT * FROM statements WHERE id = ?").get(id) as StatementRow;
    const archived = previous ? (db.prepare("SELECT * FROM statements WHERE id = ?").get(previous.id) as StatementRow) : null;
    return { statement: toStatementInfo(saved), previous: archived ? toStatementInfo(archived) : null };
  })();
}

/** Eski davranış (testler / araçlar için): yeni ekstreyi kaydeder, öncekini arşivler. */
export function replaceStatement(companyId: string, rows: ParsedStatementRow[]): void {
  saveStatement(companyId, { rows, source: { format: "csv", bank: null, cards: [], periodEnd: null, totalCheck: "unavailable", totalMessage: null } }, null);
}

/**
 * Arşivdeki ekstreyi yeniden geçerli yapar; şu anki ekstre 48 saatliğine arşive geçer. Sonradan verilen WhatsApp
 * kararları geri alınan ekstrenin aynı satırlarına taşınır.
 */
export function restoreStatement(companyId: string, statementId: string, now: Date = new Date()): StatementInfo {
  purgeExpiredStatements(now);
  return db.transaction(() => {
    const target = db.prepare("SELECT * FROM statements WHERE id = ? AND company_id = ?").get(statementId, companyId) as StatementRow | undefined;
    if (!target) throw notFound(`Ekstre bulunamadı veya saklama süresi (${STATEMENT_RETENTION_HOURS} saat) doldu: ${statementId}`);
    if (target.archived_at === null) throw new HttpError(409, "Bu ekstre zaten geçerli ekstre.");
    const current = activeStatementRow(companyId);
    if (current) {
      db.prepare("UPDATE statements SET archived_at = ?, expires_at = ? WHERE id = ?").run(
        isoOf(now),
        isoPlusHours(now, STATEMENT_RETENTION_HOURS),
        current.id,
      );
    }
    db.prepare("UPDATE statements SET archived_at = NULL, expires_at = NULL WHERE id = ?").run(target.id);
    if (current) carryResolutions(current.id, target.id);
    return toStatementInfo(db.prepare("SELECT * FROM statements WHERE id = ?").get(target.id) as StatementRow);
  })();
}

// ================================================================ Mutabakat (veritabanı)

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

/** Eşleştirmeyi güncel fişlerle yeniden çalıştırır, sonucu kaydeder ve döner (yalnızca geçerli ekstre). */
export function reconcileCompany(companyId: string): ReconciliationResult {
  const company = getCompanyProfile(companyId);
  if (!company) throw notFound(`Mükellef bulunamadı: ${companyId}`);
  const { statement, archivedStatements } = listStatements(companyId);
  const empty: ReconciliationResult = { summary: summarize([]), transactions: [], statement, archivedStatements, receiptsWithoutTransaction: [] };
  if (!statement) return empty;

  const rows = db
    .prepare(
      `SELECT id, date, description, amount, card_last4, installment_info, installment_total, payment_type, kind, resolution
       FROM statement_transactions WHERE statement_id = ? ORDER BY CAST(SUBSTR(id, 4) AS INTEGER)`,
    )
    .all(statement.id) as TransactionRow[];
  if (rows.length === 0) return empty;

  const { transactions, receiptsWithoutTransaction } = matchWithDetails(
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
      update.run({ id: t.id, status: t.reconciliationStatus, score: t.matchScore, receiptId: t.matchedReceiptId, reason: t.matchReason });
    }
  })();

  return { summary: summarize(transactions), transactions, statement, archivedStatements, receiptsWithoutTransaction };
}

interface StoredTransactionRow extends TransactionRow {
  company_id: string;
  statement_id: string | null;
  reconciliation_status: ReconciliationStatus;
  match_score: number;
  matched_receipt_id: string | null;
  match_reason: string | null;
}

export type StoredStatementTransaction = StatementTransaction & { companyId: string; statementId: string | null; active: boolean };

function toStoredTransaction(r: StoredTransactionRow, active: boolean): StoredStatementTransaction {
  return {
    id: r.id,
    companyId: r.company_id,
    statementId: r.statement_id,
    active,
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

/** Son mutabakat sonucuyla birlikte tek bir ekstre satırı (active: geçerli ekstrede mi). */
export function getStatementTransaction(txId: string): StoredStatementTransaction | undefined {
  const r = db.prepare("SELECT * FROM statement_transactions WHERE id = ?").get(txId) as StoredTransactionRow | undefined;
  if (!r) return undefined;
  const active = !!r.statement_id && activeStatementRow(r.company_id)?.id === r.statement_id;
  return toStoredTransaction(r, active);
}

/**
 * Geçerli ekstredeki karşılık: satır arşivdeki bir ekstredeyse (mükellef eski bir WhatsApp mesajındaki butona bastı)
 * geçerli ekstredeki aynı harcama (aynı tarih, tutar, açıklama, kart) döner; yoksa undefined.
 */
export function resolveActiveTransaction(txId: string): StoredStatementTransaction | undefined {
  const found = getStatementTransaction(txId);
  if (!found || found.active) return found;
  const active = activeStatementRow(found.companyId);
  if (!active) return undefined;
  const candidates = db
    .prepare("SELECT * FROM statement_transactions WHERE statement_id = ? AND date = ? ORDER BY CAST(SUBSTR(id, 4) AS INTEGER)")
    .all(active.id, found.date) as StoredTransactionRow[];
  const key = rowKey({ date: found.date, amount: found.amount, description: found.description, card_last4: found.cardLast4 });
  const same = candidates.find((c) => rowKey(c) === key);
  return same ? toStoredTransaction(same, true) : undefined;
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
