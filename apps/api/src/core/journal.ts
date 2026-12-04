// Deterministik TDHP / Defter-Beyan yevmiye üretimi. Tüm hesaplar kuruş (tam sayı) üzerinden yapılır;
// böylece Borç = Alacak kuruşu kuruşuna tutar. (Muse Glimmer'a asla matematik yaptırılmaz.)
import type {
  JournalEntry,
  LedgerType,
  LineCategory,
  PaymentMethod,
  ReceiptAnalysisResult,
  ReceiptLineItem,
} from "../types";

export const toKurus = (tl: number): number => Math.round(tl * 100);
export const toTL = (kurus: number): number => kurus / 100;

const trNumber = new Intl.NumberFormat("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** 2400 → "2.400,00 TL" */
export const formatTL = (amount: number): string => `${trNumber.format(amount)} TL`;

export function splitLine(line: Pick<ReceiptLineItem, "netAmount" | "vatAmount" | "kkegRatio">) {
  const netK = toKurus(line.netAmount);
  const vatK = toKurus(line.vatAmount);
  const ratio = Math.min(Math.max(line.kkegRatio || 0, 0), 1);
  const kkegNetK = Math.round(netK * ratio);
  const kkegVatK = Math.round(vatK * ratio);
  return {
    netK,
    vatK,
    deductibleNetK: netK - kkegNetK,
    deductibleVatK: vatK - kkegVatK,
    kkegK: kkegNetK + kkegVatK,
  };
}

const EXPENSE_ACCOUNTS: Record<LineCategory, { code: string; label: string }> = {
  fuel: { code: "770.01", label: "Akaryakıt" },
  food: { code: "770.02", label: "Yemek / Gıda" },
  office_supply: { code: "770.03", label: "Kırtasiye / Sarf Malzemesi" },
  transport: { code: "770.04", label: "Ulaşım / Yol" },
  electronics: { code: "770.05", label: "Küçük Demirbaş / Elektronik" },
  alcohol: { code: "770.99", label: "Diğer" },
  personal: { code: "770.99", label: "Diğer" },
  other: { code: "770.99", label: "Diğer" },
};

export interface PaymentAccount {
  code: string;
  name: string;
  label: string;
}

/** Nakit → 100, Havale → 102, Ticari kart → 309, Şahsi / şirkete kayıtsız kart → 331. */
export function paymentAccount(
  method: PaymentMethod,
  cardLast4: string | null,
  companyCardLast4: string[],
): PaymentAccount {
  const masked = cardLast4 ? `****${cardLast4}` : "";
  switch (method) {
    case "cash":
      return { code: "100.01", name: "Kasa", label: "Nakit" };
    case "bank_transfer":
      return { code: "102.01", name: "Bankalar", label: "Banka Havale / Debit" };
    case "company_card":
      if (cardLast4 && companyCardLast4.includes(cardLast4)) {
        return { code: "309.01", name: `Ticari Kredi Kartları (${masked})`, label: `Ticari Kart ${masked}` };
      }
      return {
        code: "331.01",
        name: `Ortaklara Borçlar (Şirkete kayıtlı olmayan kart${masked ? ` ${masked}` : ""})`,
        label: `Kayıtsız Kart ${masked}`.trim(),
      };
    case "personal_card":
      return {
        code: "331.01",
        name: `Ortaklara Borçlar (Şahsi Kart${masked ? ` ${masked}` : ""})`,
        label: `Şahsi Kart ${masked}`.trim(),
      };
    default:
      return { code: "100.01", name: "Kasa (Ödeme şekli belirsiz)", label: "Belirsiz" };
  }
}

const vatAccountCode = (rate: number) => `191.${String(Math.round(rate)).padStart(2, "0")}`;

/**
 * Bilanço: 770 / 191 / 689 (Borç) = 100 / 102 / 309 / 331 (Alacak).
 * İşletme: Defter-Beyan gider özeti (DB.* kodları), yine Borç = Alacak dengeli.
 */
export function buildJournalEntries(
  ledgerType: LedgerType,
  lineItems: ReceiptLineItem[],
  method: PaymentMethod,
  cardLast4: string | null,
  companyCardLast4: string[],
): JournalEntry[] {
  const debits = new Map<string, { name: string; amountK: number }>();
  const addDebit = (code: string, name: string, amountK: number) => {
    if (amountK <= 0) return;
    const current = debits.get(code);
    if (current) current.amountK += amountK;
    else debits.set(code, { name, amountK });
  };

  let totalK = 0;
  for (const line of lineItems) {
    const s = splitLine(line);
    totalK += s.netK + s.vatK;
    const expense = EXPENSE_ACCOUNTS[line.category] ?? EXPENSE_ACCOUNTS.other;
    const fullKkeg = line.kkegRatio >= 1;

    if (ledgerType === "bilanco") {
      addDebit(expense.code, `Genel Yönetim Giderleri - ${expense.label}`, s.deductibleNetK);
      addDebit(vatAccountCode(line.vatRate), `İndirilecek KDV (%${line.vatRate})`, s.deductibleVatK);
      if (fullKkeg) addDebit("689.02", "KKEG (Satır Bazlı Matrah + KDV)", s.kkegK);
      else addDebit("689.01", "KKEG (Binek Araç %30 Matrah + KDV)", s.kkegK);
    } else {
      addDebit(`DB.GIDER.${expense.code.slice(4)}`, `Defter-Beyan Gider - ${expense.label}`, s.deductibleNetK);
      addDebit(
        `DB.KDV.${String(Math.round(line.vatRate)).padStart(2, "0")}`,
        `Defter-Beyan İndirilecek KDV (%${line.vatRate})`,
        s.deductibleVatK,
      );
      addDebit("DB.KKEG", "Defter-Beyan Gider Yazılamayan Tutar (KKEG)", s.kkegK);
    }
  }

  if (totalK <= 0) return [];

  const entries: JournalEntry[] = [...debits].map(([accountCode, d]) => ({
    accountCode,
    accountName: d.name,
    debit: toTL(d.amountK),
    credit: 0,
  }));

  const payment = paymentAccount(method, cardLast4, companyCardLast4);
  entries.push(
    ledgerType === "bilanco"
      ? { accountCode: payment.code, accountName: payment.name, debit: 0, credit: toTL(totalK) }
      : { accountCode: "DB.ODEME", accountName: `Defter-Beyan Ödeme - ${payment.label}`, debit: 0, credit: toTL(totalK) },
  );
  return entries;
}

/** services/core'un işletme defteri için döndürdüğü satır bazlı tutarlar (sözleşme dışı ek alan). */
export interface CoreDefterBeyanEntry {
  description: string;
  category: LineCategory;
  deductibleExpense: number;
  deductibleVat: number;
  kkegTotal: number;
}

/**
 * services/core işletme defterinde yevmiye üretmez; tutarları satır bazında `defterBeyanEntries`
 * olarak döner. Bunlar, mock ile aynı DB.* kodlarına çevrilir. Tutarlar core'dan olduğu gibi alınır
 * (yeniden bölünmez). Alacak tarafı borçların toplamıdır, böylece kayıt her zaman dengelidir.
 * Satırlar lineItems ile birebir eşleşmezse veya tutarlar geçersizse boş döner.
 */
export function defterBeyanJournal(
  entries: CoreDefterBeyanEntry[],
  lineItems: ReceiptLineItem[],
  method: PaymentMethod,
  cardLast4: string | null,
  companyCardLast4: string[],
): JournalEntry[] {
  if (entries.length === 0 || entries.length !== lineItems.length) return [];
  const amountOk = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n >= 0;
  if (!entries.every((e) => amountOk(e.deductibleExpense) && amountOk(e.deductibleVat) && amountOk(e.kkegTotal))) {
    return [];
  }

  const debits = new Map<string, { name: string; amountK: number }>();
  const addDebit = (code: string, name: string, amountK: number) => {
    if (amountK <= 0) return;
    const current = debits.get(code);
    if (current) current.amountK += amountK;
    else debits.set(code, { name, amountK });
  };
  entries.forEach((e, i) => {
    const expense = EXPENSE_ACCOUNTS[e.category] ?? EXPENSE_ACCOUNTS.other;
    const rate = Math.round(lineItems[i].vatRate ?? 0);
    addDebit(`DB.GIDER.${expense.code.slice(4)}`, `Defter-Beyan Gider - ${expense.label}`, toKurus(e.deductibleExpense));
    addDebit(`DB.KDV.${String(rate).padStart(2, "0")}`, `Defter-Beyan İndirilecek KDV (%${rate})`, toKurus(e.deductibleVat));
    addDebit("DB.KKEG", "Defter-Beyan Gider Yazılamayan Tutar (KKEG)", toKurus(e.kkegTotal));
  });

  const totalK = [...debits.values()].reduce((sum, d) => sum + d.amountK, 0);
  if (totalK <= 0) return [];
  const payment = paymentAccount(method, cardLast4, companyCardLast4);
  return [
    ...[...debits].map(([accountCode, d]) => ({ accountCode, accountName: d.name, debit: toTL(d.amountK), credit: 0 })),
    { accountCode: "DB.ODEME", accountName: `Defter-Beyan Ödeme - ${payment.label}`, debit: 0, credit: toTL(totalK) },
  ];
}

export const ACCOUNTANT_KKEG_FLAG = "ACCOUNTANT_KKEG_OVERRIDE";

const positive = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;

/**
 * Tamamı KKEG olan belgede matrah/KDV ayrımı gerekmez; 689'a giden tutar belgenin brütüdür.
 * Core KDV oranını okuyamadığı ve toplamları doğrulayamadığı satırda net = KDV = 0 döner; bu satırlarda
 * brüt tutar, hiç satır yoksa belge toplamı esas alınır. Aksi halde yevmiye boş kalır ve aktarım 422 verir.
 * Yalnızca yevmiye hesabı içindir; fişin satır verisi değişmez.
 */
function fullKkegAmountLines(receipt: ReceiptAnalysisResult, lineItems: ReceiptLineItem[]): ReceiptLineItem[] {
  const lines = lineItems.map((l) =>
    toKurus(l.netAmount || 0) + toKurus(l.vatAmount || 0) === 0 && positive(l.grossAmount)
      ? { ...l, netAmount: l.grossAmount, vatAmount: 0 }
      : l,
  );
  if (lines.length === 0 && positive(receipt.grandTotal)) {
    lines.push({
      description: "Belge toplamı",
      quantity: 1,
      netAmount: receipt.grandTotal,
      vatRate: 0,
      vatAmount: 0,
      grossAmount: receipt.grandTotal,
      category: "other",
      isKkeg: true,
      kkegRatio: 1,
      reason: "",
    });
  }
  return lines;
}

/** Müşavirin "KKEG Yap" kararı: tüm satırların matrah + KDV'si 689'a, indirim 0. */
export function applyFullKkeg(
  receipt: ReceiptAnalysisResult,
  ledgerType: LedgerType,
  companyCardLast4: string[],
): ReceiptAnalysisResult {
  const lineItems = receipt.lineItems.map((l) => ({
    ...l,
    isKkeg: true,
    kkegRatio: 1,
    reason: "Mali müşavir kararıyla matrah ve KDV tamamen KKEG (689).",
  }));
  const amountLines = fullKkegAmountLines(receipt, lineItems);
  const kkegK = amountLines.reduce((sum, l) => sum + splitLine(l).kkegK, 0);
  return {
    ...receipt,
    lineItems,
    deductibleExpense: 0,
    deductibleVat: 0,
    kkegTotal: toTL(kkegK),
    journalEntries: buildJournalEntries(ledgerType, amountLines, receipt.paymentMethod, receipt.cardLast4, companyCardLast4),
    flags: [
      ...receipt.flags.filter((f) => f.code !== ACCOUNTANT_KKEG_FLAG),
      {
        code: ACCOUNTANT_KKEG_FLAG,
        severity: "info",
        message: "Mali müşavir kararıyla belgenin tamamı KKEG (689) olarak işlendi.",
      },
    ],
  };
}

export function isBalanced(entries: JournalEntry[]): boolean {
  const debitK = entries.reduce((sum, e) => sum + toKurus(e.debit), 0);
  const creditK = entries.reduce((sum, e) => sum + toKurus(e.credit), 0);
  return debitK === creditK;
}
