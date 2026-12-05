"use client";

import { History, PencilLine, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { api, errorText } from "@/lib/api";
import { cn, formatDateTime, formatTL } from "@/lib/format";
import { CATEGORY_LABEL, DOCUMENT_LABEL, PAYMENT_LABEL } from "@/lib/labels";
import type {
  CorrectionField,
  DocumentType,
  LineCategory,
  PaymentMethod,
  ReceiptAnalysisResult,
  ReceiptCorrectionEntry,
  ReceiptCorrectionRequest,
} from "@/lib/types";
import { useApp } from "../app-provider";
import { Badge, Button, Modal, ReceiptStatusBadge } from "../ui";

const FIELD_LABEL: Record<CorrectionField, string> = {
  documentType: "Belge türü",
  merchantName: "Satıcı adı",
  merchantVkn: "Satıcı VKN",
  receiptNo: "Fiş no",
  receiptDate: "Tarih",
  plateDetected: "Plaka",
  paymentMethod: "Ödeme şekli",
  cardLast4: "Kart",
  lineItems: "Kalemler",
};

const VAT_RATES = [20, 10, 1, 0, 18, 8];

const inputClass =
  "h-10 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 text-[15px] focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-200 disabled:bg-gri-50 disabled:text-gri-500";

interface LineForm {
  description: string;
  quantity: string;
  grossAmount: string;
  vatRate: number;
  category: LineCategory;
}

interface FormState {
  documentType: DocumentType;
  merchantName: string;
  merchantVkn: string;
  receiptNo: string;
  receiptDate: string;
  plateDetected: string;
  paymentMethod: PaymentMethod;
  cardLast4: string;
  lines: LineForm[];
}

const amountText = (n: number) => n.toFixed(2).replace(".", ",");

/** "1.234,56", "1234,56" ve "1234.56" kabul edilir; geçersizse null. */
function parseAmount(raw: string): number | null {
  const t = raw.trim().replace(/\s/g, "");
  if (!t) return null;
  const normalized = t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t;
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null;
  return Number(normalized);
}

function formOf(r: ReceiptAnalysisResult): FormState {
  return {
    documentType: r.documentType,
    merchantName: r.merchantName ?? "",
    merchantVkn: r.merchantVkn ?? "",
    receiptNo: r.receiptNo ?? "",
    receiptDate: r.receiptDate ?? "",
    plateDetected: r.plateDetected ?? "",
    paymentMethod: r.paymentMethod,
    cardLast4: r.cardLast4 ?? "",
    lines: r.lineItems.map((l) => ({
      description: l.description,
      quantity: String(l.quantity ?? 1),
      grossAmount: amountText(l.grossAmount),
      vatRate: l.vatRate,
      category: (l.category in CATEGORY_LABEL ? l.category : "other") as LineCategory,
    })),
  };
}

/** Yalnız değişen alanlardan istek gövdesi; geçersiz girişte hata metni. */
function buildRequest(r: ReceiptAnalysisResult, f: FormState, note: string): { body: ReceiptCorrectionRequest; error: string | null } {
  const body: ReceiptCorrectionRequest = {};
  const text = (v: string) => v.trim();
  if (f.documentType !== r.documentType) body.documentType = f.documentType;
  if (text(f.merchantName) !== r.merchantName) body.merchantName = text(f.merchantName);
  if (text(f.merchantVkn) !== r.merchantVkn) body.merchantVkn = text(f.merchantVkn);
  if (text(f.receiptNo) !== r.receiptNo) body.receiptNo = text(f.receiptNo);
  if (f.receiptDate !== r.receiptDate) body.receiptDate = f.receiptDate;
  const plate = text(f.plateDetected).toLocaleUpperCase("tr-TR") || null;
  if (plate !== (r.plateDetected ?? null)) body.plateDetected = plate;
  if (f.paymentMethod !== r.paymentMethod) body.paymentMethod = f.paymentMethod;
  const card = text(f.cardLast4) || null;
  if (card !== (r.cardLast4 ?? null)) {
    if (card && !/^\d{4}$/.test(card)) return { body, error: "Kart için son 4 haneyi yazın." };
    body.cardLast4 = card;
  }

  const lines = [];
  for (const [i, l] of f.lines.entries()) {
    const gross = parseAmount(l.grossAmount);
    const qty = l.quantity.trim() ? Number(l.quantity.replace(",", ".")) : null;
    if (!l.description.trim()) return { body, error: `${i + 1}. satırın açıklaması boş.` };
    if (gross === null) return { body, error: `${i + 1}. satırın tutarı geçersiz (ör. 1.234,56).` };
    if (qty !== null && (!Number.isFinite(qty) || qty <= 0)) return { body, error: `${i + 1}. satırın miktarı geçersiz.` };
    lines.push({ description: l.description.trim(), quantity: qty, grossAmount: gross, vatRate: l.vatRate, category: l.category });
  }
  if (lines.length === 0) return { body, error: "En az bir kalem olmalı." };
  const before = r.lineItems.map((l) => ({ description: l.description, quantity: l.quantity ?? 1, grossAmount: l.grossAmount, vatRate: l.vatRate, category: l.category }));
  const after = lines.map((l) => ({ ...l, quantity: l.quantity ?? 1 }));
  if (JSON.stringify(before) !== JSON.stringify(after)) body.lineItems = lines;

  if (note.trim()) body.accountantNote = note.trim();
  return { body, error: null };
}

/**
 * Yapay zekânın yanlış okuduğu alanları düzeltme (#33). Önizlemede vergi motorunun yeni sonucu gösterilir; Muse çağrılmaz.
 * Karar verilmiş fişte görünmez (önce karar geri alınır).
 */
export function ReceiptCorrectionButton({ receipt }: { receipt: ReceiptAnalysisResult }) {
  const [open, setOpen] = useState(false);
  if (receipt.status === "approved" || receipt.status === "rejected") return null;
  return (
    <>
      <Button variant="secondary" icon={PencilLine} onClick={() => setOpen(true)} title="Yanlış okunan alanı düzelt">
        Düzelt
      </Button>
      {open && <CorrectionModal receipt={receipt} onClose={() => setOpen(false)} />}
    </>
  );
}

function CorrectionModal({ receipt, onClose }: { receipt: ReceiptAnalysisResult; onClose: () => void }) {
  const { refresh, toast } = useApp();
  const [form, setFormState] = useState<FormState>(() => formOf(receipt));
  const [note, setNote] = useState("");
  const [preview, setPreview] = useState<ReceiptAnalysisResult | null>(null);
  const [busy, setBusy] = useState<null | "preview" | "save">(null);
  const [error, setError] = useState<string | null>(null);
  const locked = receipt.extractionMethod === "qr" || receipt.extractionMethod === "qr+ai" || receipt.extractionMethod === "xml";

  function setForm(update: (f: FormState) => FormState) {
    setFormState(update);
    setPreview(null);
    setError(null);
  }
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }));
  const setLine = (i: number, patch: Partial<LineForm>) =>
    setForm((f) => ({ ...f, lines: f.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }));

  async function run(save: boolean) {
    const { body, error: invalid } = buildRequest(receipt, form, note);
    if (invalid) return setError(invalid);
    if (Object.keys(body).filter((k) => k !== "accountantNote").length === 0) return setError("Henüz bir alanı değiştirmediniz.");
    setBusy(save ? "save" : "preview");
    setError(null);
    try {
      const result = await api.correctReceipt(receipt.id, body, !save);
      if (!save) {
        setPreview(result);
      } else {
        toast({ tone: "success", title: "Fiş düzeltildi", description: "Vergi ayrımı ve yevmiye yeniden hesaplandı." });
        refresh();
        onClose();
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  }

  const field = (label: string, input: React.ReactNode, hint?: string) => (
    <label className="block min-w-0 text-sm">
      <span className="mb-1 block font-medium text-gri-700">{label}</span>
      {input}
      {hint && <span className="mt-0.5 block text-xs text-gri-500">{hint}</span>}
    </label>
  );
  const lockedHint = locked ? "GİB karekodundan / e-Fatura dosyasından okundu" : undefined;

  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      dismissable={busy === null}
      icon={PencilLine}
      title="Okunan alanları düzelt"
      description="Vergi ayrımı, KKEG, 12.000 TL sınırı, mükerrer kontrolü ve yevmiye düzeltilmiş veriyle kodla yeniden hesaplanır. Yapay zekâ tekrar çağrılmaz."
    >
      <div className="space-y-5 p-5">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {field("Satıcı adı", <input className={inputClass} value={form.merchantName} onChange={(e) => set("merchantName", e.target.value)} />)}
          {field(
            "Satıcı VKN / TCKN",
            <input className={inputClass} inputMode="numeric" disabled={locked} value={form.merchantVkn} onChange={(e) => set("merchantVkn", e.target.value)} />,
            lockedHint,
          )}
          {field("Fiş / fatura no", <input className={inputClass} disabled={locked} value={form.receiptNo} onChange={(e) => set("receiptNo", e.target.value)} />)}
          {field("Tarih", <input type="date" className={inputClass} disabled={locked} value={form.receiptDate} onChange={(e) => set("receiptDate", e.target.value)} />)}
          {field(
            "Belge türü",
            <select className={inputClass} disabled={locked} value={form.documentType} onChange={(e) => set("documentType", e.target.value as DocumentType)}>
              {(Object.keys(DOCUMENT_LABEL) as DocumentType[]).map((k) => (
                <option key={k} value={k}>
                  {DOCUMENT_LABEL[k]}
                </option>
              ))}
            </select>,
          )}
          {field("Plaka", <input className={inputClass} placeholder="Yok" value={form.plateDetected} onChange={(e) => set("plateDetected", e.target.value)} />)}
          {field(
            "Ödeme şekli",
            <select className={inputClass} value={form.paymentMethod} onChange={(e) => set("paymentMethod", e.target.value as PaymentMethod)}>
              {(Object.keys(PAYMENT_LABEL) as PaymentMethod[]).map((k) => (
                <option key={k} value={k}>
                  {PAYMENT_LABEL[k]}
                </option>
              ))}
            </select>,
            "Kart girilirse şirket kartı mı şahsi mi, mükellefin kart listesine göre belirlenir.",
          )}
          {field(
            "Kart (son 4)",
            <input className={inputClass} inputMode="numeric" maxLength={4} placeholder="Yok" value={form.cardLast4} onChange={(e) => set("cardLast4", e.target.value)} />,
          )}
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="text-sm font-semibold text-lacivert-950">Kalemler (KDV dahil tutar)</p>
            {!locked && (
              <Button
                size="sm"
                variant="ghost"
                icon={Plus}
                onClick={() => setForm((f) => ({ ...f, lines: [...f.lines, { description: "", quantity: "1", grossAmount: "", vatRate: 20, category: "other" }] }))}
              >
                Satır ekle
              </Button>
            )}
          </div>
          {locked && <p className="mb-2 text-xs text-gri-500">Tutarlar GİB karekodundan / e-Fatura dosyasından okundu; değiştirilemez.</p>}
          <div className="overflow-x-auto rounded-lg ring-1 ring-inset ring-gri-200">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="bg-gri-50 text-left text-xs font-semibold text-gri-600">
                <tr>
                  <th className="px-2 py-2">Açıklama</th>
                  <th className="w-20 px-2 py-2">Miktar</th>
                  <th className="w-32 px-2 py-2">Tutar (TL)</th>
                  <th className="w-24 px-2 py-2">KDV</th>
                  <th className="w-36 px-2 py-2">Kategori</th>
                  <th className="w-10 px-2 py-2" aria-label="Sil" />
                </tr>
              </thead>
              <tbody className="divide-y divide-gri-100">
                {form.lines.map((l, i) => (
                  <tr key={i}>
                    <td className="px-2 py-1.5">
                      <input className={inputClass} disabled={locked} value={l.description} aria-label={`${i + 1}. satır açıklama`} onChange={(e) => setLine(i, { description: e.target.value })} />
                    </td>
                    <td className="px-2 py-1.5">
                      <input className={inputClass} disabled={locked} inputMode="decimal" value={l.quantity} aria-label={`${i + 1}. satır miktar`} onChange={(e) => setLine(i, { quantity: e.target.value })} />
                    </td>
                    <td className="px-2 py-1.5">
                      <input
                        className={cn(inputClass, "text-right tabular")}
                        disabled={locked}
                        inputMode="decimal"
                        value={l.grossAmount}
                        aria-label={`${i + 1}. satır tutar`}
                        onChange={(e) => setLine(i, { grossAmount: e.target.value })}
                      />
                    </td>
                    <td className="px-2 py-1.5">
                      <select className={inputClass} disabled={locked} value={l.vatRate} aria-label={`${i + 1}. satır KDV oranı`} onChange={(e) => setLine(i, { vatRate: Number(e.target.value) })}>
                        {VAT_RATES.map((r) => (
                          <option key={r} value={r}>
                            %{r}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-2 py-1.5">
                      <select className={inputClass} disabled={locked} value={l.category} aria-label={`${i + 1}. satır kategori`} onChange={(e) => setLine(i, { category: e.target.value as LineCategory })}>
                        {Object.entries(CATEGORY_LABEL).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-2 py-1.5 text-center">
                      {!locked && form.lines.length > 1 && (
                        <button
                          type="button"
                          className="rounded-md p-1.5 text-gri-500 hover:bg-gri-100 hover:text-red-700"
                          aria-label={`${i + 1}. satırı sil`}
                          onClick={() => setForm((f) => ({ ...f, lines: f.lines.filter((_, j) => j !== i) }))}
                        >
                          <Trash2 className="size-4" aria-hidden />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-1 text-xs text-gri-500">Alkol ve şahsi harcama kategorisindeki satırlar KKEG&apos;ye ayrılır. Toplamlar satırlardan hesaplanır.</p>
        </div>

        {field(
          "Düzeltme notu (isteğe bağlı)",
          <input className={inputClass} maxLength={500} placeholder="Ör. Plaka yanlış okunmuş" value={note} onChange={(e) => setNote(e.target.value)} />,
        )}

        {preview && <PreviewPanel before={receipt} after={preview} />}
        {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}

        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={busy !== null}>
            Vazgeç
          </Button>
          {preview ? (
            <Button loading={busy === "save"} disabled={busy !== null} onClick={() => run(true)}>
              Düzeltmeyi kaydet
            </Button>
          ) : (
            <Button loading={busy === "preview"} disabled={busy !== null} onClick={() => run(false)}>
              Önizle
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}

function PreviewPanel({ before, after }: { before: ReceiptAnalysisResult; after: ReceiptAnalysisResult }) {
  const rows: Array<[string, number, number]> = [
    ["Toplam", before.grandTotal, after.grandTotal],
    ["Gider (matrah)", before.deductibleExpense, after.deductibleExpense],
    ["İndirilecek KDV", before.deductibleVat, after.deductibleVat],
    ["KKEG", before.kkegTotal, after.kkegTotal],
  ];
  const issues = after.flags.filter((f) => f.severity === "warning" || f.severity === "error");
  return (
    <div className="rounded-xl bg-gri-50 p-4 ring-1 ring-inset ring-gri-200">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-semibold text-lacivert-950">Önizleme:</span>
        <ReceiptStatusBadge status={before.status} />
        <span aria-hidden>→</span>
        <ReceiptStatusBadge status={after.status} />
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {rows.map(([label, a, b]) => (
          <div key={label} className="rounded-lg bg-white px-3 py-2 ring-1 ring-inset ring-gri-200">
            <dt className="text-xs text-gri-500">{label}</dt>
            <dd className={cn("font-semibold tabular", a !== b ? "text-lacivert-950" : "text-gri-600")}>
              {formatTL(b)}
              {a !== b && <span className="ml-1 text-xs font-normal text-gri-500 line-through">{formatTL(a)}</span>}
            </dd>
          </div>
        ))}
      </dl>
      {issues.length > 0 ? (
        <ul className="mt-3 space-y-1 text-sm">
          {issues.map((f) => (
            <li key={f.code} className="flex gap-2">
              <Badge tone={f.severity === "error" ? "critical" : "warning"}>{f.severity === "error" ? "Hata" : "Uyarı"}</Badge>
              <span className="text-gri-700">{f.message}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-sm text-gri-700">Uyarı kalmadı; belge ön onay havuzuna geçer.</p>
      )}
    </div>
  );
}

function valueText(field: CorrectionField, v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  if (field === "lineItems" && Array.isArray(v)) return `${v.length} kalem`;
  if (field === "documentType") return DOCUMENT_LABEL[v as DocumentType] ?? String(v);
  if (field === "paymentMethod") return PAYMENT_LABEL[v as PaymentMethod] ?? String(v);
  return String(v);
}

/** Denetim izi: yapay zekânın okuduğu değer → müşavirin girdiği değer. */
export function CorrectionHistory({ corrections }: { corrections: ReceiptCorrectionEntry[] }) {
  if (corrections.length === 0) return null;
  return (
    <div className="rounded-xl bg-white p-4 ring-1 ring-inset ring-cizgi">
      <p className="flex items-center gap-2 text-sm font-semibold text-lacivert-950">
        <History className="size-4 text-gri-500" aria-hidden /> Düzeltme geçmişi
      </p>
      <ul className="mt-2 space-y-1.5 text-sm text-gri-700">
        {corrections.map((c, i) => (
          <li key={`${c.at}-${c.field}-${i}`}>
            <span className="font-medium text-lacivert-950">{FIELD_LABEL[c.field] ?? c.field}:</span> <span className="line-through text-gri-500">{valueText(c.field, c.from)}</span>{" "}
            → {valueText(c.field, c.to)}
            <span className="block text-xs text-gri-500">
              {[c.by, formatDateTime(c.at), c.note && `“${c.note}”`].filter(Boolean).join(" · ")}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
