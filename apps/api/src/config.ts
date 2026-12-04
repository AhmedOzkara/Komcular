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
  whatsappConfigured: Boolean(process.env.WHATSAPP_ACCESS_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID),
  /** Localhost her zaman serbest; deploy edilen frontend originleri virgülle eklenir ("*" = herkes). */
  corsOrigins: (process.env.CORS_ORIGINS || "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean),
  maxUploadBytes: 10 * 1024 * 1024,
};
