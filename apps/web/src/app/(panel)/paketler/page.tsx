"use client";

import { BadgePercent, Building, CircleCheck, User } from "lucide-react";
import { useState } from "react";
import { useApp } from "@/components/app-provider";
import { Badge, Button, Card, EmptyState, ErrorBanner, PageHeader, Spinner } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { cn } from "@/lib/format";
import type { Plan } from "@/lib/types";
import { useApiData } from "@/lib/use-api-data";

/** Paketler (yol haritası 3.3): solda tek başına çalışan SMMM, sağda büro. Fiyatlar örnektir. */
export default function PlansPage() {
  const { office, me, refresh, toast, version } = useApp();
  const query = useApiData("plans", api.getPlans, { version });
  const [busy, setBusy] = useState<string | null>(null);

  if (query.missing) {
    return (
      <>
        <PageHeader title="Paketler" />
        <EmptyState icon={BadgePercent} title="Bu sürüm örnek verilerle çalışıyor" description="Paketler gerçek sunucuyla açılır." />
      </>
    );
  }

  const plans = query.data?.plans ?? [];
  const isOwner = me?.role === "owner";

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

  const column = (kind: Plan["kind"]) => plans.filter((p) => p.kind === kind);
  return (
    <>
      <PageHeader
        title="Paketler"
        description={
          office
            ? `Şu anki paket: ${office.plan.name} · ${office.usage.users} kullanıcı, ${office.usage.companies} mükellef`
            : undefined
        }
      />
      {query.error && <ErrorBanner message={query.error} onRetry={query.reload} />}
      {query.loading ? (
        <Spinner />
      ) : (
        <>
          <div className="grid gap-6 lg:grid-cols-2">
            <PlanColumn
              tour="paket-solo"
              icon={User}
              title="Tek başına çalışan SMMM"
              text="Tek kullanıcı. Fiyat, ekleyebileceğiniz mükellef sayısına göre."
              plans={column("solo")}
              currentId={office?.plan.id}
              canChoose={isOwner}
              busy={busy}
              onChoose={choose}
            />
            <PlanColumn
              tour="paket-buro"
              icon={Building}
              title="Büro"
              text="Birden çok mali müşavir ve eleman; roller ve mükellef atama."
              plans={column("office")}
              currentId={office?.plan.id}
              canChoose={isOwner}
              busy={busy}
              onChoose={choose}
            />
          </div>
          <p className="mt-6 text-sm text-gri-600">
            {query.data?.priceNote} Fiyatlara KDV dahil değildir.
            {!isOwner && " Paketi yalnız büro sahibi değiştirebilir."}
          </p>
        </>
      )}
    </>
  );
}

function PlanColumn({
  tour,
  icon: Icon,
  title,
  text,
  plans,
  currentId,
  canChoose,
  busy,
  onChoose,
}: {
  tour: string;
  icon: typeof User;
  title: string;
  text: string;
  plans: Plan[];
  currentId: string | undefined;
  canChoose: boolean;
  busy: string | null;
  onChoose: (p: Plan) => void;
}) {
  return (
    <section data-tour={tour}>
      <div className="mb-3 flex items-center gap-3">
        <span className="grid size-10 place-items-center rounded-xl bg-lacivert-950 text-white">
          <Icon className="size-5" aria-hidden />
        </span>
        <div>
          <h2 className="text-xl font-bold text-lacivert-950">{title}</h2>
          <p className="text-sm text-gri-600">{text}</p>
        </div>
      </div>
      <div className="space-y-3">
        {plans.map((p) => {
          const current = p.id === currentId;
          return (
            <Card key={p.id} className={cn("p-5", current && "ring-2 ring-lacivert-600")}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="flex items-center gap-2 text-lg font-bold text-lacivert-950">
                    {p.name} {current && <Badge tone="violet">Şu anki paket</Badge>}
                  </p>
                  <p className="text-sm text-gri-600">{p.description}</p>
                </div>
                <div className="text-right">
                  {p.monthlyPriceTl !== null ? (
                    <p className="text-2xl font-bold tabular text-lacivert-950">
                      {p.monthlyPriceTl.toLocaleString("tr-TR")} TL<span className="text-sm font-medium text-gri-500"> / ay</span>
                    </p>
                  ) : (
                    <p className="text-lg font-bold text-lacivert-950">Bizimle iletişime geçin</p>
                  )}
                  <p className="text-xs text-gri-500">
                    {p.maxUsers} kullanıcı · {p.maxCompanies.toLocaleString("tr-TR")} mükellefe kadar
                  </p>
                </div>
              </div>
              <ul className="mt-3 grid gap-1 text-sm text-gri-700 sm:grid-cols-2">
                {p.features.map((f) => (
                  <li key={f} className="flex items-start gap-1.5">
                    <CircleCheck className="mt-0.5 size-4 shrink-0 text-basari-dolgu" aria-hidden /> {f}
                  </li>
                ))}
              </ul>
              {!p.contactUs && !current && canChoose && (
                <Button size="sm" className="mt-4" loading={busy === p.id} disabled={busy !== null} onClick={() => onChoose(p)}>
                  Bu paketi seç
                </Button>
              )}
              {p.contactUs && <p className="mt-4 text-sm font-medium text-lacivert-700">Satış ekibimiz büronuzun büyüklüğüne göre teklif hazırlar.</p>}
            </Card>
          );
        })}
      </div>
    </section>
  );
}
