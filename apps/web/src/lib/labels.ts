import type {
  DocumentType,
  ExportFormat,
  LedgerType,
  PaymentMethod,
  ReceiptSource,
  ReceiptStatus,
  ReconciliationStatus,
} from "./types";

export type Tone = "brand" | "good" | "warning" | "serious" | "critical" | "neutral" | "violet";

export const TONE_CLASSES: Record<Tone, string> = {
  brand: "bg-blue-50 text-blue-900 ring-blue-200",
  good: "bg-emerald-50 text-emerald-900 ring-emerald-200",
  warning: "bg-amber-50 text-amber-900 ring-amber-300",
  serious: "bg-orange-50 text-orange-900 ring-orange-200",
  critical: "bg-red-50 text-red-800 ring-red-200",
  neutral: "bg-slate-100 text-slate-700 ring-slate-200",
  violet: "bg-violet-50 text-violet-900 ring-violet-200",
};

export const TONE_ICON_CLASSES: Record<Tone, string> = {
  brand: "text-blue-700",
  good: "text-emerald-700",
  warning: "text-amber-600",
  serious: "text-orange-600",
  critical: "text-red-700",
  neutral: "text-slate-500",
  violet: "text-violet-700",
};

export const RECEIPT_STATUS: Record<ReceiptStatus, { label: string; tone: Tone; hint: string }> = {
  pre_approved: { label: "Ön Onaylı", tone: "brand", hint: "VUK Mük. Md. 227: düşük riskli, müşavir onayı bekler" },
  needs_review: { label: "İnceleme Bekliyor", tone: "warning", hint: "KKEG şüphesi, kayıtsız plaka, NACE uyumsuzluğu" },
  invalid: { label: "Hatalı", tone: "critical", hint: "Bulanık, 12.000 TL üstü ÖKC fişi veya mükerrer belge" },
  approved: { label: "Onaylandı", tone: "good", hint: "Mali müşavir onayladı, aktarıma hazır" },
  rejected: { label: "Reddedildi", tone: "neutral", hint: "Mali müşavir reddetti" },
};

export const RECON_STATUS: Record<ReconciliationStatus, { label: string; tone: Tone }> = {
  matched: { label: "Otomatik Mutabık", tone: "good" },
  possible_match: { label: "Olası Eşleşme", tone: "warning" },
  missing_receipt: { label: "Eksik Belge", tone: "critical" },
  personal_card_331: { label: "Şahsi Kart · 331", tone: "violet" },
  cash_100: { label: "Nakit · 100 Kasa", tone: "neutral" },
  resolved_kkeg: { label: "Şahsi Harcama / KKEG", tone: "serious" },
  resolved_lost: { label: "Fiş Kayıp", tone: "neutral" },
};

export const LEDGER_LABEL: Record<LedgerType, string> = {
  bilanco: "Bilanço Esası",
  isletme: "İşletme Defteri",
};

export const DOCUMENT_LABEL: Record<DocumentType, string> = {
  okc_fisi: "ÖKC Fişi",
  e_arsiv: "e-Arşiv Fatura",
  fatura: "Fatura",
  unknown: "Bilinmiyor",
};

export const PAYMENT_LABEL: Record<PaymentMethod, string> = {
  cash: "Nakit (100 Kasa)",
  company_card: "Ticari Kart (309)",
  personal_card: "Şahsi Kart (331)",
  bank_transfer: "Havale / EFT (102)",
  unknown: "Bilinmiyor",
};

export const SOURCE_LABEL: Record<ReceiptSource, string> = {
  web_upload: "Web Yükleme",
  whatsapp: "WhatsApp",
  whatsapp_simulator: "WhatsApp Simülatör",
};

export const CATEGORY_LABEL: Record<string, string> = {
  fuel: "Akaryakıt",
  food: "Yemek / Gıda",
  alcohol: "Alkol",
  office_supply: "Kırtasiye",
  electronics: "Elektronik",
  transport: "Ulaşım",
  personal: "Kişisel",
  other: "Diğer",
};

export const EXPORT_FORMATS: Array<{
  format: ExportFormat;
  program: string;
  fileType: string;
  description: string;
}> = [
  { format: "luca_csv", program: "Luca", fileType: "Excel / CSV", description: "Luca fiş aktarım şablonu (noktalı virgül, UTF-8 BOM)" },
  { format: "logo_xml", program: "Logo", fileType: "XML", description: "Logo GL_VOUCHERS mahsup fişi XML'i" },
  { format: "mikro_csv", program: "Mikro", fileType: "CSV", description: "Mikro muhasebe fişi içe aktarım CSV'si" },
  { format: "zirve_csv", program: "Zirve", fileType: "CSV", description: "Zirve yevmiye aktarım CSV'si" },
];

export function labelOf<T extends string>(map: Record<T, string>, key: string): string {
  return (map as Record<string, string>)[key] ?? key;
}
