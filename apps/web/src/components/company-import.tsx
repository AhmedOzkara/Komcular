"use client";

import { FileSpreadsheet, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { useApp } from "@/components/app-provider";
import { Badge, Button, Modal } from "@/components/ui";
import { USE_MOCK, api, errorText } from "@/lib/api";
import type { CompanyImportResult } from "@/lib/types";

const ACTION = {
  create: { label: "Yeni", tone: "good" },
  update: { label: "Güncelleme", tone: "brand" },
  skip: { label: "Atlanacak", tone: "warning" },
} as const;

/**
 * Mükellef listesini Excel / CSV'den içe alma (yol haritası 3.5). Önce önizleme gösterilir; müşavir onaylayınca kaydedilir.
 * Eleman profilinde ve mock modda görünmez.
 */
export function CompanyImportButton() {
  const { me, refresh, toast } = useApp();
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<CompanyImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  if (USE_MOCK || !me || me.role === "staff") return null;

  function close() {
    if (busy) return;
    setOpen(false);
    setFile(null);
    setPreview(null);
  }

  async function run(dryRun: boolean) {
    if (!file || busy) return;
    setBusy(true);
    try {
      const result = await api.importCompanies(file, dryRun);
      if (dryRun) setPreview(result);
      else {
        toast({ tone: "success", title: "Mükellefler içe alındı", description: `${result.created} yeni, ${result.updated} güncellendi, ${result.skipped} atlandı.` });
        refresh();
        setBusy(false);
        close();
        return;
      }
    } catch (e) {
      toast({ tone: "error", title: "Dosya okunamadı", description: errorText(e) });
    }
    setBusy(false);
  }

  return (
    <>
      <Button variant="secondary" icon={FileSpreadsheet} onClick={() => setOpen(true)}>
        Excel&apos;den içe al
      </Button>
      <Modal
        open={open}
        onClose={close}
        dismissable={!busy}
        icon={FileSpreadsheet}
        title="Mükellef listesini içe al"
        description="Muhasebe programınızdan aldığınız Excel ya da CSV listesi. Önce önizleme gösterilir."
      >
        <div className="space-y-4 p-5">
          <p className="text-sm text-gri-700">
            Gerekli sütunlar: <strong>Unvan</strong>, <strong>VKN</strong>; yeni mükellef için <strong>NACE</strong> ve <strong>Defter türü</strong> (Bilanço / İşletme).
            İsteğe bağlı: Faaliyet, WhatsApp (birden çok numara “;” ile), Kart (son 4 hane). Kayıtlı VKN güncellenir; numaraları korunur.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <input
              ref={input}
              type="file"
              accept=".xlsx,.xls,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
              className="sr-only"
              onChange={(e) => {
                setFile(e.target.files?.[0] ?? null);
                setPreview(null);
              }}
            />
            <Button variant="secondary" icon={Upload} disabled={busy} onClick={() => input.current?.click()}>
              Dosya seç
            </Button>
            <span className="min-w-0 truncate text-sm text-gri-600">{file?.name ?? "Dosya seçilmedi"}</span>
          </div>

          {preview && (
            <div>
              <p className="text-sm font-semibold text-lacivert-950">
                {preview.created} yeni · {preview.updated} güncelleme · {preview.skipped} atlanacak
              </p>
              <div className="mt-2 max-h-64 overflow-y-auto rounded-lg ring-1 ring-inset ring-gri-200">
                <table className="w-full text-sm">
                  <tbody className="divide-y divide-gri-100">
                    {preview.rows.map((r) => (
                      <tr key={r.row}>
                        <td className="px-3 py-2 text-gri-500 tabular">{r.row}</td>
                        <td className="px-3 py-2">
                          <span className="font-medium text-lacivert-950">{r.name || "—"}</span>
                          <span className="block text-xs text-gri-500">{r.vkn || "VKN yok"}</span>
                          {r.reason && <span className="block text-xs text-uyari-yazi">{r.reason}</span>}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <Badge tone={ACTION[r.action].tone}>{ACTION[r.action].label}</Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={close} disabled={busy}>
              Vazgeç
            </Button>
            {preview ? (
              <Button loading={busy} disabled={preview.created + preview.updated === 0} onClick={() => run(false)}>
                İçe al ({preview.created + preview.updated})
              </Button>
            ) : (
              <Button loading={busy} disabled={!file} onClick={() => run(true)}>
                Önizle
              </Button>
            )}
          </div>
        </div>
      </Modal>
    </>
  );
}
