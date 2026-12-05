/**
 * MOCK backend — NEXT_PUBLIC_USE_MOCK=true iken `src/lib/api.ts` tarafından çağrılır.
 * API_CONTRACT.md'deki endpoint'leri tarayıcı içinde taklit eder. Durum localStorage'da
 * saklanır (sekme yenilense de demo bozulmaz); "Demo Sıfırla" seed'e döndürür.
 */
import { formatAmount, formatDate, round2 } from "@/lib/format";
import { canBulkApproveReceipt, INVALID_RECEIPT_APPROVAL_MESSAGE, isInvalidReceipt } from "@/lib/receipt-approval";
import type {
  Company,
  CorrectionField,
  ExportFormat,
  ExportedFile,
  HealthResponse,
  OkResponse,
  ReceiptAnalysisResult,
  ReceiptCorrectionEntry,
  ReceiptCorrectionRequest,
  ReceiptDecisionRequest,
  ReceiptSource,
  ReconciliationResult,
  RequestViaWhatsappResponse,
  WhatsappAction,
  WhatsappMessage,
} from "@/lib/types";
import {
  applyDecision,
  composeReceipt,
  journalBalance,
  parseStatementCsv,
  reconcile,
  type ReceiptDraft,
  type Resolution,
  type StatementRow,
} from "./engine";
import {
  AUTO_SCENARIO_ORDER,
  DEMO_STATEMENTS,
  EXPENSE_ACCOUNTS,
  SEED_COMPANIES,
  SEED_RECEIPTS,
  TX_ID_BASE,
  scenarioDraft,
  statementInvoiceDraft,
  type CompanyBase,
  type MockScenarioKey,
} from "./seed";

const STORAGE_KEY = "komcular.mock.v1";

interface CompanyState {
  receipts: ReceiptAnalysisResult[];
  statement: StatementRow[] | null;
  statementName: string | null;
  resolutions: Record<string, Resolution>;
  messages: WhatsappMessage[];
  pendingUploadTxId: string | null;
  autoCursor: number;
  /** Geri alma için ilk karardan önceki fiş (backend'deki pre_decision ile aynı mantık, #23). */
  preDecision?: Record<string, ReceiptAnalysisResult>;
}

interface MockState {
  v: 1;
  seq: number;
  companies: CompanyBase[];
  byCompany: Record<string, CompanyState>;
}

class MockHttpError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

// ---------------------------------------------------------------------------
// Durum yönetimi
// ---------------------------------------------------------------------------

function buildSeed(): MockState {
  const byCompany: Record<string, CompanyState> = {};
  for (const company of SEED_COMPANIES) {
    byCompany[company.id] = {
      receipts: [],
      statement: null,
      statementName: null,
      resolutions: {},
      messages: [],
      pendingUploadTxId: null,
      autoCursor: 0,
    };
  }
  let msgSeq = 1;
  const seededMessages: Record<string, WhatsappMessage[]> = {};

  // Seed yükleme zamanlarını, en yenisi "10 dk önce" olacak şekilde kaydır: demo hangi gün
  // açılırsa açılsın yeni WhatsApp mesajları seed mesajlarının ardından sıralanır.
  const latestSeed = Math.max(...SEED_RECEIPTS.map((s) => Date.parse(s.createdAt)));
  const shiftMs = Date.now() - 10 * 60_000 - latestSeed;
  const shifted = (iso: string, extraMs = 0) => new Date(Date.parse(iso) + shiftMs + extraMs).toISOString();

  for (const seed of SEED_RECEIPTS) {
    const company = SEED_COMPANIES.find((c) => c.id === seed.companyId)!;
    const cs = byCompany[seed.companyId];
    let receipt = composeReceipt(seed.draft, company, cs.receipts, {
      id: seed.id,
      companyId: seed.companyId,
      source: seed.source,
      imageUrl: "",
      imageHash: `sha256_seed_${seed.id}`,
      createdAt: shifted(seed.createdAt),
    });
    if (seed.decision) {
      // Backend'deki gibi örnek kararlar da geri alınabilsin: ilk analiz saklanır.
      rememberPreDecision(cs, receipt);
      receipt = applyDecision(receipt, company.ledgerType, seed.decision);
    }
    cs.receipts.push(receipt);

    if (seed.source === "whatsapp") {
      (seededMessages[seed.companyId] ??= []).push(
        { id: `msg_${msgSeq++}`, direction: "inbound", text: "📷 Fiş fotoğrafı gönderildi", createdAt: shifted(seed.createdAt, -20_000) },
        { id: `msg_${msgSeq++}`, direction: "outbound", text: receipt.whatsappAutoReply, createdAt: receipt.createdAt },
      );
    }
  }
  for (const [companyId, msgs] of Object.entries(seededMessages)) {
    byCompany[companyId].messages = msgs.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  return { v: 1, seq: 100, companies: structuredClone(SEED_COMPANIES), byCompany };
}

let state: MockState | null = null;

function load(): MockState | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as MockState;
    return parsed?.v === 1 ? parsed : null;
  } catch {
    return null;
  }
}

function getState(): MockState {
  if (!state) state = load() ?? buildSeed();
  return state;
}

function save() {
  if (typeof window === "undefined" || !state) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Kota aşıldıysa yalnızca bellek içinde devam et.
  }
}

// Aynı tarayıcıdaki ikinci pencere (ör. projeksiyonda WhatsApp simülatörü) senkron kalsın.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key !== STORAGE_KEY) return;
    state = event.newValue ? (JSON.parse(event.newValue) as MockState) : null;
  });
}

/** Ardışık kararlarda (onay → ret) geri alma ilk karardan önceki hale döner; bu yüzden yalnızca ilk görüntü saklanır. */
function rememberPreDecision(cs: CompanyState, receipt: ReceiptAnalysisResult) {
  cs.preDecision ??= {};
  cs.preDecision[receipt.id] ??= structuredClone(receipt);
}

function nextId(prefix: string): string {
  const s = getState();
  s.seq += 1;
  return `${prefix}_${s.seq}`;
}

function companyBase(companyId: string): CompanyBase {
  const company = getState().companies.find((c) => c.id === companyId);
  if (!company) throw new MockHttpError(`Mükellef bulunamadı: ${companyId}`, 404);
  return company;
}

function companyState(companyId: string): CompanyState {
  companyBase(companyId);
  return getState().byCompany[companyId];
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function respond<T>(fn: () => T | Promise<T>, ms = 220): Promise<T> {
  await delay(ms);
  const result = await fn();
  return structuredClone(result);
}

function todayIso(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function tl(value: number) {
  return `${formatAmount(value)} TL`;
}

function reconciliationFor(companyId: string): ReconciliationResult {
  const cs = companyState(companyId);
  if (!cs.statement) {
    return {
      summary: { totalTransactions: 0, matched: 0, possibleMatch: 0, missingReceipt: 0, personalCard331: 0 },
      transactions: [],
    };
  }
  return reconcile(cs.statement, cs.receipts, companyBase(companyId), cs.resolutions, TX_ID_BASE[companyId] ?? 800);
}

function withStats(base: CompanyBase): Company {
  const cs = getState().byCompany[base.id];
  const count = (s: ReceiptAnalysisResult["status"]) => cs.receipts.filter((r) => r.status === s).length;
  const rec = reconciliationFor(base.id);
  const resolved = rec.transactions.filter(
    (t) => t.reconciliationStatus === "resolved_kkeg" || t.reconciliationStatus === "resolved_lost",
  ).length;
  const counts = {
    preApproved: count("pre_approved"),
    needsReview: count("needs_review"),
    invalid: count("invalid"),
    approved: count("approved"),
    missingStatements: rec.summary.missingReceipt,
  };
  const closed = counts.approved + count("rejected") + resolved;
  const open = counts.preApproved + counts.needsReview + counts.invalid + counts.missingStatements;
  return {
    ...base,
    kdvClosingPercent: closed + open === 0 ? 0 : Math.round((closed / (closed + open)) * 100),
    counts,
  };
}

function pushMessage(companyId: string, message: Omit<WhatsappMessage, "id" | "createdAt">): WhatsappMessage {
  const stored: WhatsappMessage = { ...message, id: nextId("msg"), createdAt: new Date().toISOString() };
  companyState(companyId).messages.push(stored);
  return stored;
}

// ---------------------------------------------------------------------------
// Dosya yardımcıları
// ---------------------------------------------------------------------------

async function sha256(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const digest = await crypto.subtle.digest("SHA-256", buffer);
    return `sha256_${[...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
  }
  // Güvenli olmayan bağlamda (http + LAN IP) basit FNV-1a yedeği
  let h = 0x811c9dc5;
  for (const byte of new Uint8Array(buffer)) {
    h ^= byte;
    h = Math.imul(h, 0x01000193);
  }
  return `fnv1a_${(h >>> 0).toString(16)}`;
}

/** Fotoğrafı küçültüp data URL'e çevirir (localStorage'a sığsın diye). */
async function toPreviewDataUrl(file: File, maxDim = 1000): Promise<string> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return canvas.toDataURL("image/jpeg", 0.75);
  } catch {
    return "";
  }
}

/** Örnek veri modundaki oturum (lib/api.ts MOCK_ME ile aynı kişi). */
const MOCK_USER_NAME = "Örnek Müşavir";

const CORRECTION_LABEL: Record<CorrectionField, string> = {
  documentType: "belge türü",
  merchantName: "satıcı adı",
  merchantVkn: "satıcı VKN",
  receiptNo: "fiş no",
  receiptDate: "tarih",
  plateDetected: "plaka",
  paymentMethod: "ödeme şekli",
  cardLast4: "kart",
  lineItems: "kalemler",
};

/** Düzeltmeyi fişe uygular; değişmeyen alanlar değişiklik sayılmaz. Satır tutarı KDV dahil gelir, nete çevrilir. */
function applyCorrection(previous: ReceiptAnalysisResult, body: ReceiptCorrectionRequest) {
  const corrected: ReceiptAnalysisResult = { ...previous };
  const changes: Array<{ field: CorrectionField; from: unknown; to: unknown }> = [];
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  const scalar = ["documentType", "merchantName", "merchantVkn", "receiptNo", "receiptDate", "plateDetected", "paymentMethod", "cardLast4"] as const;
  for (const field of scalar) {
    if (body[field] === undefined || same(body[field], previous[field])) continue;
    changes.push({ field, from: previous[field], to: body[field] });
    (corrected as unknown as Record<string, unknown>)[field] = body[field];
  }
  if (body.lineItems) {
    const before = previous.lineItems.map(({ description, quantity, grossAmount, vatRate, category }) => ({ description, quantity, grossAmount, vatRate, category }));
    if (!same(before, body.lineItems)) {
      changes.push({ field: "lineItems", from: before, to: body.lineItems });
      corrected.lineItems = body.lineItems.map((l) => {
        const netAmount = round2((l.grossAmount * 100) / (100 + l.vatRate));
        return {
          description: l.description, quantity: l.quantity ?? 1, netAmount, vatRate: l.vatRate, vatAmount: round2(l.grossAmount - netAmount),
          grossAmount: l.grossAmount, category: l.category, isKkeg: false, kkegRatio: 0, reason: "",
        };
      });
    }
  }
  return { corrected, changes };
}

function draftFromReceipt(r: ReceiptAnalysisResult): ReceiptDraft {
  return {
    shortName: (r.merchantName ?? "").split(" ")[0] ?? "",
    documentType: r.documentType,
    merchantName: r.merchantName ?? "",
    merchantVkn: r.merchantVkn ?? "",
    receiptNo: r.receiptNo ?? "",
    receiptDate: r.receiptDate ?? "",
    plateDetected: r.plateDetected,
    paymentMethod: r.paymentMethod,
    cardLast4: r.cardLast4,
    readabilityScore: r.readabilityScore,
    expenseAccount: EXPENSE_ACCOUNTS.other,
    lines: r.lineItems.map((l) => ({
      description: l.description,
      quantity: l.quantity,
      netAmount: l.netAmount,
      vatRate: l.vatRate,
      category: (l.category as ReceiptDraft["lines"][number]["category"]) ?? "other",
      isAlcoholOrPersonal: l.category === "alcohol" || l.category === "personal",
    })),
  };
}

// ---------------------------------------------------------------------------
// Export dosya üreticileri
// ---------------------------------------------------------------------------

function csvNumber(value: number) {
  return value.toFixed(2).replace(".", ",");
}

function csvCell(value: string) {
  return /[;"\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

function xmlEscape(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

const CATEGORY_EXPENSE_TYPE: Record<string, string> = {
  fuel: "Akaryakıt Gideri",
  food: "Mal Alışı / Gıda",
  alcohol: "KKEG",
  office_supply: "Kırtasiye Gideri",
  electronics: "Demirbaş / Elektronik",
  transport: "Ulaşım / Taşıma Gideri",
  personal: "KKEG (Kişisel)",
  other: "Genel Gider",
};

function buildExport(
  company: CompanyBase,
  receipts: ReceiptAnalysisResult[],
  format: ExportFormat,
  includePreApproved: boolean,
): { filename: string; content: string; mime: string } {
  const selected = receipts
    .filter((r) => !isInvalidReceipt(r) && (r.status === "approved" || (includePreApproved && r.status === "pre_approved")))
    .sort((a, b) => (a.receiptDate ?? "").localeCompare(b.receiptDate ?? ""))
    // Aktarılan belgeler hatalı değildir; yine de boş alanlar dosyaya "null" diye yazılmasın.
    .map((r) => ({ ...r, receiptDate: r.receiptDate ?? "", receiptNo: r.receiptNo ?? "", merchantName: r.merchantName ?? "", merchantVkn: r.merchantVkn ?? "" }));
  if (selected.length === 0) {
    throw new MockHttpError(
      includePreApproved ? "Aktarılacak onaylı veya ön onaylı belge yok." : "Aktarılacak onaylı belge yok. Önce fişleri onaylayın.",
    );
  }
  const slug = company.id.replace(/^cmp_/, "");
  const period = (selected[0]?.receiptDate ?? todayIso()).slice(0, 7);
  const program = format.split("_")[0];
  const ext = format === "logo_xml" ? "xml" : "csv";
  const filename = `${program}_${slug}_${period}${company.ledgerType === "isletme" ? "_defter-beyan" : ""}.${ext}`;
  const BOM = "﻿";

  // İşletme defteri → Defter-Beyan gider özeti
  if (company.ledgerType === "isletme") {
    const rows = selected.map((r, i) => {
      const type = CATEGORY_EXPENSE_TYPE[String(r.lineItems[0]?.category ?? "other")] ?? "Genel Gider";
      return {
        no: i + 1,
        date: formatDate(r.receiptDate),
        docType: r.documentType,
        docNo: r.receiptNo,
        merchant: r.merchantName,
        vkn: r.merchantVkn,
        type,
        expense: r.deductibleExpense,
        vat: r.deductibleVat,
        kkeg: r.kkegTotal,
        total: r.grandTotal,
      };
    });
    if (format === "logo_xml") {
      const body = rows
        .map(
          (r) =>
            `  <GIDER_KAYDI>\n    <KAYIT_NO>${r.no}</KAYIT_NO>\n    <TARIH>${r.date}</TARIH>\n    <BELGE_NO>${xmlEscape(r.docNo)}</BELGE_NO>\n    <SATICI>${xmlEscape(r.merchant)}</SATICI>\n    <SATICI_VKN>${r.vkn}</SATICI_VKN>\n    <GIDER_TURU>${xmlEscape(r.type)}</GIDER_TURU>\n    <MATRAH>${r.expense.toFixed(2)}</MATRAH>\n    <INDIRILECEK_KDV>${r.vat.toFixed(2)}</INDIRILECEK_KDV>\n    <KKEG>${r.kkeg.toFixed(2)}</KKEG>\n    <TOPLAM>${r.total.toFixed(2)}</TOPLAM>\n  </GIDER_KAYDI>`,
        )
        .join("\n");
      return {
        filename,
        mime: "application/xml",
        content: `<?xml version="1.0" encoding="UTF-8"?>\n<ISLETME_DEFTERI_GIDERLER MUKELLEF_VKN="${company.vkn}" DONEM="${period}">\n${body}\n</ISLETME_DEFTERI_GIDERLER>\n`,
      };
    }
    const header = "Kayıt No;Tarih;Belge Türü;Belge No;Satıcı;Satıcı VKN;Gider Türü;Gider Matrahı;İndirilecek KDV;KKEG;Belge Toplamı";
    const lines = rows.map((r) =>
      [r.no, r.date, r.docType, r.docNo, r.merchant, r.vkn, r.type, csvNumber(r.expense), csvNumber(r.vat), csvNumber(r.kkeg), csvNumber(r.total)]
        .map((c) => csvCell(String(c)))
        .join(";"),
    );
    return { filename, mime: "text/csv;charset=utf-8", content: BOM + [header, ...lines].join("\r\n") + "\r\n" };
  }

  // Bilanço → TDHP yevmiye; her fiş Borç = Alacak doğrulanır
  for (const r of selected) {
    const bal = journalBalance(r.journalEntries);
    if (!bal.balanced || r.journalEntries.length === 0) {
      throw new MockHttpError(`${r.id} numaralı belgenin yevmiye kaydı dengesiz (Borç ${bal.debit} ≠ Alacak ${bal.credit}). Aktarım durduruldu.`);
    }
  }

  if (format === "logo_xml") {
    const vouchers = selected
      .map((r, i) => {
        const bal = journalBalance(r.journalEntries);
        const tx = r.journalEntries
          .map(
            (e) =>
              `      <TRANSACTION>\n        <GL_CODE>${e.accountCode}</GL_CODE>\n        <SIGN>${e.debit > 0 ? 0 : 1}</SIGN>\n        <DEBIT>${e.debit.toFixed(2)}</DEBIT>\n        <CREDIT>${e.credit.toFixed(2)}</CREDIT>\n        <DESCRIPTION>${xmlEscape(`${e.accountName} | ${r.merchantName} ${r.receiptNo}`)}</DESCRIPTION>\n      </TRANSACTION>`,
          )
          .join("\n");
        return `  <GL_VOUCHER DBOP="INS">\n    <TYPE>4</TYPE>\n    <NUMBER>${i + 1}</NUMBER>\n    <DATE>${formatDate(r.receiptDate)}</DATE>\n    <NOTES1>${xmlEscape(`${r.merchantName} - ${r.receiptNo}`)}</NOTES1>\n    <TOTAL_DEBIT>${bal.debit.toFixed(2)}</TOTAL_DEBIT>\n    <TOTAL_CREDIT>${bal.credit.toFixed(2)}</TOTAL_CREDIT>\n    <TRANSACTIONS>\n${tx}\n    </TRANSACTIONS>\n  </GL_VOUCHER>`;
      })
      .join("\n");
    return {
      filename,
      mime: "application/xml",
      content: `<?xml version="1.0" encoding="UTF-8"?>\n<GL_VOUCHERS>\n${vouchers}\n</GL_VOUCHERS>\n`,
    };
  }

  const rows: string[][] = [];
  let header: string;
  selected.forEach((r, i) => {
    const desc = `${r.merchantName} - ${r.receiptNo}`;
    for (const e of r.journalEntries) {
      if (format === "luca_csv") {
        rows.push([String(i + 1), formatDate(r.receiptDate), e.accountCode, e.accountName, desc, csvNumber(e.debit), csvNumber(e.credit), r.documentType, r.receiptNo]);
      } else if (format === "mikro_csv") {
        rows.push([String(i + 1), formatDate(r.receiptDate), e.accountCode, `${e.accountName} | ${desc}`, csvNumber(e.debit), csvNumber(e.credit), r.receiptNo]);
      } else {
        rows.push([formatDate(r.receiptDate), String(i + 1), e.accountCode, e.accountName, r.receiptNo, desc, csvNumber(e.debit), csvNumber(e.credit)]);
      }
    }
  });
  if (format === "luca_csv") header = "Fiş No;Tarih;Hesap Kodu;Hesap Adı;Açıklama;Borç;Alacak;Belge Türü;Belge No";
  else if (format === "mikro_csv") header = "EVRAK_SIRA;TARIH;HESAP_KODU;ACIKLAMA;BORC;ALACAK;BELGE_NO";
  else header = "Tarih;Yevmiye No;Hesap Kodu;Hesap Adı;Evrak No;Açıklama;Borç;Alacak";
  const content = BOM + [header, ...rows.map((r) => r.map(csvCell).join(";"))].join("\r\n") + "\r\n";
  return { filename, mime: "text/csv;charset=utf-8", content };
}

// ---------------------------------------------------------------------------
// Endpoint karşılıkları
// ---------------------------------------------------------------------------

export const mockServer = {
  health: (): Promise<HealthResponse> =>
    respond(() => ({ status: "ok", model: "muse-glimmer", whatsappConfigured: false })),

  resetDemo: (): Promise<OkResponse> =>
    respond(() => {
      state = buildSeed();
      save();
      return { ok: true, message: "Demo veritabanı sıfırlandı." };
    }, 500),

  listCompanies: (): Promise<{ companies: Company[] }> =>
    respond(() => ({ companies: getState().companies.map(withStats) })),

  listReceipts: (companyId: string, status: string): Promise<{ receipts: ReceiptAnalysisResult[] }> =>
    respond(() => {
      const receipts = companyState(companyId)
        .receipts.filter((r) => status === "all" || r.status === status)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return { receipts };
    }),

  analyzeReceipt: async (input: {
    companyId: string;
    file: File;
    source: ReceiptSource;
    scenario: MockScenarioKey;
  }): Promise<ReceiptAnalysisResult> => {
    const company = companyBase(input.companyId);
    const [imageHash, imageUrl] = await Promise.all([sha256(input.file), toPreviewDataUrl(input.file)]);
    // Muse Glimmer okuma + vergi motoru süresini taklit et
    await delay(1600);

    const cs = companyState(input.companyId);
    const today = todayIso();
    let draft: ReceiptDraft;
    let explicit = input.scenario !== "auto";
    let pendingTxResolved = false;

    const pendingTx =
      input.scenario === "auto" && cs.pendingUploadTxId
        ? reconciliationFor(input.companyId).transactions.find((t) => t.id === cs.pendingUploadTxId)
        : undefined;

    if (pendingTx) {
      draft = statementInvoiceDraft(pendingTx, company);
      explicit = true;
      pendingTxResolved = true;
    } else {
      let key: Exclude<MockScenarioKey, "auto"> =
        input.scenario === "auto" ? AUTO_SCENARIO_ORDER[cs.autoCursor++ % AUTO_SCENARIO_ORDER.length] : input.scenario;
      const original =
        key === "duplicate"
          ? [...cs.receipts].reverse().find((r) => r.status !== "invalid" && r.status !== "rejected")
          : undefined;
      if (key === "duplicate" && !original) key = "normal";
      draft = key === "duplicate" && original ? draftFromReceipt(original) : scenarioDraft(key as Exclude<MockScenarioKey, "auto" | "duplicate">, company, today);
      if (key === "duplicate") explicit = false;
    }

    const receipt = composeReceipt(draft, company, cs.receipts, {
      id: nextId("rcp"),
      companyId: company.id,
      source: input.source,
      imageUrl,
      imageHash,
      createdAt: new Date().toISOString(),
      skipImageHashCheck: explicit,
    });
    cs.receipts.push(receipt);
    if (pendingTxResolved) cs.pendingUploadTxId = null;

    if (input.source === "whatsapp_simulator" || input.source === "whatsapp") {
      pushMessage(company.id, { direction: "inbound", text: `📷 Fiş fotoğrafı gönderildi (${input.file.name})` });
      pushMessage(company.id, { direction: "outbound", text: receipt.whatsappAutoReply });
    } else if (receipt.status === "invalid") {
      // Web'den yüklenen hatalı belge için mükellefe otomatik WhatsApp uyarısı
      pushMessage(company.id, { direction: "outbound", text: receipt.whatsappAutoReply });
    }
    save();
    return structuredClone(receipt);
  },

  decideReceipt: (id: string, req: ReceiptDecisionRequest): Promise<ReceiptAnalysisResult> =>
    respond(() => {
      const s = getState();
      for (const company of s.companies) {
        const cs = s.byCompany[company.id];
        const idx = cs.receipts.findIndex((r) => r.id === id);
        if (idx >= 0) {
          const receipt = cs.receipts[idx];
          if (req.decision === "approved" && isInvalidReceipt(receipt)) {
            throw new MockHttpError(INVALID_RECEIPT_APPROVAL_MESSAGE, 409);
          }
          rememberPreDecision(cs, receipt);
          cs.receipts[idx] = applyDecision(receipt, company.ledgerType, req);
          save();
          return cs.receipts[idx];
        }
      }
      throw new MockHttpError(`Fiş bulunamadı: ${id}`, 404);
    }),

  bulkApprove: (companyId: string, receiptIds: string[]): Promise<OkResponse & { approvedCount: number }> =>
    respond(() => {
      const cs = companyState(companyId);
      let approvedCount = 0;
      cs.receipts = cs.receipts.map((r) => {
        if (!receiptIds.includes(r.id) || !canBulkApproveReceipt(r)) return r;
        rememberPreDecision(cs, r);
        approvedCount++;
        return { ...r, status: "approved" as const };
      });
      save();
      return { ok: true, approvedCount, message: `${approvedCount} fiş onaylandı.` };
    }, 400),

  /** PATCH /api/receipts/:id/fields (#33): örnek veri motoru düzeltilmiş taslakla yeniden çalışır. */
  correctReceipt: (id: string, body: ReceiptCorrectionRequest, preview: boolean): Promise<ReceiptAnalysisResult> =>
    respond(() => {
      const s = getState();
      for (const company of s.companies) {
        const cs = s.byCompany[company.id];
        const idx = cs.receipts.findIndex((r) => r.id === id);
        if (idx < 0) continue;
        const previous = cs.receipts[idx];
        if (previous.status === "approved" || previous.status === "rejected") {
          throw new MockHttpError("Karar verilmiş fiş düzeltilemez; önce kararı geri alın.", 409);
        }
        const { corrected, changes } = applyCorrection(previous, body);
        if (changes.length === 0) throw new MockHttpError("Değişen bir alan yok.", 400);
        const expense = previous.journalEntries.find((e) => e.debit > 0 && !/^(191|689)/.test(e.accountCode));
        const draft: ReceiptDraft = {
          ...draftFromReceipt(corrected),
          readabilityScore: 100,
          expenseAccount: expense ? { code: expense.accountCode, name: expense.accountName } : EXPENSE_ACCOUNTS.other,
        };
        const others = cs.receipts.filter((r) => r.id !== id);
        const result = composeReceipt(draft, company, others, {
          id: previous.id,
          companyId: previous.companyId,
          source: previous.source as ReceiptSource,
          imageUrl: previous.imageUrl,
          imageHash: previous.imageHash,
          createdAt: previous.createdAt,
          skipImageHashCheck: true,
        });
        const at = new Date().toISOString();
        const corrections: ReceiptCorrectionEntry[] = [
          ...(previous.corrections ?? []),
          ...changes.map((c) => ({ ...c, at, by: MOCK_USER_NAME, note: body.accountantNote?.trim() || null })),
        ];
        const fields = [...new Set(corrections.map((c) => c.field))].map((f) => CORRECTION_LABEL[f]);
        const next: ReceiptAnalysisResult = {
          ...result,
          extractionMethod: previous.extractionMethod,
          aiUsage: previous.aiUsage,
          corrections,
          flags: [...result.flags, { code: "MANUAL_CORRECTION", severity: "info", message: `Müşavir düzeltti: ${fields.join(", ")}.` }],
        };
        if (!preview) {
          cs.receipts[idx] = next;
          save();
        }
        return structuredClone(next);
      }
      throw new MockHttpError(`Fiş bulunamadı: ${id}`, 404);
    }),

  /** POST /api/receipts/:id/undo-decision (#23, #28): fiş ilk karardan önceki haline döner. */
  undoDecision: (id: string): Promise<ReceiptAnalysisResult> =>
    respond(() => {
      const s = getState();
      for (const company of s.companies) {
        const cs = s.byCompany[company.id];
        const idx = cs.receipts.findIndex((r) => r.id === id);
        if (idx < 0) continue;
        const before = cs.preDecision?.[id];
        const decided = cs.receipts[idx].status === "approved" || cs.receipts[idx].status === "rejected";
        if (!before || !decided) throw new MockHttpError("Bu fişte geri alınacak bir karar yok.", 409);
        cs.receipts[idx] = before;
        delete cs.preDecision![id];
        save();
        return before;
      }
      throw new MockHttpError(`Fiş bulunamadı: ${id}`, 404);
    }),

  uploadStatement: async (companyId: string, file: File | null): Promise<OkResponse> => {
    const text = file ? await file.text() : DEMO_STATEMENTS[companyId];
    return respond(() => {
      const cs = companyState(companyId);
      if (!text) throw new MockHttpError("Bu mükellef için demo ekstre tanımlı değil.");
      const rows = parseStatementCsv(text);
      cs.statement = rows;
      cs.statementName = file ? file.name : "demo_ekstre.csv";
      cs.resolutions = {};
      cs.pendingUploadTxId = null;
      save();
      return { ok: true, message: `${rows.length} ekstre satırı yüklendi ve mutabakat çalıştırıldı.` };
    }, 700);
  },

  getReconciliation: (companyId: string): Promise<ReconciliationResult> =>
    respond(() => reconciliationFor(companyId)),

  requestViaWhatsapp: (txId: string): Promise<RequestViaWhatsappResponse> =>
    respond(() => {
      const s = getState();
      for (const company of s.companies) {
        const tx = reconciliationFor(company.id).transactions.find((t) => t.id === txId);
        if (!tx) continue;
        const message = pushMessage(company.id, {
          direction: "outbound",
          delivery: "simulated",
          transactionId: tx.id,
          text: `${formatDate(tx.date)} tarihli ${tx.description} (${tl(tx.amount)}) harcamanızın belgesi eksik. Lütfen seçiniz:`,
          buttons: [
            { id: `upload_receipt:${tx.id}`, label: "Fatura Yükle" },
            { id: `mark_kkeg:${tx.id}`, label: "Şahsi Harcama / KKEG" },
            { id: `mark_lost:${tx.id}`, label: "Fiş Kayıp" },
          ],
        });
        save();
        return { ok: true, message };
      }
      throw new MockHttpError(`İşlem bulunamadı: ${txId}`, 404);
    }),

  getMessages: (companyId: string): Promise<{ messages: WhatsappMessage[] }> =>
    respond(() => ({ messages: companyState(companyId).messages }), 120),

  simulateButton: (input: { companyId: string; transactionId: string; action: WhatsappAction }): Promise<OkResponse> =>
    respond(() => {
      const cs = companyState(input.companyId);
      const tx = reconciliationFor(input.companyId).transactions.find((t) => t.id === input.transactionId);
      if (!tx) throw new MockHttpError(`İşlem bulunamadı: ${input.transactionId}`, 404);
      const what = `${tx.description} (${tl(tx.amount)})`;
      const now = new Date().toISOString();
      const labels: Record<WhatsappAction, string> = {
        upload_receipt: "Fatura Yükle",
        mark_kkeg: "Şahsi Harcama / KKEG",
        mark_lost: "Fiş Kayıp",
      };
      pushMessage(input.companyId, { direction: "inbound", text: labels[input.action] });
      if (input.action === "mark_kkeg") {
        cs.resolutions[tx.id] = { status: "resolved_kkeg", at: now };
        pushMessage(input.companyId, {
          direction: "outbound",
          text: `✅ Teşekkürler. ${what} harcaması "Şahsi Harcama" olarak işaretlendi; gider yazılmayacak (KKEG). Mali müşavirinizin ekranı güncellendi.`,
        });
      } else if (input.action === "mark_lost") {
        cs.resolutions[tx.id] = { status: "resolved_lost", at: now };
        pushMessage(input.companyId, {
          direction: "outbound",
          text: `📝 ${what} için "Fiş Kayıp" beyanınız alındı. Belgesiz harcamada KDV indirimi yapılamaz; mali müşaviriniz değerlendirecek.`,
        });
      } else {
        cs.pendingUploadTxId = tx.id;
        pushMessage(input.companyId, {
          direction: "outbound",
          text: `📷 Lütfen ${what} harcamasına ait fatura/fiş fotoğrafını bu sohbete gönderiniz.`,
        });
      }
      save();
      return { ok: true, message: "Yanıt işlendi." };
    }),

  exportFile: (companyId: string, format: ExportFormat, includePreApproved: boolean, period?: string | null): Promise<ExportedFile> =>
    respond(() => {
      const company = companyBase(companyId);
      const receipts = companyState(companyId).receipts.filter((r) => !period || (r.receiptDate ?? "").startsWith(`${period}-`));
      const { filename, content, mime } = buildExport(company, receipts, format, includePreApproved);
      return { filename, blob: new Blob([content], { type: mime }) };
    }, 500),
};
