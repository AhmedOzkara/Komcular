// Hatırlatma önerileri (yol haritası 2.1). Sistem kurallarla öneri çıkarır; mesajı müşavir okur, isterse düzeltir ve
// tek tıkla gönderir. Hiçbir hatırlatma kendiliğinden gitmez: karar müşavirindir.
import { formatTL } from "./core/journal";
import { db, nowIso } from "./db";
import { HttpError, badRequest, notFound } from "./http";
import { reconcileCompany } from "./reconcile";
import { getCompanyProfile, listCompanies } from "./repo";
import type { CompanyProfile, WhatsAppMessage } from "./types";
import { sendToCompany } from "./whatsapp";

export type ReminderKind = "missing_receipts" | "statement_missing" | "no_documents";
export const REMINDER_KINDS: readonly ReminderKind[] = ["missing_receipts", "statement_missing", "no_documents"];
export type ReminderPriority = "high" | "medium" | "low";

export interface ReminderSuggestion {
  /** `<companyId>:<kind>` */
  id: string;
  companyId: string;
  companyName: string;
  kind: ReminderKind;
  priority: ReminderPriority;
  title: string;
  /** Müşavire: neden öneriliyor. */
  reason: string;
  /** Mükellefe gidecek hazır mesaj (müşavir değiştirebilir). */
  message: string;
  /** Eksik belge hatırlatmasında sorulacak ekstre satırları. */
  transactionIds: string[];
  /** false ise gönderilemez (ör. WhatsApp numarası yok); blockedReason açıklar. */
  canSend: boolean;
  blockedReason: string | null;
  /** Aynı türde son gönderilen hatırlatma. */
  lastSentAt: string | null;
  /**
   * Mükelleften son 24 saatte mesaj gelmedi: gerçek WhatsApp'ta bu mesaj Meta onaylı bir "utility" şablonuyla gider
   * (Türkiye'de mesaj başına yaklaşık 0,001 $). 24 saat içinde yanıt ücretsizdir.
   */
  needsTemplate: boolean;
}

/** Aynı tür hatırlatma bu kadar gün içinde tekrar önerilmez. */
export const REMINDER_COOLDOWN_DAYS = 3;
/** Bu kadar gündür belge gelmeyen mükellefe "belge gönderin" hatırlatması önerilir. */
export const NO_DOCUMENT_DAYS = 7;
/** Geçerli ekstre bu kadar günden eskiyse yeni dönem ekstresi istenir. */
const STALE_STATEMENT_DAYS = 35;
const MAX_LISTED_TRANSACTIONS = 8;
const MAX_MESSAGE_LENGTH = 1000;
const DAY_MS = 86_400_000;

const MONTHS = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"];

export interface KdvPeriod {
  /** "2026-12" */
  period: string;
  /** "Aralık 2026" */
  label: string;
  /** Beyannamenin son günü: dönemi izleyen ayın 28'i (YYYY-MM-DD). */
  dueDate: string;
  daysLeft: number;
}

/** Panelin takip ettiği KDV dönemi: içinde bulunulan ay (Türkiye saatiyle); son gün ertesi ayın 28'i. */
export function kdvPeriod(now: Date = new Date()): KdvPeriod {
  const [y, m, d] = now.toLocaleDateString("en-CA", { timeZone: "Europe/Istanbul" }).split("-").map(Number);
  const dueY = m === 12 ? y + 1 : y;
  const dueM = m === 12 ? 1 : m + 1;
  const dueDate = `${dueY}-${String(dueM).padStart(2, "0")}-28`;
  return {
    period: `${y}-${String(m).padStart(2, "0")}`,
    label: `${MONTHS[m - 1]} ${y}`,
    dueDate,
    daysLeft: Math.round((Date.UTC(dueY, dueM - 1, 28) - Date.UTC(y, m - 1, d)) / DAY_MS),
  };
}

export const trDate = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;

interface ReminderRow {
  kind: ReminderKind;
  transaction_ids: string;
  sent_at: string;
}

const since = (now: Date, days: number) => new Date(now.getTime() - days * DAY_MS).toISOString();

function lastInboundAt(companyId: string): string | null {
  const row = db
    .prepare("SELECT MAX(created_at) AS at FROM whatsapp_messages WHERE company_id = ? AND direction = 'inbound'")
    .get(companyId) as { at: string | null };
  return row.at;
}

/** Bir mükellef için kurallarla hesaplanan öneriler (yüksek öncelik önce). */
export function suggestionsFor(company: CompanyProfile, now: Date = new Date()): ReminderSuggestion[] {
  const period = kdvPeriod(now);
  const cooldownStart = since(now, REMINDER_COOLDOWN_DAYS);
  const sent = db
    .prepare("SELECT kind, transaction_ids, sent_at FROM reminders WHERE company_id = ? ORDER BY sent_at DESC")
    .all(company.id) as ReminderRow[];
  const lastSent = (kind: ReminderKind) => sent.find((r) => r.kind === kind)?.sent_at ?? null;
  const recentlySent = (kind: ReminderKind) => sent.some((r) => r.kind === kind && r.sent_at >= cooldownStart);

  const inboundAt = lastInboundAt(company.id);
  const base = {
    companyId: company.id,
    companyName: company.name,
    canSend: !!company.whatsappPhone,
    blockedReason: company.whatsappPhone ? null : "Mükellefin WhatsApp numarası kayıtlı değil.",
    needsTemplate: !inboundAt || inboundAt < since(now, 1),
  };
  const urgent = period.daysLeft <= 7;
  const out: ReminderSuggestion[] = [];

  // 1) Ekstrede belgesi gelmemiş harcamalar (son günlerde sorulmamış olanlar).
  const reconciliation = reconcileCompany(company.id);
  const statement = reconciliation.statement ?? null;
  const missing = reconciliation.transactions.filter((t) => t.reconciliationStatus === "missing_receipt");
  if (missing.length > 0) {
    const askedRecently = new Set<string>();
    for (const r of sent) {
      if (r.kind === "missing_receipts" && r.sent_at >= cooldownStart) {
        for (const id of JSON.parse(r.transaction_ids) as string[]) askedRecently.add(id);
      }
    }
    const asked = db
      .prepare(
        "SELECT DISTINCT transaction_id AS id FROM whatsapp_messages WHERE company_id = ? AND direction = 'outbound' AND transaction_id IS NOT NULL AND created_at >= ?",
      )
      .all(company.id, cooldownStart) as Array<{ id: string }>;
    for (const a of asked) askedRecently.add(a.id);
    const pending = missing.filter((t) => !askedRecently.has(t.id));
    if (pending.length > 0) {
      const listed = pending.slice(0, MAX_LISTED_TRANSACTIONS).map((t) => `• ${trDate(t.date)} ${t.description} – ${formatTL(t.amount)}`);
      if (pending.length > listed.length) listed.push(`• ve ${pending.length - listed.length} harcama daha`);
      out.push({
        ...base,
        id: `${company.id}:missing_receipts`,
        kind: "missing_receipts",
        priority: "high",
        title: `${pending.length} harcamanın belgesi eksik`,
        reason: `Geçerli ekstrede fiş veya faturası gelmemiş ${pending.length} harcama var${
          missing.length > pending.length ? ` (${missing.length - pending.length} tanesi son ${REMINDER_COOLDOWN_DAYS} günde zaten soruldu)` : ""
        }.`,
        message: [
          `Merhaba, ${company.name} kart ekstresinde belgesi bize ulaşmamış ${pending.length} harcama var:`,
          ...listed,
          "Fiş veya faturalarını bu sohbete fotoğraf ya da PDF olarak gönderebilirsiniz. Şahsi harcama ya da kayıp fiş ise lütfen yazınız. Teşekkürler.",
        ].join("\n"),
        transactionIds: pending.map((t) => t.id),
        lastSentAt: lastSent("missing_receipts"),
      });
    }
  }

  // 2) Şirket kartı var ama bu döneme ait ekstre yok.
  const statementAgeDays = statement ? (now.getTime() - Date.parse(statement.uploadedAt)) / DAY_MS : null;
  if (company.companyCardLast4.length > 0 && (statementAgeDays === null || statementAgeDays > STALE_STATEMENT_DAYS) && !recentlySent("statement_missing")) {
    const cards = company.companyCardLast4.map((c) => `…${c}`).join(", ");
    out.push({
      ...base,
      id: `${company.id}:statement_missing`,
      kind: "statement_missing",
      priority: urgent ? "high" : "medium",
      title: "Kart ekstresi gelmedi",
      reason: statement
        ? `Son ekstre ${Math.floor(statementAgeDays!)} gün önce yüklendi; ${period.label} dönemi ekstresi yok.`
        : `Şirket kartı (${cards}) tanımlı ama ${period.label} dönemi ekstresi yüklenmedi; fişler ekstreyle eşleştirilemiyor.`,
      message: `Merhaba, ${period.label} dönemi şirket kartı (${cards}) ekstresini PDF veya Excel olarak bu sohbete gönderebilir misiniz? Fişlerinizi ekstreyle eşleştirip eksik belgeleri size bildireceğiz. Teşekkürler.`,
      transactionIds: [],
      lastSentAt: lastSent("statement_missing"),
    });
  }

  // 3) Uzun süredir hiç belge gelmedi.
  const lastReceipt = db.prepare("SELECT MAX(created_at) AS at FROM receipts WHERE company_id = ?").get(company.id) as { at: string | null };
  if ((!lastReceipt.at || lastReceipt.at < since(now, NO_DOCUMENT_DAYS)) && !recentlySent("no_documents")) {
    const days = lastReceipt.at ? Math.floor((now.getTime() - Date.parse(lastReceipt.at)) / DAY_MS) : null;
    out.push({
      ...base,
      id: `${company.id}:no_documents`,
      kind: "no_documents",
      priority: urgent ? "high" : "low",
      title: days === null ? "Henüz hiç belge gelmedi" : `${days} gündür belge gelmedi`,
      reason:
        days === null
          ? "Bu mükelleften henüz fiş, fatura veya e-Fatura gelmedi."
          : `Son belge ${trDate(lastReceipt.at!.slice(0, 10))} tarihinde geldi. KDV beyannamesinin son günü ${trDate(period.dueDate)}.`,
      message: `Merhaba, ${period.label} dönemine ait fiş ve faturalarınızı bu sohbete fotoğraf, PDF veya e-Fatura dosyası olarak gönderebilirsiniz. KDV beyannamesinin son günü ${trDate(period.dueDate)}. Teşekkürler.`,
      transactionIds: [],
      lastSentAt: lastSent("no_documents"),
    });
  }

  const rank: Record<ReminderPriority, number> = { high: 0, medium: 1, low: 2 };
  return out.sort((a, b) => rank[a.priority] - rank[b.priority]);
}

/** GET /api/reminders: tüm mükelleflerin (veya birinin) önerileri, öncelik sırasıyla. */
export function listSuggestions(companyId?: string, now: Date = new Date()): ReminderSuggestion[] {
  const companies = companyId
    ? [getCompanyProfile(companyId) ?? (() => { throw notFound(`Mükellef bulunamadı: ${companyId}`); })()]
    : listCompanies();
  const rank: Record<ReminderPriority, number> = { high: 0, medium: 1, low: 2 };
  return companies.flatMap((c) => suggestionsFor(c, now)).sort((a, b) => rank[a.priority] - rank[b.priority]);
}

export interface SendReminderResult {
  ok: boolean;
  message: WhatsAppMessage;
  suggestions: ReminderSuggestion[];
}

/**
 * POST /api/reminders/send: müşavirin onayladığı hatırlatmayı mükellefin ana numarasına gönderir. Öneri artık geçerli
 * değilse (ör. eksik belge bu arada geldi) 409. Gönderim başarısızsa kayıt düşülmez; öneri yeniden çıkar.
 */
export async function sendReminder(companyId: string, kind: ReminderKind, text?: string): Promise<SendReminderResult> {
  const company = getCompanyProfile(companyId);
  if (!company) throw notFound(`Mükellef bulunamadı: ${companyId}`);
  const suggestion = suggestionsFor(company).find((s) => s.kind === kind);
  if (!suggestion) throw new HttpError(409, "Bu hatırlatma artık önerilmiyor (durum değişmiş olabilir); liste yenilendi.");
  if (!suggestion.canSend) throw new HttpError(409, suggestion.blockedReason ?? "Hatırlatma gönderilemez.");
  const body = text === undefined ? suggestion.message : text.trim();
  if (!body) throw badRequest("Mesaj boş olamaz.");
  if (body.length > MAX_MESSAGE_LENGTH) throw badRequest(`Mesaj en fazla ${MAX_MESSAGE_LENGTH} karakter olabilir.`);

  const message = await sendToCompany(company, { text: body });
  const ok = message.delivery !== "failed";
  if (ok) {
    db.prepare("INSERT INTO reminders (company_id, kind, transaction_ids, message_id, sent_at) VALUES (?, ?, ?, ?, ?)").run(
      company.id,
      kind,
      JSON.stringify(suggestion.transactionIds),
      message.id,
      nowIso(),
    );
  }
  return { ok, message, suggestions: suggestionsFor(company) };
}
