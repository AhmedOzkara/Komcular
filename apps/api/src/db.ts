// SQLite bağlantısı, şema, seed ve demo sıfırlama.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { config } from "./config";
import { evaluateDraft } from "./core/mockTaxEngine";
import { SEED_ASSIGNMENTS, SEED_COMPANIES, SEED_CREATED_AT, SEED_IMAGE_URL, SEED_OFFICE_NAME, SEED_RECEIPTS, SEED_USERS } from "./seedData";
import type {
  CompanyProfile,
  CoreCompany,
  ReceiptAnalysisResult,
  ReceiptFingerprint,
  ReceiptStatus,
  WhatsAppButton,
  WhatsAppContact,
  WhatsAppDelivery,
  WhatsAppDirection,
  WhatsAppMessage,
} from "./types";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS companies (
  id                 TEXT PRIMARY KEY,
  name               TEXT NOT NULL,
  vkn                TEXT NOT NULL UNIQUE,
  nace_code          TEXT NOT NULL,
  nace_description   TEXT NOT NULL,
  ledger_type        TEXT NOT NULL CHECK (ledger_type IN ('bilanco', 'isletme')),
  whatsapp_phone     TEXT,
  company_card_last4 TEXT NOT NULL DEFAULT '[]',  -- JSON string[]
  vehicles           TEXT NOT NULL DEFAULT '[]',  -- JSON Vehicle[]
  whatsapp_contacts  TEXT NOT NULL DEFAULT '[]',  -- JSON WhatsAppContact[] (ilki = whatsapp_phone)
  created_at         TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS receipts (
  seq             INTEGER PRIMARY KEY,           -- rcp_<seq>
  id              TEXT NOT NULL UNIQUE,
  company_id      TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  status          TEXT NOT NULL CHECK (status IN ('pre_approved', 'needs_review', 'invalid', 'approved', 'rejected')),
  image_hash      TEXT NOT NULL,
  merchant_vkn    TEXT,
  receipt_date    TEXT,
  receipt_no      TEXT,
  grand_total     REAL NOT NULL DEFAULT 0,
  data            TEXT NOT NULL,                 -- güncel ReceiptAnalysisResult (JSON)
  original_data   TEXT NOT NULL,                 -- AI/motorun ilk çıktısı (KKEG kararı geri alınabilsin)
  accountant_note TEXT,
  decided_at      TEXT,
  pre_decision    TEXT,                          -- ilk karardan önceki { status, data } (geri alma için)
  created_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_receipts_company_status ON receipts(company_id, status);
CREATE INDEX IF NOT EXISTS idx_receipts_company_hash ON receipts(company_id, image_hash);

-- Yüklenen ekstreler. Geçerli ekstre: archived_at IS NULL. Yenisi gelince eskisi expires_at (48 saat) zamanına
-- kadar arşivde kalır ve geri alınabilir; süresi dolan arşiv satırlarıyla birlikte silinir (src/reconcile.ts).
CREATE TABLE IF NOT EXISTS statements (
  id          TEXT PRIMARY KEY,                  -- stm_<n>
  company_id  TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  file_name   TEXT,
  source      TEXT NOT NULL,                     -- StatementSourceInfo (JSON)
  row_count   INTEGER NOT NULL,
  uploaded_at TEXT NOT NULL,
  archived_at TEXT,
  expires_at  TEXT
);
CREATE INDEX IF NOT EXISTS idx_statements_company ON statements(company_id, archived_at);

-- Ekstre mutabakatı (src/reconcile.ts) için; dashboard "missingStatements" sayacı geçerli ekstreden okunur.
CREATE TABLE IF NOT EXISTS statement_transactions (
  id                    TEXT PRIMARY KEY,
  company_id            TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  date                  TEXT NOT NULL,
  description           TEXT NOT NULL,
  amount                REAL NOT NULL,
  card_last4            TEXT,
  installment_info      TEXT,
  installment_total     REAL,                    -- taksitli işlemin toplam tutarı (ekstrede yazıyorsa)
  payment_type          TEXT,
  kind                  TEXT NOT NULL DEFAULT 'purchase', -- purchase | bank_fee | cash_advance | refund
  statement_id          TEXT,                    -- statements.id (eski kayıtlarda açılışta doldurulur)
  reconciliation_status TEXT NOT NULL,
  match_score           INTEGER NOT NULL DEFAULT 0,
  matched_receipt_id    TEXT,
  match_reason          TEXT,
  resolution            TEXT CHECK (resolution IN ('resolved_kkeg', 'resolved_lost')), -- WhatsApp buton kararı
  created_at            TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tx_company_status ON statement_transactions(company_id, reconciliation_status);

-- WhatsApp simülatörü + gerçek Cloud API mesaj günlüğü (src/whatsapp.ts)
CREATE TABLE IF NOT EXISTS whatsapp_messages (
  seq            INTEGER PRIMARY KEY,            -- msg_<seq>
  id             TEXT NOT NULL UNIQUE,
  company_id     TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  direction      TEXT NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  text           TEXT NOT NULL,
  buttons        TEXT NOT NULL DEFAULT '[]',     -- JSON [{ id, label }]
  image_url      TEXT,
  receipt_id     TEXT,
  transaction_id TEXT,
  delivery       TEXT NOT NULL CHECK (delivery IN ('simulated', 'sent', 'failed', 'received')),
  wa_message_id  TEXT,                           -- Meta mesaj kimliği (webhook tekrarlarını elemek için)
  delivery_error TEXT,
  sender_label   TEXT,                           -- gelen mesajı gönderen numaranın etiketi ("Şoför")
  created_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_wa_company ON whatsapp_messages(company_id, seq);
CREATE INDEX IF NOT EXISTS idx_wa_message_id ON whatsapp_messages(wa_message_id);

-- Müşavirin tek tıkla gönderdiği hatırlatmalar (src/reminders.ts): aynı öneri birkaç gün tekrar çıkmasın.
CREATE TABLE IF NOT EXISTS reminders (
  id              INTEGER PRIMARY KEY,
  company_id      TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  kind            TEXT NOT NULL,
  transaction_ids TEXT NOT NULL DEFAULT '[]',    -- JSON string[] (eksik belge hatırlatmasında sorulan satırlar)
  message_id      TEXT,
  sent_at         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reminders_company ON reminders(company_id, kind, sent_at);

-- Yapay zekânın yazdığı mükellef özeti (src/companySummary.ts). Rakamlar değişmedikçe yeniden çağrılmaz.
CREATE TABLE IF NOT EXISTS company_summaries (
  company_id  TEXT PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  facts_hash  TEXT NOT NULL,
  summary     TEXT NOT NULL,
  next_steps  TEXT NOT NULL DEFAULT '[]',        -- JSON string[]
  source      TEXT NOT NULL CHECK (source IN ('muse', 'template')),
  note        TEXT,
  created_at  TEXT NOT NULL
);

-- Büro (yol haritası 3.1): her kurulum tek büroya hizmet eder (yerel sunucu / KVKK). Paket ve deneme süresi burada.
CREATE TABLE IF NOT EXISTS office (
  id            INTEGER PRIMARY KEY CHECK (id = 1),
  name          TEXT NOT NULL,
  plan          TEXT NOT NULL,
  trial_ends_at TEXT,
  created_at    TEXT NOT NULL
);

-- Büro kullanıcıları. owner: büro sahibi (SMMM) · smmm: mali müşavir · staff: eleman (kesin onay veremez).
-- password_hash NULL ise örnek (demo) profildir: yalnız AUTH_MODE=optional iken şifresiz seçilebilir.
CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,                  -- usr_<n>
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  role          TEXT NOT NULL CHECK (role IN ('owner', 'smmm', 'staff')),
  password_hash TEXT,
  created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash  TEXT PRIMARY KEY,                    -- sha256(token); token yalnız istemcide
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  TEXT NOT NULL
);

-- Hangi kullanıcı hangi mükellefe bakıyor (sorumluluk paneli; erişimi kısıtlamaz).
CREATE TABLE IF NOT EXISTS company_assignments (
  company_id  TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (company_id, user_id)
);
`;

/** Eski dev.db dosyalarına sonradan eklenen sütunları ekler (CREATE TABLE IF NOT EXISTS bunu yapmaz). */
function ensureColumn(conn: Database.Database, table: string, column: string, ddl: string): void {
  const columns = conn.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!columns.some((c) => c.name === column)) conn.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
}

function openDatabase(): Database.Database {
  if (config.dbPath !== ":memory:") fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });
  const conn = new Database(config.dbPath);
  conn.pragma("journal_mode = WAL");
  conn.pragma("foreign_keys = ON");
  conn.exec(SCHEMA);
  ensureColumn(conn, "receipts", "pre_decision", "TEXT");
  ensureColumn(conn, "statement_transactions", "resolution", "TEXT CHECK (resolution IN ('resolved_kkeg', 'resolved_lost'))");
  ensureColumn(conn, "statement_transactions", "installment_total", "REAL");
  ensureColumn(conn, "statement_transactions", "kind", "TEXT NOT NULL DEFAULT 'purchase'");
  ensureColumn(conn, "statement_transactions", "statement_id", "TEXT");
  ensureColumn(conn, "companies", "whatsapp_contacts", "TEXT NOT NULL DEFAULT '[]'");
  ensureColumn(conn, "whatsapp_messages", "sender_label", "TEXT");
  ensureColumn(conn, "receipts", "decided_by", "TEXT");
  conn.exec("CREATE INDEX IF NOT EXISTS idx_tx_statement ON statement_transactions(statement_id)");
  adoptLegacyStatementRows(conn);
  return conn;
}

/** Ekstre tablosundan önceki kayıtlar: her şirketin satırları tek bir geçerli ekstreye bağlanır. */
function adoptLegacyStatementRows(conn: Database.Database): void {
  const groups = conn
    .prepare(
      `SELECT company_id AS companyId, COUNT(*) AS n, MIN(created_at) AS uploadedAt
       FROM statement_transactions WHERE statement_id IS NULL GROUP BY company_id`,
    )
    .all() as Array<{ companyId: string; n: number; uploadedAt: string }>;
  if (groups.length === 0) return;
  conn.transaction(() => {
    for (const g of groups) {
      const { maxId } = conn
        .prepare("SELECT COALESCE(MAX(CAST(SUBSTR(id, 5) AS INTEGER)), 0) AS maxId FROM statements")
        .get() as { maxId: number };
      const id = `stm_${maxId + 1}`;
      const source = { format: "csv", bank: null, cards: [], periodEnd: null, totalCheck: "unavailable", totalMessage: null };
      conn
        .prepare(
          "INSERT INTO statements (id, company_id, file_name, source, row_count, uploaded_at) VALUES (?, ?, NULL, ?, ?, ?)",
        )
        .run(id, g.companyId, JSON.stringify(source), g.n, g.uploadedAt);
      conn.prepare("UPDATE statement_transactions SET statement_id = ? WHERE company_id = ? AND statement_id IS NULL").run(id, g.companyId);
    }
  })();
}

export const db = openDatabase();

export function closeDatabase(): void {
  if (db.open) db.close();
}

/** Saniye hassasiyetinde ISO zaman damgası: 2026-12-04T20:15:00Z */
export const nowIso = (): string => new Date().toISOString().replace(/\.\d{3}Z$/, "Z");

export function toCoreCompany(c: CompanyProfile): CoreCompany {
  return {
    id: c.id,
    name: c.name,
    vkn: c.vkn,
    naceCode: c.naceCode,
    naceDescription: c.naceDescription,
    ledgerType: c.ledgerType,
    companyCardLast4: c.companyCardLast4,
    vehicles: c.vehicles,
  };
}

export function fingerprintOf(r: ReceiptAnalysisResult): ReceiptFingerprint {
  return {
    receiptId: r.id,
    imageHash: r.imageHash,
    merchantVkn: r.merchantVkn ?? "",
    receiptDate: r.receiptDate ?? "",
    receiptNo: r.receiptNo ?? "",
    grandTotal: r.grandTotal,
  };
}

export function insertCompany(c: CompanyProfile, createdAt: string = nowIso()): void {
  db.prepare(
    `INSERT INTO companies (id, name, vkn, nace_code, nace_description, ledger_type, whatsapp_phone,
                            company_card_last4, vehicles, whatsapp_contacts, created_at)
     VALUES (@id, @name, @vkn, @naceCode, @naceDescription, @ledgerType, @whatsappPhone,
             @companyCardLast4, @vehicles, @whatsappContacts, @createdAt)`,
  ).run({
    ...c,
    whatsappPhone: contactsOf(c)[0]?.phone ?? null,
    companyCardLast4: JSON.stringify(c.companyCardLast4),
    vehicles: JSON.stringify(c.vehicles),
    whatsappContacts: JSON.stringify(contactsOf(c)),
    createdAt,
  });
}

/** Mükellefin WhatsApp numaraları; eski kayıtlarda yalnız ana numara vardır. İlk numara her zaman ana numaradır. */
export function contactsOf(c: Pick<CompanyProfile, "whatsappPhone"> & { whatsappPhones?: WhatsAppContact[] }): WhatsAppContact[] {
  const list = c.whatsappPhones?.length ? c.whatsappPhones : c.whatsappPhone ? [{ phone: c.whatsappPhone, label: null }] : [];
  const seen = new Set<string>();
  return list.filter((x) => !seen.has(x.phone) && seen.add(x.phone));
}

export interface ReceiptDecisionState {
  status: ReceiptStatus;
  accountantNote: string | null;
  decidedAt: string | null;
}

/** `receipt.id` mutlaka `rcp_<seq>` olmalı. `data` ve `original_data` aynı analizle başlar. */
export function insertReceipt(seq: number, receipt: ReceiptAnalysisResult, state: ReceiptDecisionState): void {
  const json = JSON.stringify(receipt);
  db.prepare(
    `INSERT INTO receipts (seq, id, company_id, status, image_hash, merchant_vkn, receipt_date, receipt_no,
                           grand_total, data, original_data, accountant_note, decided_at, created_at)
     VALUES (@seq, @id, @companyId, @status, @imageHash, @merchantVkn, @receiptDate, @receiptNo,
             @grandTotal, @data, @data, @accountantNote, @decidedAt, @createdAt)`,
  ).run({
    seq,
    id: receipt.id,
    companyId: receipt.companyId,
    status: state.status,
    imageHash: receipt.imageHash,
    merchantVkn: receipt.merchantVkn,
    receiptDate: receipt.receiptDate,
    receiptNo: receipt.receiptNo,
    grandTotal: receipt.grandTotal,
    data: json,
    accountantNote: state.accountantNote,
    decidedAt: state.decidedAt,
    createdAt: receipt.createdAt,
  });
}

export interface NewWhatsAppMessage {
  companyId: string;
  direction: WhatsAppDirection;
  text: string;
  buttons?: WhatsAppButton[];
  imageUrl?: string | null;
  receiptId?: string | null;
  transactionId?: string | null;
  delivery: WhatsAppDelivery;
  waMessageId?: string | null;
  deliveryError?: string | null;
  createdAt?: string;
  senderLabel?: string | null;
}

export function insertWhatsAppMessage(m: NewWhatsAppMessage): WhatsAppMessage {
  const { next } = db.prepare("SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM whatsapp_messages").get() as {
    next: number;
  };
  const message: WhatsAppMessage = {
    id: `msg_${next}`,
    direction: m.direction,
    text: m.text,
    buttons: m.buttons ?? [],
    createdAt: m.createdAt ?? nowIso(),
    imageUrl: m.imageUrl ?? null,
    receiptId: m.receiptId ?? null,
    transactionId: m.transactionId ?? null,
    delivery: m.delivery,
    deliveryError: m.deliveryError ?? null,
    ...(m.senderLabel ? { senderLabel: m.senderLabel } : {}),
  };
  db.prepare(
    `INSERT INTO whatsapp_messages (seq, id, company_id, direction, text, buttons, image_url, receipt_id,
                                    transaction_id, delivery, wa_message_id, delivery_error, sender_label, created_at)
     VALUES (@seq, @id, @companyId, @direction, @text, @buttons, @imageUrl, @receiptId,
             @transactionId, @delivery, @waMessageId, @deliveryError, @senderLabel, @createdAt)`,
  ).run({
    ...message,
    senderLabel: m.senderLabel ?? null,
    seq: next,
    companyId: m.companyId,
    buttons: JSON.stringify(message.buttons),
    waMessageId: m.waMessageId ?? null,
  });
  return message;
}

const seedHash = (key: string) => crypto.createHash("sha256").update(`seed:${key}`).digest("hex");

const plusSeconds = (iso: string, seconds: number) =>
  new Date(Date.parse(iso) + seconds * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");

function seedOffice(): void {
  const trialEnds = new Date(Date.now() + 14 * 86_400_000).toISOString().replace(/\.\d{3}Z$/, "Z");
  db.prepare("INSERT INTO office (id, name, plan, trial_ends_at, created_at) VALUES (1, ?, 'trial', ?, ?)").run(SEED_OFFICE_NAME, trialEnds, SEED_CREATED_AT);
  const insertUser = db.prepare("INSERT INTO users (id, name, email, role, password_hash, created_at) VALUES (?, ?, ?, ?, NULL, ?)");
  for (const u of SEED_USERS) insertUser.run(u.id, u.name, u.email, u.role, SEED_CREATED_AT);
  const assign = db.prepare("INSERT INTO company_assignments (company_id, user_id) VALUES (?, ?)");
  for (const [companyId, userIds] of Object.entries(SEED_ASSIGNMENTS)) for (const userId of userIds) assign.run(companyId, userId);
}

function seedDemoData(): void {
  const companies = new Map(SEED_COMPANIES.map((c) => [c.id, c]));
  for (const c of SEED_COMPANIES) insertCompany(c, SEED_CREATED_AT);
  seedOffice();

  const fingerprints = new Map<string, ReceiptFingerprint[]>();
  const whatsappReceipts: ReceiptAnalysisResult[] = [];
  for (const s of SEED_RECEIPTS) {
    const company = companies.get(s.companyId);
    if (!company) throw new Error(`Seed fişi bilinmeyen şirkete bağlı: ${s.id}`);
    const companyFingerprints = fingerprints.get(company.id) ?? [];
    const analysis = evaluateDraft(s.draft, toCoreCompany(company), seedHash(s.sameImageAs ?? s.id), companyFingerprints);
    const receipt: ReceiptAnalysisResult = {
      ...analysis,
      id: s.id,
      source: s.source,
      imageUrl: SEED_IMAGE_URL,
      createdAt: s.createdAt,
      ...(s.extractionMethod && { extractionMethod: s.extractionMethod }),
      ...(s.extractionMethod === "qr" && { aiUsage: null }), // karekoddan okunan fişte yapay zekâ kullanılmaz
    };
    insertReceipt(Number(s.id.slice("rcp_".length)), receipt, {
      status: s.decision?.status ?? analysis.status,
      accountantNote: s.decision?.note ?? null,
      decidedAt: s.decision?.decidedAt ?? null,
    });
    companyFingerprints.push(fingerprintOf(receipt));
    fingerprints.set(company.id, companyFingerprints);
    if (receipt.source === "whatsapp") whatsappReceipts.push(receipt);
  }

  // WhatsApp'tan gelmiş seed fişleri için sohbet geçmişi: fotoğraf + otomatik yanıt (zaman sırasıyla).
  whatsappReceipts.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (const r of whatsappReceipts) {
    insertWhatsAppMessage({
      companyId: r.companyId,
      direction: "inbound",
      text: "📷 Fiş fotoğrafı",
      imageUrl: r.imageUrl,
      receiptId: r.id,
      delivery: "simulated",
      createdAt: r.createdAt,
    });
    insertWhatsAppMessage({
      companyId: r.companyId,
      direction: "outbound",
      text: r.whatsappAutoReply,
      receiptId: r.id,
      delivery: "simulated",
      createdAt: plusSeconds(r.createdAt, 5),
    });
  }
}

/** Yüklenen fiş görselleri ve önizlemeleri: rcp_1024_<rastgele>.jpg (eski kayıtlarda rcp_1024.jpg). */
const UPLOADED_FILE = /^rcp_\d+(_[0-9a-f]+)?\.(jpg|jpeg|png|webp|heic|pdf|svg)$/;

function clearUploads(): void {
  if (!fs.existsSync(config.uploadsDir)) return;
  for (const name of fs.readdirSync(config.uploadsDir)) {
    if (UPLOADED_FILE.test(name)) fs.rmSync(path.join(config.uploadsDir, name), { force: true });
  }
}

/** POST /api/demo/reset: tüm verileri siler, 3 hazır şirketi ve örnek fişleri yeniden yükler. */
export function resetDemoData(): void {
  db.transaction(() => {
    db.exec(
      "DELETE FROM sessions; DELETE FROM company_assignments; DELETE FROM users; DELETE FROM office; DELETE FROM reminders; DELETE FROM company_summaries; DELETE FROM whatsapp_messages; DELETE FROM statement_transactions; DELETE FROM statements; DELETE FROM receipts; DELETE FROM companies;",
    );
    seedDemoData();
  })();
  clearUploads();
}

/** Sunucu açılışında: veritabanı boşsa seed yükler. */
export function ensureSeeded(): boolean {
  const { n } = db.prepare("SELECT COUNT(*) AS n FROM companies").get() as { n: number };
  if (n > 0) {
    // Büro tabloları sonradan eklendi: eski dev.db'de büro yoksa örnek büro ve profiller eklenir.
    if (!db.prepare("SELECT 1 FROM office").get()) db.transaction(seedOffice)();
    return false;
  }
  db.transaction(seedDemoData)();
  return true;
}
