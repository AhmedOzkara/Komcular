// NEXT_PUBLIC_* değişkenleri build sırasında bundle'a gömülür.
// NEXT_PUBLIC_USE_MOCK tanımlı değilse demo güvenliği için mock modu açık kabul edilir.
export const USE_MOCK = process.env.NEXT_PUBLIC_USE_MOCK !== "false";

export const API_URL = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000").replace(/\/+$/, "");

export const PRODUCT_NAME = "Defterdar AI";
export const PRODUCT_TAGLINE = "Mali müşavir asistanı";
