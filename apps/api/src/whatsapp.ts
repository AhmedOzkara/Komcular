// WhatsApp Business Cloud API entegrasyonu + dahili simülatör.
//
// WHATSAPP_ACCESS_TOKEN / WHATSAPP_PHONE_NUMBER_ID boşsa hiçbir şey çökmez: gelen/giden tüm mesajlar
// whatsapp_messages tablosuna "simulated" olarak yazılır; web simülatörü aynı günlüğü gösterir.
// Doluysa mesajlar Graph API ile gerçekten gönderilir ve sonucu ("sent" / "failed") günlüğe işlenir.
import { createHmac, timingSafeEqual } from "node:crypto";
import { config, isWhatsAppConfigured } from "./config";
import { formatTL } from "./core/journal";
import { db, insertWhatsAppMessage } from "./db";
import { HttpError, notFound } from "./http";
import { classifyIncoming } from "./incomingDocument";
import { analyzeAndStoreReceipts } from "./receiptPipeline";
import { getStatementTransaction, reconcileCompany, resolveActiveTransaction, setTransactionResolution } from "./reconcile";
import { getCompanyProfile, listCompanies } from "./repo";
import { importParsedStatement, importStatementFile } from "./statementUpload";
import {
  WHATSAPP_BUTTON_ACTIONS,
  type CompanyProfile,
  type ReconciliationStatus,
  type StatementTransaction,
  type StoredReceipt,
  type WhatsAppButton,
  type WhatsAppButtonAction,
  type WhatsAppDelivery,
  type WhatsAppMessage,
} from "./types";

export const BUTTON_LABELS: Record<WhatsAppButtonAction, string> = {
  upload_receipt: "Fatura Yükle",
  mark_kkeg: "Şahsi Harcama / KKEG",
  mark_lost: "Fiş Kayıp",
};

const HELP_TEXT =
  "Merhaba! 👋 Fiş veya faturanızın fotoğrafını, PDF'ini ya da e-Fatura dosyasını bu sohbete göndermeniz yeterli; banka veya kart ekstrenizi (PDF / Excel) de gönderebilirsiniz. Belgeler okunup mali müşavirinize otomatik iletilir.";

// ================================================================ Mesaj günlüğü

interface MessageRow {
  id: string;
  direction: WhatsAppMessage["direction"];
  text: string;
  buttons: string;
  image_url: string | null;
  receipt_id: string | null;
  transaction_id: string | null;
  delivery: WhatsAppDelivery;
  delivery_error: string | null;
  sender_label: string | null;
  created_at: string;
}

const rowToMessage = (r: MessageRow): WhatsAppMessage => ({
  id: r.id,
  direction: r.direction,
  text: r.text,
  buttons: JSON.parse(r.buttons) as WhatsAppButton[],
  createdAt: r.created_at,
  imageUrl: r.image_url,
  receiptId: r.receipt_id,
  transactionId: r.transaction_id,
  delivery: r.delivery,
  deliveryError: r.delivery_error,
  ...(r.sender_label ? { senderLabel: r.sender_label } : {}),
});

/** Sohbet sırasıyla (eskiden yeniye). */
export function listMessages(companyId: string): WhatsAppMessage[] {
  const rows = db.prepare("SELECT * FROM whatsapp_messages WHERE company_id = ? ORDER BY seq").all(companyId) as MessageRow[];
  return rows.map(rowToMessage);
}

const inboundAlreadyProcessed = (waMessageId: string): boolean =>
  !!db.prepare("SELECT 1 FROM whatsapp_messages WHERE wa_message_id = ? AND direction = 'inbound'").get(waMessageId);

// ================================================================ Gönderim (Graph API)

const digitsOnly = (phone: string | null | undefined) => (phone ?? "").replace(/\D/g, "");

/** KVKK: loglarda telefon numarası maskelenir. */
export const maskPhone = (phone: string) =>
  phone.length > 8 ? `${phone.slice(0, 4)}${"*".repeat(phone.length - 8)}${phone.slice(-4)}` : "****";

/** Yanıtlar mesajı gönderen numaraya (ör. şoför), müşavirin başlattığı mesajlar ana numaraya gider. */
const recipientFor = (company: CompanyProfile, to?: string) =>
  config.whatsapp.testRecipient || digitsOnly(to) || digitsOnly(company.whatsappPhone);

type GraphResult = { ok: true; waMessageId: string | null; viaTemplate?: boolean } | { ok: false; error: string; code?: number };

/** Meta: 24 saatlik müşteri hizmeti penceresi kapalı; yalnız onaylı şablon gönderilebilir. */
const WINDOW_CLOSED = 131047;

/**
 * Şablon değişkeni satır sonu, sekme ve 4'ten fazla art arda boşluk içeremez (Meta kuralı); mesaj tek satıra indirilir.
 * Butonlar şablonda yoktur: mükellef yanıt yazınca pencere açılır ve sonraki mesajlar butonlu gider.
 */
export function templateParam(text: string): string {
  const flat = text
    .split(/\n+/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join(" · ");
  return flat.length > 900 ? `${flat.slice(0, 899)}…` : flat;
}

async function graphSend(to: string, text: string, buttons: WhatsAppButton[], template?: string): Promise<GraphResult> {
  const { graphBaseUrl, graphVersion, phoneNumberId, accessToken, templateLanguage } = config.whatsapp;
  const payload = template
    ? {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to,
        type: "template",
        template: {
          name: template,
          language: { code: templateLanguage },
          components: [{ type: "body", parameters: [{ type: "text", text: templateParam(text) }] }],
        },
      }
    : buttons.length > 0
      ? {
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to,
          type: "interactive",
          interactive: {
            type: "button",
            body: { text: text.slice(0, 1024) },
            action: {
              // Cloud API sınırı: en fazla 3 buton, başlık en fazla 20 karakter.
              buttons: buttons.slice(0, 3).map((b) => ({ type: "reply", reply: { id: b.id, title: b.label.slice(0, 20) } })),
            },
          },
        }
      : { messaging_product: "whatsapp", recipient_type: "individual", to, type: "text", text: { body: text.slice(0, 4096) } };

  try {
    const res = await fetch(`${graphBaseUrl}/${graphVersion}/${encodeURIComponent(phoneNumberId)}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000),
    });
    const json = (await res.json().catch(() => ({}))) as {
      messages?: Array<{ id?: string }>;
      error?: { message?: string; code?: number };
    };
    if (!res.ok) return { ok: false, error: json.error?.message ?? `Graph API HTTP ${res.status}`, code: json.error?.code };
    return { ok: true, waMessageId: json.messages?.[0]?.id ?? null, viaTemplate: !!template };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export interface OutgoingMessage {
  text: string;
  buttons?: WhatsAppButton[];
  receiptId?: string | null;
  transactionId?: string | null;
}

/**
 * Mesajı mükellefin sohbet günlüğüne yazar; WhatsApp yapılandırılmışsa ve simülatör akışı değilse
 * Cloud API ile gönderir. Gönderim hatası asla fırlatılmaz, mesaja "failed" olarak işlenir.
 */
export async function sendToCompany(
  company: CompanyProfile,
  msg: OutgoingMessage,
  opts: { simulateOnly?: boolean; to?: string } = {},
): Promise<WhatsAppMessage> {
  const base = {
    companyId: company.id,
    direction: "outbound" as const,
    text: msg.text,
    buttons: msg.buttons,
    receiptId: msg.receiptId,
    transactionId: msg.transactionId,
  };
  if (opts.simulateOnly || !isWhatsAppConfigured()) return insertWhatsAppMessage({ ...base, delivery: "simulated" });

  // Kayıt, Cloud API yanıtından SONRA son teslim durumuyla tek adımda yazılır. Önce "simulated" yazıp
  // sonra güncellemek, gönderim sürerken (en çok 10 sn) gerçek mesajın simülatörde "simulated" görünmesine yol açıyordu.
  const to = recipientFor(company, opts.to);
  let result: GraphResult = to
    ? await graphSend(to, msg.text, msg.buttons ?? [])
    : { ok: false, error: "Mükellefin WhatsApp numarası kayıtlı değil." };
  if (!result.ok && result.code === WINDOW_CLOSED) {
    // Mükellef 24 saattir yazmadı: Meta yalnız onaylı şablonu kabul eder.
    result = config.whatsapp.templateName
      ? await graphSend(to, msg.text, [], config.whatsapp.templateName)
      : {
          ok: false,
          code: WINDOW_CLOSED,
          error: "Mükellef son 24 saatte yazmadığı için Meta yalnız onaylı şablon kabul ediyor. WHATSAPP_TEMPLATE_NAME tanımlayın (bkz. docs/whatsapp-kurulum.md).",
        };
  }
  if (!result.ok) console.warn(`[whatsapp] Mesaj gönderilemedi (${maskPhone(to)}): ${result.error}`);
  return insertWhatsAppMessage({
    ...base,
    delivery: result.ok ? "sent" : "failed",
    waMessageId: result.ok ? result.waMessageId : null,
    deliveryError: result.ok ? null : result.error,
  });
}

async function downloadMedia(mediaId: string): Promise<Buffer> {
  if (!isWhatsAppConfigured()) throw new Error("WhatsApp Cloud API yapılandırılmamış; medya indirilemez.");
  if (!/^[A-Za-z0-9_.-]{1,128}$/.test(mediaId)) throw new Error("Geçersiz medya kimliği.");
  const { graphBaseUrl, graphVersion, accessToken } = config.whatsapp;
  const auth = { Authorization: `Bearer ${accessToken}` };

  const metaRes = await fetch(`${graphBaseUrl}/${graphVersion}/${mediaId}`, { headers: auth, signal: AbortSignal.timeout(10_000) });
  if (!metaRes.ok) throw new Error(`Medya bilgisi alınamadı (HTTP ${metaRes.status}).`);
  const meta = (await metaRes.json()) as { url?: string; file_size?: number };
  // Token yalnızca Meta'nın verdiği https adresine (veya yapılandırılmış Graph sunucusuna) gönderilir.
  if (!meta.url || !(meta.url.startsWith("https://") || meta.url.startsWith(`${graphBaseUrl}/`))) {
    throw new Error("Medya adresi geçersiz.");
  }
  const limitMb = Math.round(config.maxUploadBytes / 1024 / 1024);
  if ((meta.file_size ?? 0) > config.maxUploadBytes) throw new Error(`Dosya çok büyük (en fazla ${limitMb} MB).`);

  const fileRes = await fetch(meta.url, { headers: auth, signal: AbortSignal.timeout(20_000) });
  if (!fileRes.ok) throw new Error(`Medya indirilemedi (HTTP ${fileRes.status}).`);
  const buffer = Buffer.from(await fileRes.arrayBuffer());
  if (buffer.length > config.maxUploadBytes) throw new Error(`Dosya çok büyük (en fazla ${limitMb} MB).`);
  return buffer;
}

// ================================================================ Fiş sonucu bildirimi

/**
 * POST /api/receipts/analyze sonrası:
 *  - whatsapp_simulator: fotoğraf + otomatik yanıt sadece günlüğe (simülatör)
 *  - whatsapp: fotoğraf günlüğe, otomatik yanıt gerçekten gönderilir
 *  - web_upload: yalnızca Hatalı belgede (12.000 TL sınırı, bulanık, mükerrer) otomatik uyarı gönderilir
 */
export async function notifyReceiptAnalyzed(receipt: StoredReceipt, company: CompanyProfile): Promise<void> {
  if (receipt.source === "web_upload") {
    if (receipt.status === "invalid" && receipt.whatsappAutoReply) {
      await sendToCompany(company, { text: receipt.whatsappAutoReply, receiptId: receipt.id });
    }
    return;
  }
  const simulated = receipt.source === "whatsapp_simulator";
  insertWhatsAppMessage({
    companyId: company.id,
    direction: "inbound",
    text: "📷 Fiş fotoğrafı",
    imageUrl: receipt.imageUrl,
    receiptId: receipt.id,
    delivery: simulated ? "simulated" : "received",
  });
  if (receipt.whatsappAutoReply) {
    await sendToCompany(company, { text: receipt.whatsappAutoReply, receiptId: receipt.id }, { simulateOnly: simulated });
  }
}

// ================================================================ Eksik belge talebi & hızlı yanıt butonları

const trDate = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
const describeTx = (tx: StatementTransaction) => `${trDate(tx.date)} tarihli ${tx.description} (${formatTL(tx.amount)})`;

/** Satırı güncel fişlerle yeniden eşleştirip son durumunu döner. */
function freshTransaction(companyId: string, txId: string): StatementTransaction {
  const tx = reconcileCompany(companyId).transactions.find((t) => t.id === txId);
  if (!tx) throw new HttpError(409, `Bu harcama geçerli ekstrede değil: ${txId}`);
  return tx;
}

/**
 * Satır arşivdeki eski bir ekstredeyse geçerli ekstredeki aynı harcamaya yönlendirilir (yeni ekstre yüklendikten
 * sonra eski WhatsApp mesajındaki butona basılması). Karşılığı yoksa 409.
 */
function activeTransactionOr409(txId: string) {
  const tx = resolveActiveTransaction(txId);
  if (tx) return tx;
  throw new HttpError(409, "Bu harcama arşivlenmiş eski bir ekstreye ait ve güncel ekstrede bulunmuyor; işlem yapılmadı.");
}

/** POST /api/reconciliation/:txId/request-via-whatsapp */
export async function requestMissingReceipt(txId: string): Promise<WhatsAppMessage> {
  if (!getStatementTransaction(txId)) throw notFound(`Ekstre satırı bulunamadı: ${txId}`);
  const found = activeTransactionOr409(txId);
  const company = getCompanyProfile(found.companyId)!;
  const tx = freshTransaction(company.id, found.id);
  if (tx.reconciliationStatus !== "missing_receipt") {
    throw new HttpError(409, `Bu satır için belge talebi gerekmiyor (durum: ${tx.reconciliationStatus}).`);
  }
  return sendToCompany(company, {
    text: `${describeTx(tx)} harcamanızın belgesi eksik. Lütfen seçiniz:`,
    buttons: WHATSAPP_BUTTON_ACTIONS.map((action) => ({ id: `${action}:${tx.id}`, label: BUTTON_LABELS[action] })),
    transactionId: tx.id,
  });
}

/** "mark_kkeg:tx_502" → { action, txId } */
export function parseButtonId(id: string): { action: WhatsAppButtonAction; txId: string } | null {
  const match = id.match(/^([a-z_]+):(tx_\d+)$/);
  if (!match || !WHATSAPP_BUTTON_ACTIONS.includes(match[1] as WhatsAppButtonAction)) return null;
  return { action: match[1] as WhatsAppButtonAction, txId: match[2] };
}

const ACTIONABLE = new Set<ReconciliationStatus>(["missing_receipt", "possible_match", "resolved_kkeg", "resolved_lost"]);

export interface ButtonActionResult {
  ok: true;
  transaction: StatementTransaction;
  messages: WhatsAppMessage[];
}

/**
 * Mükellefin hızlı yanıtı (gerçek WhatsApp veya web simülatörü):
 *  mark_kkeg → resolved_kkeg · mark_lost → resolved_lost · upload_receipt → kararı kaldırır, fotoğraf ister.
 */
export async function applyButtonAction(
  companyId: string,
  requestedTxId: string,
  action: WhatsAppButtonAction,
  opts: { simulated: boolean; waMessageId?: string; senderLabel?: string | null; replyTo?: string },
): Promise<ButtonActionResult> {
  const original = getStatementTransaction(requestedTxId);
  if (!original || original.companyId !== companyId) throw notFound(`Bu mükellefe ait ekstre satırı bulunamadı: ${requestedTxId}`);
  // Eski ekstredeki butona basıldıysa geçerli ekstredeki aynı harcamaya uygulanır.
  const txId = activeTransactionOr409(requestedTxId).id;
  const company = getCompanyProfile(companyId)!;
  const current = freshTransaction(companyId, txId);
  if (!ACTIONABLE.has(current.reconciliationStatus)) {
    throw new HttpError(409, `Bu harcama için işlem gerekmiyor (durum: ${current.reconciliationStatus}).`);
  }

  const inbound = insertWhatsAppMessage({
    companyId,
    direction: "inbound",
    text: BUTTON_LABELS[action],
    transactionId: txId,
    delivery: opts.simulated ? "simulated" : "received",
    waMessageId: opts.waMessageId,
    senderLabel: opts.senderLabel,
  });
  setTransactionResolution(txId, action === "mark_kkeg" ? "resolved_kkeg" : action === "mark_lost" ? "resolved_lost" : null);
  const transaction = freshTransaction(companyId, txId);

  const what = describeTx(transaction);
  const reply: Record<WhatsAppButtonAction, string> = {
    mark_kkeg: `✅ Teşekkürler. ${what} harcaması şahsi harcama olarak işaretlendi; gider ve KDV indirimi yapılmayacak (KKEG).`,
    mark_lost: `📝 Kaydedildi. ${what} harcamasının belgesi kayıp olarak işaretlendi. Belgesiz harcamalar gider ve KDV indirimi olarak kullanılamaz.`,
    upload_receipt: `📷 Lütfen ${what} harcamasına ait fiş veya faturanın fotoğrafını bu sohbete gönderiniz. Belge gelince ekstreyle otomatik eşleştirilecek.`,
  };
  const outbound = await sendToCompany(company, { text: reply[action], transactionId: txId }, { simulateOnly: opts.simulated, to: opts.replyTo });
  return { ok: true, transaction, messages: [inbound, outbound] };
}

// ================================================================ Meta webhook

const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** GET doğrulaması: hub.mode=subscribe ve hub.verify_token eşleşirse hub.challenge döner. */
export function verifyWebhookChallenge(query: Record<string, unknown>): string | null {
  const { verifyToken } = config.whatsapp;
  const token = query["hub.verify_token"];
  const challenge = query["hub.challenge"];
  if (!verifyToken || query["hub.mode"] !== "subscribe" || typeof token !== "string" || typeof challenge !== "string") {
    return null;
  }
  return safeEqual(token, verifyToken) ? challenge : null;
}

/**
 * WHATSAPP_APP_SECRET tanımlıysa X-Hub-Signature-256 (ham gövdenin HMAC-SHA256'sı) doğrulanır.
 * Gerçek WhatsApp bağlıyken secret boşsa istek reddedilir: aksi hâlde herkes sahte "fiş geldi"
 * bildirimi gönderip mükellef adına belge yükletebilir ve bizim numaradan yanıt attırabilirdi.
 * Yalnız WhatsApp yapılandırılmamışken (yerel geliştirme / simülasyon) imzasız istek kabul edilir.
 */
export function verifyWebhookSignature(rawBody: Buffer | undefined, signatureHeader: string | undefined): boolean {
  const secret = config.whatsapp.appSecret;
  if (!secret) return !isWhatsAppConfigured();
  if (!rawBody || !signatureHeader?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  return safeEqual(signatureHeader.slice("sha256=".length), expected);
}

interface IncomingMessage {
  waMessageId: string;
  from: string;
  type: "image" | "document" | "button" | "text" | string;
  mediaId?: string;
  caption?: string;
  fileName?: string;
  /** Gönderen numaranın mükellefteki etiketi ("Şoför"). */
  senderLabel?: string | null;
  buttonId?: string;
  buttonTitle?: string;
  text?: string;
}

function extractMessages(payload: any): IncomingMessage[] {
  const messages: IncomingMessage[] = [];
  for (const entry of Array.isArray(payload?.entry) ? payload.entry : []) {
    for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
      if (change?.field !== "messages") continue;
      for (const m of Array.isArray(change?.value?.messages) ? change.value.messages : []) {
        if (typeof m?.id !== "string" || typeof m?.from !== "string") continue;
        const msg: IncomingMessage = { waMessageId: m.id, from: digitsOnly(m.from), type: String(m.type ?? "unknown") };
        if (m.type === "image") {
          msg.mediaId = m.image?.id;
          msg.caption = m.image?.caption;
        } else if (m.type === "document") {
          // Fotoğrafı "belge" olarak gönderenler, PDF fiş/fatura, iPhone HEIC, e-Fatura XML/ZIP, ekstre PDF/Excel/CSV.
          // Tür, dosyanın içeriğine bakılarak belirlenir (MIME türüne ve uzantıya güvenilmez).
          msg.mediaId = m.document?.id;
          msg.caption = m.document?.caption;
          msg.fileName = typeof m.document?.filename === "string" ? m.document.filename.slice(0, 200) : undefined;
        } else if (m.type === "interactive" && m.interactive?.button_reply) {
          msg.type = "button";
          msg.buttonId = m.interactive.button_reply.id;
          msg.buttonTitle = m.interactive.button_reply.title;
        } else if (m.type === "button") {
          msg.buttonId = m.button?.payload;
          msg.buttonTitle = m.button?.text;
        } else if (m.type === "text") {
          msg.text = m.text?.body;
        }
        messages.push(msg);
      }
    }
  }
  return messages;
}

/**
 * Gönderen numara hangi mükellefe tanımlı? Aynı numara birden çok mükellefe tanımlıysa (ör. iki şirketi olan kişi)
 * en son yazışılan mükellef seçilir; mükellefe gelen yanıtta şirket adı geçer.
 */
function resolveCompanyForSender(from: string): { company: CompanyProfile; label: string | null; ambiguous: boolean } | undefined {
  const matches = listCompanies().flatMap((c) => {
    const hit = c.whatsappPhones.find((p) => digitsOnly(p.phone) === from);
    return hit ? [{ company: c as CompanyProfile, label: hit.label }] : [];
  });
  if (matches.length === 1) return { ...matches[0], ambiguous: false };
  if (matches.length > 1) {
    const ids = matches.map((m) => m.company.id);
    const last = db
      .prepare(`SELECT company_id FROM whatsapp_messages WHERE company_id IN (${ids.map(() => "?").join(",")}) ORDER BY seq DESC LIMIT 1`)
      .get(...ids) as { company_id: string } | undefined;
    return { ...(matches.find((m) => m.company.id === last?.company_id) ?? matches[0]), ambiguous: true };
  }
  const fallback = config.whatsapp.defaultCompanyId ? getCompanyProfile(config.whatsapp.defaultCompanyId) : undefined;
  return fallback && { company: fallback, label: null, ambiguous: false };
}

export interface IncomingDocumentResult {
  kind: "receipt" | "einvoice" | "statement" | "unsupported" | "failed";
  receipts: StoredReceipt[];
  statementId: string | null;
  /** Mükellefe giden yanıtlar. */
  replies: WhatsAppMessage[];
}

const STATUS_WORD: Record<string, string> = { pre_approved: "ön onaylı", needs_review: "incelemede", invalid: "hatalı" };

/**
 * WhatsApp'tan (gerçek veya simülatör) gelen dosya: içeriğine göre fiş / fatura (yapay zekâ), e-Fatura XML (yapay
 * zekâsız) ya da banka / kart ekstresi olarak işlenir ve mükellefe kısa bir yanıt gönderilir.
 */
export async function processIncomingDocument(
  company: CompanyProfile,
  doc: { bytes: Buffer; fileName: string; simulated: boolean; inboundMessageId: string; replyTo?: string },
): Promise<IncomingDocumentResult> {
  const replies: WhatsAppMessage[] = [];
  const reply = async (text: string, extra: Partial<OutgoingMessage> = {}) => {
    replies.push(await sendToCompany(company, { text, ...extra }, { simulateOnly: doc.simulated, to: doc.replyTo }));
  };
  const failed = async (err: unknown): Promise<IncomingDocumentResult> => {
    console.warn(`[whatsapp] Belge işlenemedi (${company.id}): ${err instanceof Error ? err.message : String(err)}`);
    const detail =
      err instanceof HttpError && (err.status === 400 || err.status === 415)
        ? ` ${err.message}`
        : " Lütfen birkaç dakika sonra tekrar gönderiniz.";
    await reply(`⚠️ Belgeniz şu an işlenemedi.${detail}`);
    return { kind: "failed", receipts: [], statementId: null, replies };
  };

  let classified;
  try {
    classified = await classifyIncoming(doc.bytes, doc.fileName, company.companyCardLast4);
  } catch (err) {
    return failed(err);
  }

  if (classified.kind === "unsupported") {
    await reply(
      "⚠️ Bu dosya türü okunamadı. Fişin fotoğrafını ya da PDF'ini, e-Fatura XML / ZIP dosyasını veya ekstrenin PDF / Excel / CSV halini gönderiniz.",
    );
    return { kind: "unsupported", receipts: [], statementId: null, replies };
  }

  if (classified.kind === "statement") {
    let imported;
    try {
      imported = classified.parsed
        ? importParsedStatement(company, classified.parsed, doc.fileName)
        : await importStatementFile(company, doc.bytes, doc.fileName);
    } catch (err) {
      return failed(err);
    }
    db.prepare("UPDATE whatsapp_messages SET text = ? WHERE id = ?").run(`📊 Ekstre: ${doc.fileName}`, doc.inboundMessageId);
    const s = imported.result.summary;
    const purchases = s.totalTransactions - (s.noReceiptNeeded ?? 0);
    const missing = s.missingReceipt + s.possibleMatch;
    await reply(
      `📊 Ekstreniz alındı: ${imported.parsed.rows.length} hareket okundu. ${purchases} harcamadan ${s.matched} tanesi gönderdiğiniz belgelerle eşleşti` +
        (missing > 0
          ? `, ${missing} harcamanın belgesi henüz yok. Mali müşaviriniz gerekirse bu harcamaları size soracak.`
          : ". Tüm harcamaların belgesi tamam, teşekkürler!"),
    );
    return { kind: "statement", receipts: [], statementId: imported.statement.id, replies };
  }

  let receipts: StoredReceipt[];
  try {
    receipts = await analyzeAndStoreReceipts({
      company,
      image: doc.bytes,
      fileName: doc.fileName,
      source: doc.simulated ? "whatsapp_simulator" : "whatsapp",
    });
  } catch (err) {
    return failed(err);
  }
  const einvoice = classified.kind === "einvoice";
  db.prepare("UPDATE whatsapp_messages SET image_url = ?, receipt_id = ?, text = CASE WHEN ? THEN ? ELSE text END WHERE id = ?").run(
    receipts[0].imageUrl,
    receipts[0].id,
    einvoice ? 1 : 0,
    `🧾 e-Fatura: ${doc.fileName}`,
    doc.inboundMessageId,
  );
  if (receipts.length > 3) {
    // Toplu paket: her belge için ayrı mesaj yerine tek özet.
    const counts = new Map<string, number>();
    for (const r of receipts) counts.set(r.status, (counts.get(r.status) ?? 0) + 1);
    const parts = [...counts].map(([status, n]) => `${n} ${STATUS_WORD[status] ?? status}`).join(", ");
    await reply(`📑 ${receipts.length} ${einvoice ? "e-Fatura" : "fiş"} alındı ve mali müşavirinize iletildi (${parts}).`);
  } else {
    if (receipts.length > 1) {
      await reply(`📑 Gönderdiğiniz belgede ${receipts.length} ${einvoice ? "fatura" : "fiş"} bulundu; her biri ayrı işlendi.`);
    }
    for (const receipt of receipts) {
      if (receipt.whatsappAutoReply) await reply(receipt.whatsappAutoReply, { receiptId: receipt.id });
    }
  }
  return { kind: einvoice ? "einvoice" : "receipt", receipts, statementId: null, replies };
}

async function handleIncomingMedia(company: CompanyProfile, msg: IncomingMessage): Promise<void> {
  // Gelen mesaj hemen kaydedilir: analiz sürerken Meta aynı mesajı tekrar gönderirse ikinci kez işlenmez.
  const inbound = insertWhatsAppMessage({
    companyId: company.id,
    direction: "inbound",
    text: msg.type === "document" ? `📎 ${msg.fileName ?? msg.caption ?? "Belge"}` : msg.caption ? `📷 ${msg.caption}` : "📷 Fiş fotoğrafı",
    delivery: "received",
    waMessageId: msg.waMessageId,
    senderLabel: msg.senderLabel,
  });
  let bytes: Buffer;
  try {
    bytes = await downloadMedia(msg.mediaId!);
  } catch (err) {
    console.warn(`[whatsapp] Medya indirilemedi (${company.id}): ${err instanceof Error ? err.message : String(err)}`);
    await sendToCompany(company, { text: "⚠️ Belgeniz alınamadı. Lütfen birkaç dakika sonra tekrar gönderiniz." }, { to: msg.from });
    return;
  }
  await processIncomingDocument(company, {
    bytes,
    fileName: msg.fileName || msg.caption || `whatsapp-${msg.mediaId}`,
    simulated: false,
    inboundMessageId: inbound.id,
    replyTo: msg.from,
  });
}

/** Web simülatöründen gönderilen dosya (POST /api/whatsapp/simulate-document): gerçek WhatsApp akışının aynısı. */
export async function simulateIncomingDocument(
  company: CompanyProfile,
  bytes: Buffer,
  fileName: string,
  senderLabel: string | null = null,
): Promise<IncomingDocumentResult> {
  const inbound = insertWhatsAppMessage({
    companyId: company.id,
    direction: "inbound",
    text: `📎 ${fileName}`,
    delivery: "simulated",
    senderLabel,
  });
  return processIncomingDocument(company, { bytes, fileName, simulated: true, inboundMessageId: inbound.id });
}

async function handleIncomingButton(company: CompanyProfile, msg: IncomingMessage): Promise<void> {
  const parsed = parseButtonId(msg.buttonId ?? "");
  try {
    if (!parsed) throw new HttpError(400, "Bu buton artık geçerli değil.");
    await applyButtonAction(company.id, parsed.txId, parsed.action, {
      simulated: false,
      waMessageId: msg.waMessageId,
      senderLabel: msg.senderLabel,
      replyTo: msg.from,
    });
  } catch (err) {
    if (!(err instanceof HttpError)) throw err;
    insertWhatsAppMessage({
      companyId: company.id,
      direction: "inbound",
      text: msg.buttonTitle || msg.buttonId || "[buton]",
      transactionId: parsed?.txId ?? null,
      delivery: "received",
      waMessageId: msg.waMessageId,
      senderLabel: msg.senderLabel,
    });
    await sendToCompany(company, { text: `ℹ️ ${err.message}`, transactionId: parsed?.txId ?? null }, { to: msg.from });
  }
}

async function handleIncoming(msg: IncomingMessage): Promise<void> {
  if (inboundAlreadyProcessed(msg.waMessageId)) return; // Meta webhook'u tekrar gönderebilir

  const sender = resolveCompanyForSender(msg.from);
  if (!sender) {
    console.warn(`[whatsapp] Kayıtlı olmayan numaradan mesaj: ${maskPhone(msg.from)}`);
    if (isWhatsAppConfigured()) {
      await graphSend(msg.from, "Bu numara kayıtlı bir mükellefe ait değil. Lütfen mali müşavirinizle iletişime geçiniz.", []);
    }
    return;
  }
  const { company } = sender;
  msg.senderLabel = sender.label;
  if (sender.ambiguous && (msg.type === "image" || msg.type === "document")) {
    await sendToCompany(company, {
      text: `ℹ️ Numaranız birden çok şirkete tanımlı; bu belge ${company.name} için kaydedildi. Başka bir şirketinize aitse mali müşavirinize bildiriniz.`,
    }, { to: msg.from });
  }

  if ((msg.type === "image" || msg.type === "document") && msg.mediaId) return handleIncomingMedia(company, msg);
  if (msg.type === "button") return handleIncomingButton(company, msg);

  insertWhatsAppMessage({
    companyId: company.id,
    direction: "inbound",
    text: msg.text?.slice(0, 4096) || `[Desteklenmeyen mesaj türü: ${msg.type}]`,
    delivery: "received",
    waMessageId: msg.waMessageId,
    senderLabel: msg.senderLabel,
  });
  await sendToCompany(company, { text: HELP_TEXT }, { to: msg.from });
}

/** POST /api/webhook/whatsapp gövdesini işler. Hiçbir mesajın hatası diğerlerini veya sunucuyu etkilemez. */
export async function handleWebhookPayload(payload: unknown): Promise<void> {
  for (const msg of extractMessages(payload)) {
    try {
      await handleIncoming(msg);
    } catch (err) {
      console.error(`[whatsapp] Mesaj işlenemedi (${maskPhone(msg.from)}):`, err instanceof Error ? err.message : err);
    }
  }
}
