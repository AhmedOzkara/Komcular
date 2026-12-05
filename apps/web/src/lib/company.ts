import type { Company } from "./types";

const MONTHS = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"];

export interface KdvPeriod {
  /** "2026-12" */
  period: string;
  /** "Aralık 2026" */
  label: string;
  /** Beyannamenin son günü: dönemi izleyen ayın 28'i ("2027-01-28"). */
  dueDate: string;
}

/** "2026-12" → "Aralık 2026" */
export function periodLabel(period: string): string {
  const [y, m] = period.split("-").map(Number);
  return `${MONTHS[m - 1] ?? period} ${y}`;
}

/**
 * İçinde bulunulan KDV dönemi (Türkiye saati). Backend'deki kdvPeriod (apps/api/src/reminders.ts) ile aynı kural;
 * mock modda da çalışsın diye tarayıcıda hesaplanır.
 */
export function kdvPeriod(now = new Date()): KdvPeriod {
  const [y, m] = now.toLocaleDateString("en-CA", { timeZone: "Europe/Istanbul" }).split("-").map(Number);
  const dueY = m === 12 ? y + 1 : y;
  const dueM = m === 12 ? 1 : m + 1;
  return {
    period: `${y}-${String(m).padStart(2, "0")}`,
    label: `${MONTHS[m - 1]} ${y}`,
    dueDate: `${dueY}-${String(dueM).padStart(2, "0")}-28`,
  };
}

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
