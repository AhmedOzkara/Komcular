import { isValidTaxId, vknFromMersis } from "./taxId.ts";
import type { CoreAnalyzeInput, DefterBeyanEntry, ExtractedLine, ExtractedReceipt, JournalEntry,
  LineCategory, PaymentMethod, ReceiptAnalysisResult, ReceiptFingerprint, ReceiptFlag } from "./types.ts";

const VUK_2026_LIMIT = 1_200_000;
const LINE_TOTAL_TOLERANCE = 100;
const MIN_READABILITY = 55;
const tryFormatter = new Intl.NumberFormat("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

type TaxResult = Omit<ReceiptAnalysisResult, "id" | "source" | "imageUrl" | "createdAt">;
type Amounts = { net: number; vat: number; gross: number };
export type QrInvoiceEvidence = { buyerTaxId: string; invoiceType: string; lines: readonly Amounts[]; taxInclusive: number };
type VehicleType = CoreAnalyzeInput["company"]["vehicles"][number]["vehicleType"];
type Allocation = { expense: number; vat: number; kkeg: number; ratio: 0 | 0.3 | 1; reason: string };
type Account = readonly [code: string, name: string];
type Debit = readonly [account: Account, cents: number];

const otherExpenseAccount: Account = ["770.99", "Diğer Giderler"];
const expenseAccounts: Partial<Record<LineCategory, Account>> = {
  fuel: ["770.01", "Akaryakıt"],
  food: ["770.02", "Yemek ve Temsil"],
  office_supply: ["770.03", "Kırtasiye ve Ofis"],
  transport: ["770.04", "Ulaşım"],
  electronics: ["770.05", "Demirbaş ve Ekipman"],
};

const paymentAccounts: Record<Exclude<PaymentMethod, "unknown">, Account> = {
  cash: ["100", "Kasa"],
  bank_transfer: ["102", "Bankalar"],
  company_card: ["309.01", "Ticari Kredi Kartları"],
  personal_card: ["331", "Ortaklara Borçlar"],
};

function toCents(amount: number | null): number | null {
  if (amount === null || Number(amount.toFixed(2)) !== amount) return null;
  const cents = Math.round(amount * 100);
  return Math.abs(cents) <= Number.MAX_SAFE_INTEGER / 100 ? cents : null;
}

function validReceiptDate(date: string | null): string {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return "";
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : "";
}

function normalizePlate(plate: string) {
  return plate.toUpperCase().replace(/\s/g, "");
}

function asciiUpper(text: string) {
  return text.toLocaleUpperCase("tr-TR").replace(/İ/g, "I").replace(/Ş/g, "S").replace(/Ğ/g, "G")
    .replace(/Ü/g, "U").replace(/Ö/g, "O").replace(/Ç/g, "C");
}

// Başlıkta bu ifadeler geçen belgeler gider ve KDV indirimine dayanak olamaz (bilgi fişi, adisyon, ayrıntı fişi...).
const nonFiscalTitle = /BILGIFISI|ADISYON|AYRINTIFISI|SIPARISFISI|MALIDEGERIYOK|PROFORMA/;

function isNonFiscalTitle(title: string | null | undefined) {
  return !!title && nonFiscalTitle.test(asciiUpper(title).replace(/[^A-Z0-9]/g, ""));
}

const DAY_MS = 86_400_000;

/** İleri tarihli ya da bir yıldan eski belge: tarih yanlış okunmuş olabilir veya dönem kontrol edilmeli. */
function dateOutOfRange(date: string): string | null {
  if (!date) return null;
  // Türkiye saati ve gece yarısı yüklemeleri için bir gün pay bırakılır.
  if (date > new Date(Date.now() + DAY_MS + 3 * 3_600_000).toISOString().slice(0, 10)) return `Belge tarihi (${date}) ileri bir tarih; tarih yanlış okunmuş olabilir.`;
  if (date < new Date(Date.now() - 365 * DAY_MS).toISOString().slice(0, 10)) return `Belge tarihi (${date}) bir yıldan eski; tarihi ve dönemi kontrol edin.`;
  return null;
}

/**
 * GİB e-Arşiv fatura numarası 16 karakterdir: 3 karakterlik seri + 4 haneli yıl + 9 haneli sıra (örn. ABC2026000000123).
 * Uzunluğu belirgin biçimde farklı numaralar (ör. bazı yazarkasaların bastığı uzun belge numaraları) bu biçimde olmadığı için
 * yalnız 16'ya yakın uzunluktaki numaralar denetlenir; bir hanenin eksik, fazla veya yanlış okunmasını yakalamak içindir.
 */
function invoiceNumberWarning(receipt: ExtractedReceipt, date: string): string | null {
  const number = receipt.receiptNo?.replace(/\s/g, "").toUpperCase() ?? "";
  if (receipt.documentType !== "e_arsiv" || number.length < 14 || number.length > 18) return null;
  const year = /^[A-Z0-9]{3}(\d{4})\d{9}$/.exec(number)?.[1];
  if (year && (!date || year === date.slice(0, 4))) return null;
  return `e-Arşiv fatura numarası (${number}) GİB biçimine (seri + yıl + 9 hane) veya belge yılına uymuyor; bir karakteri yanlış okunmuş olabilir.`;
}

type TaxIdCheck ={ vkn: string | null; flag?: [code: string, severity: ReceiptFlag["severity"], message: string] };

function checkTaxId(receipt: ExtractedReceipt): TaxIdCheck {
  const read = receipt.merchantVkn;
  const fromMersis = vknFromMersis(receipt.merchantMersisNo);
  if (read && isValidTaxId(read)) {
    return fromMersis && read.length === 10 && fromMersis !== read
      ? { vkn: read, flag: ["INVALID_TAX_ID", "warning", `Satıcı VKN'si (${read}) belgedeki MERSİS numarasıyla uyuşmuyor; fişten kontrol edin.`] }
      : { vkn: read };
  }
  if (fromMersis) {
    const detail = read ? `Okunan VKN (${read}) sağlama kontrolünden geçmedi; ` : "";
    return { vkn: fromMersis, flag: ["TAX_ID_FROM_MERSIS", "info", `${detail}VKN belgedeki MERSİS numarasından alındı.`] };
  }
  return read
    ? { vkn: read, flag: ["INVALID_TAX_ID", "warning", `Satıcı VKN/TCKN'si (${read}) sağlama kontrolünden geçmedi; bir hanesi yanlış okunmuş olabilir.`] }
    : { vkn: null, flag: ["MISSING_TAX_ID", "warning", "Satıcı VKN/TCKN'si okunamadı."] };
}

const genericDiscountWords = new Set(["INDIRIM", "INDIRIMI", "INDIR", "IPTAL", "URUN", "URUNU", "KAMPANYA", "KUPON", "MONEY", "KARTA", "KART"]);

/**
 * İndirim, kupon ve ürün iptali satırlarını (negatif tutar) aynı KDV oranındaki ilgili ürün satırından düşer.
 * Önce açıklaması ortak kelime içeren, yoksa en yakın önceki ürün seçilir. Uygun ürün yoksa satırlar olduğu gibi bırakılır
 * ve tutar doğrulaması incelemeye gönderir.
 */
function foldDiscounts(lines: ExtractedLine[]): { lines: ExtractedLine[]; folded: boolean } | null {
  if (!lines.some((line) => (line.grossAmount ?? 0) < 0)) return null;
  const result: ExtractedLine[] = [];
  const emptied = new Set<number>();
  for (const line of lines) {
    const discount = toCents(line.grossAmount);
    if (discount === null || discount >= 0) {
      result.push(line);
      continue;
    }
    const words = asciiUpper(line.description).split(/[^A-Z0-9]+/).filter((word) => word.length >= 4 && !genericDiscountWords.has(word));
    const candidates = result.flatMap((item, index) => {
      const gross = toCents(item.grossAmount);
      return item.vatRate === line.vatRate && gross !== null && gross > 0 && gross + discount >= 0 ? [index] : [];
    });
    const named = candidates.findLast((index) => words.some((word) => asciiUpper(result[index].description).includes(word)));
    const target = named ?? candidates.at(-1);
    if (target === undefined) return null;
    const gross = (toCents(result[target].grossAmount) as number) + discount;
    result[target] = { ...result[target], grossAmount: gross / 100 };
    if (gross === 0) emptied.add(target);
  }
  return { lines: result.filter((_, index) => !emptied.has(index)), folded: true };
}

const validVatRates = new Set([0, 1, 8, 10, 18, 20]);

/**
 * Türkiye'de KDV oranı 0, 1, 10 veya 20'dir (eski belgelerde 8, 18). "%1" gibi basılan oranın yüzde işareti rakam okunursa
 * 21 gibi geçersiz bir oran çıkar; baştaki fazla hane atılarak düzeltilir. Çağıran, düzeltmeyi yalnız basılı KDV toplamı
 * yeni oranlarla tuttuğunda kullanır.
 */
function repairVatRates(lines: ExtractedLine[]): { lines: ExtractedLine[]; changes: string[] } | null {
  const changes = new Set<string>();
  const repaired = lines.map((line) => {
    if (line.vatRate === null || validVatRates.has(line.vatRate) || !Number.isInteger(line.vatRate) || line.vatRate < 10) return line;
    const rate = Number(String(line.vatRate).slice(1));
    if (!validVatRates.has(rate)) return line;
    changes.add(`%${line.vatRate} → %${rate}`);
    return { ...line, vatRate: rate };
  });
  return changes.size ? { lines: repaired, changes: [...changes] } : null;
}

function isBag(line: ExtractedLine) {
  return /POSET|TORBA/.test(asciiUpper(line.description).replace(/[^A-Z]/g, ""));
}

/** Fişteki ürünlerin tamamı şahsi harcamaysa (KKEG), aynı alışverişin poşet bedeli de şahsidir. */
function bagsFollowPersonalPurchase(lines: ExtractedLine[]): ExtractedLine[] {
  const products = lines.filter((line) => !isBag(line));
  if (products.length === 0 || products.length === lines.length || products.some((line) => kkegRatio(line, undefined) !== 1)) {
    return lines;
  }
  return lines.map((line) => (isBag(line) ? { ...line, isAlcoholOrPersonal: true } : line));
}

export function findImageDuplicate(input: CoreAnalyzeInput): ReceiptFingerprint | undefined {
  const hash = input.imageHash.trim().toLowerCase();
  if (!hash) return undefined;
  return input.existingFingerprints.find((record) => record.imageHash.trim().toLowerCase() === hash);
}

function findDocumentDuplicate(input: CoreAnalyzeInput, receipt: ExtractedReceipt, date: string, total: number) {
  const number = receipt.receiptNo?.toUpperCase();
  if (!receipt.merchantVkn || !date || !number) return undefined;
  return input.existingFingerprints.find((record) =>
    record.merchantVkn.replace(/\s/g, "") === receipt.merchantVkn &&
    record.receiptDate.trim() === date && record.receiptNo.trim().toUpperCase() === number &&
    toCents(record.grandTotal) === total,
  );
}

/**
 * Belgelerden birinin VKN'si okunamamış ya da sağlamadan geçmemişse kesin eşleşme yapılamaz. Tarih, fiş no ve toplam
 * tutuyorsa belge reddedilmez, mükerrer olup olmadığına mali müşavir karar verir.
 */
function findPossibleDuplicate(input: CoreAnalyzeInput, receipt: ExtractedReceipt, date: string, total: number) {
  const number = receipt.receiptNo?.trim().toUpperCase();
  if (!date || !number) return undefined;
  const unverified = (vkn: string | null) => !isValidTaxId(vkn?.replace(/\s/g, "") ?? "");
  return input.existingFingerprints.find((record) =>
    (unverified(receipt.merchantVkn) || unverified(record.merchantVkn)) &&
    record.receiptDate.trim() === date && record.receiptNo.trim().toUpperCase() === number && toCents(record.grandTotal) === total,
  );
}

function resolvePayment(receipt: ExtractedReceipt, cardNumbers: string[]): PaymentMethod {
  const { paymentMethod, cardLast4 } = receipt;
  if (paymentMethod === "cash" || paymentMethod === "bank_transfer" || !cardLast4) return paymentMethod;
  if (cardNumbers.some((last4) => last4.trim() === cardLast4)) return "company_card";
  return "personal_card";
}

export function calculateLine(gross: number, vatRate: number): Amounts {
  const net = Math.round(gross * 100 / (100 + vatRate));
  return { net, vat: gross - net, gross };
}

function isVehicleExpense(line: ExtractedLine): boolean {
  return line.category === "fuel" || line.category === "transport";
}

function kkegRatio(line: ExtractedLine, vehicle: VehicleType | undefined): Allocation["ratio"] {
  if (line.isAlcoholOrPersonal || line.category === "alcohol" || line.category === "personal") return 1;
  return vehicle === "binek" && isVehicleExpense(line) ? 0.3 : 0;
}

function reconcileVatByRate(lines: ExtractedLine[], amounts: Amounts[], vatRates: number[], difference: number, vehicle?: VehicleType) {
  const groups = new Map<number, number[]>();
  for (const [index, rate] of vatRates.entries()) {
    const existing = groups.get(rate);
    if (existing) existing.push(index);
    else groups.set(rate, [index]);
  }

  const adjustments = [...groups].map(([rate, indexes]) => {
    const gross = indexes.reduce((sum, index) => sum + amounts[index].gross, 0);
    const lineVat = indexes.reduce((sum, index) => sum + amounts[index].vat, 0);
    return { rate, indexes, delta: calculateLine(gross, rate).vat - lineVat };
  });
  if (adjustments.reduce((sum, { delta }) => sum + delta, 0) !== difference) return false;

  for (const { rate, indexes, delta } of adjustments) {
    if (delta === 0) continue;
    const ratio = kkegRatio(lines[indexes[0]], vehicle);
    if (indexes.some((index) => kkegRatio(lines[index], vehicle) !== ratio)) return false;

    // Apply each cent where the unrounded VAT is closest to the corrected amount.
    const direction = Math.sign(delta);
    const remainder = (index: number) => amounts[index].gross * rate / (100 + rate) - amounts[index].vat;
    indexes.sort((left, right) => direction * (remainder(right) - remainder(left)));
    let remaining = Math.abs(delta);
    for (const index of indexes) {
      if (remaining === 0) break;
      const amount = amounts[index];
      if (amount.vat + direction < 0 || amount.net - direction < 0) continue;
      amount.vat += direction;
      amount.net -= direction;
      remaining--;
    }
    if (remaining !== 0) return false;
  }
  return true;
}

function reconcileAmounts(lines: ExtractedLine[], grand: number, subtotal: number | null, vat: number | null, vehicle?: VehicleType) {
  if (lines.length === 0 || subtotal === null || vat === null || subtotal < 0 || vat < 0 || subtotal + vat !== grand) return null;

  const grossAmounts: number[] = [];
  const vatRates: number[] = [];
  for (const line of lines) {
    const gross = toCents(line.grossAmount);
    if (gross === null || gross < 0 || line.vatRate === null) return null;
    grossAmounts.push(gross);
    vatRates.push(line.vatRate);
  }

  const difference = grand - grossAmounts.reduce((sum, amount) => sum + amount, 0);
  if (Math.abs(difference) > LINE_TOTAL_TOLERANCE) return null;
  // Apply a gross adjustment only when all lines share the same tax treatment.
  const firstRatio = kkegRatio(lines[0], vehicle);
  if (difference !== 0 && lines.some((line) => line.vatRate !== vatRates[0] || kkegRatio(line, vehicle) !== firstRatio)) return null;
  const largest = grossAmounts.reduce((max, amount, index) => amount > grossAmounts[max] ? index : max, 0);
  grossAmounts[largest] += difference;
  if (grossAmounts[largest] < 0) return null;

  const amounts = grossAmounts.map((gross, index) => calculateLine(gross, vatRates[index]));
  const vatDifference = vat - amounts.reduce((sum, amount) => sum + amount.vat, 0);
  if (vatDifference !== 0 && !reconcileVatByRate(lines, amounts, vatRates, vatDifference, vehicle)) return null;
  return { amounts, adjusted: difference !== 0 || vatDifference !== 0 };
}

function reconcilePrintedAmounts(printed: QrInvoiceEvidence, receiptLines: ExtractedLine[], grand: number, subtotal: number | null, vat: number | null) {
  const { lines, taxInclusive } = printed;
  if (lines.length !== receiptLines.length || lines.some((amount, index) => receiptLines[index].vatRate === 0 && amount.vat !== 0)) {
    return null;
  }
  const netTotal = lines.reduce((total, line) => total + line.net, 0);
  const vatTotal = lines.reduce((total, line) => total + line.vat, 0);
  if (netTotal !== subtotal || vatTotal !== vat || netTotal + vatTotal !== grand || taxInclusive !== grand) return null;
  return { amounts: [...lines], adjusted: false };
}

function allocate(line: ExtractedLine, amount: Amounts, vehicle: VehicleType | undefined): Allocation {
  const ratio = kkegRatio(line, vehicle);
  if (ratio === 1) {
    return { expense: 0, vat: 0, kkeg: amount.gross, ratio: 1, reason: "Alkol veya şahsi harcama: matrah ve KDV KKEG." };
  }
  if (ratio === 0.3) {
    const expense = Math.round(amount.net * 70 / 100);
    const vat = Math.round(amount.vat * 70 / 100);
    return { expense, vat, kkeg: amount.gross - expense - vat, ratio: 0.3, reason: "Kayıtlı binek araç: matrah ve KDV %70 indirilebilir, %30 KKEG (KDVK Md. 30/d)." };
  }
  return { expense: amount.net, vat: amount.vat, kkeg: 0, ratio: 0, reason: vehicle === "ticari" && isVehicleExpense(line) ? "Kayıtlı ticari araç: %100 gider ve KDV." : "Normal gider ve indirilecek KDV." };
}

function journalDraft(rows: Array<{ line: ExtractedLine; allocation: Allocation }>, payment: Exclude<PaymentMethod, "unknown">,
  cardLast4: string | null, grand: number): JournalEntry[] {
  const debits = new Map<string, JournalEntry>();
  for (const { line, allocation } of rows) {
    const expenseAccount = expenseAccounts[line.category] ?? otherExpenseAccount;
    const vatAccount: Account = [`191.${String(line.vatRate).padStart(2, "0")}`, `İndirilecek KDV (%${line.vatRate})`];
    const kkegAccount: Account = allocation.ratio === 0.3 ? ["689.01", "KKEG (Binek Araç %30 Matrah + KDV)"] : ["689.02", "KKEG (Alkol veya Şahsi Harcama)"];
    const rowDebits: Debit[] = [[expenseAccount, allocation.expense], [vatAccount, allocation.vat], [kkegAccount, allocation.kkeg]];
    for (const [[accountCode, accountName], cents] of rowDebits) {
      if (cents === 0) continue;
      const entry = debits.get(accountCode);
      if (entry) entry.debit += cents;
      else debits.set(accountCode, { accountCode, accountName, debit: cents, credit: 0 });
    }
  }
  const entries = [...debits.values()].sort((left, right) => {
    // Show expense, deductible VAT and KKEG in posting order.
    const order = ["770", "191", "689"];
    const groupOrder = order.indexOf(left.accountCode.slice(0, 3)) - order.indexOf(right.accountCode.slice(0, 3));
    return groupOrder || left.accountCode.localeCompare(right.accountCode);
  });
  const [accountCode, name] = paymentAccounts[payment];
  return [
    ...entries.map((entry) => ({ ...entry, debit: entry.debit / 100 })),
    { accountCode, accountName: payment === "company_card" && cardLast4 ? `${name} (****${cardLast4})` : name, debit: 0, credit: grand / 100 },
  ];
}

export function evaluateReceipt(input: CoreAnalyzeInput, extracted: ExtractedReceipt | null, imageDuplicate?: ReceiptFingerprint,
  printed?: QrInvoiceEvidence): TaxResult {
  const taxId = extracted ? checkTaxId(extracted) : null;
  const discounts = extracted ? foldDiscounts(extracted.lineItems) : null;
  const receipt = extracted && {
    ...extracted, merchantVkn: taxId?.vkn ?? null, lineItems: bagsFollowPersonalPurchase(discounts?.lines ?? extracted.lineItems),
  };
  const hasNonFiscalNotice = (receipt?.hasNonFiscalNotice ?? false) || isNonFiscalTitle(receipt?.documentTitle);
  const grand = toCents(receipt?.grandTotal ?? imageDuplicate?.grandTotal ?? null) ?? 0;
  const printedSubtotal = toCents(receipt?.subtotal ?? null);
  const printedVat = toCents(receipt?.vatTotal ?? null);
  const subtotal = receipt?.subtotal == null && printedVat !== null ? grand - printedVat : printedSubtotal;
  const vat = receipt?.vatTotal == null && printedSubtotal !== null ? grand - printedSubtotal : printedVat;
  const receiptDate = validReceiptDate(receipt?.receiptDate ?? imageDuplicate?.receiptDate ?? null);
  const buyerMatches = !printed || (printed.buyerTaxId === input.company.vkn.replace(/\s/g, "") && !/^([01])\1{9,10}$/.test(printed.buyerTaxId));
  const supportsExpenseDraft = !printed || printed.invoiceType === "SATIS";
  const payment = receipt ? resolvePayment(receipt, input.company.companyCardLast4) : "unknown";
  const plate = receipt?.plateDetected ?? null;
  const vehicle = plate ? input.company.vehicles.find((item) => normalizePlate(item.plate) === normalizePlate(plate)) : undefined;
  const rateRepair = receipt && !printed ? repairVatRates(receipt.lineItems) : null;
  const ratesRepaired = !!rateRepair && reconcileAmounts(rateRepair.lines, grand, subtotal, vat, vehicle?.vehicleType) !== null;
  const lines = (ratesRepaired ? rateRepair?.lines : receipt?.lineItems) ?? [];
  const flags: ReceiptFlag[] = [];
  const flag = (code: string, severity: ReceiptFlag["severity"], message: string) => flags.push({ code, severity, message });
  let whatsappAutoReply = "";
  let reconciled: ReturnType<typeof reconcileAmounts> = null;

  if (hasNonFiscalNotice) {
    flag("NON_FISCAL_DOCUMENT", "error", "Belge mali değer taşımıyor ve gider belgesi olarak işlenemez.");
    whatsappAutoReply = "Gönderdiğiniz belgenin mali değeri yoktur. Bilgi fişi, adisyon veya POS slipi yerine lütfen aynı alışverişe ait mali fişi ya da faturayı gönderin.";
  } else if (!imageDuplicate && (!receipt || receipt.readabilityScore < MIN_READABILITY || grand <= 0 || !receiptDate)) {
    flag("UNREADABLE_RECEIPT", "error", "Fiş okunamadı veya tarih ya da toplam tutar eksik.");
    whatsappAutoReply = "Fişiniz okunamadı. Lütfen tarih, satırlar ve toplamın göründüğü net bir fotoğraf gönderin.";
  } else if (imageDuplicate || (receipt && findDocumentDuplicate(input, receipt, receiptDate, grand))) {
    flag("DUPLICATE_RECEIPT", "error", "Bu belge daha önce yüklenmiş.");
    whatsappAutoReply = "Bu fiş daha önce yüklendi. Farklı bir işleme ait fişiniz varsa lütfen onu gönderin.";
  } else if (receipt?.documentType === "okc_fisi" && grand > VUK_2026_LIMIT) {
    const total = tryFormatter.format(grand / 100);
    flag("VUK_2026_LIMIT_EXCEEDED", "error", `${total} TL tutarındaki ÖKC fişi 2026 için 12.000,00 TL sınırını aşıyor.`);
    whatsappAutoReply = `Fişinizin tutarı ${total} TL ve 12.000,00 TL sınırını aşıyor. Lütfen bu işlem için düzenlenen faturayı gönderin.`;
  } else if (receipt) {
    if (taxId?.flag) flag(...taxId.flag);
    const dateWarning = dateOutOfRange(receiptDate);
    if (dateWarning) flag("DATE_OUT_OF_RANGE", "warning", dateWarning);
    const numberWarning = printed ? null : invoiceNumberWarning(receipt, receiptDate);
    if (numberWarning) flag("INVALID_RECEIPT_NO", "warning", numberWarning);
    if (findPossibleDuplicate(input, receipt, receiptDate, grand)) {
      flag("POSSIBLE_DUPLICATE", "warning", "Aynı tarih, fiş no ve tutarda bir belge daha önce yüklenmiş; VKN doğrulanamadığı için mükerrer olup olmadığını kontrol edin.");
    }
    if (discounts?.folded) flag("DISCOUNT_LINES_MERGED", "info", "İndirim ve iptal satırları ilgili ürün satırlarından düşüldü.");
    if (ratesRepaired) {
      flag("VAT_RATE_CORRECTED", "info", `Geçersiz okunan KDV oranı belgedeki KDV toplamıyla doğrulanarak düzeltildi (${rateRepair?.changes.join(", ")}).`);
    }
    if (receipt.documentType === "okc_fisi" && lines.some((line) => line.category === "electronics")) {
      flag("INVOICE_RECOMMENDED_FOR_ASSET", "warning", "Demirbaş olabilecek kalem için fatura istenmesi önerilir.");
    }
    reconciled = printed ? reconcilePrintedAmounts(printed, lines, grand, subtotal, vat)
      : reconcileAmounts(lines, grand, subtotal, vat, vehicle?.vehicleType);
    if (!reconciled) flag("MATH_MISMATCH", "warning", "Satır tutarları, matrah veya KDV belge toplamlarıyla doğrulanamadı.");
    if (reconciled?.adjusted) flag("ROUNDING_ADJUSTMENT", "info", "Küçük tutar farkı belge toplamlarına göre satır tutarlarına yansıtıldı.");
    if (!buyerMatches) flag("INVOICE_BUYER_UNVERIFIED", "warning", "Faturanın alıcısı seçili mükellef olarak doğrulanamadı.");
    if (!supportsExpenseDraft) flag("INVOICE_TYPE_REQUIRES_REVIEW", "warning", "Fatura tipi mali müşavir incelemesi gerektiriyor.");
    if (plate && !vehicle) flag("UNREGISTERED_PLATE", "warning", `Belgedeki ${plate} plakası mükellefte kayıtlı değil.`);
    if (receipt.naceFit !== "fit") flag("NACE_MISMATCH", "warning", "Harcamanın mükellefin NACE faaliyetiyle uyumu incelenmeli.");
    if (receipt.documentType === "unknown") flag("UNKNOWN_DOCUMENT_TYPE", "warning", "Belge türü belirlenemedi.");
    if (payment === "unknown") flag("UNKNOWN_PAYMENT_METHOD", "warning", "Fişin ödeme hesabı doğrulanamadı.");
  }

  const rows = lines.map((line, index) => {
    const gross = toCents(line.grossAmount) ?? 0;
    const amounts = reconciled?.amounts[index] ?? printed?.lines[index]
      ?? (line.vatRate === null ? { gross, net: 0, vat: 0 } : calculateLine(gross, line.vatRate));
    const allocation = reconciled && buyerMatches && supportsExpenseDraft ? allocate(line, amounts, vehicle?.vehicleType) : null;
    return { line, amounts, allocation };
  });
  if (rows.some(({ allocation }) => allocation?.ratio === 0.3)) {
    flag("VEHICLE_70_30_SPLIT", "info", `Kayıtlı binek araç (${vehicle?.plate}) için matrah ve KDV %70/%30 ayrıldı.`);
  }
  if (rows.some(({ allocation }) => allocation?.ratio === 1)) {
    flag("LINE_ITEM_KKEG_SPLIT", "info", "Alkol ve şahsi harcama satırlarının matrahı ve KDV'si KKEG'ye ayrıldı.");
  }

  const status = flags.some(({ severity }) => severity === "error") ? "invalid"
    : flags.some(({ severity }) => severity === "warning") ? "needs_review" : "pre_approved";
  const allocated = rows.flatMap(({ line, allocation }) => allocation ? [{ line, allocation }] : []);
  const totals = allocated.reduce((sum, { allocation }) => ({
    expense: sum.expense + allocation.expense, vat: sum.vat + allocation.vat, kkeg: sum.kkeg + allocation.kkeg,
  }), { expense: 0, vat: 0, kkeg: 0 });
  const canDraft = reconciled !== null && buyerMatches && supportsExpenseDraft && (!plate || vehicle !== undefined);
  const isBalanceSheet = input.company.ledgerType === "bilanco";
  const defterBeyanEntries: DefterBeyanEntry[] = canDraft ? allocated.map(({ line, allocation }) => ({
    description: line.description, category: line.category, deductibleExpense: allocation.expense / 100,
    deductibleVat: allocation.vat / 100, kkegTotal: allocation.kkeg / 100,
  })) : [];
  const journalEntries = isBalanceSheet && canDraft && payment !== "unknown"
    ? journalDraft(allocated, payment, receipt?.cardLast4 ?? null, grand) : [];
  const disposition = status === "pre_approved" ? "Belge mali müşavirinizin ön onay havuzuna alındı."
    : status === "needs_review" ? "Belge mali müşavirinizin incelemesine iletildi." : flags[0].message;

  return {
    companyId: input.company.id, imageHash: input.imageHash, status,
    documentType: receipt?.documentType ?? "unknown", hasNonFiscalNotice, merchantName: receipt?.merchantName ?? "",
    merchantVkn: receipt?.merchantVkn ?? imageDuplicate?.merchantVkn ?? "", receiptNo: receipt?.receiptNo ?? imageDuplicate?.receiptNo ?? "", receiptDate,
    plateDetected: plate, paymentMethod: payment, cardLast4: receipt?.cardLast4 ?? null,
    readabilityScore: receipt?.readabilityScore ?? 0, currency: "TRY", subtotal: (subtotal ?? 0) / 100,
    vatTotal: (vat ?? 0) / 100, grandTotal: grand / 100,
    deductibleExpense: canDraft ? totals.expense / 100 : 0, deductibleVat: canDraft ? totals.vat / 100 : 0, kkegTotal: canDraft ? totals.kkeg / 100 : 0,
    lineItems: rows.map(({ line, amounts, allocation }) => ({
      description: line.description, quantity: line.quantity, netAmount: amounts.net / 100, vatRate: line.vatRate,
      vatAmount: amounts.vat / 100, grossAmount: amounts.gross / 100, category: line.category,
      isKkeg: allocation?.ratio === 1, kkegRatio: allocation?.ratio ?? 0, reason: allocation?.reason ?? "Muhasebe ayrımı doğrulanmadı.",
    })),
    flags, aiExplanation: [receipt?.shortTurkishExplanation, disposition].filter(Boolean).join(" "), journalEntries,
    ...(!isBalanceSheet ? { defterBeyanEntries } : {}),
    whatsappAutoReply: whatsappAutoReply || disposition,
  };
}
