"use client";

import { BadgePercent, CircleCheck } from "lucide-react";
import { useState } from "react";
import { useApp } from "@/components/app-provider";
import { Badge, Button, Card, EmptyState, ErrorBanner, PageHeader, Spinner } from "@/components/ui";
import { USE_MOCK, api, errorText } from "@/lib/api";
import { cn } from "@/lib/format";
import type { Plan } from "@/lib/types";
import { useApiData } from "@/lib/use-api-data";

/** Paketler (yol haritası 3.3): aylık abonelik; fiyat yalnız mükellef sayısına göre, her pakette kullanıcı sınırsız. */
export default function PlansPage() {
  const { office, me, refresh, toast, version } = useApp();
  const query = useApiData("plans", api.getPlans, { version });
  const [busy, setBusy] = useState<string | null>(null);

  if (query.missing) {
    return (
      <>
        <PageHeader title="Paketler" />
        <EmptyState icon={BadgePercent} title="Paketler yüklenemedi" description="Paketler gerçek sunucuyla açılır." />
      </>
    );
  }

  const plans = query.data?.plans ?? [];
  // Bütün paketlerde ortak özellikler bir kez, pakete özgü olanlar kartında gösterilir.
  const common = (plans[0]?.features ?? []).filter((f) => plans.every((p) => p.features.includes(f)));
  const isOwner = me?.role === "owner";
  const canChoose = isOwner && !USE_MOCK;

  async function choose(plan: Plan) {
    setBusy(plan.id);
    try {
      await api.choosePlan(plan.id);
      toast({ tone: "success", title: `${plan.name} paketi seçildi`, description: "Ödeme adımı bu sürümde yok; seçim kaydedildi." });
      refresh();
    } catch (e) {
      toast({ tone: "error", title: "Paket seçilemedi", description: errorText(e) });
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <PageHeader
        title="Paketler"
        description={
          office
            ? `Şu anki paket: ${office.plan.name} · ${office.usage.users} kullanıcı, ${office.usage.companies} mükellef`
            : "Aylık abonelik. Fiyat yalnız mükellef sayısına göre değişir."
        }
      />
      {query.error && <ErrorBanner message={query.error} onRetry={query.reload} />}
      {query.loading && !query.data ? (
        <Spinner />
      ) : (
        <>
          <div data-tour="paket-liste" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
            {plans.map((p) => {
              const current = p.id === office?.plan.id;
              return (
                <Card key={p.id} className={cn("flex flex-col p-5", current && "ring-2 ring-lacivert-600")}>
                  <p className="flex items-center gap-2 text-lg font-bold text-lacivert-950">
                    {p.name} {current && <Badge tone="violet">Şu anki paket</Badge>}
                  </p>
                  <p className="text-sm text-gri-600">{p.description} · sınırsız kullanıcı</p>
                  {p.monthlyPriceTl !== null ? (
                    <p className="mt-3 text-2xl font-bold tabular text-lacivert-950">
                      {p.monthlyPriceTl.toLocaleString("tr-TR")} TL<span className="text-sm font-medium text-gri-500"> / ay</span>
                    </p>
                  ) : (
                    <p className="mt-3 text-lg font-bold text-lacivert-950">Bizimle iletişime geçin</p>
                  )}
                  <ul className="mt-3 space-y-1 text-sm text-gri-700">
                    {p.features.filter((f) => !common.includes(f)).map((f) => (
                      <li key={f} className="flex items-start gap-1.5">
                        <CircleCheck className="mt-0.5 size-4 shrink-0 text-basari-dolgu" aria-hidden /> {f}
                      </li>
                    ))}
                  </ul>
                  <div className="mt-auto pt-4">
                    {!p.contactUs && !current && canChoose && (
                      <Button size="sm" loading={busy === p.id} disabled={busy !== null} onClick={() => choose(p)}>
                        Bu paketi seç
                      </Button>
                    )}
                    {p.contactUs && <p className="text-sm font-medium text-lacivert-700">Büronuzun büyüklüğüne göre teklif hazırlarız.</p>}
                  </div>
                </Card>
              );
            })}
          </div>
          <Card className="mt-4 p-5">
            <p className="font-semibold text-lacivert-950">Her pakette</p>
            <ul className="mt-2 grid gap-1.5 text-sm text-gri-700 sm:grid-cols-2 lg:grid-cols-3">
              {common.map((f) => (
                <li key={f} className="flex items-start gap-1.5">
                  <CircleCheck className="mt-0.5 size-4 shrink-0 text-basari-dolgu" aria-hidden /> {f}
                </li>
              ))}
            </ul>
          </Card>
          <p className="mt-6 text-sm text-gri-600">
            {query.data?.priceNote} Deneme sürümü yok: örnek verilerle hazırlanmış deneme turunu istediğiniz kadar gezebilirsiniz.
            {!isOwner && " Paketi yalnız büro sahibi değiştirebilir."}
            {USE_MOCK && " Bu sürüm örnek verilerle çalışıyor; paket seçimi gerçek sunucuyla açılır."}
          </p>
        </>
      )}
    </>
  );
}
