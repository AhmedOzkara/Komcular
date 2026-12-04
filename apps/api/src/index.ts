import { config } from "./config";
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
  });
}

main().catch((err) => {
  console.error("[api] Sunucu başlatılamadı:", err instanceof Error ? err.message : err);
  process.exit(1);
});
