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
import { analyzeAndStoreReceipts } from "./receiptPipeline";
import { getStatementTransaction, reconcileCompany, resolveActiveTransaction, setTransactionResolution } from "./reconcile";
import { getCompanyProfile, listCompanies } from "./repo";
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
  "Merhaba! 👋 Fiş veya faturanızın fotoğrafını bu sohbete göndermeniz yeterli; satır satır okunup mali müşavirinize otomatik iletilir.";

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

const recipientFor = (company: CompanyProfile) => config.whatsapp.testRecipient || digitsOnly(company.whatsappPhone);

type GraphResult = { ok: true; waMessageId: string | null } | { ok: false; error: string };

async function graphSend(to: string, text: string, buttons: WhatsAppButton[]): Promise<GraphResult> {
  const { graphBaseUrl, graphVersion, phoneNumberId, accessToken } = config.whatsapp;
  const payload =
    buttons.length > 0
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
      error?: { message?: string };
    };
    if (!res.ok) return { ok: false, error: json.error?.message ?? `Graph API HTTP ${res.status}` };
    return { ok: true, waMessageId: json.messages?.[0]?.id ?? null };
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
  opts: { simulateOnly?: boolean } = {},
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
  const to = recipientFor(company);
  const result: GraphResult = to
    ? await graphSend(to, msg.text, msg.buttons ?? [])
    : { ok: false, error: "Mükellefin WhatsApp numarası kayıtlı değil." };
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
  opts: { simulated: boolean; waMessageId?: string },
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
  });
  setTransactionResolution(txId, action === "mark_kkeg" ? "resolved_kkeg" : action === "mark_lost" ? "resolved_lost" : null);
  const transaction = freshTransaction(companyId, txId);

  const what = describeTx(transaction);
  const reply: Record<WhatsAppButtonAction, string> = {
    mark_kkeg: `✅ Teşekkürler. ${what} harcaması şahsi harcama olarak işaretlendi; gider ve KDV indirimi yapılmayacak (KKEG).`,
    mark_lost: `📝 Kaydedildi. ${what} harcamasının belgesi kayıp olarak işaretlendi. Belgesiz harcamalar gider ve KDV indirimi olarak kullanılamaz.`,
    upload_receipt: `📷 Lütfen ${what} harcamasına ait fiş veya faturanın fotoğrafını bu sohbete gönderiniz. Belge gelince ekstreyle otomatik eşleştirilecek.`,
  };
  const outbound = await sendToCompany(company, { text: reply[action], transactionId: txId }, { simulateOnly: opts.simulated });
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

/** WHATSAPP_APP_SECRET tanımlıysa X-Hub-Signature-256 (ham gövdenin HMAC-SHA256'sı) doğrulanır. */
export function verifyWebhookSignature(rawBody: Buffer | undefined, signatureHeader: string | undefined): boolean {
  const secret = config.whatsapp.appSecret;
  if (!secret) return true;
  if (!rawBody || !signatureHeader?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  return safeEqual(signatureHeader.slice("sha256=".length), expected);
}

interface IncomingMessage {
  waMessageId: string;
  from: string;
  type: "image" | "button" | "text" | string;
  mediaId?: string;
  caption?: string;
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
        } else if (m.type === "document" && /^(image\/|application\/pdf$)/.test(String(m.document?.mime_type ?? ""))) {
          msg.type = "image"; // fotoğrafı "belge" olarak gönderenler, e-Arşiv PDF'i ve iPhone HEIC
          msg.mediaId = m.document?.id;
          msg.caption = m.document?.caption ?? m.document?.filename;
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

function resolveCompanyForSender(from: string): CompanyProfile | undefined {
  const match = listCompanies().find((c) => digitsOnly(c.whatsappPhone) === from);
  if (match) return match;
  return config.whatsapp.defaultCompanyId ? getCompanyProfile(config.whatsapp.defaultCompanyId) : undefined;
}

async function handleIncomingImage(company: CompanyProfile, msg: IncomingMessage): Promise<void> {
  // Gelen mesaj hemen kaydedilir: analiz sürerken Meta aynı mesajı tekrar gönderirse ikinci kez işlenmez.
  const inbound = insertWhatsAppMessage({
    companyId: company.id,
    direction: "inbound",
    text: msg.caption ? `📷 ${msg.caption}` : "📷 Fiş fotoğrafı",
    delivery: "received",
    waMessageId: msg.waMessageId,
  });
  let receipts: StoredReceipt[];
  try {
    const image = await downloadMedia(msg.mediaId!);
    receipts = await analyzeAndStoreReceipts({
      company,
      image,
      fileName: msg.caption || `whatsapp-${msg.mediaId}`,
      source: "whatsapp",
    });
  } catch (err) {
    console.warn(`[whatsapp] Fiş işlenemedi (${company.id}): ${err instanceof Error ? err.message : String(err)}`);
    const hint =
      err instanceof HttpError && err.status === 415
        ? "Lütfen fişin fotoğrafını ya da e-Arşiv PDF'ini gönderiniz."
        : "Lütfen birkaç dakika sonra tekrar gönderiniz.";
    await sendToCompany(company, { text: `⚠️ Fişiniz şu an işlenemedi. ${hint}` });
    return;
  }
  db.prepare("UPDATE whatsapp_messages SET image_url = ?, receipt_id = ? WHERE id = ?").run(
    receipts[0].imageUrl,
    receipts[0].id,
    inbound.id,
  );
  if (receipts.length > 1) {
    await sendToCompany(company, { text: `📑 Gönderdiğiniz belgede ${receipts.length} fiş bulundu; her biri ayrı işlendi.` });
  }
  for (const receipt of receipts) {
    if (receipt.whatsappAutoReply) await sendToCompany(company, { text: receipt.whatsappAutoReply, receiptId: receipt.id });
  }
}

async function handleIncomingButton(company: CompanyProfile, msg: IncomingMessage): Promise<void> {
  const parsed = parseButtonId(msg.buttonId ?? "");
  try {
    if (!parsed) throw new HttpError(400, "Bu buton artık geçerli değil.");
    await applyButtonAction(company.id, parsed.txId, parsed.action, { simulated: false, waMessageId: msg.waMessageId });
  } catch (err) {
    if (!(err instanceof HttpError)) throw err;
    insertWhatsAppMessage({
      companyId: company.id,
      direction: "inbound",
      text: msg.buttonTitle || msg.buttonId || "[buton]",
      transactionId: parsed?.txId ?? null,
      delivery: "received",
      waMessageId: msg.waMessageId,
    });
    await sendToCompany(company, { text: `ℹ️ ${err.message}`, transactionId: parsed?.txId ?? null });
  }
}

async function handleIncoming(msg: IncomingMessage): Promise<void> {
  if (inboundAlreadyProcessed(msg.waMessageId)) return; // Meta webhook'u tekrar gönderebilir

  const company = resolveCompanyForSender(msg.from);
  if (!company) {
    console.warn(`[whatsapp] Kayıtlı olmayan numaradan mesaj: ${maskPhone(msg.from)}`);
    if (isWhatsAppConfigured()) {
      await graphSend(msg.from, "Bu numara kayıtlı bir mükellefe ait değil. Lütfen mali müşavirinizle iletişime geçiniz.", []);
    }
    return;
  }

  if (msg.type === "image" && msg.mediaId) return handleIncomingImage(company, msg);
  if (msg.type === "button") return handleIncomingButton(company, msg);

  insertWhatsAppMessage({
    companyId: company.id,
    direction: "inbound",
    text: msg.text?.slice(0, 4096) || `[Desteklenmeyen mesaj türü: ${msg.type}]`,
    delivery: "received",
    waMessageId: msg.waMessageId,
  });
  await sendToCompany(company, { text: HELP_TEXT });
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
