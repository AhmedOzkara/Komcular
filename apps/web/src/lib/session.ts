// Oturum tokenı (yol haritası 3.1). Yalnız tarayıcıda, localStorage'da tutulur. Token yoksa deneme modunda API,
// isteği büro sahibi örnek profiliyle yapar.
const KEY = "komcular.session";
export const SESSION_EXPIRED_EVENT = "komcular:session-expired";

export function getToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string | null): void {
  if (typeof window === "undefined") return;
  try {
    if (token) window.localStorage.setItem(KEY, token);
    else window.localStorage.removeItem(KEY);
  } catch {
    /* gizli sekme vb. */
  }
}

/** API 401 döndü: token silinir, uygulama yeniden yüklenir (deneme modunda varsayılan profile, zorunlu modda girişe). */
export function expireSession(): void {
  setToken(null);
  if (typeof window !== "undefined") window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
}
