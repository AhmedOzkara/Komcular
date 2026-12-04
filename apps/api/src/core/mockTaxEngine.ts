// GEÇİCİ: services/core (Kişi 3) merge edilene kadar mock adapter ve seed verisi için kullanılan
// sadeleştirilmiş deterministik kural motoru. Gerçek vergi motoru services/core/taxEngine.ts'tedir.
import type {
  CoreCompany,
  DocumentType,
  LineCategory,
  PaymentMethod,
  ReceiptAnalysisResult,
  ReceiptFingerprint,
  ReceiptFlag,
  ReceiptLineItem,
  Vehicle,
} from "../types";
import { buildJournalEntries, formatTL, splitLine, toKurus, toTL } from "./journal";

/** Muse Glimmer'ın 1. aşamada döndürdüğü ham okuma (services/core/AGENTS.md). */
export interface DraftLine {
  description: string;
  quantity: number;
  grossAmount: number;
  vatRate: number;
  category: LineCategory;
  isAlcoholOrPersonal: boolean;
}

export interface ReceiptDraft {
  documentType: DocumentType;
  merchantName: string | null;
  merchantVkn: string | null;
  receiptNo: string | null;
  receiptDate: string | null;
  plateDetected: string | null;
  paymentMethod: PaymentMethod;
  cardLast4: string | null;
  readabilityScore: number;
  lineItems: DraftLine[];
  naceFit: "fit" | "suspicious" | "mismatch";
}

export const VUK_2026_OKC_LIMIT_TL = 12_000;
const READABILITY_MIN = 55;
const BINEK_KKEG_RATIO = 0.3;
const VEHICLE_CATEGORIES = new Set<LineCategory>(["fuel"]);

type OpenStatus = "pre_approved" | "needs_review" | "invalid";
const STATUS_RANK: Record<OpenStatus, number> = { pre_approved: 0, needs_review: 1, invalid: 2 };

export const normalizePlate = (plate: string): string => plate.toLocaleUpperCase("tr-TR").replace(/\s+/g, "");

const shortMerchant = (name: string | null): string => (name ? name.split(/\s+/)[0] : "Belge");

export function evaluateDraft(
  draft: ReceiptDraft,
  company: CoreCompany,
  imageHash: string,
  fingerprints: ReceiptFingerprint[],
): ReceiptAnalysisResult {
  const flags: ReceiptFlag[] = [];
  let status: OpenStatus = "pre_approved";
  const raise = (next: OpenStatus) => {
    if (STATUS_RANK[next] > STATUS_RANK[status]) status = next;
  };

  const grossK = draft.lineItems.reduce((sum, l) => sum + toKurus(l.grossAmount), 0);
  const grandTotal = toTL(grossK);

  // 1) Bulanık / okunamayan belge
  const unreadable = draft.readabilityScore < READABILITY_MIN || grossK <= 0 || !draft.receiptDate;
  if (unreadable) {
    flags.push({
      code: "UNREADABLE_RECEIPT",
      severity: "error",
      message: `Belge okunamadı (okunabilirlik %${draft.readabilityScore}). Mükelleften net bir fotoğraf istenmeli.`,
    });
    raise("invalid");
  }

  // 2) Mükerrer: görsel hash VEYA (VKN + tarih + fiş no + tutar) parmak izi
  const duplicate = fingerprints.find(
    (f) =>
      f.imageHash === imageHash ||
      (!!draft.merchantVkn &&
        f.merchantVkn === draft.merchantVkn &&
        f.receiptDate === draft.receiptDate &&
        f.receiptNo === draft.receiptNo &&
        toKurus(f.grandTotal) === grossK),
  );
  if (duplicate) {
    flags.push({
      code: "DUPLICATE_RECEIPT",
      severity: "error",
      message: `Bu belge daha önce yüklenmiş (${duplicate.receiptId}). Mükerrer belge, deftere işlenmemeli.`,
    });
    raise("invalid");
  }

  // 3) 2026 VUK fatura düzenleme sınırı (588 Sıra No.lu Tebliğ)
  if (!unreadable && draft.documentType === "okc_fisi" && grandTotal > VUK_2026_OKC_LIMIT_TL) {
    flags.push({
      code: "VUK_2026_LIMIT_EXCEEDED",
      severity: "error",
      message: `ÖKC fişi tutarı (${formatTL(grandTotal)}) 2026 fatura düzenleme sınırını (${formatTL(VUK_2026_OKC_LIMIT_TL)}) aşıyor; fatura alınmalı.`,
    });
    raise("invalid");
  }

  // 5) Plaka & binek / ticari araç
  let vehicle: Vehicle | undefined;
  if (draft.plateDetected) {
    vehicle = company.vehicles.find((v) => normalizePlate(v.plate) === normalizePlate(draft.plateDetected!));
    if (!vehicle) {
      flags.push({
        code: "UNREGISTERED_PLATE",
        severity: "warning",
        message: `Fişteki plaka (${draft.plateDetected}) şirkete kayıtlı değil. Müşavir incelemesi gerekli.`,
      });
      raise("needs_review");
    } else if (vehicle.vehicleType === "binek") {
      flags.push({
        code: "VEHICLE_70_30_SPLIT",
        severity: "info",
        message: `Kayıtlı binek araç plakası (${vehicle.plate}) eşleşti. Matrah ve KDV %70-%30 bölündü.`,
      });
    } else {
      flags.push({
        code: "COMMERCIAL_VEHICLE_FULL_DEDUCTION",
        severity: "info",
        message: `Kayıtlı ticari araç plakası (${vehicle.plate}) eşleşti. %100 gider ve KDV indirimi uygulandı.`,
      });
    }
  }

  // 6) Satır bazlı alkol / kişisel harcama KKEG
  const lineItems: ReceiptLineItem[] = unreadable
    ? []
    : draft.lineItems.map((l) => {
        const lineGrossK = toKurus(l.grossAmount);
        const netK = Math.round((lineGrossK * 100) / (100 + l.vatRate));
        let kkegRatio = 0;
        let reason = "İşletme faaliyetine uygun gider: %100 gider ve KDV indirimi.";
        if (l.isAlcoholOrPersonal) {
          kkegRatio = 1;
          reason = "Alkollü içecek / kişisel harcama: matrah ve KDV tamamen KKEG (689).";
        } else if (vehicle && VEHICLE_CATEGORIES.has(l.category)) {
          if (vehicle.vehicleType === "binek") {
            kkegRatio = BINEK_KKEG_RATIO;
            reason = `Kayıtlı binek araç (${vehicle.plate}): %70 gider/KDV, %30 KKEG (KDVK Md. 30/d).`;
          } else {
            reason = `Kayıtlı ticari araç (${vehicle.plate}): %100 gider ve KDV indirimi.`;
          }
        }
        return {
          description: l.description,
          quantity: l.quantity,
          netAmount: toTL(netK),
          vatRate: l.vatRate,
          vatAmount: toTL(lineGrossK - netK),
          grossAmount: toTL(lineGrossK),
          category: l.category,
          isKkeg: kkegRatio >= 1,
          kkegRatio,
          reason,
        };
      });

  const kkegLinesK = lineItems
    .filter((l) => l.kkegRatio >= 1)
    .reduce((sum, l) => sum + splitLine(l).kkegK, 0);
  if (kkegLinesK > 0) {
    flags.push({
      code: "LINE_ITEM_KKEG_SPLIT",
      severity: "info",
      message: `Alkol / kişisel kalemler (${formatTL(toTL(kkegLinesK))}) satır bazında 689 KKEG'ye ayrıldı.`,
    });
  }

  // 7) NACE uyumu
  if (!unreadable && draft.naceFit !== "fit") {
    flags.push({
      code: "NACE_MISMATCH",
      severity: "warning",
      message: `Harcama, mükellefin faaliyet alanıyla (NACE ${company.naceCode} ${company.naceDescription}) uyumlu görünmüyor.`,
    });
    raise("needs_review");
  }

  // Toplamlar (kuruş hassasiyetinde)
  let subtotalK = 0;
  let vatTotalK = 0;
  let deductibleNetK = 0;
  let deductibleVatK = 0;
  let kkegK = 0;
  for (const l of lineItems) {
    const s = splitLine(l);
    subtotalK += s.netK;
    vatTotalK += s.vatK;
    deductibleNetK += s.deductibleNetK;
    deductibleVatK += s.deductibleVatK;
    kkegK += s.kkegK;
  }

  const journalEntries = buildJournalEntries(
    company.ledgerType,
    lineItems,
    draft.paymentMethod,
    draft.cardLast4,
    company.companyCardLast4,
  );

  const merchant = shortMerchant(draft.merchantName);
  const amountText = formatTL(grandTotal);

  return {
    id: "",
    companyId: company.id,
    source: "web_upload",
    imageUrl: "",
    imageHash,
    status,
    documentType: draft.documentType,
    merchantName: draft.merchantName,
    merchantVkn: draft.merchantVkn,
    receiptNo: draft.receiptNo,
    receiptDate: draft.receiptDate,
    plateDetected: draft.plateDetected,
    paymentMethod: draft.paymentMethod,
    cardLast4: draft.cardLast4,
    readabilityScore: draft.readabilityScore,
    currency: "TRY",
    subtotal: toTL(subtotalK),
    vatTotal: toTL(vatTotalK),
    grandTotal: unreadable ? 0 : grandTotal,
    deductibleExpense: toTL(deductibleNetK),
    deductibleVat: toTL(deductibleVatK),
    kkegTotal: toTL(kkegK),
    lineItems,
    flags,
    aiExplanation: explain(status, flags, vehicle, kkegLinesK > 0),
    journalEntries,
    whatsappAutoReply: whatsappReply(status, flags, merchant, amountText, vehicle, kkegLinesK),
    createdAt: new Date().toISOString(),
  };
}

function explain(status: OpenStatus, flags: ReceiptFlag[], vehicle: Vehicle | undefined, hasKkegLines: boolean): string {
  if (status === "invalid") {
    return `Belge hatalı olarak işaretlendi: ${flags
      .filter((f) => f.severity === "error")
      .map((f) => f.message)
      .join(" ")}`;
  }
  if (status === "needs_review") {
    return `Belge okundu ancak mali müşavir incelemesi gerekiyor: ${flags
      .filter((f) => f.severity === "warning")
      .map((f) => f.message)
      .join(" ")}`;
  }
  let text = "Gider şirket faaliyetine uygun";
  if (vehicle) text += ` ve kayıtlı ${vehicle.vehicleType} araç plakasıyla (${vehicle.plate}) eşleşti`;
  text += ".";
  if (hasKkegLines) text += " Alkol / kişisel kalemler satır bazında KKEG'ye ayrıldı.";
  return `${text} VUK Mük. Md. 227 gereği ön onaylı havuza alındı; kesin kayıt mali müşavir onayıyla yapılır.`;
}

function whatsappReply(
  status: OpenStatus,
  flags: ReceiptFlag[],
  merchant: string,
  amountText: string,
  vehicle: Vehicle | undefined,
  kkegLinesK: number,
): string {
  const codes = new Set(flags.map((f) => f.code));
  if (status === "invalid") {
    if (codes.has("UNREADABLE_RECEIPT")) {
      return "⚠️ Gönderdiğiniz fiş okunamadı (bulanık veya eksik). Lütfen fişi düz bir zeminde, iyi ışıkta ve tamamı görünecek şekilde tekrar fotoğraflayıp gönderiniz.";
    }
    if (codes.has("DUPLICATE_RECEIPT")) {
      return `⚠️ Bu fiş (${merchant} - ${amountText}) daha önce sisteme iletilmiş. Mükerrer belge olarak işaretlendi ve tekrar işlenmeyecek.`;
    }
    return `⚠️ Fişiniz (${merchant} - ${amountText}) 2026 yılı fatura düzenleme sınırını (${formatTL(VUK_2026_OKC_LIMIT_TL)}) aşıyor. Lütfen satıcıdan şirketiniz adına e-Fatura / e-Arşiv fatura talep edip gönderiniz.`;
  }
  if (status === "needs_review") {
    const reason = codes.has("UNREGISTERED_PLATE")
      ? "Fişteki plaka şirketinize kayıtlı değil."
      : "Harcama, şirketinizin faaliyet alanıyla uyumlu görünmüyor.";
    return `ℹ️ Fişiniz (${merchant} - ${amountText}) okundu. ${reason} Mali müşaviriniz inceleyip size dönüş yapacaktır.`;
  }
  let detail = "";
  if (vehicle?.vehicleType === "binek") detail = "Kayıtlı binek aracınız için %70 gider / %30 KKEG ayrılarak";
  else if (vehicle?.vehicleType === "ticari") detail = "Ticari aracınız için %100 gider ve KDV indirimi uygulanarak";
  else if (kkegLinesK > 0) detail = `Alkollü içecek / kişisel kalemler (${formatTL(toTL(kkegLinesK))}) KKEG olarak ayrılarak`;
  return detail
    ? `✅ Fişiniz (${merchant} - ${amountText}) okundu. ${detail} mali müşavirinizin ön onay havuzuna iletildi.`
    : `✅ Fişiniz (${merchant} - ${amountText}) okundu ve mali müşavirinizin ön onay havuzuna iletildi.`;
}
