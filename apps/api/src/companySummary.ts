// Mükellef özeti (yol haritası 2.2). Tüm rakamlar burada deterministik kodla hesaplanır. Müşavir isterse
// "Yapay zekâ özeti" butonuyla Muse Glimmer bu rakamlardan sade bir metin yazar; yazdığı her rakam denetlenir.
import crypto from "node:crypto";
import { activeAdapter, writeCompanySummary } from "./core/adapter";
import { formatTL, toKurus, toTL } from "./core/journal";
import { db, nowIso } from "./db";
import { notFound } from "./http";
import { reconcileCompany } from "./reconcile";
import { kdvPeriod, suggestionsFor, trDate, type ReminderSuggestion } from "./reminders";
import { getCompany, getCompanyProfile, listReceipts } from "./repo";

export type SummaryState = "ok" | "attention" | "urgent";

export interface CompanySummary {
  companyId: string;
  companyName: string;
  ledgerType: "bilanco" | "isletme";
  kdvPeriod: string;
  kdvPeriodLabel: string;
  kdvDueDate: string;
  daysToKdvDue: number;
  kdvClosingPercent: number;
  /** ok: açık iş yok · attention: karar/belge bekleyen iş var · urgent: hatalı belge var ya da beyanname yakın */
  state: SummaryState;
  /** Tek cümlelik durum (kurallarla yazılır). */
  headline: string;
  /** Basit görünüm: birkaç kısa cümle (kurallarla yazılır). */
  highlights: string[];
  documents: {
    total: number;
    preApproved: number;
    needsReview: number;
    invalid: number;
    approved: number;
    rejected: number;
    fromWhatsapp: number;
    fromWeb: number;
    readByQr: number;
    readByAi: number;
    readByXml: number;
    lastReceivedAt: string | null;
  };
  /** Reddedilen ve hatalı belgeler hariç. */
  amounts: {
    grandTotal: number;
    deductibleExpense: number;
    deductibleVat: number;
    kkegTotal: number;
  };
  statement: {
    fileName: string | null;
    uploadedAt: string;
    totalTransactions: number;
    matched: number;
    possibleMatch: number;
    missingReceipt: number;
    /** Belgesi bulunan veya belge gerektirmeyen satırların oranı (%). */
    coveragePercent: number;
  } | null;
  whatsapp: {
    phoneCount: number;
    lastInboundAt: string | null;
    lastOutboundAt: string | null;
  };
  /** Açık belgelerdeki en sık uyarılar. */
  topIssues: Array<{ code: string; message: string; count: number }>;
  reminders: ReminderSuggestion[];
  aiSummary: StoredAiSummary | null;
}

export interface StoredAiSummary {
  summary: string;
  nextSteps: string[];
  /** muse: Muse Glimmer yazdı · template: yapay zekâ kapalı veya yanıtı denetimden geçmedi; kurallarla yazıldı */
  source: "muse" | "template";
  /** Neden şablon kullanıldı vb. */
  note: string | null;
  createdAt: string;
  /** Özet yazıldıktan sonra rakamlar değişti; yeniden yazdırılabilir. */
  stale: boolean;
}

const OPEN = new Set(["pre_approved", "needs_review", "invalid"]);
const sum = (values: number[]) => toTL(values.reduce((a, v) => a + toKurus(v), 0));

export function buildCompanySummary(companyId: string, now: Date = new Date()): CompanySummary {
  const company = getCompany(companyId);
  const profile = getCompanyProfile(companyId);
  if (!company || !profile) throw notFound(`Mükellef bulunamadı: ${companyId}`);
  const period = kdvPeriod(now);
  const receipts = listReceipts({ companyId });

  const by = (pred: (r: (typeof receipts)[number]) => boolean) => receipts.filter(pred).length;
  const documents: CompanySummary["documents"] = {
    total: receipts.length,
    preApproved: by((r) => r.status === "pre_approved"),
    needsReview: by((r) => r.status === "needs_review"),
    invalid: by((r) => r.status === "invalid"),
    approved: by((r) => r.status === "approved"),
    rejected: by((r) => r.status === "rejected"),
    fromWhatsapp: by((r) => r.source !== "web_upload"),
    fromWeb: by((r) => r.source === "web_upload"),
    readByQr: by((r) => r.extractionMethod === "qr"),
    readByAi: by((r) => r.extractionMethod === "ai" || r.extractionMethod === "qr+ai"),
    readByXml: by((r) => r.extractionMethod === "xml"),
    lastReceivedAt: receipts.reduce<string | null>((m, r) => (!m || r.createdAt > m ? r.createdAt : m), null),
  };
  const counted = receipts.filter((r) => r.status !== "rejected" && r.status !== "invalid");
  const amounts = {
    grandTotal: sum(counted.map((r) => r.grandTotal)),
    deductibleExpense: sum(counted.map((r) => r.deductibleExpense)),
    deductibleVat: sum(counted.map((r) => r.deductibleVat)),
    kkegTotal: sum(counted.map((r) => r.kkegTotal)),
  };

  const rec = reconcileCompany(companyId);
  const s = rec.summary;
  const statement = rec.statement
    ? {
        fileName: rec.statement.fileName,
        uploadedAt: rec.statement.uploadedAt,
        totalTransactions: s.totalTransactions,
        matched: s.matched,
        possibleMatch: s.possibleMatch,
        missingReceipt: s.missingReceipt,
        coveragePercent: s.totalTransactions
          ? Math.round(((s.totalTransactions - s.missingReceipt - s.possibleMatch) * 100) / s.totalTransactions)
          : 100,
      }
    : null;

  const wa = db
    .prepare(
      `SELECT MAX(CASE WHEN direction = 'inbound' THEN created_at END) AS inbound,
              MAX(CASE WHEN direction = 'outbound' THEN created_at END) AS outbound
       FROM whatsapp_messages WHERE company_id = ?`,
    )
    .get(companyId) as { inbound: string | null; outbound: string | null };

  const issues = new Map<string, { code: string; message: string; count: number }>();
  for (const r of receipts) {
    if (!OPEN.has(r.status)) continue;
    for (const f of r.flags) {
      if (f.severity === "info") continue;
      const item = issues.get(f.code) ?? { code: f.code, message: f.message, count: 0 };
      item.count++;
      issues.set(f.code, item);
    }
  }
  const topIssues = [...issues.values()].sort((a, b) => b.count - a.count).slice(0, 5);

  const reminders = suggestionsFor(profile, now);
  const waiting = documents.preApproved + documents.needsReview;
  const missing = statement?.missingReceipt ?? 0;
  const openWork = waiting + documents.invalid + missing;
  const state: SummaryState =
    documents.invalid > 0 || (openWork > 0 && period.daysLeft <= 7) ? "urgent" : openWork > 0 || reminders.length > 0 ? "attention" : "ok";

  const parts: string[] = [];
  if (waiting > 0) parts.push(`${waiting} belge kararınızı bekliyor`);
  if (documents.invalid > 0) parts.push(`${documents.invalid} belge hatalı`);
  if (missing > 0) parts.push(`${missing} harcamanın belgesi eksik`);
  const headline =
    parts.length > 0
      ? `${capitalize(parts.join(", "))}.`
      : documents.total === 0
        ? "Bu mükelleften henüz belge gelmedi."
        : "Açık iş yok; bu dönemin belgeleri karara bağlandı.";

  const highlights: string[] = [];
  if (documents.total > 0) {
    highlights.push(`${documents.total} belge geldi: ${documents.fromWhatsapp} WhatsApp'tan, ${documents.fromWeb} panelden.`);
    highlights.push(
      `Kabul edilen belgelerin toplamı ${formatTL(amounts.grandTotal)}; indirilecek KDV ${formatTL(amounts.deductibleVat)}${
        amounts.kkegTotal > 0 ? `, KKEG ${formatTL(amounts.kkegTotal)}` : ""
      }.`,
    );
  }
  if (documents.preApproved > 0) highlights.push(`${documents.preApproved} belge ön onaylı; toplu onaylayabilirsiniz.`);
  if (statement) {
    highlights.push(
      `Ekstredeki ${statement.totalTransactions} satırın ${statement.matched} tanesi belgeyle eşleşti${
        statement.missingReceipt > 0 ? `, ${statement.missingReceipt} tanesinin belgesi eksik` : ""
      }.`,
    );
  } else if (profile.companyCardLast4.length > 0) {
    highlights.push("Şirket kartı ekstresi henüz yüklenmedi.");
  }
  highlights.push(`KDV beyannamesinin son günü ${trDate(period.dueDate)} (${period.daysLeft} gün kaldı).`);

  const summary: CompanySummary = {
    companyId,
    companyName: company.name,
    ledgerType: company.ledgerType,
    kdvPeriod: period.period,
    kdvPeriodLabel: period.label,
    kdvDueDate: period.dueDate,
    daysToKdvDue: period.daysLeft,
    kdvClosingPercent: company.kdvClosingPercent,
    state,
    headline,
    highlights,
    documents,
    amounts,
    statement,
    whatsapp: { phoneCount: company.whatsappPhones.length, lastInboundAt: wa.inbound, lastOutboundAt: wa.outbound },
    topIssues,
    reminders,
    aiSummary: null,
  };
  summary.aiSummary = storedAiSummary(companyId, factsHash(aiFacts(summary)));
  return summary;
}

const capitalize = (text: string) => text.charAt(0).toLocaleUpperCase("tr-TR") + text.slice(1);

/**
 * Yapay zekâya giden bilgiler: yalnız sayılar ve kısa açıklamalar. VKN, telefon, dosya adı gönderilmez (KVKK);
 * şirket adı yalnız hitap için.
 */
export function aiFacts(s: CompanySummary) {
  return {
    mukellef: s.companyName,
    defterTuru: s.ledgerType === "bilanco" ? "Bilanço" : "İşletme",
    kdvDonemi: s.kdvPeriodLabel,
    kdvSonGun: trDate(s.kdvDueDate),
    kdvSonGuneKalanGun: s.daysToKdvDue,
    kdvKapanisYuzdesi: s.kdvClosingPercent,
    belgeler: {
      toplam: s.documents.total,
      onOnayli: s.documents.preApproved,
      incelemeBekliyor: s.documents.needsReview,
      hatali: s.documents.invalid,
      onaylandi: s.documents.approved,
      reddedildi: s.documents.rejected,
      whatsapptan: s.documents.fromWhatsapp,
      panelden: s.documents.fromWeb,
      karekodlaOkunan: s.documents.readByQr,
      yapayZekayaOkunan: s.documents.readByAi,
      eFaturaXml: s.documents.readByXml,
    },
    tutarlarTL: {
      belgeToplami: s.amounts.grandTotal,
      indirilecekKdv: s.amounts.deductibleVat,
      giderYazilabilir: s.amounts.deductibleExpense,
      kkeg: s.amounts.kkegTotal,
    },
    ekstre: s.statement
      ? {
          satir: s.statement.totalTransactions,
          eslesen: s.statement.matched,
          olasiEslesme: s.statement.possibleMatch,
          belgesiEksik: s.statement.missingReceipt,
          kapsamaYuzdesi: s.statement.coveragePercent,
        }
      : "yüklenmedi",
    uyarilar: s.topIssues.map((i) => ({ uyari: i.message, adet: i.count })),
    hatirlatmaOnerileri: s.reminders.map((r) => r.title),
  };
}

const factsHash = (facts: unknown) => crypto.createHash("sha256").update(JSON.stringify(facts)).digest("hex");

interface SummaryRow {
  facts_hash: string;
  summary: string;
  next_steps: string;
  source: "muse" | "template";
  note: string | null;
  created_at: string;
}

function storedAiSummary(companyId: string, currentHash: string): StoredAiSummary | null {
  const row = db.prepare("SELECT * FROM company_summaries WHERE company_id = ?").get(companyId) as SummaryRow | undefined;
  if (!row) return null;
  return {
    summary: row.summary,
    nextSteps: JSON.parse(row.next_steps) as string[],
    source: row.source,
    note: row.note,
    createdAt: row.created_at,
    stale: row.facts_hash !== currentHash,
  };
}

/** Yapay zekâ kullanılamazsa: aynı rakamlardan kurallarla yazılan özet. */
function templateSummary(s: CompanySummary): { summary: string; nextSteps: string[] } {
  const steps: string[] = [];
  if (s.documents.invalid > 0) steps.push(`${s.documents.invalid} hatalı belgeyi inceleyin; mükellefe uyarı otomatik gitti.`);
  if (s.documents.needsReview > 0) steps.push(`${s.documents.needsReview} belgeyi inceleyip karar verin.`);
  if (s.documents.preApproved > 0) steps.push(`${s.documents.preApproved} ön onaylı belgeyi toplu onaylayın.`);
  for (const r of s.reminders) steps.push(`Hatırlatma önerisi: ${r.title.toLocaleLowerCase("tr-TR")}; tek tıkla gönderebilirsiniz.`);
  return { summary: [s.headline, ...s.highlights.slice(0, 2)].join(" "), nextSteps: steps.slice(0, 3) };
}

/**
 * POST /api/companies/:id/summary/ai: yalnız müşavir butona basınca çağrılır. Rakamlar değişmediyse kayıtlı Muse
 * özeti döner (kota korunur). Yapay zekâ kapalıysa, hata verirse ya da verilmeyen rakam yazarsa şablon özet döner.
 */
export async function writeAiSummary(companyId: string): Promise<{ aiSummary: StoredAiSummary; cached: boolean }> {
  const summary = buildCompanySummary(companyId);
  const facts = aiFacts(summary);
  const hash = factsHash(facts);
  const cached = storedAiSummary(companyId, hash);
  if (cached && !cached.stale && cached.source === "muse") return { aiSummary: cached, cached: true };

  let text: { summary: string; nextSteps: string[] } | null = null;
  let note: string | null = null;
  if (activeAdapter() !== "core") {
    note = "Yapay zekâ bu ortamda kapalı (deneme modu); özet aynı rakamlardan kurallarla yazıldı.";
  } else {
    try {
      text = await writeCompanySummary(facts);
      if (!text) note = "Yapay zekâ modülü bulunamadı; özet kurallarla yazıldı.";
    } catch (err) {
      note = `${err instanceof Error ? err.message : String(err)} Özet aynı rakamlardan kurallarla yazıldı.`;
      console.warn(`[summary] Muse Glimmer özeti kullanılamadı (${companyId}): ${note}`);
    }
  }
  const source: "muse" | "template" = text ? "muse" : "template";
  const final = text ?? templateSummary(summary);
  const createdAt = nowIso();
  db.prepare(
    `INSERT INTO company_summaries (company_id, facts_hash, summary, next_steps, source, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(company_id) DO UPDATE SET facts_hash = excluded.facts_hash, summary = excluded.summary,
       next_steps = excluded.next_steps, source = excluded.source, note = excluded.note, created_at = excluded.created_at`,
  ).run(companyId, hash, final.summary, JSON.stringify(final.nextSteps), source, note, createdAt);
  return { aiSummary: { ...final, source, note, createdAt, stale: false }, cached: false };
}
