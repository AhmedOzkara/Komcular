/**
 * MOCK deterministik motor — yalnızca NEXT_PUBLIC_USE_MOCK=true iken kullanılır.
 *
 * Gerçek vergi motoru `services/core` (Kişi 3), gerçek mutabakat motoru `apps/api` (Kişi 2)
 * tarafındadır. Bu dosya, arayüzün backend beklemeden API_CONTRACT.md ile birebir aynı
 * şekilde ve kuruşu kuruşuna tutarlı (Borç = Alacak) veri üretmesi için aynı kuralları
 * sade biçimde taklit eder. Hiçbir hesap LLM'e bırakılmaz.
 */
import { formatAmount, formatDate, formatTL, round2 } from "@/lib/format";
import type {
  Company,
  DocumentType,
  JournalEntry,
  LineCategory,
  LineItem,
  PaymentMethod,
  ReceiptAnalysisResult,
  ReceiptDecisionRequest,
  ReceiptFlag,
  ReceiptSource,
  ReceiptStatus,
  ReconciliationResult,
  ReconciliationStatus,
  ReconciliationTransaction,
} from "@/lib/types";

export const OKC_LIMIT_2026 = 12000;
const READABILITY_MIN = 55;

export interface DraftLine {
  description: string;
  quantity: number;
  netAmount: number;
  vatRate: number;
  category: LineCategory;
  isAlcoholOrPersonal?: boolean;
}

export interface ReceiptDraft {
  /** WhatsApp mesajlarında kullanılan kısa satıcı adı (sözleşme alanı değildir) */
  shortName: string;
  documentType: DocumentType;
  merchantName: string;
  merchantVkn: string;
  receiptNo: string;
  receiptDate: string;
  plateDetected: string | null;
  paymentMethod: PaymentMethod;
  cardLast4: string | null;
  readabilityScore: number;
  expenseAccount: { code: string; name: string };
  naceFit?: "fit" | "suspicious" | "mismatch";
  naceNote?: string;
  lines: DraftLine[];
}

export interface ComposeMeta {
  id: string;
  companyId: string;
  source: ReceiptSource;
  imageUrl: string;
  imageHash: string;
  createdAt: string;
  /** Mock senaryosu elle seçildiyse aynı fotoğrafın tekrar kullanılması mükerrer sayılmaz */
  skipImageHashCheck?: boolean;
}

const CATEGORY_TEXT: Record<LineCategory, string> = {
  fuel: "Akaryakıt",
  food: "Yemek / gıda",
  alcohol: "Alkollü içecek",
  office_supply: "Kırtasiye / ofis malzemesi",
  electronics: "Elektronik / demirbaş",
  transport: "Ulaşım / taşıma",
  personal: "Kişisel harcama",
  other: "Genel",
};

export function normalizePlate(plate: string): string {
  return plate.toLocaleUpperCase("tr-TR").replace(/\s+/g, "");
}

function normalizeText(value: string): string {
  return value
    .toLocaleUpperCase("tr-TR")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function merchantSimilar(a: string, b: string): boolean {
  const na = normalizeText(a);
  const nb = normalizeText(b);
  const firstA = na.split(" ").find((t) => t.length >= 3);
  const firstB = nb.split(" ").find((t) => t.length >= 3);
  const flatA = na.replace(/ /g, "");
  const flatB = nb.replace(/ /g, "");
  return Boolean((firstA && flatB.includes(firstA)) || (firstB && flatA.includes(firstB)));
}

function tl(value: number): string {
  return `${formatAmount(value)} TL`;
}

function paymentAccount(method: PaymentMethod, cardLast4: string | null): { code: string; name: string } {
  switch (method) {
    case "cash":
      return { code: "100.01", name: "Kasa" };
    case "bank_transfer":
      return { code: "102.01", name: "Bankalar" };
    case "company_card":
      return { code: "309.01", name: `Ticari Kredi Kartları${cardLast4 ? ` (****${cardLast4})` : ""}` };
    case "personal_card":
      return { code: "331.01", name: `Ortaklara Borçlar (Şahsi Kart${cardLast4 ? ` ****${cardLast4}` : ""})` };
    default:
      return { code: "320.01", name: "Satıcılar" };
  }
}

function vatAccount(rate: number): { code: string; name: string } {
  return { code: `191.${String(rate).padStart(2, "0")}`, name: `İndirilecek KDV (%${rate})` };
}

interface ComputedLine extends LineItem {
  kkegAccount: { code: string; name: string } | null;
  deductibleNet: number;
  deductibleVatPart: number;
  kkegPart: number;
}

function computeLine(
  base: { description: string; quantity: number; netAmount: number; vatRate: number; category: string },
  ratio: number,
  isKkeg: boolean,
  reason: string,
  kkegAccount: { code: string; name: string } | null,
): ComputedLine {
  const netAmount = round2(base.netAmount);
  const vatAmount = round2((netAmount * base.vatRate) / 100);
  const grossAmount = round2(netAmount + vatAmount);
  const deductibleNet = round2(netAmount * (1 - ratio));
  const deductibleVatPart = round2(vatAmount * (1 - ratio));
  const kkegPart = round2(grossAmount - deductibleNet - deductibleVatPart);
  return {
    description: base.description,
    quantity: base.quantity,
    netAmount,
    vatRate: base.vatRate,
    vatAmount,
    grossAmount,
    category: base.category,
    isKkeg,
    kkegRatio: ratio,
    reason,
    kkegAccount,
    deductibleNet,
    deductibleVatPart,
    kkegPart,
  };
}

function stripComputed(line: ComputedLine): LineItem {
  return {
    description: line.description,
    quantity: line.quantity,
    netAmount: line.netAmount,
    vatRate: line.vatRate,
    vatAmount: line.vatAmount,
    grossAmount: line.grossAmount,
    category: line.category,
    isKkeg: line.isKkeg,
    kkegRatio: line.kkegRatio,
    reason: line.reason,
  };
}

function buildJournal(
  lines: ComputedLine[],
  expenseAccount: { code: string; name: string },
  payment: { code: string; name: string },
  grandTotal: number,
): JournalEntry[] {
  const debit = new Map<string, JournalEntry>();
  const add = (code: string, name: string, amount: number) => {
    if (amount <= 0) return;
    const existing = debit.get(code);
    if (existing) existing.debit = round2(existing.debit + amount);
    else debit.set(code, { accountCode: code, accountName: name, debit: round2(amount), credit: 0 });
  };
  for (const line of lines) add(expenseAccount.code, expenseAccount.name, line.deductibleNet);
  for (const line of lines) {
    const vat = vatAccount(line.vatRate);
    add(vat.code, vat.name, line.deductibleVatPart);
  }
  for (const line of lines) if (line.kkegAccount) add(line.kkegAccount.code, line.kkegAccount.name, line.kkegPart);
  const entries = [...debit.values()];
  entries.push({ accountCode: payment.code, accountName: payment.name, debit: 0, credit: round2(grandTotal) });
  return entries;
}

export function journalBalance(entries: JournalEntry[]): { debit: number; credit: number; balanced: boolean } {
  const debit = round2(entries.reduce((s, e) => s + e.debit, 0));
  const credit = round2(entries.reduce((s, e) => s + e.credit, 0));
  return { debit, credit, balanced: Math.abs(debit - credit) < 0.005 };
}

/** services/core/taxEngine.ts kontrol sırasının (1→9) sade mock karşılığı */
export function composeReceipt(
  draft: ReceiptDraft,
  company: Pick<Company, "naceCode" | "naceDescription" | "ledgerType" | "vehicles">,
  existing: ReceiptAnalysisResult[],
  meta: ComposeMeta,
): ReceiptAnalysisResult {
  const raw = draft.lines.map((l) => computeLine(l, 0, false, "", null));
  const subtotal = round2(raw.reduce((s, l) => s + l.netAmount, 0));
  const vatTotal = round2(raw.reduce((s, l) => s + l.vatAmount, 0));
  const grandTotal = round2(subtotal + vatTotal);
  const short = draft.shortName;
  const isletme = company.ledgerType === "isletme";

  const base = {
    id: meta.id,
    companyId: meta.companyId,
    source: meta.source,
    imageUrl: meta.imageUrl,
    imageHash: meta.imageHash,
    documentType: draft.documentType,
    merchantName: draft.merchantName,
    merchantVkn: draft.merchantVkn,
    receiptNo: draft.receiptNo,
    receiptDate: draft.receiptDate,
    plateDetected: draft.plateDetected,
    paymentMethod: draft.paymentMethod,
    cardLast4: draft.cardLast4,
    readabilityScore: draft.readabilityScore,
    // e-Arşiv faturada tutarlar karekoddan okunur; yapay zekâ çağrılmaz (#10, #19).
    ...(draft.documentType === "e_arsiv"
      ? { extractionMethod: "qr" as const, aiUsage: null }
      : { extractionMethod: "ai" as const }),
    currency: "TRY",
    subtotal,
    vatTotal,
    grandTotal,
    createdAt: meta.createdAt,
  };

  const invalid = (flag: ReceiptFlag, aiExplanation: string, whatsappAutoReply: string): ReceiptAnalysisResult => ({
    ...base,
    status: "invalid",
    deductibleExpense: 0,
    deductibleVat: 0,
    kkegTotal: 0,
    lineItems: raw.map((l) =>
      stripComputed({ ...l, reason: "Belge Hatalı olduğu için vergi ayrımı ve yevmiye kaydı yapılmadı." }),
    ),
    flags: [flag],
    aiExplanation,
    journalEntries: [],
    whatsappAutoReply,
  });

  // 1) Bulanıklık / okunamama
  if (draft.readabilityScore < READABILITY_MIN || grandTotal <= 0 || !draft.receiptDate) {
    return invalid(
      {
        code: "UNREADABLE_RECEIPT",
        severity: "error",
        message: `Fiş okunamadı (okunabilirlik skoru %${draft.readabilityScore}). Tutar/tarih güvenilir biçimde çıkarılamadı.`,
      },
      `Fiş görüntüsü bulanık veya eksik (okunabilirlik %${draft.readabilityScore}). Tutar ve tarih güvenilir şekilde okunamadığı için belge Hatalı işaretlendi ve mükelleften yeniden çekim istendi.`,
      "⚠️ Gönderdiğiniz fiş okunamadı (bulanık/eksik görüntü). Lütfen fişi düz bir zeminde, ışıklı ortamda ve tamamı görünecek şekilde yeniden fotoğraflayıp gönderiniz.",
    );
  }

  // 2) Mükerrer kontrolü (görsel hash VEYA VKN + tarih + fiş no + tutar)
  const duplicate = existing.find(
    (r) =>
      r.status !== "rejected" &&
      ((!meta.skipImageHashCheck && meta.imageHash && r.imageHash === meta.imageHash) ||
        (r.merchantVkn === draft.merchantVkn &&
          r.receiptDate === draft.receiptDate &&
          r.receiptNo === draft.receiptNo &&
          Math.abs(r.grandTotal - grandTotal) < 0.01)),
  );
  if (duplicate) {
    const byHash = !meta.skipImageHashCheck && duplicate.imageHash === meta.imageHash;
    return invalid(
      {
        code: "DUPLICATE_RECEIPT",
        severity: "error",
        message: `Mükerrer belge: ${duplicate.id} numaralı kayıtla ${byHash ? "görsel parmak izi (SHA-256)" : "satıcı VKN + tarih + fiş no + tutar"} eşleşti.`,
      },
      `Bu belge daha önce ${formatDate(duplicate.receiptDate)} tarihli ${duplicate.id} kaydıyla sisteme yüklenmiş. Aynı giderin iki kez yazılmasını önlemek için Hatalı işaretlendi.`,
      `⚠️ Gönderdiğiniz ${short} fişi (${tl(grandTotal)}) sistemde zaten kayıtlı. Mükerrer kayıt önlendi; ek bir işlem yapmanıza gerek yok.`,
    );
  }

  // 3) 2026 VUK 12.000 TL fatura düzenleme sınırı (588 Sıra No.lu Tebliğ)
  if (draft.documentType === "okc_fisi" && grandTotal > OKC_LIMIT_2026) {
    return invalid(
      {
        code: "VUK_2026_LIMIT_EXCEEDED",
        severity: "error",
        message: `ÖKC fişi toplamı ${formatTL(grandTotal)}; 2026 fatura düzenleme sınırı ${formatTL(OKC_LIMIT_2026)} aşıldı (588 Sıra No.lu VUK Tebliği).`,
      },
      `ÖKC fişi toplamı (${formatTL(grandTotal)}) 2026 yılı ${formatTL(OKC_LIMIT_2026)} fatura düzenleme sınırını aşıyor. Bu tutar için fatura / e-Arşiv düzenlenmesi zorunludur; belge Hatalı işaretlendi ve mükellefe WhatsApp'tan uyarı gönderildi.`,
      `⚠️ ${short} fişiniz (${tl(grandTotal)}) 2026 yılı 12.000 TL fatura sınırını aşıyor. ÖKC fişiyle gider yazılamaz; lütfen satıcıdan şirketiniz adına e-Arşiv fatura isteyip bu sohbete gönderiniz.`,
    );
  }

  const flags: ReceiptFlag[] = [];
  let status: ReceiptStatus = "pre_approved";

  // 3b) Demirbaş niteliğinde elektronik ÖKC fişi → fatura önerilir
  if (draft.documentType === "okc_fisi" && raw.some((l) => l.category === "electronics")) {
    status = "needs_review";
    flags.push({
      code: "INVOICE_RECOMMENDED_FOR_ASSET",
      severity: "warning",
      message: "Elektronik/demirbaş niteliğindeki alım ÖKC fişiyle belgelendirilmiş; fatura alınması önerilir.",
    });
  }

  // 5) Plaka & binek / ticari araç
  const plate = draft.plateDetected;
  const vehicle = plate ? company.vehicles.find((v) => normalizePlate(v.plate) === normalizePlate(plate)) : undefined;
  const vehicleLine = (c: string) => c === "fuel" || c === "transport";
  let vehicleMode: "binek" | "ticari" | "unregistered" | null = null;
  if (plate && raw.some((l) => vehicleLine(l.category))) {
    vehicleMode = vehicle ? vehicle.vehicleType : "unregistered";
  }

  let alcoholTotal = 0;
  const alcoholNames: string[] = [];
  const lines: ComputedLine[] = draft.lines.map((l) => {
    if (l.isAlcoholOrPersonal) {
      const alcohol = l.category === "alcohol";
      const computed = computeLine(
        l,
        1,
        true,
        alcohol
          ? "Alkollü içecek kalemi: matrah ve KDV gider/indirim konusu yapılmaz → 689 KKEG."
          : "Kişisel nitelikli kalem: matrah ve KDV gider/indirim konusu yapılmaz → 689 KKEG.",
        alcohol
          ? { code: "689.02", name: "KKEG (Alkollü İçecek Matrah + KDV)" }
          : { code: "689.04", name: "KKEG (Kişisel Harcama Matrah + KDV)" },
      );
      alcoholTotal = round2(alcoholTotal + computed.grossAmount);
      alcoholNames.push(`${l.description} – ${formatTL(computed.grossAmount)}`);
      return computed;
    }
    if (vehicleMode && vehicleLine(l.category) && plate) {
      if (vehicleMode === "binek") {
        return computeLine(
          l,
          0.3,
          false,
          `Kayıtlı binek araç (${vehicle?.plate ?? plate}): %70 gider/KDV, %30 KKEG (KDVK Md. 30/d).`,
          { code: "689.01", name: "KKEG (Binek Araç %30 Matrah + KDV)" },
        );
      }
      if (vehicleMode === "ticari") {
        return computeLine(l, 0, false, `Kayıtlı ticari araç (${vehicle?.plate ?? plate}): %100 gider + %100 KDV indirimi.`, null);
      }
      return computeLine(
        l,
        1,
        true,
        `Plaka (${plate}) şirket araç listesinde kayıtlı değil; ihtiyaten tamamı KKEG önerildi. Araç kaydedilirse binek %70/%30, ticari %100 uygulanır.`,
        { code: "689.03", name: "KKEG (Kayıtsız Araç - Müşavir İncelemesinde)" },
      );
    }
    const reason = isletme
      ? `${CATEGORY_TEXT[l.category]} kalemi: Defter-Beyan gider kaydı, KDV indirilecek KDV olarak ayrıldı.`
      : `${CATEGORY_TEXT[l.category]} kalemi faaliyetle ilgili: %100 gider + KDV indirimi.`;
    return computeLine(l, 0, false, reason, null);
  });

  if (vehicleMode === "binek") {
    flags.push({
      code: "VEHICLE_70_30_SPLIT",
      severity: "info",
      message: `Kayıtlı binek araç plakası (${vehicle?.plate ?? plate}) eşleşti. Matrah ve KDV %70-%30 bölündü.`,
    });
  } else if (vehicleMode === "ticari") {
    flags.push({
      code: "VEHICLE_COMMERCIAL_FULL",
      severity: "info",
      message: `Kayıtlı ticari araç plakası (${vehicle?.plate ?? plate}) eşleşti. Matrah ve KDV %100 gider/indirim yazıldı.`,
    });
  } else if (vehicleMode === "unregistered") {
    status = "needs_review";
    flags.push({
      code: "UNREGISTERED_PLATE",
      severity: "warning",
      message: `Fişteki plaka (${plate}) mükellefin kayıtlı araçları arasında yok. Mali müşavir incelemesi gerekli.`,
    });
  }

  // 6) Satır bazlı alkol / kişisel KKEG
  if (alcoholNames.length > 0) {
    flags.push({
      code: "LINE_ITEM_KKEG_SPLIT",
      severity: "warning",
      message: `${alcoholNames.length} kalem (${alcoholNames.join(", ")}) matrah + KDV ile 689 KKEG'ye ayrıldı; diğer kalemler normal gider işlendi.`,
    });
  }

  // 7) NACE uyumu
  if (draft.naceFit && draft.naceFit !== "fit") {
    status = "needs_review";
    flags.push({
      code: "NACE_MISMATCH",
      severity: "warning",
      message:
        draft.naceNote ??
        `Harcama, mükellefin faaliyet koduyla (${company.naceCode} ${company.naceDescription}) ilişkilendirilemedi.`,
    });
  }

  const deductibleExpense = round2(lines.reduce((s, l) => s + l.deductibleNet, 0));
  const deductibleVat = round2(lines.reduce((s, l) => s + l.deductibleVatPart, 0));
  const kkegTotal = round2(grandTotal - deductibleExpense - deductibleVat);

  // 9) TDHP (bilanço) veya Defter-Beyan (işletme)
  const journalEntries = isletme
    ? []
    : buildJournal(lines, draft.expenseAccount, paymentAccount(draft.paymentMethod, draft.cardLast4), grandTotal);

  const defterNote = isletme ? " İşletme defteri mükellefi olduğu için Defter-Beyan gider kaydı üretildi." : "";
  let aiExplanation: string;
  let whatsappAutoReply: string;
  const head = `${short} - ${tl(grandTotal)}`;

  if (status === "needs_review" && vehicleMode === "unregistered") {
    aiExplanation = `Akaryakıt fişindeki plaka (${plate}) şirkete kayıtlı değil. Gider şirket adına kabul edilmeden önce mali müşavir incelemesine yönlendirildi; ihtiyaten tamamı KKEG önerildi.${defterNote}`;
    whatsappAutoReply = `🔎 Fişiniz (${head}) alındı. Fişteki plaka (${plate}) şirketinize kayıtlı görünmüyor; mali müşaviriniz inceleyecek. Araç şirketinize aitse ruhsat fotoğrafını gönderebilirsiniz.`;
  } else if (status === "needs_review" && flags.some((f) => f.code === "NACE_MISMATCH")) {
    aiExplanation = `${draft.naceNote ?? "Harcama faaliyet koduyla ilişkilendirilemedi."} Şahsi harcama / KKEG şüphesiyle mali müşavir incelemesine yönlendirildi.${defterNote}`;
    whatsappAutoReply = `🔎 Fişiniz (${head}) alındı. Harcama faaliyet alanınızla (NACE ${company.naceCode}) doğrudan ilişkilendirilemediği için mali müşaviriniz inceleyecek.`;
  } else if (status === "needs_review") {
    aiExplanation = `Demirbaş niteliğindeki alım ÖKC fişiyle belgelendirilmiş; fatura alınması önerildiği için mali müşavir incelemesine yönlendirildi.${defterNote}`;
    whatsappAutoReply = `🔎 Fişiniz (${head}) alındı. Demirbaş alımlarında fatura önerilir; mali müşaviriniz inceleyecek.`;
  } else if (vehicleMode === "binek") {
    aiExplanation = `Akaryakıt gideri şirket faaliyetine uygun ve kayıtlı binek araç plakasıyla eşleşti. VUK Mük. Md. 227 gereği ön onaylı havuza alındı.${defterNote}`;
    whatsappAutoReply = `✅ Fişiniz (${head}) okundu. Kayıtlı binek aracınız için %70 gider / %30 KKEG ayrılarak mali müşavirinizin ön onay havuzuna iletildi.`;
  } else if (vehicleMode === "ticari") {
    aiExplanation = `Akaryakıt/araç gideri kayıtlı ticari araçla (${vehicle?.plate}) eşleşti; %100 gider ve %100 KDV indirimi uygulandı. VUK Mük. Md. 227 gereği ön onaylı havuza alındı.${defterNote}`;
    whatsappAutoReply = `✅ Fişiniz (${head}) okundu. Ticari aracınız (${vehicle?.plate}) için %100 gider ve KDV indirimi uygulanarak mali müşavirinizin ön onay havuzuna iletildi.`;
  } else if (alcoholNames.length > 0) {
    aiExplanation = `Restoran fişi satır bazlı okundu: yemek kalemleri gider olarak işlendi, alkollü içecek kalemi (${formatTL(alcoholTotal)}) matrah + KDV ile 689 KKEG'ye ayrıldı. VUK Mük. Md. 227 gereği ön onaylı havuza alındı.${defterNote}`;
    whatsappAutoReply = `✅ Fişiniz (${head}) okundu. Alkollü içecek kalemi (${tl(alcoholTotal)}) gider yazılamadığı için KKEG olarak ayrıldı; kalan tutar mali müşavirinizin ön onay havuzuna iletildi.`;
  } else {
    const cat = CATEGORY_TEXT[draft.lines[0]?.category ?? "other"];
    aiExplanation = `${cat} gideri mükellefin faaliyetiyle (NACE ${company.naceCode}) uyumlu; satır toplamları ve KDV tutarları doğrulandı. VUK Mük. Md. 227 gereği ön onaylı havuza alındı.${defterNote}`;
    whatsappAutoReply = `✅ Fişiniz (${head}) okundu ve mali müşavirinizin ön onay havuzuna iletildi.`;
  }

  return {
    ...base,
    status,
    deductibleExpense,
    deductibleVat,
    kkegTotal,
    lineItems: lines.map(stripComputed),
    flags,
    aiExplanation,
    journalEntries,
    whatsappAutoReply,
  };
}

/** PATCH /api/receipts/:id/decision mock karşılığı */
export function applyDecision(
  receipt: ReceiptAnalysisResult,
  ledgerType: Company["ledgerType"],
  req: ReceiptDecisionRequest,
): ReceiptAnalysisResult {
  const note = req.accountantNote?.trim();
  const noteFlag: ReceiptFlag[] = note ? [{ code: "ACCOUNTANT_NOTE", severity: "info", message: `Müşavir notu: ${note}` }] : [];
  const flags = receipt.flags.filter((f) => f.code !== "ACCOUNTANT_NOTE");

  if (req.decision === "rejected") {
    return { ...receipt, status: "rejected", flags: [...flags, ...noteFlag] };
  }
  if (!req.overrideKkeg) {
    return { ...receipt, status: "approved", flags: [...flags, ...noteFlag] };
  }

  // Müşavir kararıyla belgenin tamamı KKEG
  const lineItems = receipt.lineItems.map((l) => ({
    ...l,
    isKkeg: true,
    kkegRatio: 1,
    reason: "Mali müşavir kararıyla matrah + KDV tamamen KKEG (689) yapıldı.",
  }));
  const journalEntries: JournalEntry[] =
    ledgerType === "isletme"
      ? []
      : [
          { accountCode: "689.09", accountName: "KKEG (Mali Müşavir Kararı)", debit: receipt.grandTotal, credit: 0 },
          {
            ...(() => {
              const p = paymentAccount(receipt.paymentMethod, receipt.cardLast4);
              return { accountCode: p.code, accountName: p.name };
            })(),
            debit: 0,
            credit: receipt.grandTotal,
          },
        ];
  return {
    ...receipt,
    status: "approved",
    deductibleExpense: 0,
    deductibleVat: 0,
    kkegTotal: receipt.grandTotal,
    lineItems,
    journalEntries,
    flags: [
      ...flags,
      { code: "MANUAL_KKEG", severity: "warning", message: "Mali müşavir belgenin tamamını KKEG olarak işaretledi." },
      ...noteFlag,
    ],
  };
}

// ---------------------------------------------------------------------------
// Ekstre CSV & mutabakat
// ---------------------------------------------------------------------------

export interface StatementRow {
  date: string;
  description: string;
  amount: number;
  cardLast4: string | null;
  installmentInfo: string | null;
  paymentType: string;
}

function parseAmount(value: string): number {
  const v = value.trim().replace(/\s|₺|TL/gi, "");
  if (/^-?\d{1,3}(\.\d{3})*(,\d+)?$/.test(v) || (/,\d{1,2}$/.test(v) && !/\.\d{1,2}$/.test(v))) {
    return Math.abs(Number(v.replace(/\./g, "").replace(",", ".")));
  }
  return Math.abs(Number(v.replace(/,/g, "")));
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const out: string[] = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') {
        current += '"';
        i++;
      } else quoted = !quoted;
    } else if (ch === delimiter && !quoted) {
      out.push(current);
      current = "";
    } else current += ch;
  }
  out.push(current);
  return out.map((c) => c.trim());
}

function normalizeDate(value: string): string {
  const v = value.trim();
  const tr = /^(\d{2})[./](\d{2})[./](\d{4})$/.exec(v);
  if (tr) return `${tr[3]}-${tr[2]}-${tr[1]}`;
  return v.slice(0, 10);
}

/** Beklenen sütunlar: date,description,amount,cardLast4,installmentInfo,paymentType */
export function parseStatementCsv(text: string): StatementRow[] {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) throw new Error("CSV dosyası boş.");
  const delimiter = (lines[0].match(/;/g)?.length ?? 0) > (lines[0].match(/,/g)?.length ?? 0) ? ";" : ",";
  const header = splitCsvLine(lines[0], delimiter).map((h) => h.toLowerCase());
  const idx = (name: string) => header.indexOf(name.toLowerCase());
  const required = ["date", "description", "amount"];
  for (const r of required) {
    if (idx(r) < 0) throw new Error(`CSV başlığında "${r}" sütunu bulunamadı. Beklenen: date,description,amount,cardLast4,installmentInfo,paymentType`);
  }
  const rows: StatementRow[] = [];
  for (const line of lines.slice(1)) {
    const cells = splitCsvLine(line, delimiter);
    const get = (name: string) => (idx(name) >= 0 ? (cells[idx(name)] ?? "").trim() : "");
    const amount = parseAmount(get("amount"));
    if (!get("date") || !Number.isFinite(amount)) continue;
    rows.push({
      date: normalizeDate(get("date")),
      description: get("description"),
      amount: round2(amount),
      cardLast4: get("cardLast4") || null,
      installmentInfo: get("installmentInfo") || null,
      paymentType: get("paymentType") || "company_card",
    });
  }
  if (rows.length === 0) throw new Error("CSV içinde okunabilir işlem satırı bulunamadı.");
  return rows;
}

function dayDiff(a: string, b: string): number {
  const da = Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10));
  const db = Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10));
  return Math.round((da - db) / 86400000);
}

function parseInstallment(info: string | null): { n: number; total: number } | null {
  if (!info) return null;
  const m = /(\d+)\s*\/\s*(\d+)/.exec(info);
  if (!m) return null;
  return { n: Number(m[1]), total: Number(m[2]) };
}

export interface Resolution {
  status: Extract<ReconciliationStatus, "resolved_kkeg" | "resolved_lost">;
  at: string;
}

/** apps/api/src/reconcile.ts puanlama kurallarının mock karşılığı */
export function reconcile(
  rows: StatementRow[],
  receipts: ReceiptAnalysisResult[],
  company: Pick<Company, "companyCardLast4">,
  resolutions: Record<string, Resolution>,
  idBase: number,
): ReconciliationResult {
  const candidates = receipts.filter((r) => r.status !== "rejected" && r.paymentMethod !== "cash" && !!r.receiptDate);
  type Pair = { row: number; receipt: ReceiptAnalysisResult; score: number; parts: string[] };
  const pairs: Pair[] = [];

  rows.forEach((row, i) => {
    const inst = parseInstallment(row.installmentInfo);
    for (const r of candidates) {
      let score = 0;
      const parts: string[] = [];
      if (Math.abs(row.amount - r.grandTotal) <= 0.01) {
        score += 50;
        parts.push(`Tutar birebir (${formatTL(row.amount)})`);
      } else if (inst && Math.abs(row.amount * inst.total - r.grandTotal) <= 1) {
        score += 45;
        parts.push(`Taksit ${inst.n}/${inst.total}: ${formatTL(row.amount)} × ${inst.total} = ${formatTL(r.grandTotal)} belge tutarı`);
      } else continue;

      const diff = dayDiff(row.date, r.receiptDate!);
      if (diff === 0) {
        score += 30;
        parts.push("aynı gün");
      } else if (Math.abs(diff) <= 3) {
        score += 20;
        parts.push(`tarih ${diff > 0 ? "+" : ""}${diff} gün provizyon kayması`);
      } else if (inst && diff > 0) {
        score += 20;
        parts.push("taksit takvimine uygun tarih");
      } else {
        parts.push(`tarih farkı ${diff} gün (±3 gün penceresi dışında)`);
      }
      if (merchantSimilar(row.description, r.merchantName ?? "")) {
        score += 20;
        parts.push("satıcı eşleşti");
      }
      pairs.push({ row: i, receipt: r, score: Math.min(score, 100), parts });
    }
  });

  pairs.sort((a, b) => b.score - a.score);
  const rowMatch = new Map<number, Pair>();
  const usedReceipts = new Set<string>();
  for (const p of pairs) {
    if (p.score < 50 || rowMatch.has(p.row) || usedReceipts.has(p.receipt.id)) continue;
    rowMatch.set(p.row, p);
    usedReceipts.add(p.receipt.id);
  }

  const transactions: ReconciliationTransaction[] = rows.map((row, i) => {
    const id = `tx_${idBase + i + 1}`;
    const match = rowMatch.get(i);
    const personal =
      row.paymentType === "personal_card" ||
      (row.cardLast4 !== null && row.paymentType !== "bank_transfer" && !company.companyCardLast4.includes(row.cardLast4));
    const base = {
      id,
      date: row.date,
      description: row.description,
      amount: row.amount,
      cardLast4: row.cardLast4,
      installmentInfo: row.installmentInfo,
    };

    if (personal) {
      return {
        ...base,
        reconciliationStatus: "personal_card_331" as const,
        matchScore: match?.score ?? 0,
        matchedReceiptId: match?.receipt.id ?? null,
        matchReason: `Kart ****${row.cardLast4 ?? "—"} şirket kartı değil (ortak şahsi kartı). Şirket adına yapılan harcama 331 Ortaklara Borçlar hesabına alınır.${match ? ` Eşleşen belge: ${match.receipt.merchantName}.` : ""}`,
      };
    }
    if (match) {
      const sentence = match.parts.join(", ");
      const reason = sentence.charAt(0).toUpperCase() + sentence.slice(1) + ".";
      if (match.receipt.status === "invalid") {
        return {
          ...base,
          reconciliationStatus: "possible_match" as const,
          matchScore: Math.min(match.score, 70),
          matchedReceiptId: match.receipt.id,
          matchReason: `${reason} Ancak eşleşen belge Hatalı (${match.receipt.flags[0]?.code ?? "invalid"}); geçerli belge gelene kadar müşavir onayı gerekir.`,
        };
      }
      return {
        ...base,
        reconciliationStatus: match.score >= 80 ? ("matched" as const) : ("possible_match" as const),
        matchScore: match.score,
        matchedReceiptId: match.receipt.id,
        matchReason: reason,
      };
    }
    const resolution = resolutions[id];
    if (resolution) {
      return {
        ...base,
        reconciliationStatus: resolution.status,
        matchScore: 0,
        matchedReceiptId: null,
        matchReason:
          resolution.status === "resolved_kkeg"
            ? `Mükellef WhatsApp'tan "Şahsi Harcama / KKEG" seçti (${formatDate(resolution.at)}). Gider yazılmaz, KKEG olarak izlenir.`
            : `Mükellef WhatsApp'tan "Fiş Kayıp" beyan etti (${formatDate(resolution.at)}). Belgesiz harcamada KDV indirimi yapılamaz; müşavir değerlendirir.`,
      };
    }
    return {
      ...base,
      reconciliationStatus: "missing_receipt" as const,
      matchScore: 0,
      matchedReceiptId: null,
      matchReason: "Ekstrede harcama var ancak eşleşen fiş/fatura bulunamadı.",
    };
  });

  for (const r of receipts) {
    if (r.paymentMethod !== "cash" || r.status === "rejected" || r.status === "invalid" || !r.receiptDate) continue;
    transactions.push({
      id: `tx_cash_${r.id}`,
      date: r.receiptDate,
      description: `${r.merchantName} (NAKİT FİŞ)`,
      amount: r.grandTotal,
      cardLast4: null,
      installmentInfo: null,
      reconciliationStatus: "cash_100",
      matchScore: 100,
      matchedReceiptId: r.id,
      matchReason: "Fiş nakit ödenmiş → 100 Kasa. Banka/kart ekstresinde aranmaz.",
    });
  }

  const count = (s: ReconciliationStatus) => transactions.filter((t) => t.reconciliationStatus === s).length;
  return {
    summary: {
      totalTransactions: transactions.length,
      matched: count("matched"),
      possibleMatch: count("possible_match"),
      missingReceipt: count("missing_receipt"),
      personalCard331: count("personal_card_331"),
    },
    transactions,
  };
}
