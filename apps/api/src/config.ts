import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";

export const API_ROOT = path.resolve(__dirname, "..");
export const REPO_ROOT = path.resolve(API_ROOT, "..", "..");

// Önce apps/api/.env (varsa), sonra kök .env okunur. Zaten tanımlı değişkenler ezilmez.
for (const envFile of [path.join(API_ROOT, ".env"), path.join(REPO_ROOT, ".env")]) {
  if (fs.existsSync(envFile)) dotenv.config({ path: envFile, quiet: true });
}

function resolveDbPath(): string {
  const raw = process.env.SQLITE_PATH || process.env.DATABASE_URL || "";
  if (raw === ":memory:") return raw;
  const filePath = raw.startsWith("file:") ? raw.slice("file:".length) : raw;
  return filePath ? path.resolve(API_ROOT, filePath) : path.join(API_ROOT, "data", "komcular.db");
}

export type CoreMode = "auto" | "core" | "mock";

function resolveCoreMode(): CoreMode {
  const mode = (process.env.CORE_MODE || "auto").toLowerCase();
  return mode === "core" || mode === "mock" ? mode : "auto";
}

function positiveInt(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : fallback;
}

export const config = {
  port: Number(process.env.PORT) || 4000,
  dbPath: resolveDbPath(),
  uploadsDir: path.resolve(API_ROOT, process.env.UPLOADS_DIR || "uploads"),
  assetsDir: path.join(API_ROOT, "assets"),
  /** auto: services/core/index.ts varsa onu, yoksa mock adapter'ı kullanır. */
  coreMode: resolveCoreMode(),
  coreModulePath: process.env.CORE_MODULE_PATH
    ? path.resolve(API_ROOT, process.env.CORE_MODULE_PATH)
    : path.join(REPO_ROOT, "services", "core", "index.ts"),
  mockLatencyMs: Number(process.env.MOCK_LATENCY_MS ?? 700) || 0,
  museModel: process.env.MUSE_GLIMMER_MODEL || "muse-glimmer",
  /** Aynı anda en fazla kaç Muse Glimmer analizi çalışır (fazlası sırada bekler). */
  museMaxConcurrency: positiveInt(process.env.MUSE_MAX_CONCURRENCY, 2),
  /** Sırada bekleme üst sınırı; aşılırsa 503. */
  museQueueTimeoutMs: positiveInt(process.env.MUSE_QUEUE_TIMEOUT_MS, 60_000),
  whatsapp: {
    accessToken: process.env.WHATSAPP_ACCESS_TOKEN || "",
    phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || "",
    verifyToken: process.env.WHATSAPP_VERIFY_TOKEN || "",
    /** Meta App Secret: doluysa webhook isteklerinin X-Hub-Signature-256 imzası doğrulanır. */
    appSecret: process.env.WHATSAPP_APP_SECRET || "",
    graphBaseUrl: (process.env.WHATSAPP_GRAPH_BASE_URL || "https://graph.facebook.com").replace(/\/+$/, ""),
    graphVersion: process.env.WHATSAPP_GRAPH_VERSION || "v23.0",
    /** Doluysa tüm giden mesajlar bu numaraya gider (Meta test modunda yalnızca doğrulanmış numaralara mesaj atılabilir). */
    testRecipient: (process.env.WHATSAPP_TEST_RECIPIENT || "").replace(/\D/g, ""),
    /** Kayıtlı bir mükellefe ait olmayan numaradan gelen mesajlar bu mükellefe bağlanır (demo için). */
    defaultCompanyId: process.env.WHATSAPP_DEFAULT_COMPANY_ID || "",
    /**
     * Meta onaylı şablonun adı (ör. "belge_hatirlatma"). Mükellef son 24 saatte yazmadıysa Meta serbest metni reddeder
     * (hata 131047); bu durumda mesaj, gövdesinde tek değişken ({{1}}) olan bu şablonla yeniden gönderilir.
     */
    templateName: process.env.WHATSAPP_TEMPLATE_NAME || "",
    templateLanguage: process.env.WHATSAPP_TEMPLATE_LANGUAGE || "tr",
  },
  /** Localhost her zaman serbest; deploy edilen frontend originleri virgülle eklenir ("*" = herkes). */
  corsOrigins: (process.env.CORS_ORIGINS || "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean),
  // iPhone'un 48 MP fotoğrafları ve çok sayfalı PDF'ler için.
  maxUploadBytes: 20 * 1024 * 1024,
};

/** Gerçek WhatsApp Cloud API gönderimi açık mı? Değilse mesajlar yalnızca veritabanına yazılır (simülatör). */
export const isWhatsAppConfigured = (): boolean =>
  Boolean(config.whatsapp.accessToken && config.whatsapp.phoneNumberId);
