import cors from "cors";
import express from "express";
import { config } from "./config";
import { errorHandler, notFoundHandler } from "./http";
import { authMiddleware } from "./office";
import { companiesRouter } from "./routes/companies";
import { companyImportRouter } from "./routes/companyImport";
import { exportRouter } from "./routes/export";
import { authRouter, officeRouter } from "./routes/office";
import { receiptsRouter } from "./routes/receipts";
import { reconciliationRouter } from "./routes/reconciliation";
import { remindersRouter } from "./routes/reminders";
import { whatsappRouter } from "./routes/whatsapp";
import { systemRouter } from "./routes/system";

const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

function isAllowedOrigin(origin: string): boolean {
  return LOCAL_ORIGIN.test(origin) || config.corsOrigins.includes("*") || config.corsOrigins.includes(origin);
}

export function createApp(): express.Express {
  const app = express();
  app.disable("x-powered-by");

  app.use(
    cors({
      origin: (origin, callback) => callback(null, !origin || isAllowedOrigin(origin)),
      exposedHeaders: ["Content-Disposition", "X-Export-Skipped-Count", "X-Export-Skipped-Ids"], // fetch ile indirilen dosyanın adı ve atlanan fişler okunabilsin
    }),
  );
  app.use(
    express.json({
      limit: "1mb",
      verify: (req, _res, buf) => {
        (req as { rawBody?: Buffer }).rawBody = buf;
      },
    }),
  );

  // Yüklenen fiş görselleri (/uploads/rcp_1001_<rastgele>.jpg; ad tahmin edilemez, bkz. repo.createReceipt) ve seed
  // örnek görseli (/assets/...). <img> etiketi oturum başlığı gönderemediği için burada oturum istenmez.
  app.use(
    "/uploads",
    express.static(config.uploadsDir, {
      index: false,
      dotfiles: "deny",
      maxAge: "1h",
      // e-Fatura önizlemesi (SVG) kodla üretilir; yine de doğrudan açılırsa betik çalışmasın.
      setHeaders: (res, filePath) => {
        if (filePath.endsWith(".svg")) res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'");
      },
    }),
  );
  app.use("/assets", express.static(config.assetsDir, { index: false, maxAge: "1h" }));

  app.use(authMiddleware); // Bearer token → kullanıcı (AUTH_MODE=optional iken token yoksa büro sahibi örnek profili)
  app.use("/api/auth", authRouter);
  app.use("/api", officeRouter); // /api/plans, /api/office/*
  app.use("/api", systemRouter);
  app.use("/api/companies", companyImportRouter); // /import, /:id/setup-suggestions
  app.use("/api/companies", companiesRouter);
  app.use("/api/receipts", receiptsRouter);
  app.use("/api", reconciliationRouter); // /api/statements/upload, /api/reconciliation
  app.use("/api", whatsappRouter); // /api/webhook/whatsapp, /api/whatsapp/*
  app.use("/api", exportRouter); // /api/export
  app.use("/api/reminders", remindersRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
