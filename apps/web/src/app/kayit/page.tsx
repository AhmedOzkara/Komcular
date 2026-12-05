"use client";

import { ArrowRight, CircleCheck } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { LogoMark, Wordmark } from "@/components/logo";
import { Button } from "@/components/ui";
import { USE_MOCK, api, errorText } from "@/lib/api";

const PERKS = [
  "Örnek mükelleflerle kısa bir tur: ekranları kendiniz deneyin",
  "Aylık abonelik; fiyat yalnız mükellef sayısına göre, 1.499 TL'den başlar",
  "Her pakette kullanıcı sınırsız: bütün mali müşavir ve elemanlarınızı ekleyin",
];

/** Kayıt: büro adı + büro sahibi. Ardından deneme turu açılır. */
export default function RegisterPage() {
  const router = useRouter();
  const [form, setForm] = useState({ officeName: "", name: "", email: "", password: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.register(form);
      router.push("/mukellefler?tur=1");
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  const field = "mt-1 h-11 w-full rounded-lg border border-gri-300 px-3 text-[15px] font-normal text-lacivert-950";
  return (
    <div className="min-h-screen bg-gri-50">
      <header className="mx-auto flex w-full max-w-5xl items-center gap-3 px-6 py-6">
        <Link href="/" className="flex items-center gap-3">
          <LogoMark size={36} />
          <Wordmark className="text-lg" />
        </Link>
      </header>
      <main className="mx-auto grid max-w-5xl gap-10 px-6 pb-16 lg:grid-cols-[1fr_1fr]">
        <section>
          <h1 className="text-[32px] font-bold leading-tight tracking-tight text-lacivert-950">Büronuzu oluşturun, önce turu gezin</h1>
          <ul className="mt-6 space-y-3">
            {PERKS.map((p) => (
              <li key={p} className="flex items-start gap-2 text-[17px] text-gri-700">
                <CircleCheck className="mt-0.5 size-5 shrink-0 text-basari-dolgu" aria-hidden /> {p}
              </li>
            ))}
          </ul>
        </section>
        <section className="rounded-2xl border border-cizgi bg-white p-6 shadow-kart">
          {USE_MOCK ? (
            <>
              <p className="text-gri-700">Bu sürüm örnek verilerle çalışıyor; kayıt gerçek sunucuyla açılır.</p>
              <Link href="/panel" className="mt-4 inline-flex items-center gap-2 font-semibold text-lacivert-700 hover:underline">
                Panele gir <ArrowRight className="size-4" aria-hidden />
              </Link>
            </>
          ) : (
            <form className="space-y-3" onSubmit={submit}>
              <h2 className="text-lg font-semibold text-lacivert-950">Büronuzu kaydedin</h2>
              <label className="block text-sm font-semibold text-gri-700">
                Büro adı
                <input required maxLength={120} value={form.officeName} onChange={set("officeName")} placeholder="ör. Demir Mali Müşavirlik" className={field} />
              </label>
              <label className="block text-sm font-semibold text-gri-700">
                Adınız soyadınız
                <input required maxLength={80} autoComplete="name" value={form.name} onChange={set("name")} className={field} />
              </label>
              <label className="block text-sm font-semibold text-gri-700">
                E-posta
                <input required type="email" autoComplete="email" value={form.email} onChange={set("email")} className={field} />
              </label>
              <label className="block text-sm font-semibold text-gri-700">
                Şifre (en az 8 karakter)
                <input required type="password" minLength={8} autoComplete="new-password" value={form.password} onChange={set("password")} className={field} />
              </label>
              {error && (
                <p className="text-sm font-medium text-hata-yazi" role="alert">
                  {error}
                </p>
              )}
              <Button type="submit" className="w-full" loading={busy}>
                Kaydol ve turu başlat
              </Button>
              <p className="text-sm text-gri-600">
                Zaten hesabınız var mı?{" "}
                <Link href="/giris" className="font-semibold text-lacivert-700 hover:underline">
                  Giriş yapın
                </Link>
              </p>
            </form>
          )}
        </section>
      </main>
    </div>
  );
}
