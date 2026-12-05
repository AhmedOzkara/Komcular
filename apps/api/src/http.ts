import type { ErrorRequestHandler, Request, RequestHandler } from "express";
import multer from "multer";

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    /** İsteğe bağlı makine kodu; istemci mesajı ayrıştırmadan hatayı tanısın (ör. EXPORT_UNBALANCED). */
    public readonly code?: string,
  ) {
    super(message);
  }
}

/** express.json() ham gövdeyi de saklar (WhatsApp webhook imza doğrulaması için). */
export type RawBodyRequest = Request & { rawBody?: Buffer };

export const badRequest = (message: string) => new HttpError(400, message);
export const notFound = (message: string) => new HttpError(404, message);

export const notFoundHandler: RequestHandler = (req, res) => {
  res.status(404).json({ error: true, message: `Endpoint bulunamadı: ${req.method} ${req.path}` });
};

const MULTER_MESSAGES: Partial<Record<multer.ErrorCode, string>> = {
  LIMIT_FILE_SIZE: "Dosya çok büyük (fiş görseli veya PDF en fazla 20 MB, ekstre CSV/Excel/PDF en fazla 10 MB).",
  LIMIT_FILE_COUNT: "Tek seferde yalnızca bir dosya yüklenebilir.",
  LIMIT_UNEXPECTED_FILE: "Beklenmeyen dosya alanı; görsel 'file' alanında gönderilmeli.",
};

/** Tüm hatalar { error: true, message, code? } JSON'u olarak döner; sunucu asla çökmez. */
export const errorHandler: ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) return next(err);

  let status = 500;
  let message = "Beklenmeyen bir sunucu hatası oluştu.";
  let code: string | undefined;

  if (err instanceof HttpError) {
    status = err.status;
    message = err.message;
    code = err.code;
  } else if (err instanceof multer.MulterError) {
    status = err.code === "LIMIT_FILE_SIZE" ? 413 : 400;
    message = MULTER_MESSAGES[err.code] ?? `Dosya yükleme hatası: ${err.message}`;
  } else if (err?.type === "entity.parse.failed") {
    status = 400;
    message = "İstek gövdesi geçerli bir JSON değil.";
  } else if (err?.type === "entity.too.large") {
    status = 413;
    message = "İstek gövdesi çok büyük.";
  } else {
    // Ham istek gövdesi loglanmaz (KVKK: TCKN/IBAN sızmasın).
    console.error("[api] Beklenmeyen hata:", err instanceof Error ? err.stack : String(err));
  }

  res.status(status).json(code ? { error: true, message, code } : { error: true, message });
};
