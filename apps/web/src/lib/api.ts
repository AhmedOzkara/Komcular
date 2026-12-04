/**
 * TEK API KATMANI — arayüzdeki tüm backend çağrıları buradan geçer.
 *
 * NEXT_PUBLIC_USE_MOCK=true  → tarayıcı içi mock backend (src/lib/mock/*), API_CONTRACT.md ile birebir.
 * NEXT_PUBLIC_USE_MOCK=false → NEXT_PUBLIC_API_URL (varsayılan http://localhost:4000) üzerindeki apps/api.
 *
 * Kota kuralı: analyzeReceipt() yalnızca açık kullanıcı aksiyonuyla (buton) çağrılmalıdır;
 * asla useEffect / sayfa açılışında tetiklenmez.
 */
import { API_URL, USE_MOCK } from "./config";
import { mockServer } from "./mock/server";
import type { MockScenarioKey } from "./mock/seed";
import type {
  Company,
  ExportFormat,
  ExportedFile,
  HealthResponse,
  OkResponse,
  ReceiptAnalysisResult,
  ReceiptDecisionRequest,
  ReceiptSource,
  ReceiptStatus,
  ReconciliationResult,
  WhatsappAction,
  WhatsappMessage,
} from "./types";

export { MOCK_SCENARIOS } from "./mock/seed";
export type { MockScenarioKey } from "./mock/seed";
export { USE_MOCK, API_URL } from "./config";

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

function errorMessage(body: unknown, status: number): string {
  if (body && typeof body === "object" && "message" in body && typeof body.message === "string") return body.message;
  if (typeof body === "string" && body.trim()) return body.slice(0, 200);
  return `İstek başarısız oldu (HTTP ${status}).`;
}

async function send(path: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(`${API_URL}${path}`, init);
  } catch {
    throw new ApiError(`Sunucuya ulaşılamadı (${API_URL}). apps/api çalışıyor mu?`, 0);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await send(path, init);
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  const flaggedError = Boolean(body && typeof body === "object" && "error" in body && body.error === true);
  if (!res.ok || flaggedError) throw new ApiError(errorMessage(body, res.status), res.status);
  return body as T;
}

function jsonBody(method: "POST" | "PATCH", data: unknown): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) };
}

async function wrapMock<T>(promise: Promise<T>): Promise<T> {
  try {
    return await promise;
  } catch (e) {
    const status = e && typeof e === "object" && "status" in e && typeof e.status === "number" ? e.status : 400;
    throw new ApiError(e instanceof Error ? e.message : "Beklenmeyen hata", status);
  }
}

function filenameFromDisposition(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const star = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header);
  if (star) return decodeURIComponent(star[1].trim().replace(/"/g, ""));
  const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(header);
  return plain ? plain[1].trim() : fallback;
}

// ---------------------------------------------------------------------------

export const api = {
  /** GET /api/health */
  health(): Promise<HealthResponse> {
    if (USE_MOCK) return wrapMock(mockServer.health());
    return request("/api/health");
  },

  /** POST /api/demo/reset */
  resetDemo(): Promise<OkResponse> {
    if (USE_MOCK) return wrapMock(mockServer.resetDemo());
    return request("/api/demo/reset", { method: "POST" });
  },

  /** GET /api/companies */
  async getCompanies(): Promise<Company[]> {
    const res = USE_MOCK
      ? await wrapMock(mockServer.listCompanies())
      : await request<{ companies: Company[] }>("/api/companies");
    return res.companies;
  },

  /** GET /api/receipts?companyId=...&status=all */
  async getReceipts(companyId: string, status: ReceiptStatus | "all" = "all"): Promise<ReceiptAnalysisResult[]> {
    const res = USE_MOCK
      ? await wrapMock(mockServer.listReceipts(companyId, status))
      : await request<{ receipts: ReceiptAnalysisResult[] }>(
          `/api/receipts?companyId=${encodeURIComponent(companyId)}&status=${encodeURIComponent(status)}`,
        );
    return res.receipts;
  },

  /**
   * POST /api/receipts/analyze (multipart) — Muse Glimmer kotası harcar!
   * Yalnızca kullanıcı butona bastığında çağırın. `mockScenario` sadece mock modda kullanılır.
   */
  analyzeReceipt(input: {
    companyId: string;
    file: File;
    source?: ReceiptSource;
    mockScenario?: MockScenarioKey;
  }): Promise<ReceiptAnalysisResult> {
    const source = input.source ?? "web_upload";
    if (USE_MOCK) {
      return wrapMock(
        mockServer.analyzeReceipt({ companyId: input.companyId, file: input.file, source, scenario: input.mockScenario ?? "auto" }),
      );
    }
    const form = new FormData();
    form.append("companyId", input.companyId);
    form.append("file", input.file);
    form.append("source", source);
    return request("/api/receipts/analyze", { method: "POST", body: form });
  },

  /** PATCH /api/receipts/:id/decision */
  decideReceipt(id: string, decision: ReceiptDecisionRequest): Promise<ReceiptAnalysisResult> {
    if (USE_MOCK) return wrapMock(mockServer.decideReceipt(id, decision));
    return request(`/api/receipts/${encodeURIComponent(id)}/decision`, jsonBody("PATCH", decision));
  },

  /** POST /api/receipts/bulk-approve */
  bulkApprove(companyId: string, receiptIds: string[]): Promise<OkResponse> {
    if (USE_MOCK) return wrapMock(mockServer.bulkApprove(companyId, receiptIds));
    return request("/api/receipts/bulk-approve", jsonBody("POST", { companyId, receiptIds }));
  },

  /** POST /api/statements/upload (multipart CSV) */
  uploadStatement(companyId: string, file: File): Promise<OkResponse> {
    if (USE_MOCK) return wrapMock(mockServer.uploadStatement(companyId, file));
    const form = new FormData();
    form.append("companyId", companyId);
    form.append("file", file);
    return request("/api/statements/upload", { method: "POST", body: form });
  },

  /** POST /api/statements/upload ({ companyId, useDemoStatement: true }) */
  loadDemoStatement(companyId: string): Promise<OkResponse> {
    if (USE_MOCK) return wrapMock(mockServer.uploadStatement(companyId, null));
    return request("/api/statements/upload", jsonBody("POST", { companyId, useDemoStatement: true }));
  },

  /** GET /api/reconciliation?companyId=... */
  getReconciliation(companyId: string): Promise<ReconciliationResult> {
    if (USE_MOCK) return wrapMock(mockServer.getReconciliation(companyId));
    return request(`/api/reconciliation?companyId=${encodeURIComponent(companyId)}`);
  },

  /** POST /api/reconciliation/:txId/request-via-whatsapp */
  requestViaWhatsapp(txId: string): Promise<OkResponse> {
    if (USE_MOCK) return wrapMock(mockServer.requestViaWhatsapp(txId));
    return request(`/api/reconciliation/${encodeURIComponent(txId)}/request-via-whatsapp`, { method: "POST" });
  },

  /** GET /api/whatsapp/messages?companyId=... */
  async getWhatsappMessages(companyId: string): Promise<WhatsappMessage[]> {
    const res = USE_MOCK
      ? await wrapMock(mockServer.getMessages(companyId))
      : await request<{ messages: WhatsappMessage[] }>(`/api/whatsapp/messages?companyId=${encodeURIComponent(companyId)}`);
    return res.messages;
  },

  /** POST /api/whatsapp/simulate-button */
  simulateButton(input: { companyId: string; transactionId: string; action: WhatsappAction }): Promise<OkResponse> {
    if (USE_MOCK) return wrapMock(mockServer.simulateButton(input));
    return request("/api/whatsapp/simulate-button", jsonBody("POST", input));
  },

  /** GET /api/export?companyId=...&format=...(&includePreApproved=true) → indirilebilir dosya */
  async exportFile(companyId: string, format: ExportFormat, includePreApproved = false): Promise<ExportedFile> {
    if (USE_MOCK) return wrapMock(mockServer.exportFile(companyId, format, includePreApproved));
    const qs = new URLSearchParams({ companyId, format });
    if (includePreApproved) qs.set("includePreApproved", "true");
    const res = await send(`/api/export?${qs.toString()}`);
    if (!res.ok) {
      const text = await res.text();
      let body: unknown = text;
      try {
        body = JSON.parse(text);
      } catch {
        /* düz metin */
      }
      throw new ApiError(errorMessage(body, res.status), res.status);
    }
    const ext = format === "logo_xml" ? "xml" : "csv";
    return {
      filename: filenameFromDisposition(res.headers.get("Content-Disposition"), `${format}_${companyId}.${ext}`),
      blob: await res.blob(),
    };
  },
};

/** Backend'in döndürdüğü göreli görsel yolunu (/uploads/...) tam URL'e çevirir. */
export function resolveImageUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  if (/^(data:|blob:|https?:)/i.test(url)) return url;
  if (USE_MOCK) return null;
  return `${API_URL}${url.startsWith("/") ? "" : "/"}${url}`;
}

/** Tarayıcıda dosya indirmeyi başlatır. */
export function saveFile(file: ExportedFile) {
  const url = URL.createObjectURL(file.blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : "Beklenmeyen bir hata oluştu.";
}
