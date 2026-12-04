"use client";

import {
  ArrowLeft,
  BadgeCheck,
  Camera,
  CheckCheck,
  FileX,
  Image as ImageIcon,
  Lock,
  MessageCircle,
  Paperclip,
  Phone,
  Reply,
  ScrollText,
  SendHorizontal,
  ShieldCheck,
  Video,
  Webhook,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useApp } from "@/components/app-provider";
import { MockScenarioSelect, validateImage } from "@/components/receipts/receipt-uploader";
import { Badge, Button, Card, CardHeader, EmptyState, ErrorBanner, NoticeBanner, ReceiptStatusBadge } from "@/components/ui";
import { API_URL, USE_MOCK, api, errorText, type MockScenarioKey } from "@/lib/api";
import { PRODUCT_NAME } from "@/lib/config";
import { cn, formatDate, formatTL, formatTime } from "@/lib/format";
import { RECEIPT_STATUS } from "@/lib/labels";
import type { ReceiptAnalysisResult, WhatsappAction, WhatsappButton, WhatsappMessage } from "@/lib/types";
import { useApiData } from "@/lib/use-api-data";

const ACTIONS: WhatsappAction[] = ["upload_receipt", "mark_kkeg", "mark_lost"];

function parseButton(button: WhatsappButton): { action: WhatsappAction; txId: string } | null {
  const [action, txId] = button.id.split(":");
  if (!txId || !ACTIONS.includes(action as WhatsappAction)) return null;
  return { action: action as WhatsappAction, txId };
}

function formatPhone(phone: string) {
  const m = /^\+90(\d{3})(\d{3})(\d{2})(\d{2})$/.exec(phone);
  return m ? `+90 ${m[1]} ${m[2]} ${m[3]} ${m[4]}` : phone;
}

export default function WhatsappPage() {
  const { company, version, refresh, toast, health } = useApp();
  const companyId = company?.id ?? null;

  const messagesQuery = useApiData(companyId, () => api.getWhatsappMessages(companyId!), { version, pollMs: 3000 });
  const reconQuery = useApiData(companyId, () => api.getReconciliation(companyId!), { version, pollMs: 4000 });

  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [scenario, setScenario] = useState<MockScenarioKey>("auto");
  const [pressing, setPressing] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [awaitingTx, setAwaitingTx] = useState<string | null>(null);
  const [lastReceipt, setLastReceipt] = useState<ReceiptAnalysisResult | null>(null);
  // Backend'de mesaj ucu yokken simülatör konuşmasını yerelde tutar (yalnızca bu sekmede).
  const [localLog, setLocalLog] = useState<{ companyId: string; message: WhatsappMessage }[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const previewRef = useRef<string | null>(null);
  const chatRef = useRef<HTMLDivElement>(null);

  const logMissing = messagesQuery.missing;
  const messages = logMissing
    ? localLog.filter((l) => l.companyId === companyId).map((l) => l.message)
    : (messagesQuery.data ?? []);
  const transactions = reconQuery.data?.transactions ?? [];
  const txById = new Map(transactions.map((t) => [t.id, t]));
  const missing = transactions.filter((t) => t.reconciliationStatus === "missing_receipt");

  useEffect(() => {
    chatRef.current?.scrollTo({ top: chatRef.current.scrollHeight, behavior: "smooth" });
  }, [messages.length, sending, companyId]);

  useEffect(
    () => () => {
      if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    },
    [],
  );

  if (!company) return null;

  function pick(next: File | null) {
    if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    previewRef.current = null;
    if (!next) {
      setFile(null);
      setPreview(null);
      return;
    }
    const problem = validateImage(next);
    if (problem) {
      toast({ tone: "error", title: "Fotoğraf gönderilemez", description: problem });
      return;
    }
    previewRef.current = URL.createObjectURL(next);
    setFile(next);
    setPreview(previewRef.current);
  }

  // Muse Glimmer yalnızca "Gönder" tıklanınca çağrılır.
  async function sendPhoto() {
    if (!file || !companyId || sending) return;
    setSending(true);
    try {
      const receipt = await api.analyzeReceipt({ companyId, file, source: "whatsapp_simulator", mockScenario: scenario });
      setLastReceipt(receipt);
      setAwaitingTx(null);
      if (logMissing) {
        const now = Date.now();
        setLocalLog((prev) => [
          ...prev,
          { companyId, message: { id: `local_in_${now}`, direction: "inbound", text: `📷 Fiş fotoğrafı gönderildi (${file.name})`, createdAt: new Date(now).toISOString() } },
          { companyId, message: { id: `local_out_${now}`, direction: "outbound", text: receipt.whatsappAutoReply, createdAt: new Date(now + 1).toISOString() } },
        ]);
      }
      toast({
        tone: receipt.status === "invalid" ? "error" : receipt.status === "needs_review" ? "warning" : "success",
        title: `Mükellef fişi işlendi: ${RECEIPT_STATUS[receipt.status]?.label ?? receipt.status}`,
        description: `${receipt.merchantName} · ${formatTL(receipt.grandTotal)}`,
      });
      pick(null);
      refresh();
    } catch (e) {
      toast({ tone: "error", title: "Fotoğraf işlenemedi", description: errorText(e) });
    } finally {
      setSending(false);
    }
  }

  async function press(button: WhatsappButton) {
    const parsed = parseButton(button);
    if (!parsed || !companyId) return;
    setPressing(button.id);
    try {
      await api.simulateButton({ companyId, transactionId: parsed.txId, action: parsed.action });
      if (parsed.action === "upload_receipt") {
        setAwaitingTx(parsed.txId);
        toast({ tone: "info", title: "Mükellef “Fatura Yükle” dedi", description: "Şimdi ataş simgesinden faturanın fotoğrafını gönderin." });
      } else {
        toast({
          tone: "success",
          title: parsed.action === "mark_kkeg" ? "Şahsi Harcama / KKEG işlendi" : "Fiş Kayıp işlendi",
          description: "Müşavirin mutabakat ekranı canlı güncellendi.",
        });
      }
      refresh();
    } catch (e) {
      toast({ tone: "error", title: "Yanıt işlenemedi", description: errorText(e) });
    } finally {
      setPressing(null);
    }
  }

  async function ask(txId: string) {
    setAsking(txId);
    try {
      await api.requestViaWhatsapp(txId);
      refresh();
    } catch (e) {
      toast({ tone: "error", title: "Mesaj gönderilemedi", description: errorText(e) });
    } finally {
      setAsking(null);
    }
  }

  function buttonState(button: WhatsappButton): { disabled: boolean; note?: string } {
    const parsed = parseButton(button);
    if (!parsed) return { disabled: true };
    const tx = txById.get(parsed.txId);
    if (!tx) return { disabled: transactions.length > 0, note: transactions.length > 0 ? "İşlem artık ekstrede yok" : undefined };
    if (tx.reconciliationStatus !== "missing_receipt") return { disabled: true, note: "Yanıtlandı" };
    return { disabled: false };
  }

  return (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-bold leading-tight tracking-tight text-slate-900">WhatsApp Canlı Simülatör & Log</h1>
          <p className="mt-1 max-w-3xl text-[15px] text-slate-600">
            Telefon görünümü <strong>{company.name}</strong> mükellefinin WhatsApp&apos;ıdır: fiş fotoğrafı gönderin, otomatik uyarıları ve 3 hızlı
            yanıt butonunu deneyin.
          </p>
        </div>
        <Badge tone={health?.whatsappConfigured ? "good" : "warning"} icon={Webhook}>
          {health?.whatsappConfigured ? "WhatsApp Cloud API bağlı" : "Simülatör modu"}
        </Badge>
      </div>

      {logMissing ? (
        <NoticeBanner title="Mesaj günlüğü backend'de henüz hazır değil">
          Fiş fotoğrafı gönderme çalışır; otomatik yanıt bu sekmede yerel olarak gösterilir. “WhatsApp&apos;tan Sor” ve hızlı yanıt butonları için
          backend&apos;e <code className="font-mono">GET /api/whatsapp/messages</code>, <code className="font-mono">request-via-whatsapp</code> ve{" "}
          <code className="font-mono">simulate-button</code> uçları eklenmeli.
        </NoticeBanner>
      ) : (
        messagesQuery.error && <ErrorBanner message={messagesQuery.error} onRetry={messagesQuery.reload} />
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(340px,410px)_1fr]">
        {/* ---------------- Telefon ---------------- */}
        <div>
          <div className="mx-auto w-full max-w-[410px] rounded-[46px] bg-slate-900 p-3 shadow-2xl ring-1 ring-slate-700">
            <div className="flex h-[780px] flex-col overflow-hidden rounded-[36px] bg-white">
              <div className="flex items-center justify-between bg-wa-header px-6 pb-1 pt-3 text-xs font-semibold text-white">
                <span>9:41</span>
                <span className="h-5 w-24 rounded-full bg-black/80" aria-hidden />
                <span>5G ▮▮▮</span>
              </div>
              <div className="flex items-center gap-3 bg-wa-header px-3 pb-3 pt-1 text-white">
                <ArrowLeft className="size-5 shrink-0" aria-hidden />
                <span className="grid size-10 shrink-0 place-items-center rounded-full bg-white text-wa-header">
                  <ShieldCheck className="size-6" aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-1 truncate font-semibold">
                    {PRODUCT_NAME} Mali Müşavirlik <BadgeCheck className="size-4 shrink-0 text-wa-green" aria-label="Onaylı işletme" />
                  </p>
                  <p className="truncate text-xs text-white/80">İşletme hesabı · {sending ? "yazıyor…" : "çevrimiçi"}</p>
                </div>
                <Video className="size-5 shrink-0" aria-hidden />
                <Phone className="size-5 shrink-0" aria-hidden />
              </div>

              <div ref={chatRef} className="wa-wallpaper flex-1 space-y-2 overflow-y-auto px-3 py-4" aria-live="polite">
                <p className="mx-auto w-fit rounded-md bg-[#fff5c4] px-3 py-1.5 text-center text-[11.5px] text-slate-700 shadow-sm">
                  <Lock className="mr-1 inline size-3" aria-hidden />
                  Mesajlar ve fotoğraflar KVKK uyumlu işlenir. TCKN/IBAN maskelenir.
                </p>
                {messages.length === 0 && !sending && (
                  <p className="mx-auto mt-6 w-fit rounded-md bg-white/90 px-3 py-1.5 text-center text-sm text-slate-600 shadow-sm">
                    Henüz mesaj yok. Ataş simgesiyle fiş fotoğrafı gönderin.
                  </p>
                )}
                {messages.map((m, i) => (
                  <ChatMessage
                    key={m.id}
                    message={m}
                    showDate={i === 0 || formatDate(messages[i - 1].createdAt) !== formatDate(m.createdAt)}
                    pressing={pressing}
                    buttonState={buttonState}
                    onPress={press}
                  />
                ))}
                {sending && (
                  <>
                    <div className="flex justify-end">
                      <div className="max-w-[78%] rounded-lg rounded-tr-none bg-wa-out p-1 shadow-sm">
                        {preview && (
                          // eslint-disable-next-line @next/next/no-img-element -- yerel önizleme
                          <img src={preview} alt="Gönderilen fiş" className="max-h-56 rounded-md object-cover opacity-80" />
                        )}
                        <p className="px-2 py-1 text-right text-[11px] text-slate-500">gönderiliyor…</p>
                      </div>
                    </div>
                    <div className="flex">
                      <div className="flex items-center gap-2 rounded-lg rounded-tl-none bg-white px-3 py-2 text-sm text-slate-600 shadow-sm">
                        <span className="flex gap-1" aria-hidden>
                          <span className="size-1.5 animate-bounce rounded-full bg-slate-400" />
                          <span className="size-1.5 animate-bounce rounded-full bg-slate-400 [animation-delay:120ms]" />
                          <span className="size-1.5 animate-bounce rounded-full bg-slate-400 [animation-delay:240ms]" />
                        </span>
                        Muse Glimmer fişi okuyor…
                      </div>
                    </div>
                  </>
                )}
              </div>

              <div className="space-y-2 border-t border-slate-200 bg-[#f0f2f5] p-2.5">
                {awaitingTx && !file && (
                  <p className="rounded-md bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-900 ring-1 ring-emerald-200">
                    📎 {txById.get(awaitingTx)?.description ?? awaitingTx} faturasının fotoğrafını ekleyin
                    {USE_MOCK && " (senaryo “Otomatik” kalırsa eksik işlemle eşleşir)"}.
                  </p>
                )}
                {file && preview && (
                  <div className="flex items-center gap-2 rounded-lg bg-white p-2 shadow-sm">
                    {/* eslint-disable-next-line @next/next/no-img-element -- yerel önizleme */}
                    <img src={preview} alt="" className="size-12 rounded object-cover" />
                    <p className="min-w-0 flex-1 truncate text-sm font-medium">{file.name}</p>
                    {!sending && (
                      <button type="button" onClick={() => pick(null)} className="rounded p-1 text-slate-500 hover:bg-slate-100" aria-label="Fotoğrafı kaldır">
                        <X className="size-4" />
                      </button>
                    )}
                  </div>
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={sending}
                    onClick={() => fileRef.current?.click()}
                    className={cn(
                      "grid size-11 shrink-0 place-items-center rounded-full text-slate-600 hover:bg-slate-200 disabled:opacity-50",
                      awaitingTx && !file && "animate-pulse bg-emerald-100 text-emerald-700",
                    )}
                    aria-label="Fotoğraf ekle"
                  >
                    <Paperclip className="size-5" />
                  </button>
                  <div className="flex h-11 flex-1 items-center gap-2 rounded-full bg-white px-4 text-[15px] text-slate-500">
                    <Camera className="size-4 shrink-0" aria-hidden />
                    <span className="truncate">{file ? "Fotoğraf hazır — gönder" : "Fiş fotoğrafı ekleyin"}</span>
                  </div>
                  <button
                    type="button"
                    disabled={!file || sending}
                    onClick={sendPhoto}
                    className="grid size-11 shrink-0 place-items-center rounded-full bg-wa-header text-white shadow disabled:cursor-not-allowed disabled:opacity-40"
                    aria-label="Gönder"
                  >
                    <SendHorizontal className="size-5" />
                  </button>
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="sr-only"
                    onChange={(e) => {
                      pick(e.target.files?.[0] ?? null);
                      e.target.value = "";
                    }}
                  />
                </div>
              </div>
            </div>
          </div>
          <div className="mx-auto mt-4 max-w-[410px]">
            <MockScenarioSelect value={scenario} onChange={setScenario} disabled={sending} compact />
          </div>
          {lastReceipt && lastReceipt.companyId === company.id && (
            <div className="mx-auto mt-3 flex max-w-[410px] items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">{lastReceipt.merchantName}</p>
                <p className="text-xs text-slate-500">{formatTL(lastReceipt.grandTotal)}</p>
              </div>
              <ReceiptStatusBadge status={lastReceipt.status} />
              <Link href={`/fisler?id=${encodeURIComponent(lastReceipt.id)}`} className="shrink-0 text-sm font-semibold text-brand-700 hover:underline">
                Fişi incele →
              </Link>
            </div>
          )}
        </div>

        {/* ---------------- Müşavir tarafı ---------------- */}
        <div className="min-w-0 space-y-5">
          <Card>
            <CardHeader
              icon={FileX}
              title="Eksik belgeler · WhatsApp'tan sor"
              description="Ekstrede görünen ama fişi gelmeyen harcamalar için 3 butonlu mesaj gönderin"
            />
            {transactions.length === 0 ? (
              <EmptyState
                icon={FileX}
                title="Ekstre yüklenmedi"
                description="Eksik belgeleri görmek için önce Ekstre Mutabakatı ekranından demo ekstreyi yükleyin."
                action={
                  <Link href="/mutabakat" className="font-semibold text-brand-700 hover:underline">
                    Ekstre Mutabakatı’na git →
                  </Link>
                }
              />
            ) : missing.length === 0 ? (
              <p className="px-5 py-6 text-[15px] text-emerald-800">Tüm ekstre satırları eşleşti veya mükellef tarafından yanıtlandı. 🎉</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {missing.map((tx) => (
                  <li key={tx.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold">{tx.description}</p>
                      <p className="text-sm text-slate-500">
                        {formatDate(tx.date)} · ****{tx.cardLast4 ?? "—"} · <span className="font-mono">{tx.id}</span>
                      </p>
                    </div>
                    <span className="font-semibold tabular">{formatTL(tx.amount)}</span>
                    <Button size="sm" variant="success" icon={MessageCircle} loading={asking === tx.id} disabled={asking !== null} onClick={() => ask(tx.id)}>
                      WhatsApp&apos;tan Sor
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <CardHeader
              icon={ScrollText}
              title="Mesaj Günlüğü"
              description={
                logMissing ? "Yerel günlük (backend ucu yok) · en yeni üstte" : "GET /api/whatsapp/messages · en yeni üstte · 3 sn'de bir yenilenir"
              }
              actions={<Badge tone="neutral">{messages.length} mesaj</Badge>}
            />
            {messages.length === 0 ? (
              <EmptyState icon={MessageCircle} title="Mesaj yok" />
            ) : (
              <div className="max-h-[420px] overflow-y-auto">
                <table className="w-full text-[15px]">
                  <thead className="sticky top-0 bg-slate-50 text-left text-[13px] font-semibold uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-5 py-2.5">Saat</th>
                      <th className="px-3 py-2.5">Yön</th>
                      <th className="px-5 py-2.5">Mesaj</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {[...messages].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((m) => (
                      <tr key={m.id}>
                        <td className="whitespace-nowrap px-5 py-2.5 align-top text-sm text-slate-500 tabular">
                          {formatDate(m.createdAt)} {formatTime(m.createdAt)}
                        </td>
                        <td className="px-3 py-2.5 align-top">
                          {m.direction === "inbound" ? <Badge tone="good">Gelen</Badge> : <Badge tone="brand">Giden</Badge>}
                        </td>
                        <td className="px-5 py-2.5 align-top text-sm text-slate-800">
                          {m.text}
                          {m.buttons && m.buttons.length > 0 && (
                            <span className="mt-1 flex flex-wrap gap-1">
                              {m.buttons.map((b) => (
                                <span key={b.id} className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11.5px] text-slate-600">
                                  {b.id}
                                </span>
                              ))}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card className="p-5">
            <div className="grid gap-4 text-[15px] sm:grid-cols-3">
              <div>
                <p className="text-sm text-slate-500">Mükellef numarası</p>
                <p className="font-semibold tabular">{formatPhone(company.whatsappPhone)}</p>
              </div>
              <div>
                <p className="text-sm text-slate-500">Webhook</p>
                <p className="truncate font-mono text-sm">{API_URL}/api/webhook/whatsapp</p>
              </div>
              <div>
                <p className="text-sm text-slate-500">Bağlantı</p>
                <p className="font-semibold">
                  {health?.whatsappConfigured ? "Meta WhatsApp Cloud API" : USE_MOCK ? "Tarayıcı içi mock" : "Simülatör (DB log)"}
                </p>
              </div>
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}

function ChatMessage({
  message,
  showDate,
  pressing,
  buttonState,
  onPress,
}: {
  message: WhatsappMessage;
  showDate: boolean;
  pressing: string | null;
  buttonState: (b: WhatsappButton) => { disabled: boolean; note?: string };
  onPress: (b: WhatsappButton) => void;
}) {
  const inbound = message.direction === "inbound";
  const isPhoto = inbound && message.text.startsWith("📷");
  return (
    <>
      {showDate && (
        <p className="mx-auto w-fit rounded-md bg-white/90 px-2.5 py-1 text-[11.5px] font-medium text-slate-600 shadow-sm">
          {formatDate(message.createdAt)}
        </p>
      )}
      <div className={cn("flex", inbound ? "justify-end" : "justify-start")}>
        <div className="max-w-[82%]">
          <div
            className={cn(
              "rounded-lg px-2.5 pb-1 pt-1.5 text-[14.5px] leading-snug text-slate-900 shadow-sm",
              inbound ? "rounded-tr-none bg-wa-out" : "rounded-tl-none bg-white",
            )}
          >
            {isPhoto && (
              <div className="mb-1 grid h-28 w-48 place-items-center rounded-md bg-slate-300/60 text-slate-600">
                <ImageIcon className="size-8" aria-hidden />
              </div>
            )}
            <p className="whitespace-pre-wrap">{message.text}</p>
            <p className="mt-0.5 flex items-center justify-end gap-1 text-[11px] text-slate-500">
              {formatTime(message.createdAt)}
              {inbound && <CheckCheck className="size-3.5 text-sky-500" aria-hidden />}
            </p>
          </div>
          {message.buttons && message.buttons.length > 0 && (
            <div className="mt-1 space-y-1">
              {message.buttons.map((b) => {
                const state = buttonState(b);
                return (
                  <button
                    key={b.id}
                    type="button"
                    disabled={state.disabled || pressing !== null}
                    onClick={() => onPress(b)}
                    className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-white py-2 text-[14.5px] font-semibold text-sky-600 shadow-sm transition hover:bg-sky-50 disabled:cursor-not-allowed disabled:text-slate-400"
                  >
                    <Reply className="size-4" aria-hidden />
                    {pressing === b.id ? "Gönderiliyor…" : b.label}
                  </button>
                );
              })}
              {message.buttons.some((b) => buttonState(b).note) && (
                <p className="text-center text-[11px] text-slate-500">{message.buttons.map((b) => buttonState(b).note).find(Boolean)}</p>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
