"use client";

import { BellRing, Building2, ChevronDown, FileClock, FileX, Inbox, Send, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { useApp } from "@/components/app-provider";
import { Badge, Button, Card, CardHeader, ErrorBanner, Spinner } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { cn, formatDateTime } from "@/lib/format";
import type { Tone } from "@/lib/labels";
import type { ReminderKind, ReminderSuggestion } from "@/lib/types";
import { useApiData } from "@/lib/use-api-data";

const KIND_ICON: Record<ReminderKind, LucideIcon> = {
  missing_receipts: FileX,
  statement_missing: FileClock,
  no_documents: Inbox,
};
const PRIORITY: Record<ReminderSuggestion["priority"], { label: string; tone: Tone }> = {
  high: { label: "Öncelikli", tone: "critical" },
  medium: { label: "Orta", tone: "warning" },
  low: { label: "Düşük", tone: "neutral" },
};

/**
 * Hatırlatma önerileri (yol haritası 2.1): sistem önerir, müşavir mesajı okuyup isterse düzeltir ve tek tıkla
 * WhatsApp'tan gönderir. Hiçbir hatırlatma kendiliğinden gitmez. `companyId` verilmezse tüm mükellefler listelenir.
 */
export function RemindersCard({ companyId, className }: { companyId?: string; className?: string }) {
  const { version, refresh, toast } = useApp();
  const query = useApiData(companyId ?? "all", () => api.getReminders(companyId), { version });
  const suggestions = query.data?.suggestions ?? [];

  // Mock modda veya eski backend'de bu uç yoksa kart hiç görünmez.
  if (query.missing) return null;
  if (!companyId && !query.loading && !query.error && suggestions.length === 0) return null;

  return (
    <Card className={className}>
      <CardHeader
        icon={BellRing}
        title="Hatırlatma önerileri"
        description={
          companyId
            ? "Sistem önerir, siz gönderirsiniz. Mesajı göndermeden önce değiştirebilirsiniz."
            : "Mükelleflerden istenmesi gerekenler. Sistem önerir, siz tek tıkla gönderirsiniz."
        }
      />
      {query.error && (
        <div className="px-5 pt-4">
          <ErrorBanner message={query.error} onRetry={query.reload} />
        </div>
      )}
      {query.loading ? (
        <Spinner />
      ) : suggestions.length === 0 ? (
        <p className="px-5 py-6 text-[15px] text-gri-600">Şu an önerilen hatırlatma yok; mükelleften beklenen belge görünmüyor.</p>
      ) : (
        <ul className="divide-y divide-gri-100">
          {suggestions.map((s) => (
            <ReminderRow
              key={`${s.id}:${s.message}`}
              suggestion={s}
              showCompany={!companyId}
              onSent={(ok, note) => {
                toast(
                  ok
                    ? { tone: "success", title: "Hatırlatma gönderildi", description: `${s.companyName}: ${s.title.toLocaleLowerCase("tr-TR")}` }
                    : { tone: "error", title: "Hatırlatma gönderilemedi", description: note },
                );
                refresh();
              }}
            />
          ))}
        </ul>
      )}
    </Card>
  );
}

function ReminderRow({
  suggestion: s,
  showCompany,
  onSent,
}: {
  suggestion: ReminderSuggestion;
  showCompany: boolean;
  onSent: (ok: boolean, note?: string) => void;
}) {
  const { toast } = useApp();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(s.message);
  const [sending, setSending] = useState(false);
  const Icon = KIND_ICON[s.kind];
  const priority = PRIORITY[s.priority];

  async function send() {
    if (sending) return;
    setSending(true);
    try {
      const res = await api.sendReminder({ companyId: s.companyId, kind: s.kind, text: text === s.message ? undefined : text });
      onSent(res.ok, res.message.deliveryError ?? undefined);
    } catch (e) {
      toast({ tone: "error", title: "Hatırlatma gönderilemedi", description: errorText(e) });
    } finally {
      setSending(false);
    }
  }

  return (
    <li className="px-5 py-4">
      <div className="flex flex-wrap items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-gri-100 text-gri-700 ring-1 ring-inset ring-gri-200">
          <Icon className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-semibold text-lacivert-950">{s.title}</p>
            <Badge tone={priority.tone}>{priority.label}</Badge>
          </div>
          {showCompany && (
            <p className="mt-0.5 flex items-center gap-1 text-sm font-medium text-lacivert-700">
              <Building2 className="size-3.5" aria-hidden /> {s.companyName}
            </p>
          )}
          <p className="mt-0.5 text-sm text-gri-600">{s.reason}</p>
          {s.lastSentAt && <p className="mt-0.5 text-[13px] text-gri-500">Son hatırlatma: {formatDateTime(s.lastSentAt)}</p>}
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="ghost" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
            Mesaj <ChevronDown className={cn("size-4 transition", open && "rotate-180")} aria-hidden />
          </Button>
          <Button
            size="sm"
            icon={Send}
            loading={sending}
            disabled={!s.canSend || !text.trim()}
            title={s.blockedReason ?? undefined}
            onClick={send}
          >
            Gönder
          </Button>
        </div>
      </div>
      {!s.canSend && s.blockedReason && <p className="mt-2 pl-[52px] text-sm font-medium text-hata-yazi">{s.blockedReason}</p>}
      {open && (
        <div className="mt-3 pl-[52px]">
          <label className="block text-[13px] font-semibold text-gri-600" htmlFor={`msg-${s.id}`}>
            Mükellefe gidecek WhatsApp mesajı
          </label>
          <textarea
            id={`msg-${s.id}`}
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={1000}
            rows={Math.min(10, text.split("\n").length + 1)}
            disabled={sending}
            className="mt-1 w-full rounded-lg border border-gri-300 bg-white p-3 text-[14px] leading-relaxed text-lacivert-950 hover:border-gri-400"
          />
          <div className="mt-1 flex flex-wrap justify-between gap-2 text-[13px] text-gri-500">
            <span>
              {s.needsTemplate
                ? "Mükelleften son 24 saatte mesaj gelmedi: gerçek WhatsApp'ta Meta onaylı hatırlatma şablonuyla gider (mesaj başına yaklaşık 0,001 $)."
                : "Mükellef son 24 saatte yazdı: yanıt penceresi açık, mesaj ücretsiz gider."}
            </span>
            {text !== s.message && (
              <button type="button" className="font-semibold text-lacivert-700 hover:underline" onClick={() => setText(s.message)}>
                Önerilen metne dön
              </button>
            )}
          </div>
        </div>
      )}
    </li>
  );
}
