// PLAN.md §3 — Jüri demosu için 3 hazır mükellef ve örnek başlangıç fişleri.
// Fişler ham "Muse Glimmer okuması" (draft) olarak tanımlanır; durum ve yevmiye kayıtları
// seed sırasında deterministik kurallarla hesaplanır (bkz. db.ts → seedDemoData).
import { line } from "./core/mockCore";
import type { ReceiptDraft } from "./core/mockTaxEngine";
import type { CompanyProfile, ExtractionMethod, ReceiptSource } from "./types";

export const SEED_CREATED_AT = "2026-12-01T06:00:00Z";
export const SEED_IMAGE_URL = "/assets/sample-receipt.svg";

// Örnek büro ve profiller (yol haritası 3.1). Adlar uydurmadır; şifreleri yoktur, yalnız deneme modunda seçilir.
export const SEED_OFFICE_NAME = "Örnek Mali Müşavirlik Bürosu";
export const SEED_USERS: Array<{ id: string; name: string; email: string; role: "owner" | "smmm" | "staff" }> = [
  { id: "usr_1", name: "Ayşe Demir", email: "ayse@ornek-buro.test", role: "owner" },
  { id: "usr_2", name: "Mehmet Kaya", email: "mehmet@ornek-buro.test", role: "smmm" },
  { id: "usr_3", name: "Zeynep Arslan", email: "zeynep@ornek-buro.test", role: "staff" },
];
export const SEED_ASSIGNMENTS: Record<string, string[]> = {
  cmp_teknoyildiz: ["usr_1", "usr_3"],
  cmp_marmara: ["usr_2"],
  cmp_bogazici: ["usr_2", "usr_3"],
};

export const SEED_COMPANIES: CompanyProfile[] = [
  {
    id: "cmp_teknoyildiz",
    name: "TeknoYıldız Yazılım Ltd. Şti.",
    vkn: "8360123456",
    naceCode: "62.01",
    naceDescription: "Bilgisayar Programlama",
    ledgerType: "bilanco",
    whatsappPhone: "+905551112233",
    whatsappPhones: [
      { phone: "+905551112233", label: "Kurucu ortak" },
      { phone: "+905551119988", label: "Şoför" },
    ],
    companyCardLast4: ["4821"],
    vehicles: [{ plate: "34 TKN 01", vehicleType: "binek" }],
  },
  {
    id: "cmp_marmara",
    name: "Marmara Lojistik ve Taşımacılık A.Ş.",
    vkn: "6120987654",
    naceCode: "49.41",
    naceDescription: "Karayolu Yük Taşımacılığı",
    ledgerType: "bilanco",
    whatsappPhone: "+905552223344",
    whatsappPhones: [{ phone: "+905552223344", label: "Muhasebe sorumlusu" }],
    companyCardLast4: ["9014"],
    vehicles: [{ plate: "34 LOJ 99", vehicleType: "ticari" }],
  },
  {
    id: "cmp_bogazici",
    name: "Boğaziçi Kahve ve Fırın (Şahıs İşletmesi)",
    vkn: "1940554321",
    naceCode: "56.10",
    naceDescription: "Lokanta ve Kafe",
    ledgerType: "isletme",
    whatsappPhone: "+905553334455",
    whatsappPhones: [{ phone: "+905553334455", label: "İşletme sahibi" }],
    companyCardLast4: ["3307"],
    vehicles: [],
  },
];

export interface SeedReceipt {
  id: string;
  companyId: string;
  source: ReceiptSource;
  createdAt: string;
  draft: ReceiptDraft;
  /** Aynı görselin tekrar gönderilmesini simüle etmek için (mükerrer senaryosu). */
  sameImageAs?: string;
  /** #15: "qr" → frontend "Karekoddan okundu" rozetini gösterir (aiUsage null). */
  extractionMethod?: ExtractionMethod;
  decision?: { status: "approved" | "rejected"; note: string; decidedAt: string };
}

const okc = (d: Partial<ReceiptDraft> & Pick<ReceiptDraft, "lineItems">): ReceiptDraft => ({
  documentType: "okc_fisi",
  merchantName: null,
  merchantVkn: null,
  receiptNo: null,
  receiptDate: null,
  plateDetected: null,
  paymentMethod: "cash",
  cardLast4: null,
  readabilityScore: 92,
  naceFit: "fit",
  ...d,
});

const opetFuelMarmara = okc({
  merchantName: "OPET PETROLCULUK A.S.",
  merchantVkn: "6440012345",
  receiptNo: "0317",
  receiptDate: "2026-12-02",
  plateDetected: "34 LOJ 99",
  paymentMethod: "company_card",
  cardLast4: "9014",
  lineItems: [line("MOTORIN (TIR)", 6000, 20, "fuel")],
});

export const SEED_RECEIPTS: SeedReceipt[] = [
  // ---- TeknoYıldız Yazılım (Bilanço, 34 TKN 01 binek, kart 4821) ----
  {
    id: "rcp_1001",
    companyId: "cmp_teknoyildiz",
    source: "whatsapp",
    createdAt: "2026-12-03T08:15:00Z",
    draft: okc({
      merchantName: "OPET PETROLCULUK A.S.",
      merchantVkn: "6440012345",
      receiptNo: "0042",
      receiptDate: "2026-12-03",
      plateDetected: "34 TKN 01",
      paymentMethod: "company_card",
      cardLast4: "4821",
      readabilityScore: 94,
      lineItems: [line("MOTORIN ULTRAMAX", 2400, 20, "fuel")],
    }),
  },
  {
    id: "rcp_1002",
    companyId: "cmp_teknoyildiz",
    source: "web_upload",
    createdAt: "2026-12-02T19:40:00Z",
    draft: okc({
      merchantName: "KARAKOY MEYHANESI LTD. STI.",
      merchantVkn: "1790033221",
      receiptNo: "1187",
      receiptDate: "2026-12-02",
      paymentMethod: "company_card",
      cardLast4: "4821",
      lineItems: [
        line("KARISIK MEZE TABAGI", 640, 10, "food"),
        line("IZGARA KOFTE", 900, 10, "food", false, 2),
        line("RAKI 35 CL", 950, 20, "alcohol", true),
      ],
    }),
  },
  {
    id: "rcp_1003",
    companyId: "cmp_teknoyildiz",
    source: "web_upload",
    createdAt: "2026-12-01T10:05:00Z",
    extractionMethod: "qr",
    draft: okc({
      documentType: "e_arsiv",
      merchantName: "BULUTBIL BILISIM HIZMETLERI A.S.",
      merchantVkn: "1850098765",
      receiptNo: "BLT2026000451",
      receiptDate: "2026-12-01",
      paymentMethod: "bank_transfer",
      lineItems: [line("BULUT SUNUCU HIZMETI - ARALIK 2026", 4200, 20, "other")],
    }),
    decision: {
      status: "approved",
      note: "Müşavir tarafından kontrol edilip onaylandı.",
      decidedAt: "2026-12-02T09:00:00Z",
    },
  },
  {
    id: "rcp_1004",
    companyId: "cmp_teknoyildiz",
    source: "web_upload",
    createdAt: "2026-12-04T12:30:00Z",
    draft: okc({
      documentType: "e_arsiv",
      merchantName: "TEKNOSA IC VE DIS TICARET A.S.",
      merchantVkn: "8350211223",
      receiptNo: "TKS2026118842",
      receiptDate: "2026-12-04",
      paymentMethod: "company_card",
      cardLast4: "4821",
      lineItems: [line('MONITOR 27" 4K (3 TAKSIT)', 9000, 20, "electronics")],
    }),
  },
  {
    id: "rcp_1005",
    companyId: "cmp_teknoyildiz",
    source: "whatsapp",
    createdAt: "2026-12-01T15:20:00Z",
    draft: okc({
      merchantName: "MEGA ELEKTRONIK MAGAZACILIK A.S.",
      merchantVkn: "6130044552",
      receiptNo: "0907",
      receiptDate: "2026-12-01",
      paymentMethod: "company_card",
      cardLast4: "4821",
      lineItems: [line('DIZUSTU BILGISAYAR 15.6"', 18_499, 20, "electronics")],
    }),
  },
  {
    id: "rcp_1006",
    companyId: "cmp_teknoyildiz",
    source: "whatsapp",
    createdAt: "2026-12-02T07:50:00Z",
    draft: okc({
      merchantName: "ANADOLU AKARYAKIT LTD. STI.",
      merchantVkn: "0680055443",
      receiptNo: "2231",
      receiptDate: "2026-12-02",
      plateDetected: "06 ABC 123",
      paymentMethod: "company_card",
      cardLast4: "4821",
      lineItems: [line("KURSUNSUZ BENZIN 95", 1750, 20, "fuel")],
    }),
  },
  {
    id: "rcp_1007",
    companyId: "cmp_teknoyildiz",
    source: "web_upload",
    createdAt: "2026-12-03T16:10:00Z",
    draft: okc({
      merchantName: "GUZELLIK KOZMETIK PARFUMERI",
      merchantVkn: "3950066771",
      receiptNo: "0588",
      receiptDate: "2026-12-03",
      paymentMethod: "company_card",
      cardLast4: "4821",
      naceFit: "mismatch",
      lineItems: [line("PARFUM EDP 100 ML", 3450, 20, "personal", true)],
    }),
  },
  {
    id: "rcp_1008",
    companyId: "cmp_teknoyildiz",
    source: "web_upload",
    createdAt: "2026-12-01T09:30:00Z",
    draft: okc({
      merchantName: "KALEM KIRTASIYE VE OFIS LTD. STI.",
      merchantVkn: "4810077665",
      receiptNo: "3310",
      receiptDate: "2026-12-01",
      lineItems: [
        line("A4 FOTOKOPI KAGIDI 5'LI KOLI", 725, 20, "office_supply"),
        line("TONER KARTUS", 1450, 20, "office_supply"),
      ],
    }),
    decision: {
      status: "approved",
      note: "Müşavir tarafından kontrol edilip onaylandı.",
      decidedAt: "2026-12-02T09:05:00Z",
    },
  },

  // ---- Marmara Lojistik (Bilanço, 34 LOJ 99 ticari, kart 9014) ----
  {
    id: "rcp_1010",
    companyId: "cmp_marmara",
    source: "whatsapp",
    createdAt: "2026-12-02T05:45:00Z",
    draft: opetFuelMarmara,
  },
  {
    id: "rcp_1011",
    companyId: "cmp_marmara",
    source: "whatsapp",
    createdAt: "2026-12-03T04:20:00Z",
    draft: okc({
      merchantName: "ANADOLU AKARYAKIT LTD. STI.",
      merchantVkn: "0680055443",
      receiptNo: "4410",
      receiptDate: "2026-12-03",
      plateDetected: "34 LOJ 99",
      paymentMethod: "company_card",
      cardLast4: "9014",
      lineItems: [line("MOTORIN (TIR DEPO DOLUMU)", 14_250, 20, "fuel")],
    }),
  },
  {
    id: "rcp_1012",
    companyId: "cmp_marmara",
    source: "web_upload",
    createdAt: "2026-12-01T13:15:00Z",
    draft: okc({
      merchantName: "BOGAZ BALIK RESTORAN LTD. STI.",
      merchantVkn: "1790033221",
      receiptNo: "7781",
      receiptDate: "2026-12-01",
      paymentMethod: "company_card",
      cardLast4: "9014",
      lineItems: [
        line("IZGARA LEVREK", 1300, 10, "food", false, 2),
        line("MEVSIM SALATA", 180, 10, "food"),
        line("BIRA 50 CL", 360, 20, "alcohol", true, 2),
      ],
    }),
  },
  {
    id: "rcp_1013",
    companyId: "cmp_marmara",
    source: "web_upload",
    createdAt: "2026-12-01T08:00:00Z",
    draft: okc({
      documentType: "fatura",
      merchantName: "MARMARA OTOYOL ISLETME A.S.",
      merchantVkn: "6110022334",
      receiptNo: "OTY2026004512",
      receiptDate: "2026-12-01",
      paymentMethod: "bank_transfer",
      lineItems: [line("OTOYOL / KOPRU GECIS UCRETI - KASIM 2026", 3600, 20, "transport")],
    }),
    decision: {
      status: "approved",
      note: "Müşavir tarafından kontrol edilip onaylandı.",
      decidedAt: "2026-12-02T10:30:00Z",
    },
  },
  {
    id: "rcp_1014",
    companyId: "cmp_marmara",
    source: "whatsapp",
    createdAt: "2026-12-03T11:05:00Z",
    draft: opetFuelMarmara,
    sameImageAs: "rcp_1010",
  },

  // ---- Boğaziçi Kahve ve Fırın (İşletme / Defter-Beyan, araç yok, kart 3307) ----
  {
    id: "rcp_1020",
    companyId: "cmp_bogazici",
    source: "whatsapp",
    createdAt: "2026-12-02T06:30:00Z",
    draft: okc({
      merchantName: "ANADOLU TOPTAN GIDA A.S.",
      merchantVkn: "0710033445",
      receiptNo: "6620",
      receiptDate: "2026-12-02",
      lineItems: [
        line("UN 25 KG", 950, 1, "food"),
        line("TOZ SEKER 10 KG", 480, 1, "food"),
        line("TEREYAG 5 KG", 2100, 1, "food"),
      ],
    }),
  },
  {
    id: "rcp_1021",
    companyId: "cmp_bogazici",
    source: "web_upload",
    createdAt: "2026-12-01T07:10:00Z",
    draft: okc({
      merchantName: "AMBALAJ DUNYASI LTD. STI.",
      merchantVkn: "2380044551",
      receiptNo: "1209",
      receiptDate: "2026-12-01",
      paymentMethod: "company_card",
      cardLast4: "3307",
      lineItems: [
        line("KARTON BARDAK 1000'LI", 1250, 20, "office_supply"),
        line("PECETE KOLI", 640, 20, "office_supply"),
      ],
    }),
    decision: {
      status: "approved",
      note: "Müşavir tarafından kontrol edilip onaylandı.",
      decidedAt: "2026-12-02T11:00:00Z",
    },
  },
  {
    id: "rcp_1022",
    companyId: "cmp_bogazici",
    source: "whatsapp",
    createdAt: "2026-12-03T18:25:00Z",
    draft: okc({
      documentType: "unknown",
      merchantName: "Okunamayan belge",
      paymentMethod: "unknown",
      readabilityScore: 31,
      lineItems: [],
    }),
  },
  {
    id: "rcp_1023",
    companyId: "cmp_bogazici",
    source: "whatsapp",
    createdAt: "2026-12-03T09:40:00Z",
    draft: okc({
      merchantName: "OPET PETROLCULUK A.S.",
      merchantVkn: "6440012345",
      receiptNo: "0518",
      receiptDate: "2026-12-03",
      plateDetected: "34 BGZ 07",
      paymentMethod: "company_card",
      cardLast4: "3307",
      lineItems: [line("KURSUNSUZ BENZIN 95", 1250, 20, "fuel")],
    }),
  },
];
