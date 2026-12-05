"use client";

import { ArrowRight, LogIn } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { LogoMark, Wordmark } from "@/components/logo";
import { Button } from "@/components/ui";
import { ROLE_LABEL, UserAvatar } from "@/components/user-avatar";
import { USE_MOCK, api, errorText } from "@/lib/api";
import type { MeResponse } from "@/lib/types";

/** Giriş: örnek profiller (Netflix tarzı "Kim çalışıyor?") veya e-posta + şifre. */
export default function SignInPage() {
  const router = useRouter();
  const [me, setMe] = useState<MeResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Profil listesi (GET; yapay zekâ çağrısı değil).
  useEffect(() => {
    if (USE_MOCK) return;
    api.me().then(setMe, (e) => setLoadError(errorText(e)));
  }, []);

  async function pickProfile(userId: string) {
    setBusy(userId);
    setError(null);
    try {
      await api.demoLogin(userId);
      router.push("/mukellefler");
    } catch (e) {
      setError(errorText(e));
      setBusy(null);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy("form");
    setError(null);
    try {
      await api.login(email, password);
      router.push("/mukellefler");
    } catch (err) {
      setError(errorText(err));
      setBusy(null);
    }
  }

  const profiles = me?.demoProfiles ?? [];
  return (
    <div className="min-h-screen bg-gri-50">
      <header className="mx-auto flex w-full max-w-5xl items-center gap-3 px-6 py-6">
        <Link href="/" className="flex items-center gap-3">
          <LogoMark size={36} />
          <Wordmark className="text-lg" />
        </Link>
      </header>
      <main className="mx-auto max-w-5xl px-6 pb-16">
        {USE_MOCK ? (
          <div className="rounded-2xl border border-cizgi bg-white p-8 shadow-kart">
            <h1 className="text-2xl font-bold text-lacivert-950">Örnek verilerle çalışıyorsunuz</h1>
            <p className="mt-2 text-gri-700">Bu sürümde giriş yok; panel örnek verilerle açılır.</p>
            <Link href="/panel" className="mt-5 inline-flex items-center gap-2 font-semibold text-lacivert-700 hover:underline">
              Panele gir <ArrowRight className="size-4" aria-hidden />
            </Link>
          </div>
        ) : (
          <div className="grid gap-8 lg:grid-cols-[1.3fr_1fr]">
            <section>
              <h1 className="text-[28px] font-bold tracking-tight text-lacivert-950">Kim çalışıyor?</h1>
              <p className="mt-1 text-gri-600">
                {profiles.length > 0
                  ? "Örnek büronun profillerinden birini seçin. Eleman profili belgeleri görür ama kesin onay veremez."
                  : "Bu kurulumda örnek profil yok; e-posta ve şifrenizle giriş yapın."}
              </p>
              {loadError && <p className="mt-4 text-sm font-medium text-hata-yazi">{loadError}</p>}
              <ul className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-3">
                {profiles.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => pickProfile(p.id)}
                      className="group flex w-full flex-col items-center gap-3 rounded-2xl border border-cizgi bg-white p-5 shadow-kart transition hover:-translate-y-0.5 hover:border-lacivert-300 disabled:opacity-60"
                    >
                      <UserAvatar id={p.id} name={p.name} size={72} className="rounded-2xl" />
                      <span className="text-center">
                        <span className="block font-semibold text-lacivert-950">{p.name}</span>
                        <span className="block text-sm text-gri-600">{ROLE_LABEL[p.role]}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>

            <section className="h-fit rounded-2xl border border-cizgi bg-white p-6 shadow-kart">
              <h2 className="text-lg font-semibold text-lacivert-950">E-posta ile giriş</h2>
              <form className="mt-4 space-y-3" onSubmit={submit}>
                <label className="block text-sm font-semibold text-gri-700">
                  E-posta
                  <input
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="mt-1 h-11 w-full rounded-lg border border-gri-300 px-3 text-[15px] font-normal text-lacivert-950"
                  />
                </label>
                <label className="block text-sm font-semibold text-gri-700">
                  Şifre
                  <input
                    type="password"
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="mt-1 h-11 w-full rounded-lg border border-gri-300 px-3 text-[15px] font-normal text-lacivert-950"
                  />
                </label>
                {error && (
                  <p className="text-sm font-medium text-hata-yazi" role="alert">
                    {error}
                  </p>
                )}
                <Button type="submit" icon={LogIn} className="w-full" loading={busy === "form"} disabled={busy !== null}>
                  Giriş yap
                </Button>
              </form>
              <p className="mt-4 text-sm text-gri-600">
                Büronuz henüz kayıtlı değil mi?{" "}
                <Link href="/kayit" className="font-semibold text-lacivert-700 hover:underline">
                  Büronuzu oluşturun
                </Link>
              </p>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
