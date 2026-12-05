import { config, isWhatsAppConfigured } from "./config";
import { createApp } from "./app";
import { initCoreAdapter } from "./core/adapter";
import { ensureSeeded } from "./db";

// Demo sırasında tek bir hata sunucuyu düşürmesin.
process.on("unhandledRejection", (reason) => {
  console.error("[api] Yakalanmamış promise hatası:", reason instanceof Error ? reason.message : reason);
});
process.on("uncaughtException", (err) => {
  console.error("[api] Yakalanmamış hata:", err.message);
});

/** Gerçek core yüklendi ama Muse ayarları eksik/örnek değerdeyse her fiş 502 döner; bunu açılışta söyle. */
function museConfigProblem(): string | null {
  if (!process.env.MUSE_GLIMMER_API_KEY?.trim()) return "MUSE_GLIMMER_API_KEY boş";
  const url = process.env.MUSE_GLIMMER_API_URL?.trim() ?? "";
  if (/\bexample\.(com|org|net)\b/i.test(url)) return `MUSE_GLIMMER_API_URL örnek değerde (${url})`;
  return null;
}

async function main() {
  const seeded = ensureSeeded();
  const adapter = await initCoreAdapter();
  const app = createApp();

  app.listen(config.port, (err?: Error) => {
    if (err) {
      console.error(`[api] Port ${config.port} dinlenemedi: ${err.message}`);
      process.exit(1);
    }
    console.log(`[api] http://localhost:${config.port} hazır`);
    console.log(`[api] SQLite: ${config.dbPath}${seeded ? " (3 demo mükellef yüklendi)" : ""}`);
    console.log(
      `[api] Fiş analizi: ${adapter === "core" ? `services/core (${config.coreModulePath})` : "GEÇİCİ MOCK adapter"}`,
    );
    const problem = adapter === "core" ? museConfigProblem() : null;
    if (problem) {
      console.warn(`[api] UYARI: ${problem}; fiş analizleri 502 dönecek. .env'i doldurun veya CORE_MODE=mock ile başlatın.`);
    }
    if (isWhatsAppConfigured() && !config.whatsapp.appSecret) {
      console.warn("[api] UYARI: WHATSAPP_APP_SECRET boş; imzası doğrulanamayan webhook istekleri 401 ile reddedilecek.");
    }
  });
}

main().catch((err) => {
  console.error("[api] Sunucu başlatılamadı:", err instanceof Error ? err.message : err);
  process.exit(1);
});
