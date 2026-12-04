import type { Company } from "./types";

/** Aralık 2026 KDV dönemi beyannamesinin son günü (ertesi ayın 28'i). */
export const KDV_DUE_DATE = "2027-01-28";

/** Müşavirin bu mükellefte karar vermesi ya da takip etmesi gereken iş sayısı. */
export function openWork(c: Company): number {
  return c.counts.preApproved + c.counts.needsReview + c.counts.invalid + c.counts.missingStatements;
}

/** Bugünden verilen tarihe kalan tam gün (geçtiyse negatif). */
export function daysUntil(isoDate: string, today = new Date()): number {
  const [y, m, d] = isoDate.split("-").map(Number);
  const target = Date.UTC(y, m - 1, d);
  const now = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((target - now) / 86_400_000);
}

/** Türkçe büyük/küçük harf ve boşluktan bağımsız arama anahtarı. */
export function searchKey(text: string): string {
  return text.toLocaleLowerCase("tr-TR").replace(/[.\s₺]/g, "");
}
