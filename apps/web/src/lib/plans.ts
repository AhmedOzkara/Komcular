import type { Plan } from "./types";

// apps/api/src/plans.ts ile aynı liste. Tanıtım sayfası ve örnek veri modu (sunucu yok) bunu kullanır; gerçek sunucuda
// paketler /api/plans'tan gelir. Ekip kararı (05.12.2026): aylık abonelik, fiyat yalnız mükellef sayısına göre,
// deneme sürümü yok, solo / büro ayrımı yok, her pakette kullanıcı sınırsız.

export const PRICE_NOTE = "Fiyatlara KDV dahil değildir. Her pakette kullanıcı sayısı sınırsızdır.";

const COMMON = [
  "Sınırsız kullanıcı: mali müşavir ve eleman",
  "WhatsApp'tan fiş, fatura, e-Fatura ve ekstre",
  "Vergi kuralı kontrolü ve ön onay",
  "Luca / Logo / Mikro / Zirve ve Excel çıktısı",
  "Kullanıcı rolleri ve mükellef atama",
  "Yapay zekâ mükellef özeti",
];

export const PLANS: Plan[] = [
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
