"use client";

import { Phone, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useApp } from "@/components/app-provider";
import { Button, Modal } from "@/components/ui";
import { USE_MOCK, api, errorText } from "@/lib/api";
import type { Company } from "@/lib/types";

const MAX_PHONES = 10;
type Row = { phone: string; label: string };

/**
 * Mükellefe tanımlı WhatsApp numaraları (ilki ana numara). Bu numaraların herhangi birinden gelen belge mükellefe
 * işlenir; hatırlatmalar ve eksik belge talepleri ana numaraya gider. Mock modda düzenleme yok.
 */
export function WhatsappPhonesEditor({ company }: { company: Company }) {
  const { refresh, toast } = useApp();
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  const [saving, setSaving] = useState(false);

  if (USE_MOCK) return null;

  function start() {
    const current = company.whatsappPhones?.length
      ? company.whatsappPhones
      : company.whatsappPhone
        ? [{ phone: company.whatsappPhone, label: null }]
        : [];
    setRows(current.length ? current.map((p) => ({ phone: p.phone, label: p.label ?? "" })) : [{ phone: "", label: "" }]);
    setOpen(true);
  }

  const update = (i: number, patch: Partial<Row>) => setRows((list) => list.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  async function save() {
    if (saving) return;
    setSaving(true);
    try {
      const phones = rows.filter((r) => r.phone.trim()).map((r) => ({ phone: r.phone.trim(), label: r.label.trim() || null }));
      await api.saveCompany({ id: company.id, whatsappPhones: phones });
      toast({ tone: "success", title: "WhatsApp numaraları kaydedildi", description: `${phones.length} numara tanımlı.` });
      setOpen(false);
      refresh();
    } catch (e) {
      toast({ tone: "error", title: "Kaydedilemedi", description: errorText(e) });
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Button size="sm" variant="ghost" icon={Phone} onClick={start}>
        Numaraları düzenle
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        dismissable={!saving}
        icon={Phone}
        title="WhatsApp numaraları"
        description="Bu numaralardan gelen fiş, fatura ve ekstreler bu mükellefe işlenir. İlk numara ana numaradır: hatırlatmalar oraya gider."
      >
        <div className="space-y-3 p-5">
          {rows.map((r, i) => (
            <div key={i} className="flex items-end gap-2">
              <label className="flex-1 text-[13px] font-semibold text-gri-600">
                {i === 0 ? "Ana numara" : `Numara ${i + 1}`}
                <input
                  type="tel"
                  value={r.phone}
                  onChange={(e) => update(i, { phone: e.target.value })}
                  placeholder="0555 111 22 33"
                  className="mt-1 h-10 w-full rounded-lg border border-gri-300 bg-white px-3 text-[15px] font-normal text-lacivert-950"
                />
              </label>
              <label className="w-40 text-[13px] font-semibold text-gri-600">
                Kim kullanıyor
                <input
                  value={r.label}
                  maxLength={40}
                  onChange={(e) => update(i, { label: e.target.value })}
                  placeholder="ör. Şoför"
                  className="mt-1 h-10 w-full rounded-lg border border-gri-300 bg-white px-3 text-[15px] font-normal text-lacivert-950"
                />
              </label>
              <button
                type="button"
                onClick={() => setRows((list) => list.filter((_, j) => j !== i))}
                className="mb-0.5 rounded-lg p-2.5 text-gri-600 hover:bg-hata-zemin hover:text-hata-yazi"
                aria-label={`${i + 1}. numarayı sil`}
              >
                <Trash2 className="size-4" aria-hidden />
              </button>
            </div>
          ))}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <Button
              size="sm"
              variant="secondary"
              icon={Plus}
              disabled={rows.length >= MAX_PHONES}
              onClick={() => setRows((list) => [...list, { phone: "", label: "" }])}
            >
              Numara ekle
            </Button>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={() => setOpen(false)} disabled={saving}>
                Vazgeç
              </Button>
              <Button loading={saving} onClick={save}>
                Kaydet
              </Button>
            </div>
          </div>
        </div>
      </Modal>
    </>
  );
}
