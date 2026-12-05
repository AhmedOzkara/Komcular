// Paketler (yol haritası 3.3). Fiyatlar ÖRNEKTİR: müşavir anketinden sonra kesinleşecek; tek yerden değiştirilir.
export type PlanKind = "trial" | "solo" | "office";

export interface Plan {
  id: string;
  kind: PlanKind;
  name: string;
  /** Kısa açıklama: kimin için. */
  description: string;
  maxUsers: number;
  maxCompanies: number;
  /** Aylık fiyat (TL, KDV hariç). null: deneme ya da "bizimle iletişime geçin". */
  monthlyPriceTl: number | null;
  contactUs: boolean;
  features: string[];
}

export const TRIAL_DAYS = 14;
export const PRICE_NOTE = "Örnek fiyatlardır; mali müşavir anketinden sonra kesinleşecek.";

const COMMON = ["WhatsApp'tan fiş, fatura, e-Fatura ve ekstre", "Vergi kuralı kontrolü ve ön onay", "Luca / Logo / Mikro / Zirve ve Excel çıktısı"];

export const PLANS: readonly Plan[] = [
  {
    id: "trial",
    kind: "trial",
    name: "Ücretsiz deneme",
    description: `${TRIAL_DAYS} gün, tüm özellikler`,
    maxUsers: 3,
    maxCompanies: 25,
    monthlyPriceTl: null,
    contactUs: false,
    features: [...COMMON, "Örnek verilerle deneme turu"],
  },
  {
    id: "solo_25",
    kind: "solo",
    name: "Solo 25",
    description: "Tek başına çalışan SMMM, 25 mükellefe kadar",
    maxUsers: 1,
    maxCompanies: 25,
    monthlyPriceTl: 1490,
    contactUs: false,
    features: COMMON,
  },
  {
    id: "solo_75",
    kind: "solo",
    name: "Solo 75",
    description: "Tek başına çalışan SMMM, 75 mükellefe kadar",
    maxUsers: 1,
    maxCompanies: 75,
    monthlyPriceTl: 2990,
    contactUs: false,
    features: [...COMMON, "Yapay zekâ mükellef özeti"],
  },
  {
    id: "solo_150",
    kind: "solo",
    name: "Solo 150",
    description: "Tek başına çalışan SMMM, 150 mükellefe kadar",
    maxUsers: 1,
    maxCompanies: 150,
    monthlyPriceTl: 4490,
    contactUs: false,
    features: [...COMMON, "Yapay zekâ mükellef özeti"],
  },
  {
    id: "office_5",
    kind: "office",
    name: "Büro 5",
    description: "5 kullanıcı (SMMM + eleman), 300 mükellefe kadar",
    maxUsers: 5,
    maxCompanies: 300,
    monthlyPriceTl: 9900,
    contactUs: false,
    features: [...COMMON, "Yapay zekâ mükellef özeti", "Kullanıcı rolleri ve mükellef atama"],
  },
  {
    id: "office_plus",
    kind: "office",
    name: "Büro+",
    description: "6 ve üzeri kullanıcı, büyük portföy",
    maxUsers: 50,
    maxCompanies: 3000,
    monthlyPriceTl: null,
    contactUs: true,
    features: [...COMMON, "Yapay zekâ mükellef özeti", "Kullanıcı rolleri ve mükellef atama", "Yerel sunucu kurulumu (KVKK)"],
  },
];

export const planById = (id: string): Plan | undefined => PLANS.find((p) => p.id === id);
