// GEÇİCİ MOCK ADAPTER: services/core/index.ts merge edilene kadar Muse Glimmer okumasını taklit eder.
// Senaryo dosya adından seçilir (ör. "restoran-alkol.jpg", "bulanik.png", "limit.jpg"); yoksa
// araçlı şirkette akaryakıt, araçsız şirkette kırtasiye fişi üretir. Tutarlar görsel hash'ine göre değişir.
import { config } from "../config";
import type { CoreAnalyzeInput, CoreCompany, LineCategory, ReceiptAnalysisResult } from "../types";
import { evaluateDraft, type DraftLine, type ReceiptDraft } from "./mockTaxEngine";

export type MockScenario =
  | "fuel"
  | "unregistered_plate"
  | "restaurant"
  | "office"
  | "over_limit"
  | "personal"
  | "unreadable";

const FILENAME_HINTS: Array<[RegExp, MockScenario]> = [
  [/bulan|blur|okunmaz|unread/, "unreadable"],
  [/limit|12000|12\.000|laptop|elektronik|bilgisayar/, "over_limit"],
  [/plaka|plate|kayitsiz|kayıtsız/, "unregistered_plate"],
  [/alkol|restoran|restaurant|yemek|lokanta|rak[iı]|bira/, "restaurant"],
  [/kozmetik|kisisel|kişisel|personal|nace|parf[uü]m/, "personal"],
  [/kirtasiye|kırtasiye|ofis|office|toner/, "office"],
  [/akaryak|yak[iı]t|fuel|opet|benzin|motorin|mazot/, "fuel"],
];

export function pickScenario(fileName: string | undefined, company: CoreCompany): MockScenario {
  const name = (fileName ?? "").toLocaleLowerCase("tr-TR");
  for (const [pattern, scenario] of FILENAME_HINTS) if (pattern.test(name)) return scenario;
  return company.vehicles.length > 0 ? "fuel" : "office";
}

export const line = (
  description: string,
  grossAmount: number,
  vatRate: number,
  category: LineCategory,
  isAlcoholOrPersonal = false,
  quantity = 1,
): DraftLine => ({ description, quantity, grossAmount, vatRate, category, isAlcoholOrPersonal });

export function todayInIstanbul(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Istanbul" }).format(new Date());
}

export function scenarioDraft(
  scenario: MockScenario,
  company: CoreCompany,
  imageHash: string,
  receiptDate: string,
): ReceiptDraft {
  const seed = parseInt(imageHash.replace(/[^0-9a-f]/gi, "").slice(0, 8) || "0", 16);
  const pick = (n: number) => seed % n;
  const card = company.companyCardLast4[0];
  const base: ReceiptDraft = {
    documentType: "okc_fisi",
    merchantName: null,
    merchantVkn: null,
    receiptNo: String(1000 + (seed % 9000)),
    receiptDate,
    plateDetected: null,
    paymentMethod: card ? "company_card" : "cash",
    cardLast4: card ?? null,
    readabilityScore: 86 + pick(12),
    lineItems: [],
    naceFit: "fit",
  };

  switch (scenario) {
    case "fuel":
      return {
        ...base,
        merchantName: "OPET PETROLCULUK A.S.",
        merchantVkn: "6440012345",
        plateDetected: company.vehicles[0]?.plate ?? "34 BGZ 07",
        lineItems: [line("MOTORIN ULTRAMAX", 1800 + pick(25) * 40, 20, "fuel")],
      };
    case "unregistered_plate":
      return {
        ...base,
        merchantName: "ANADOLU AKARYAKIT LTD. STI.",
        merchantVkn: "0680055443",
        plateDetected: "06 ABC 123",
        lineItems: [line("KURSUNSUZ BENZIN 95", 1500 + pick(20) * 50, 20, "fuel")],
      };
    case "restaurant":
      return {
        ...base,
        merchantName: "BOGAZ BALIK RESTORAN LTD. STI.",
        merchantVkn: "1790033221",
        lineItems: [
          line("IZGARA LEVREK", 1100 + pick(8) * 50, 10, "food", false, 2),
          line("MEVSIM SALATA", 180, 10, "food"),
          line("RAKI 35 CL", 950, 20, "alcohol", true),
        ],
      };
    case "office":
      return {
        ...base,
        merchantName: "KALEM KIRTASIYE VE OFIS LTD. STI.",
        merchantVkn: "4810077665",
        paymentMethod: "cash",
        cardLast4: null,
        lineItems: [
          line("A4 FOTOKOPI KAGIDI 5'LI KOLI", 650 + pick(10) * 25, 20, "office_supply"),
          line("TONER KARTUS", 1450, 20, "office_supply"),
        ],
      };
    case "over_limit":
      return {
        ...base,
        merchantName: "MEGA ELEKTRONIK MAGAZACILIK A.S.",
        merchantVkn: "6130044552",
        lineItems: [line('DIZUSTU BILGISAYAR 15.6"', 18_499 + pick(10) * 100, 20, "electronics")],
      };
    case "personal":
      return {
        ...base,
        merchantName: "GUZELLIK KOZMETIK PARFUMERI",
        merchantVkn: "3950066771",
        naceFit: "mismatch",
        lineItems: [
          line("PARFUM EDP 100 ML", 3250 + pick(10) * 50, 20, "personal", true),
          line("CILT BAKIM KREMI", 890, 20, "personal", true),
        ],
      };
    case "unreadable":
      return {
        ...base,
        documentType: "unknown",
        receiptNo: null,
        receiptDate: null,
        paymentMethod: "unknown",
        cardLast4: null,
        readabilityScore: 18 + pick(20),
      };
  }
}

export async function analyzeReceiptMock(input: CoreAnalyzeInput, fileName?: string): Promise<ReceiptAnalysisResult> {
  if (config.mockLatencyMs > 0) await new Promise((resolve) => setTimeout(resolve, config.mockLatencyMs));
  const scenario = pickScenario(fileName, input.company);
  const draft = scenarioDraft(scenario, input.company, input.imageHash, todayInIstanbul());
  const result = evaluateDraft(draft, input.company, input.imageHash, input.existingFingerprints);
  result.flags.push({
    code: "MOCK_ANALYSIS",
    severity: "info",
    message: `Geçici mock analiz (senaryo: ${scenario}). services/core bağlanınca gerçek Muse Glimmer okuması kullanılır.`,
  });
  return result;
}
