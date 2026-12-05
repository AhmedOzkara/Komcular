// Paketler (yol haritası 3.3). Ekip kararı (05.12.2026): aylık abonelik, fiyat yalnız mükellef sayısına göre.
// Deneme sürümü yok (siteye giren herkes örnek verilerle deneme turunu gezer); solo / büro ayrımı yok;
// kullanıcı sınırı yok (her pakette istenen kadar mali müşavir ve eleman eklenir). Fiyatlar tek yerden değiştirilir.

export interface Plan {
  id: string;
  name: string;
  /** Kısa açıklama: kimin için. */
  description: string;
  /** Paketin mükellef sınırı. null: sınırsız (görüşmeyle belirlenir). */
  maxCompanies: number | null;
  /** Aylık fiyat (TL, KDV hariç). null: "bizimle iletişime geçin". */
  monthlyPriceTl: number | null;
  contactUs: boolean;
  features: string[];
}

export const PRICE_NOTE = "Fiyatlara KDV dahil değildir. Her pakette kullanıcı sayısı sınırsızdır.";

const COMMON = [
  "Sınırsız kullanıcı: mali müşavir ve eleman",
  "WhatsApp'tan fiş, fatura, e-Fatura ve ekstre",
  "Vergi kuralı kontrolü ve ön onay",
  "Luca / Logo / Mikro / Zirve ve Excel çıktısı",
  "Kullanıcı rolleri ve mükellef atama",
  "Yapay zekâ mükellef özeti",
];

export const PLANS: readonly Plan[] = [
  { id: "baslangic", name: "Başlangıç", description: "25 mükellefe kadar", maxCompanies: 25, monthlyPriceTl: 1499, contactUs: false, features: COMMON },
  { id: "standart", name: "Standart", description: "75 mükellefe kadar", maxCompanies: 75, monthlyPriceTl: 2999, contactUs: false, features: COMMON },
  { id: "profesyonel", name: "Profesyonel", description: "150 mükellefe kadar", maxCompanies: 150, monthlyPriceTl: 4499, contactUs: false, features: COMMON },
  { id: "buyuk", name: "Büyük", description: "300 mükellefe kadar", maxCompanies: 300, monthlyPriceTl: 7999, contactUs: false, features: COMMON },
  {
    id: "kurumsal",
    name: "Kurumsal",
    description: "300'den fazla mükellef",
    maxCompanies: null,
    monthlyPriceTl: null,
    contactUs: true,
    features: [...COMMON, "Yerel sunucu kurulumu (KVKK)"],
  },
];

/** Yeni büro ve örnek kurulum bu paketle başlar. */
export const DEFAULT_PLAN_ID = "baslangic";

/** Eski kayıtlardaki paket kimlikleri (deneme, solo, büro) yenilerine eşlenir. */
const LEGACY: Record<string, string> = {
  trial: "baslangic",
  solo_25: "baslangic",
  solo_75: "standart",
  solo_150: "profesyonel",
  office_5: "buyuk",
  office_plus: "kurumsal",
};

export const planById = (id: string): Plan | undefined => PLANS.find((p) => p.id === (LEGACY[id] ?? id));
