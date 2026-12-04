/**
 * MOCK seed verisi — PLAN.md §3'teki 3 hazır mükellef + API_CONTRACT.md örnekleri.
 * TeknoYıldız'da 6 ana demo senaryosu bulunur:
 *   1) Binek araç %70/%30 (rcp_1001)      2) Alkollü restoran KKEG (rcp_1002)
 *   3) 12.000 TL üstü ÖKC → Hatalı (rcp_1003) 4) Mükerrer fiş → Hatalı (rcp_1004)
 *   5) Kayıtsız plaka → İnceleme (rcp_1005)   6) Normal ön onaylı fiş (rcp_1006)
 */
import type { Company, ReceiptDecisionRequest, ReceiptSource } from "@/lib/types";
import type { ReceiptDraft } from "./engine";

export type CompanyBase = Omit<Company, "kdvClosingPercent" | "counts">;

export const SEED_COMPANIES: CompanyBase[] = [
  {
    id: "cmp_teknoyildiz",
    name: "TeknoYıldız Yazılım Ltd. Şti.",
    vkn: "8360123456",
    naceCode: "62.01",
    naceDescription: "Bilgisayar Programlama",
    ledgerType: "bilanco",
    whatsappPhone: "+905551112233",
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
    companyCardLast4: ["3307"],
    vehicles: [],
  },
];

/** Her şirket için mutabakat işlem numaralarının başlangıcı (tx_501, tx_601, tx_701...) */
export const TX_ID_BASE: Record<string, number> = {
  cmp_teknoyildiz: 500,
  cmp_marmara: 600,
  cmp_bogazici: 700,
};

const ACC = {
  fuel: { code: "770.01", name: "Genel Yönetim Giderleri - Akaryakıt" },
  hospitality: { code: "770.02", name: "Genel Yönetim Giderleri - Temsil ve Ağırlama" },
  stationery: { code: "770.03", name: "Genel Yönetim Giderleri - Kırtasiye" },
  cargo: { code: "770.04", name: "Genel Yönetim Giderleri - Kargo ve Posta" },
  smallAsset: { code: "770.05", name: "Genel Yönetim Giderleri - Küçük Demirbaş" },
  vehicleMaint: { code: "770.06", name: "Genel Yönetim Giderleri - Araç Bakım Onarım" },
  utilities: { code: "770.07", name: "Genel Yönetim Giderleri - Enerji ve Doğalgaz" },
  goods: { code: "770.08", name: "Genel Yönetim Giderleri - Mal ve Malzeme Alışı" },
  other: { code: "770.09", name: "Genel Yönetim Giderleri - Diğer" },
} as const;

export const EXPENSE_ACCOUNTS = ACC;

export interface SeedReceipt {
  id: string;
  companyId: string;
  source: ReceiptSource;
  createdAt: string;
  draft: ReceiptDraft;
  decision?: ReceiptDecisionRequest;
}

const approvedBefore: ReceiptDecisionRequest = {
  decision: "approved",
  overrideKkeg: false,
  accountantNote: "",
};

const OPET_BINEK: ReceiptDraft = {
  shortName: "OPET",
  documentType: "okc_fisi",
  merchantName: "OPET PETROLCULUK A.S.",
  merchantVkn: "6440012345",
  receiptNo: "0042",
  receiptDate: "2026-12-03",
  plateDetected: "34 TKN 01",
  paymentMethod: "company_card",
  cardLast4: "4821",
  readabilityScore: 94,
  expenseAccount: ACC.fuel,
  lines: [{ description: "MOTORIN ULTRAMAX", quantity: 1, netAmount: 2000, vatRate: 20, category: "fuel" }],
};

export const SEED_RECEIPTS: SeedReceipt[] = [
  // ---------------- TeknoYıldız Yazılım (bilanço, 34 TKN 01 binek, kart 4821) ----------------
  {
    id: "rcp_0991",
    companyId: "cmp_teknoyildiz",
    source: "web_upload",
    createdAt: "2026-12-01T10:05:00Z",
    decision: approvedBefore,
    draft: {
      shortName: "ARAS KARGO",
      documentType: "okc_fisi",
      merchantName: "ARAS KARGO YURTICI YURTDISI TAS. A.S.",
      merchantVkn: "0700123456",
      receiptNo: "0017",
      receiptDate: "2026-12-01",
      plateDetected: null,
      paymentMethod: "company_card",
      cardLast4: "4821",
      readabilityScore: 97,
      expenseAccount: ACC.cargo,
      lines: [{ description: "KARGO GONDERIM BEDELI", quantity: 1, netAmount: 250, vatRate: 20, category: "transport" }],
    },
  },
  {
    id: "rcp_0992",
    companyId: "cmp_teknoyildiz",
    source: "web_upload",
    createdAt: "2026-12-01T15:40:00Z",
    decision: approvedBefore,
    draft: {
      shortName: "TEKNOSA",
      documentType: "e_arsiv",
      merchantName: "TEKNOSA IC VE DIS TIC. A.S.",
      merchantVkn: "8340056789",
      receiptNo: "TKN2026000004512",
      receiptDate: "2026-12-01",
      plateDetected: null,
      paymentMethod: "company_card",
      cardLast4: "4821",
      readabilityScore: 98,
      expenseAccount: ACC.smallAsset,
      lines: [{ description: '27" LED MONITOR (3 TAKSIT)', quantity: 1, netAmount: 7500, vatRate: 20, category: "electronics" }],
    },
  },
  {
    id: "rcp_0993",
    companyId: "cmp_teknoyildiz",
    source: "whatsapp",
    createdAt: "2026-12-02T09:20:00Z",
    decision: approvedBefore,
    draft: {
      shortName: "STARBUCKS",
      documentType: "okc_fisi",
      merchantName: "STARBUCKS COFFEE NISANTASI",
      merchantVkn: "7810034567",
      receiptNo: "0311",
      receiptDate: "2026-12-02",
      plateDetected: null,
      paymentMethod: "personal_card",
      cardLast4: "5512",
      readabilityScore: 91,
      expenseAccount: ACC.hospitality,
      lines: [
        { description: "CAFFE LATTE GRANDE", quantity: 2, netAmount: 220, vatRate: 10, category: "food" },
        { description: "CHEESECAKE", quantity: 1, netAmount: 130, vatRate: 10, category: "food" },
      ],
    },
  },
  // 1) Binek araç %70 / %30 (API_CONTRACT.md örneği birebir)
  { id: "rcp_1001", companyId: "cmp_teknoyildiz", source: "whatsapp", createdAt: "2026-12-03T20:15:00Z", draft: OPET_BINEK },
  // 2) Alkollü restoran — satır bazlı KKEG
  {
    id: "rcp_1002",
    companyId: "cmp_teknoyildiz",
    source: "whatsapp",
    createdAt: "2026-12-02T22:41:00Z",
    draft: {
      shortName: "KARAKÖY LOKANTASI",
      documentType: "okc_fisi",
      merchantName: "KARAKÖY LOKANTASI GIDA LTD.",
      merchantVkn: "4730098765",
      receiptNo: "0187",
      receiptDate: "2026-12-02",
      plateDetected: null,
      paymentMethod: "company_card",
      cardLast4: "4821",
      readabilityScore: 89,
      expenseAccount: ACC.hospitality,
      lines: [
        { description: "IZGARA KOFTE", quantity: 2, netAmount: 1000, vatRate: 10, category: "food" },
        { description: "MEVSIM SALATA", quantity: 1, netAmount: 250, vatRate: 10, category: "food" },
        { description: "AYRAN", quantity: 2, netAmount: 100, vatRate: 10, category: "food" },
        { description: "RAKI 35 CL", quantity: 1, netAmount: 750, vatRate: 20, category: "alcohol", isAlcoholOrPersonal: true },
      ],
    },
  },
  // 3) 12.000 TL üstü ÖKC fişi → Hatalı
  {
    id: "rcp_1003",
    companyId: "cmp_teknoyildiz",
    source: "whatsapp",
    createdAt: "2026-12-03T13:02:00Z",
    draft: {
      shortName: "MEDIA MARKT",
      documentType: "okc_fisi",
      merchantName: "MEDIA MARKT TURKEY TIC. LTD. STI.",
      merchantVkn: "6130045678",
      receiptNo: "0093",
      receiptDate: "2026-12-03",
      plateDetected: null,
      paymentMethod: "company_card",
      cardLast4: "4821",
      readabilityScore: 92,
      expenseAccount: ACC.smallAsset,
      lines: [{ description: "DIZUSTU BILGISAYAR 16GB/1TB", quantity: 1, netAmount: 11250, vatRate: 20, category: "electronics" }],
    },
  },
  // 4) Mükerrer fiş (rcp_1001 ile aynı parmak izi) → Hatalı
  {
    id: "rcp_1004",
    companyId: "cmp_teknoyildiz",
    source: "whatsapp",
    createdAt: "2026-12-04T09:12:00Z",
    draft: { ...OPET_BINEK, readabilityScore: 90 },
  },
  // 5) Kayıtsız plaka → İnceleme Bekliyor
  {
    id: "rcp_1005",
    companyId: "cmp_teknoyildiz",
    source: "web_upload",
    createdAt: "2026-12-02T18:30:00Z",
    draft: {
      shortName: "SHELL",
      documentType: "okc_fisi",
      merchantName: "SHELL & TURCAS PETROL A.S.",
      merchantVkn: "7500011223",
      receiptNo: "0316",
      receiptDate: "2026-12-02",
      plateDetected: "06 ABC 123",
      paymentMethod: "company_card",
      cardLast4: "4821",
      readabilityScore: 88,
      expenseAccount: ACC.fuel,
      lines: [{ description: "V-POWER DIESEL", quantity: 1, netAmount: 1500, vatRate: 20, category: "fuel" }],
    },
  },
  // 6) Normal fiş → Ön Onaylı (nakit → 100 Kasa)
  {
    id: "rcp_1006",
    companyId: "cmp_teknoyildiz",
    source: "web_upload",
    createdAt: "2026-12-04T11:47:00Z",
    draft: {
      shortName: "OFİSTİM KIRTASİYE",
      documentType: "okc_fisi",
      merchantName: "OFISTIM KIRTASIYE VE OFIS MALZ.",
      merchantVkn: "3920067890",
      receiptNo: "0512",
      receiptDate: "2026-12-04",
      plateDetected: null,
      paymentMethod: "cash",
      cardLast4: null,
      readabilityScore: 96,
      expenseAccount: ACC.stationery,
      lines: [
        { description: "A4 FOTOKOPI KAGIDI 5LI KOLI", quantity: 2, netAmount: 600, vatRate: 20, category: "office_supply" },
        { description: "TONER KARTUSU", quantity: 1, netAmount: 250, vatRate: 20, category: "office_supply" },
      ],
    },
  },

  // ---------------- Marmara Lojistik (bilanço, 34 LOJ 99 ticari, kart 9014) ----------------
  {
    id: "rcp_2001",
    companyId: "cmp_marmara",
    source: "whatsapp",
    createdAt: "2026-12-02T07:55:00Z",
    draft: {
      shortName: "SHELL",
      documentType: "okc_fisi",
      merchantName: "SHELL & TURCAS PETROL A.S.",
      merchantVkn: "7500011223",
      receiptNo: "1188",
      receiptDate: "2026-12-02",
      plateDetected: "34 LOJ 99",
      paymentMethod: "company_card",
      cardLast4: "9014",
      readabilityScore: 93,
      expenseAccount: ACC.fuel,
      lines: [{ description: "MOTORIN (TIR)", quantity: 1, netAmount: 8000, vatRate: 20, category: "fuel" }],
    },
  },
  {
    id: "rcp_2002",
    companyId: "cmp_marmara",
    source: "web_upload",
    createdAt: "2026-12-01T12:10:00Z",
    decision: approvedBefore,
    draft: {
      shortName: "YILMAZ OTO LASTİK",
      documentType: "fatura",
      merchantName: "YILMAZ OTO LASTIK SAN. TIC. LTD.",
      merchantVkn: "9100023456",
      receiptNo: "YOL2026000000871",
      receiptDate: "2026-12-01",
      plateDetected: "34 LOJ 99",
      paymentMethod: "bank_transfer",
      cardLast4: null,
      readabilityScore: 99,
      expenseAccount: ACC.vehicleMaint,
      lines: [{ description: "KAMYON LASTIGI 315/80 R22.5", quantity: 4, netAmount: 24000, vatRate: 20, category: "transport" }],
    },
  },
  {
    id: "rcp_2003",
    companyId: "cmp_marmara",
    source: "whatsapp",
    createdAt: "2026-12-03T16:20:00Z",
    draft: {
      shortName: "OPET",
      documentType: "okc_fisi",
      merchantName: "OPET PETROLCULUK A.S.",
      merchantVkn: "6440012345",
      receiptNo: "0877",
      receiptDate: "2026-12-03",
      plateDetected: "16 BRS 44",
      paymentMethod: "company_card",
      cardLast4: "9014",
      readabilityScore: 90,
      expenseAccount: ACC.fuel,
      lines: [{ description: "MOTORIN ULTRAMAX", quantity: 1, netAmount: 3500, vatRate: 20, category: "fuel" }],
    },
  },
  {
    id: "rcp_2004",
    companyId: "cmp_marmara",
    source: "whatsapp",
    createdAt: "2026-12-03T13:35:00Z",
    draft: {
      shortName: "TIR PARK LOKANTASI",
      documentType: "okc_fisi",
      merchantName: "TIR PARK LOKANTASI",
      merchantVkn: "5210078812",
      receiptNo: "0264",
      receiptDate: "2026-12-03",
      plateDetected: null,
      paymentMethod: "company_card",
      cardLast4: "9014",
      readabilityScore: 86,
      expenseAccount: ACC.hospitality,
      lines: [
        { description: "KURU FASULYE PILAV", quantity: 3, netAmount: 540, vatRate: 10, category: "food" },
        { description: "BIRA 50 CL", quantity: 2, netAmount: 260, vatRate: 20, category: "alcohol", isAlcoholOrPersonal: true },
      ],
    },
  },

  // ---------------- Boğaziçi Kahve (işletme / Defter-Beyan, kart 3307) ----------------
  {
    id: "rcp_3001",
    companyId: "cmp_bogazici",
    source: "web_upload",
    createdAt: "2026-12-02T08:30:00Z",
    draft: {
      shortName: "METRO",
      documentType: "fatura",
      merchantName: "METRO GROSMARKET BAKIRKOY",
      merchantVkn: "6200034512",
      receiptNo: "MGM2026000112233",
      receiptDate: "2026-12-02",
      plateDetected: null,
      paymentMethod: "company_card",
      cardLast4: "3307",
      readabilityScore: 95,
      expenseAccount: ACC.goods,
      lines: [
        { description: "ARABICA CEKIRDEK KAHVE 5 KG", quantity: 1, netAmount: 4000, vatRate: 10, category: "food" },
        { description: "UN TIP 550 50 KG", quantity: 1, netAmount: 1500, vatRate: 1, category: "food" },
        { description: "SUT 1 LT x24", quantity: 1, netAmount: 720, vatRate: 1, category: "food" },
      ],
    },
  },
  {
    id: "rcp_3002",
    companyId: "cmp_bogazici",
    source: "whatsapp",
    createdAt: "2026-12-03T19:05:00Z",
    draft: {
      shortName: "TEKNOSA",
      documentType: "e_arsiv",
      merchantName: "TEKNOSA IC VE DIS TIC. A.S.",
      merchantVkn: "8340056789",
      receiptNo: "TKN2026000009981",
      receiptDate: "2026-12-03",
      plateDetected: null,
      paymentMethod: "company_card",
      cardLast4: "3307",
      readabilityScore: 97,
      expenseAccount: ACC.smallAsset,
      naceFit: "mismatch",
      naceNote: "Oyun konsolu alımı, 56.10 Lokanta ve Kafe faaliyetiyle ilişkilendirilemedi.",
      lines: [{ description: "OYUN KONSOLU 1TB", quantity: 1, netAmount: 20000, vatRate: 20, category: "electronics" }],
    },
  },
  {
    id: "rcp_3003",
    companyId: "cmp_bogazici",
    source: "web_upload",
    createdAt: "2026-12-01T09:00:00Z",
    decision: approvedBefore,
    draft: {
      shortName: "İGDAŞ",
      documentType: "fatura",
      merchantName: "IGDAS ISTANBUL GAZ DAGITIM A.S.",
      merchantVkn: "4700012399",
      receiptNo: "IGD2026000445566",
      receiptDate: "2026-12-01",
      plateDetected: null,
      paymentMethod: "bank_transfer",
      cardLast4: null,
      readabilityScore: 99,
      expenseAccount: ACC.utilities,
      lines: [{ description: "DOGALGAZ TUKETIM BEDELI (KASIM)", quantity: 1, netAmount: 3500, vatRate: 20, category: "other" }],
    },
  },
  {
    id: "rcp_3004",
    companyId: "cmp_bogazici",
    source: "whatsapp",
    createdAt: "2026-12-03T17:45:00Z",
    draft: {
      shortName: "ÖZTÜRK ENDÜSTRİYEL MUTFAK",
      documentType: "okc_fisi",
      merchantName: "OZTURK ENDUSTRIYEL MUTFAK",
      merchantVkn: "2810045577",
      receiptNo: "0044",
      receiptDate: "2026-12-03",
      plateDetected: null,
      paymentMethod: "company_card",
      cardLast4: "3307",
      readabilityScore: 90,
      expenseAccount: ACC.smallAsset,
      lines: [{ description: "KONVEKSIYONEL FIRIN 10 TEPSI", quantity: 1, netAmount: 15000, vatRate: 20, category: "electronics" }],
    },
  },
];

/** "Demo Ekstre Yükle" butonunun yüklediği CSV'ler (API_CONTRACT.md §4 formatında) */
export const DEMO_STATEMENTS: Record<string, string> = {
  cmp_teknoyildiz: [
    "date,description,amount,cardLast4,installmentInfo,paymentType",
    "2026-12-05,OPET ISTANBUL 142,2400.00,4821,,company_card",
    "2026-12-04,ZARA ISTANBUL,4850.00,4821,,company_card",
    "2026-12-03,TEKNOSA A.S. (1/3 TAKSIT),3000.00,4821,1/3,company_card",
    "2026-12-03,KARAKOY LOKANTASI,2385.00,4821,,company_card",
    "2026-12-01,ARAS KARGO,300.00,4821,,company_card",
    "2026-12-03,MEDIAMARKT ISTANBUL,13500.00,4821,,company_card",
    "2026-12-02,STARBUCKS NISANTASI,385.00,5512,,personal_card",
    "2026-12-04,AMAZON.COM.TR,1249.90,4821,,company_card",
    "2026-12-03,SHELL ANKARA,1800.00,4821,,company_card",
  ].join("\n"),
  cmp_marmara: [
    "date,description,amount,cardLast4,installmentInfo,paymentType",
    "2026-12-03,SHELL TUZLA,9600.00,9014,,company_card",
    "2026-12-04,OPET BURSA YOLU,4200.00,9014,,company_card",
    "2026-12-03,TIR PARK LOKANTASI,906.00,9014,,company_card",
    "2026-12-04,ISPARK OTOPARK,450.00,9014,,company_card",
    "2026-12-04,KGM OTOYOL HGS,1325.50,9014,,company_card",
    "2026-12-01,YILMAZ OTO LASTIK HAVALE,28800.00,,,bank_transfer",
  ].join("\n"),
  cmp_bogazici: [
    "date,description,amount,cardLast4,installmentInfo,paymentType",
    "2026-12-02,METRO GROSMARKET BAKIRKOY,6642.20,3307,,company_card",
    "2026-12-03,TEKNOSA A.S.,24000.00,3307,,company_card",
    "2026-12-03,OZTURK ENDUSTRIYEL MUTFAK,18000.00,3307,,company_card",
    "2026-12-04,TRENDYOL,1890.00,3307,,company_card",
    "2026-12-01,IGDAS OTOMATIK ODEME,4200.00,,,bank_transfer",
    "2026-12-04,MIGROS KADIKOY,642.35,8810,,personal_card",
  ].join("\n"),
};

// ---------------------------------------------------------------------------
// Mock fiş yükleme senaryoları (yalnızca mock modda: gerçek görsel okunmaz)
// ---------------------------------------------------------------------------

export type MockScenarioKey =
  | "auto"
  | "vehicle_fuel"
  | "restaurant_alcohol"
  | "okc_over_limit"
  | "duplicate"
  | "unregistered_plate"
  | "normal"
  | "blurry";

export const MOCK_SCENARIOS: Array<{ key: MockScenarioKey; label: string }> = [
  { key: "auto", label: "Otomatik (sıradaki senaryo)" },
  { key: "vehicle_fuel", label: "Şirket aracı akaryakıt (binek %70/%30 · ticari %100)" },
  { key: "restaurant_alcohol", label: "Alkollü restoran fişi (satır bazlı KKEG)" },
  { key: "okc_over_limit", label: "12.000 TL üstü ÖKC fişi (Hatalı)" },
  { key: "duplicate", label: "Mükerrer fiş (Hatalı)" },
  { key: "unregistered_plate", label: "Kayıtsız plaka (İnceleme Bekliyor)" },
  { key: "normal", label: "Normal kırtasiye fişi (Ön Onaylı)" },
  { key: "blurry", label: "Bulanık / okunamayan fiş (Hatalı)" },
];

export const AUTO_SCENARIO_ORDER: Exclude<MockScenarioKey, "auto">[] = [
  "vehicle_fuel",
  "restaurant_alcohol",
  "okc_over_limit",
  "duplicate",
  "unregistered_plate",
  "normal",
  "blurry",
];

function randomReceiptNo(): string {
  return String(Math.floor(1000 + Math.random() * 8999));
}

/** Seçilen senaryo için şirkete göre uyarlanmış taslak üretir (kurallar şirketle değişir). */
export function scenarioDraft(
  key: Exclude<MockScenarioKey, "auto" | "duplicate">,
  company: CompanyBase,
  today: string,
): ReceiptDraft {
  const card = company.companyCardLast4[0] ?? null;
  const cardPay = { paymentMethod: "company_card" as const, cardLast4: card };
  switch (key) {
    case "vehicle_fuel":
      return {
        shortName: "OPET",
        documentType: "okc_fisi",
        merchantName: "OPET PETROLCULUK A.S.",
        merchantVkn: "6440012345",
        receiptNo: randomReceiptNo(),
        receiptDate: today,
        plateDetected: company.vehicles[0]?.plate ?? "34 ABC 34",
        ...cardPay,
        readabilityScore: 93,
        expenseAccount: ACC.fuel,
        lines: [{ description: "MOTORIN ULTRAMAX", quantity: 1, netAmount: 2500, vatRate: 20, category: "fuel" }],
      };
    case "restaurant_alcohol":
      return {
        shortName: "BOĞAZ BALIK",
        documentType: "okc_fisi",
        merchantName: "BOGAZ BALIK RESTORAN LTD.",
        merchantVkn: "1230045690",
        receiptNo: randomReceiptNo(),
        receiptDate: today,
        plateDetected: null,
        ...cardPay,
        readabilityScore: 87,
        expenseAccount: ACC.hospitality,
        lines: [
          { description: "LEVREK IZGARA", quantity: 2, netAmount: 1400, vatRate: 10, category: "food" },
          { description: "MEZE TABAGI", quantity: 1, netAmount: 450, vatRate: 10, category: "food" },
          { description: "SARAP 75 CL", quantity: 1, netAmount: 1100, vatRate: 20, category: "alcohol", isAlcoholOrPersonal: true },
          { description: "SU", quantity: 2, netAmount: 60, vatRate: 10, category: "food" },
        ],
      };
    case "okc_over_limit":
      return {
        shortName: "VATAN BİLGİSAYAR",
        documentType: "okc_fisi",
        merchantName: "VATAN BILGISAYAR SAN. VE TIC. A.S.",
        merchantVkn: "9220033441",
        receiptNo: randomReceiptNo(),
        receiptDate: today,
        plateDetected: null,
        ...cardPay,
        readabilityScore: 95,
        expenseAccount: ACC.smallAsset,
        lines: [{ description: "TABLET 11 INC 256GB", quantity: 1, netAmount: 12500, vatRate: 20, category: "electronics" }],
      };
    case "unregistered_plate":
      return {
        shortName: "PETROL OFİSİ",
        documentType: "okc_fisi",
        merchantName: "PETROL OFISI A.S.",
        merchantVkn: "7230011188",
        receiptNo: randomReceiptNo(),
        receiptDate: today,
        plateDetected: "35 KRT 708",
        ...cardPay,
        readabilityScore: 90,
        expenseAccount: ACC.fuel,
        lines: [{ description: "BENZIN KURSUNSUZ 95", quantity: 1, netAmount: 1750, vatRate: 20, category: "fuel" }],
      };
    case "normal":
      return {
        shortName: "D&R KIRTASİYE",
        documentType: "okc_fisi",
        merchantName: "D VE R KULTUR YAYINCILIK A.S.",
        merchantVkn: "2930066712",
        receiptNo: randomReceiptNo(),
        receiptDate: today,
        plateDetected: null,
        paymentMethod: "cash",
        cardLast4: null,
        readabilityScore: 96,
        expenseAccount: ACC.stationery,
        lines: [
          { description: "DOSYA KLASOR 10LU", quantity: 1, netAmount: 320, vatRate: 20, category: "office_supply" },
          { description: "TUKENMEZ KALEM 12LI", quantity: 1, netAmount: 180, vatRate: 20, category: "office_supply" },
        ],
      };
    case "blurry":
      return {
        shortName: "BELİRSİZ",
        documentType: "unknown",
        merchantName: "OKUNAMADI",
        merchantVkn: "",
        receiptNo: "",
        receiptDate: today,
        plateDetected: null,
        paymentMethod: "unknown",
        cardLast4: null,
        readabilityScore: 38,
        expenseAccount: ACC.other,
        lines: [{ description: "??? OKUNAMAYAN SATIR ???", quantity: 1, netAmount: 0, vatRate: 20, category: "other" }],
      };
  }
}

const PERSONAL_MERCHANTS = /ZARA|LCW|LC WAIKIKI|H&M|DEFACTO|MAVI|KOTON|BOYNER|SEPHORA|GRATIS/i;

/** "Fatura Yükle" butonu sonrası gelen fotoğraf: ekstredeki eksik işleme ait e-Arşiv fatura */
export function statementInvoiceDraft(
  tx: { description: string; amount: number; date: string; cardLast4: string | null },
  company: CompanyBase,
): ReceiptDraft {
  const net = Math.round((tx.amount / 1.2) * 100) / 100;
  const personal = PERSONAL_MERCHANTS.test(tx.description);
  return {
    shortName: tx.description,
    documentType: "e_arsiv",
    merchantName: tx.description,
    merchantVkn: "9990001112",
    receiptNo: `EAR2026${String(Math.floor(100000000 + Math.random() * 899999999))}`,
    receiptDate: tx.date,
    plateDetected: null,
    paymentMethod: "company_card",
    cardLast4: tx.cardLast4 ?? company.companyCardLast4[0] ?? null,
    readabilityScore: 95,
    expenseAccount: ACC.other,
    naceFit: personal ? "mismatch" : "fit",
    naceNote: personal
      ? `Giyim/kişisel bakım harcaması, ${company.naceCode} ${company.naceDescription} faaliyetiyle ilişkilendirilemedi.`
      : undefined,
    lines: [
      {
        description: personal ? "GIYIM URUNLERI" : "MUHTELIF OFIS MALZEMESI",
        quantity: 1,
        netAmount: net,
        vatRate: 20,
        category: personal ? "personal" : "office_supply",
      },
    ],
  };
}
