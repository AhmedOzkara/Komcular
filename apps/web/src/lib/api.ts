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
import { expireSession, getToken, setToken } from "./session";
import { mockServer } from "./mock/server";
import type { MockScenarioKey } from "./mock/seed";
import type {
  AiCompanySummary,
  CompanyImportResult,
  SetupSuggestions,
  MeResponse,
  OfficeInfo,
  OfficeResponse,
  OfficeUser,
  Plan,
  SessionResponse,
  UserRole,
  Company,
  CompanyInput,
  CompanySummary,
  ExportFormat,
  ExportedFile,
  HealthResponse,
  OkResponse,
  ReceiptAnalysisResult,
  ReceiptCorrectionRequest,
  ReceiptDecisionRequest,
  ReceiptSource,
  ReceiptStatus,
  ReconciliationResult,
  ReminderKind,
  RemindersResponse,
  RequestViaWhatsappResponse,
  SendReminderResponse,
  SimulatedDocumentResult,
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
    /** Backend bu ucu henüz sunmuyor (404 "Endpoint bulunamadı" / Express "Cannot GET"). */
    public endpointMissing = false,
    /** Backend'in makine kodu (ör. "EXPORT_UNBALANCED"); mesaj ayrıştırmadan hatayı tanımak için. */
    public code?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** Hata, backend'de henüz olmayan bir uçtan mı geldi? */
export function isEndpointMissing(e: unknown): boolean {
  return e instanceof ApiError && e.endpointMissing;
}

function errorMessage(body: unknown, status: number): string {
  if (body && typeof body === "object" && "message" in body && typeof body.message === "string") return body.message;
  if (typeof body === "string" && body.trim()) return body.slice(0, 200);
  return `İstek başarısız oldu (HTTP ${status}).`;
}

function toApiError(res: Response, text: string, init?: RequestInit, path = ""): ApiError {
  let body: unknown = text;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    /* düz metin */
  }
  const message = errorMessage(body, res.status);
  const missing = res.status === 404 && /endpoint bulunamad|cannot (get|post|patch|put|delete)/i.test(message);
  if (missing) {
    const route = `${init?.method ?? "GET"} ${path.split("?")[0]}`;
    return new ApiError(`Bu özellik backend'de henüz hazır değil (${route}).`, 404, true);
  }
  const code = body && typeof body === "object" && "code" in body && typeof body.code === "string" ? body.code : undefined;
  return new ApiError(message, res.status, false, code);
}

async function send(path: string, init?: RequestInit): Promise<Response> {
  const token = getToken();
  const headers = new Headers(init?.headers);
  if (token && !headers.has("Authorization")) headers.set("Authorization", `Bearer ${token}`);
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, { ...init, headers });
  } catch {
    throw new ApiError(`Sunucuya ulaşılamadı (${API_URL}). apps/api çalışıyor mu?`, 0);
  }
  // Süresi dolmuş / silinmiş oturum: token bırakılır (giriş denemelerinin 401'i hariç).
  if (res.status === 401 && token && !path.startsWith("/api/auth/")) expireSession();
  return res;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await send(path, init);
  const text = await res.text();
  if (!res.ok) throw toApiError(res, text, init, path);
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  if (body && typeof body === "object" && "error" in body && body.error === true) {
    throw new ApiError(errorMessage(body, res.status), res.status);
  }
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

const MOCK_PLAN: Plan = {
  id: "trial", kind: "trial", name: "Ücretsiz deneme", description: "Örnek verilerle", maxUsers: 3, maxCompanies: 25,
  monthlyPriceTl: null, contactUs: false, features: [],
};
/** Mock modda oturum yok: örnek büro sahibi. */
const MOCK_ME: MeResponse = {
  user: { id: "usr_1", name: "Örnek Müşavir", email: "", role: "owner", isDemo: true, companyIds: [], createdAt: "2026-12-01T06:00:00Z" },
  office: { name: "Örnek Büro", plan: MOCK_PLAN, trialEndsAt: null, usage: { users: 1, companies: 3 }, authMode: "optional" },
  demoProfiles: [],
  signedIn: false,
};

/** Mock backend'de olmayan özellikler: arayüz bu kartları gizler (isEndpointMissing). */
const MOCK_UNSUPPORTED = new ApiError("Bu özellik demo (mock) modunda yok; gerçek API ile çalışır.", 404, true);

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

  /** POST /api/companies — yeni mükellef (201) veya aynı id / VKN ile güncelleme (200). */
  async saveCompany(input: CompanyInput): Promise<Company> {
    if (USE_MOCK) throw new ApiError("Demo (mock) modunda mükellef bilgisi değiştirilemez; gerçek API ile çalışır.", 400);
    const res = await request<{ company: Company }>("/api/companies", jsonBody("POST", input));
    return res.company;
  },

  // ---------------------------------------------------------------- oturum, büro, paketler (3.1 / 3.3)

  /** GET /api/auth/me — mock modda sabit örnek büro sahibi. */
  async me(): Promise<MeResponse> {
    if (USE_MOCK) return MOCK_ME;
    return request("/api/auth/me");
  },

  async login(email: string, password: string): Promise<SessionResponse> {
    if (USE_MOCK) throw MOCK_UNSUPPORTED;
    const res = await request<SessionResponse>("/api/auth/login", jsonBody("POST", { email, password }));
    setToken(res.token);
    return res;
  },

  async register(input: { officeName: string; name: string; email: string; password: string }): Promise<SessionResponse> {
    if (USE_MOCK) throw MOCK_UNSUPPORTED;
    const res = await request<SessionResponse>("/api/auth/register", jsonBody("POST", input));
    setToken(res.token);
    return res;
  },

  /** Örnek profil seçimi (Netflix tarzı), yalnız deneme modunda. */
  async demoLogin(userId: string): Promise<SessionResponse> {
    if (USE_MOCK) throw MOCK_UNSUPPORTED;
    const res = await request<SessionResponse>("/api/auth/demo-login", jsonBody("POST", { userId }));
    setToken(res.token);
    return res;
  },

  async logout(): Promise<void> {
    if (!USE_MOCK && getToken()) await request("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    setToken(null);
  },

  getOffice(): Promise<OfficeResponse> {
    if (USE_MOCK) return Promise.reject(MOCK_UNSUPPORTED);
    return request("/api/office");
  },

  async getPlans(): Promise<{ plans: Plan[]; priceNote: string }> {
    if (USE_MOCK) throw MOCK_UNSUPPORTED;
    return request("/api/plans");
  },

  async choosePlan(planId: string): Promise<OfficeInfo> {
    if (USE_MOCK) throw MOCK_UNSUPPORTED;
    return (await request<{ office: OfficeInfo }>("/api/office/plan", jsonBody("POST", { planId }))).office;
  },

  addUser(input: { name: string; email: string; role: UserRole }): Promise<{ user: OfficeUser; temporaryPassword: string | null }> {
    if (USE_MOCK) return Promise.reject(MOCK_UNSUPPORTED);
    return request("/api/office/users", jsonBody("POST", input));
  },

  async updateUser(id: string, input: { name?: string; role?: UserRole }): Promise<OfficeUser> {
    if (USE_MOCK) throw MOCK_UNSUPPORTED;
    return (await request<{ user: OfficeUser }>(`/api/office/users/${encodeURIComponent(id)}`, jsonBody("PATCH", input))).user;
  },

  async deleteUser(id: string): Promise<void> {
    if (USE_MOCK) throw MOCK_UNSUPPORTED;
    await request(`/api/office/users/${encodeURIComponent(id)}`, { method: "DELETE" });
  },

  async setAssignments(userId: string, companyIds: string[]): Promise<OfficeUser> {
    if (USE_MOCK) throw MOCK_UNSUPPORTED;
    return (await request<{ user: OfficeUser }>(`/api/office/users/${encodeURIComponent(userId)}/companies`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ companyIds }),
    })).user;
  },

  /** POST /api/companies/import — dryRun=true önizler, false kaydeder. */
  async importCompanies(file: File, dryRun: boolean): Promise<CompanyImportResult> {
    if (USE_MOCK) throw MOCK_UNSUPPORTED;
    const form = new FormData();
    form.append("dryRun", String(dryRun));
    form.append("file", file);
    return request("/api/companies/import", { method: "POST", body: form });
  },

  /** GET /api/companies/:id/setup-suggestions */
  getSetupSuggestions(companyId: string): Promise<SetupSuggestions> {
    if (USE_MOCK) return Promise.reject(MOCK_UNSUPPORTED);
    return request(`/api/companies/${encodeURIComponent(companyId)}/setup-suggestions`);
  },

  /** GET /api/companies/:id/summary — rakamlar koddan; kayıtlı yapay zekâ özeti varsa onunla. */
  async getCompanySummary(companyId: string): Promise<CompanySummary> {
    if (USE_MOCK) throw MOCK_UNSUPPORTED;
    const res = await request<{ summary: CompanySummary }>(`/api/companies/${encodeURIComponent(companyId)}/summary`);
    return res.summary;
  },

  /** POST /api/companies/:id/summary/ai — Muse Glimmer çağırır: YALNIZCA butonla. */
  async writeAiSummary(companyId: string): Promise<AiCompanySummary> {
    if (USE_MOCK) throw MOCK_UNSUPPORTED;
    const res = await request<{ aiSummary: AiCompanySummary }>(`/api/companies/${encodeURIComponent(companyId)}/summary/ai`, { method: "POST" });
    return res.aiSummary;
  },

  /** GET /api/reminders[?companyId=...] — sistemin önerdiği hatırlatmalar. */
  getReminders(companyId?: string): Promise<RemindersResponse> {
    if (USE_MOCK) return Promise.reject(MOCK_UNSUPPORTED);
    return request(`/api/reminders${companyId ? `?companyId=${encodeURIComponent(companyId)}` : ""}`);
  },

  /** POST /api/reminders/send — müşavirin onayıyla mükellefin ana numarasına gider. */
  sendReminder(input: { companyId: string; kind: ReminderKind; text?: string }): Promise<SendReminderResponse> {
    if (USE_MOCK) return Promise.reject(MOCK_UNSUPPORTED);
    return request("/api/reminders/send", jsonBody("POST", input));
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

  /**
   * PATCH /api/receipts/:id/fields (#33): yanlış okunan alanları düzeltir; vergi motoru yeniden çalışır, Muse çağrılmaz.
   * preview=true kaydetmeden sonucu döner.
   */
  correctReceipt(id: string, body: ReceiptCorrectionRequest, preview = false): Promise<ReceiptAnalysisResult> {
    if (USE_MOCK) return wrapMock(mockServer.correctReceipt(id, body, preview));
    return request(`/api/receipts/${encodeURIComponent(id)}/fields${preview ? "?preview=true" : ""}`, jsonBody("PATCH", body));
  },

  /** POST /api/receipts/:id/undo-decision — kararı geri alır (#23). Backend'de yoksa ApiError.endpointMissing. */
  undoDecision(id: string): Promise<ReceiptAnalysisResult> {
    if (USE_MOCK) return wrapMock(mockServer.undoDecision(id));
    return request(`/api/receipts/${encodeURIComponent(id)}/undo-decision`, { method: "POST" });
  },

  /** POST /api/receipts/bulk-approve */
  bulkApprove(companyId: string, receiptIds: string[]): Promise<OkResponse & { approvedCount: number }> {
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

  /** POST /api/statements/:id/restore — arşivdeki (48 saat) ekstreyi yeniden geçerli yapar. */
  restoreStatement(companyId: string, statementId: string): Promise<OkResponse> {
    if (USE_MOCK) return Promise.reject(new ApiError("Demo (mock) modunda ekstre geri alma yok; gerçek API ile çalışır.", 400));
    return request(`/api/statements/${encodeURIComponent(statementId)}/restore`, jsonBody("POST", { companyId }));
  },

  /** GET /api/reconciliation?companyId=... */
  getReconciliation(companyId: string): Promise<ReconciliationResult> {
    if (USE_MOCK) return wrapMock(mockServer.getReconciliation(companyId));
    return request(`/api/reconciliation?companyId=${encodeURIComponent(companyId)}`);
  },

  /** POST /api/reconciliation/:txId/request-via-whatsapp */
  requestViaWhatsapp(txId: string): Promise<RequestViaWhatsappResponse> {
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

  /**
   * POST /api/whatsapp/simulate-document (multipart) — simülatörden dosya: içeriğine göre fiş, e-Fatura veya ekstre.
   * Fiş fotoğrafında Muse Glimmer kotası harcar; yalnızca "Gönder" tıklanınca çağırın.
   */
  simulateDocument(input: { companyId: string; file: File; senderPhone?: string | null }): Promise<SimulatedDocumentResult> {
    if (USE_MOCK) {
      return Promise.reject(new ApiError("Demo (mock) modunda simülatör yalnız fiş fotoğrafı kabul eder; e-Fatura ve ekstre gerçek API ile çalışır.", 400));
    }
    const form = new FormData();
    form.append("companyId", input.companyId);
    form.append("file", input.file);
    if (input.senderPhone) form.append("senderPhone", input.senderPhone);
    return request("/api/whatsapp/simulate-document", { method: "POST", body: form });
  },

  /** POST /api/whatsapp/simulate-button */
  simulateButton(input: { companyId: string; transactionId: string; action: WhatsappAction }): Promise<OkResponse> {
    if (USE_MOCK) return wrapMock(mockServer.simulateButton(input));
    return request("/api/whatsapp/simulate-button", jsonBody("POST", input));
  },

  /**
   * GET /api/export?companyId=...&format=...(&includePreApproved=true)(&period=2026-12)(&skipUnbalanced=true) → dosya.
   * skipUnbalanced: Borç = Alacak denetiminden geçemeyen belgeler atlanır (yalnız müşavir bilerek seçerse).
   */
  async exportFile(
    companyId: string,
    format: ExportFormat,
    includePreApproved = false,
    options: { period?: string | null; skipUnbalanced?: boolean } = {},
  ): Promise<ExportedFile> {
    if (USE_MOCK && format === "excel_xlsx") {
      throw new ApiError("Demo (mock) modunda Excel çalışma kitabı üretilmez; gerçek API ile çalışır.", 400);
    }
    if (USE_MOCK) return wrapMock(mockServer.exportFile(companyId, format, includePreApproved, options.period));
    const qs = new URLSearchParams({ companyId, format });
    if (includePreApproved) qs.set("includePreApproved", "true");
    if (options.period) qs.set("period", options.period);
    if (options.skipUnbalanced) qs.set("skipUnbalanced", "true");
    const path = `/api/export?${qs.toString()}`;
    const res = await send(path);
    if (!res.ok) throw toApiError(res, await res.text(), undefined, path);
    const ext = format === "logo_xml" ? "xml" : format === "excel_xlsx" ? "xlsx" : "csv";
    return {
      filename: filenameFromDisposition(res.headers.get("Content-Disposition"), `${format}_${companyId}.${ext}`),
      blob: await res.blob(),
      skippedCount: Number(res.headers.get("X-Export-Skipped-Count")) || 0,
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

/**
 * Mükellefe giden mesajın gönderim durumu, bildirimde gösterilecek biçimde. Cloud API hata verdiyse (failed) mesaj
 * mükellefe ulaşmamıştır: başarı gibi gösterilmez.
 */
export function deliveryOutcome(message: WhatsappMessage | undefined): { failed: boolean; note: string } {
  if (message?.delivery === "failed") {
    return { failed: true, note: `WhatsApp mesajı iletilemedi${message.deliveryError ? `: ${message.deliveryError}` : "."}` };
  }
  if (message?.delivery === "simulated") return { failed: false, note: "Deneme modu: mesaj simülatöre yazıldı, gerçek WhatsApp mesajı gitmedi." };
  return { failed: false, note: "Mesaj mükellefin WhatsApp'ına gönderildi." };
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
