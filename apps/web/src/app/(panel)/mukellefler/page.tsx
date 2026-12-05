"use client";

import { ArrowRight, Building2, Eye, FileX, OctagonX, Search, SearchX, ShieldCheck, Users, X, type LucideIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useApp } from "@/components/app-provider";
import { RemindersCard } from "@/components/reminders-card";
import { Button, Card, CardHeader, EmptyState, PageHeader } from "@/components/ui";
import { openWork, searchKey } from "@/lib/company";
import { cn } from "@/lib/format";
import { LEDGER_LABEL } from "@/lib/labels";
import type { Company } from "@/lib/types";

/** Portföy ekranı: müşavirin tüm mükellefleri, en çok iş bekleyen en üstte. */
export default function CompaniesPage() {
  const { companies, company: active, setCompanyId } = useApp();
  const router = useRouter();
  const [query, setQuery] = useState("");

  const q = searchKey(query.trim());
  const list = companies
    .filter((c) => !q || searchKey(`${c.name} ${c.vkn} ${c.naceDescription}`).includes(q))
    .sort((a, b) => openWork(b) - openWork(a) || a.kdvClosingPercent - b.kdvClosingPercent);

  const total = (pick: (c: Company) => number) => companies.reduce((sum, c) => sum + pick(c), 0);
  const tiles: Array<{ label: string; value: number; icon: LucideIcon; tone: string }> = [
    { label: "Onayınızı bekleyen", value: total((c) => c.counts.preApproved), icon: ShieldCheck, tone: "bg-bilgi-zemin text-bilgi-dolgu ring-bilgi-cizgi" },
    { label: "Bakmanız gereken", value: total((c) => c.counts.needsReview), icon: Eye, tone: "bg-uyari-zemin text-uyari-dolgu ring-uyari-cizgi" },
    { label: "Hatalı belge", value: total((c) => c.counts.invalid), icon: OctagonX, tone: "bg-hata-zemin text-hata-dolgu ring-hata-cizgi" },
    { label: "Fişi gelmeyen harcama", value: total((c) => c.counts.missingStatements), icon: FileX, tone: "bg-hata-zemin text-hata-dolgu ring-hata-cizgi" },
  ];

  function open(c: Company) {
    setCompanyId(c.id);
    router.push("/panel");
  }

  return (
    <>
      <PageHeader
        title="Mükellefler"
        description={`${companies.length} mükellefinizin bu ayki durumu. En çok iş bekleyen en üstte; açmak için satıra tıklayın.`}
      />

      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {tiles.map((t) => (
          <Card key={t.label} className="flex items-center gap-4 p-5">
            <span className={cn("grid size-11 shrink-0 place-items-center rounded-full ring-1 ring-inset", t.value > 0 ? t.tone : "bg-gri-100 text-gri-500 ring-gri-200")}>
              <t.icon className="size-5" aria-hidden />
            </span>
            <div>
              <p className={cn("text-3xl font-bold tabular", t.value > 0 ? "text-lacivert-950" : "text-gri-400")}>{t.value}</p>
              <p className="text-sm text-gri-600">{t.label}</p>
            </div>
          </Card>
        ))}
      </div>

      <RemindersCard className="mb-6" />

      <Card>
        <CardHeader
          icon={Users}
          title="Tüm mükellefler"
          description="Tüm şirketlerdeki toplam iş"
          actions={
            <label className="relative w-full sm:w-72">
              <span className="sr-only">Mükellef ara</span>
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-gri-500" aria-hidden />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Ad, vergi no veya faaliyet ara"
                className="h-10 w-full rounded-lg border border-gri-300 bg-white pl-9 pr-9 text-[15px] text-lacivert-950 placeholder:text-gri-500 hover:border-gri-400 [&::-webkit-search-cancel-button]:hidden"
              />
              {query && (
                <button type="button" onClick={() => setQuery("")} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-gri-500 hover:text-lacivert-950" aria-label="Aramayı temizle">
                  <X className="size-4" aria-hidden />
                </button>
              )}
            </label>
          }
        />
        {list.length === 0 ? (
          <EmptyState
            icon={SearchX}
            title={`“${query.trim()}” için mükellef yok`}
            action={<Button variant="secondary" onClick={() => setQuery("")}>Aramayı temizle</Button>}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-[15px]">
              <thead className="border-b border-gri-200 bg-gri-50 text-left text-[13px] font-semibold text-gri-600">
                <tr>
                  <th className="px-5 py-3">Mükellef</th>
                  <th className="px-3 py-3">KDV işleri</th>
                  <th className="px-3 py-3 text-right">Onay bekleyen</th>
                  <th className="px-3 py-3 text-right">Bakılacak</th>
                  <th className="px-3 py-3 text-right">Hatalı</th>
                  <th className="px-3 py-3 text-right">Fişi yok</th>
                  <th className="px-5 py-3" aria-label="Aç" />
                </tr>
              </thead>
              <tbody className="divide-y divide-gri-100">
                {list.map((c) => (
                  <tr key={c.id} onClick={() => open(c)} className={cn("group cursor-pointer hover:bg-gri-50", c.id === active?.id && "bg-lacivert-50/60")}>
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-3">
                        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-gri-100 text-gri-600 ring-1 ring-inset ring-gri-200">
                          <Building2 className="size-[18px]" aria-hidden />
                        </span>
                        <div className="min-w-0">
                          <button
                            type="button"
                            className="text-left font-semibold text-lacivert-950 hover:underline"
                            onClick={(e) => {
                              e.stopPropagation();
                              open(c);
                            }}
                          >
                            {c.name}
                          </button>
                          <p className="text-sm text-gri-600">
                            {LEDGER_LABEL[c.ledgerType]} · {c.naceDescription}
                            {c.id === active?.id && <span className="ml-1 font-medium text-lacivert-700">· Seçili</span>}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-3.5">
                      <div className="flex items-center gap-3">
                        <div className="h-2 w-28 rounded-full bg-gri-100 ring-1 ring-inset ring-gri-200">
                          <div className="h-2 rounded-full bg-lacivert-600" style={{ width: `${Math.min(100, c.kdvClosingPercent)}%` }} />
                        </div>
                        <span className="font-semibold tabular">%{c.kdvClosingPercent}</span>
                      </div>
                    </td>
                    <Count value={c.counts.preApproved} />
                    <Count value={c.counts.needsReview} tone="text-uyari-yazi" />
                    <Count value={c.counts.invalid} tone="text-hata-yazi" />
                    <Count value={c.counts.missingStatements} tone="text-hata-yazi" />
                    <td className="px-5 py-3.5 text-right">
                      <ArrowRight className="ml-auto size-5 text-gri-400 transition group-hover:translate-x-0.5 group-hover:text-lacivert-700" aria-hidden />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

function Count({ value, tone = "text-lacivert-950" }: { value: number; tone?: string }) {
  return <td className={cn("px-3 py-3.5 text-right text-lg font-bold tabular", value > 0 ? tone : "text-gri-400")}>{value}</td>;
}
