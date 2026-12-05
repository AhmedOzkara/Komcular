"use client";

import { CircleCheck, MessageCircle, PhoneForwarded, Smartphone } from "lucide-react";
import { useApp } from "@/components/app-provider";
import { Badge, Button, Card, CardHeader } from "@/components/ui";

const STEPS = [
  "“Meta ile bağla”ya basın, Facebook hesabınızla giriş yapıp işletmenizi seçin.",
  "Mevcut WhatsApp Business numaranızı seçin (ya da yeni numara ekleyin) ve SMS koduyla doğrulayın.",
  "Bitti: mükelleflerinizden gelen fiş, fatura ve ekstreler bu panele düşer; yanıtlar aynı numaradan gider.",
];

/**
 * WhatsApp bağlama (yol haritası 3.4). Gerçek bağlantı Meta "Embedded Signup" ile yapılır; bunun için Meta uygulama
 * incelemesi (Tech Provider onayı) gerekir. Onay gelene kadar buton kapalıdır ve kurulumu ekip elle yapar.
 */
export function WhatsappConnectCard() {
  const { health } = useApp();
  const connected = !!health?.whatsappConfigured;
  return (
    <Card>
      <CardHeader
        icon={MessageCircle}
        title="WhatsApp bağlantısı"
        description="Mükelleflerin belge gönderdiği numara"
        actions={connected ? <Badge tone="good" icon={CircleCheck}>Bağlı</Badge> : <Badge tone="warning">Simülatörde çalışıyor</Badge>}
      />
      <div className="grid gap-5 p-5 lg:grid-cols-2">
        <div className="space-y-3">
          <Option
            icon={Smartphone}
            title="Mevcut numaranızı koruyun"
            text="WhatsApp Business uygulamanızdaki numara aynen kalır; telefonunuzdan yazışmaya devam edersiniz, gelen belgeler ayrıca panele düşer (Meta coexistence)."
            recommended
          />
          <Option
            icon={PhoneForwarded}
            title="Büroya ayrı bir numara"
            text="Belgeler için yeni bir numara açılır; kişisel yazışmalarınız ayrı kalır."
          />
        </div>
        <div>
          <ol className="space-y-2">
            {STEPS.map((s, i) => (
              <li key={s} className="flex gap-3 text-[15px] text-gri-700">
                <span className="grid size-6 shrink-0 place-items-center rounded-full bg-lacivert-100 text-sm font-bold text-lacivert-800">{i + 1}</span>
                {s}
              </li>
            ))}
          </ol>
          <Button className="mt-4" disabled title="Meta uygulama incelemesi tamamlanınca açılır">
            Meta ile bağla
          </Button>
          <p className="mt-2 text-sm text-gri-600">
            Meta onayı tamamlanana kadar kurulumu ekibimiz sizinle birlikte yapar. Mükellefin yazdığı mesaja 24 saat içinde verilen yanıtlar
            ücretsizdir; hatırlatma şablonları mesaj başına yaklaşık 0,001 $ tutar.
          </p>
        </div>
      </div>
    </Card>
  );
}

function Option({ icon: Icon, title, text, recommended }: { icon: typeof Smartphone; title: string; text: string; recommended?: boolean }) {
  return (
    <div className="flex gap-3 rounded-xl p-4 ring-1 ring-inset ring-gri-200">
      <Icon className="mt-0.5 size-5 shrink-0 text-lacivert-700" aria-hidden />
      <div>
        <p className="font-semibold text-lacivert-950">
          {title} {recommended && <Badge tone="brand">Önerilen</Badge>}
        </p>
        <p className="mt-0.5 text-sm text-gri-600">{text}</p>
      </div>
    </div>
  );
}
