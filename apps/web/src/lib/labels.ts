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

// Paletin durum renkleri (DefterdarAI tasarım sistemi). Her rozet ikon + yazı ile gelir.
export const TONE_CLASSES: Record<Tone, string> = {
  brand: "bg-bilgi-zemin text-bilgi-yazi ring-bilgi-cizgi",
  good: "bg-basari-zemin text-basari-yazi ring-basari-cizgi",
  warning: "bg-uyari-zemin text-uyari-yazi ring-uyari-cizgi",
  serious: "bg-uyari-zemin text-uyari-yazi ring-uyari-cizgi",
  critical: "bg-hata-zemin text-hata-yazi ring-hata-cizgi",
  neutral: "bg-gri-100 text-gri-700 ring-gri-200",
  violet: "bg-lacivert-100 text-lacivert-800 ring-lacivert-200",
};

export const TONE_ICON_CLASSES: Record<Tone, string> = {
  brand: "text-bilgi-dolgu",
  good: "text-basari-dolgu",
  warning: "text-uyari-dolgu",
  serious: "text-uyari-dolgu",
  critical: "text-hata-dolgu",
  neutral: "text-gri-600",
  violet: "text-lacivert-700",
};

export const RECEIPT_STATUS: Record<ReceiptStatus, { label: string; tone: Tone; hint: string }> = {
  pre_approved: { label: "Ön Onaylı", tone: "brand", hint: "VUK Mük. Md. 227: düşük riskli, müşavir onayı bekler" },
  needs_review: { label: "İnceleme Bekliyor", tone: "warning", hint: "KKEG şüphesi, kayıtsız plaka, NACE uyumsuzluğu" },
  invalid: { label: "Hatalı", tone: "critical", hint: "Bulanık, 12.000 TL üstü ÖKC fişi veya mükerrer belge" },
  approved: { label: "Onaylandı", tone: "good", hint: "Mali müşavir onayladı, aktarıma hazır" },
  rejected: { label: "Reddedildi", tone: "neutral", hint: "Mali müşavir reddetti" },
};

export const RECON_STATUS: Record<ReconciliationStatus, { label: string; tone: Tone }> = {
  matched: { label: "Eşleşti", tone: "good" },
  possible_match: { label: "Kontrol edin", tone: "warning" },
  missing_receipt: { label: "Fişi yok", tone: "critical" },
  personal_card_331: { label: "Şahsi kart (331)", tone: "violet" },
  cash_100: { label: "Nakit (100 Kasa)", tone: "neutral" },
  resolved_kkeg: { label: "Şahsi harcama (KKEG)", tone: "serious" },
  resolved_lost: { label: "Fiş kayıp", tone: "neutral" },
  no_receipt_needed: { label: "Belge gerekmez", tone: "neutral" },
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
  {
    format: "excel_xlsx",
    program: "Büroya özel Excel",
    fileType: "Excel (.xlsx)",
    description: "Özet (KDV oranına göre indirilecek KDV, KKEG), belgeler, satırlar ve yevmiye sayfaları",
  },
];

export function labelOf<T extends string>(map: Record<T, string>, key: string): string {
  return (map as Record<string, string>)[key] ?? key;
}
