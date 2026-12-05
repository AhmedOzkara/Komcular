# apps/web — DefterdarAI (Kişi 1)

Next.js 16 (App Router) + TypeScript + Tailwind CSS 4 + lucide-react.

## Çalıştırma

```bash
cd apps/web
npm install
cp .env.example .env.local   # NEXT_PUBLIC_USE_MOCK=true
npm run dev                  # http://localhost:3000
```

| Değişken | Açıklama |
| --- | --- |
| `NEXT_PUBLIC_USE_MOCK=true` | Backend'siz çalışır. API_CONTRACT.md ile birebir aynı veriyi tarayıcı içinde üretir; durum localStorage'da tutulur, "Örnekleri sıfırla" seed'e döner. |
| `NEXT_PUBLIC_USE_MOCK=false` | Tüm istekler `NEXT_PUBLIC_API_URL` (varsayılan `http://localhost:4000`) adresindeki `apps/api`'ye gider. |

`NEXT_PUBLIC_*` değerleri build sırasında gömülür; değiştirince dev sunucuyu yeniden başlatın.

## Yapı

- `src/lib/api.ts`: **tek API katmanı**. Bileşenler backend'e yalnızca buradan erişir.
- `src/lib/types.ts`: API_CONTRACT.md tipleri.
- `src/lib/mock/`: mock backend (`server.ts`), seed (`seed.ts`: 3 mükellef ve TeknoYıldız'da 6 demo senaryosu) ve sade deterministik kural motoru (`engine.ts`). Gerçek vergi motoru `services/core`'dadır.
- Ekranlar: `/` giriş ekranı · `/panel` Genel Bakış · `/fisler` Fişler ve Faturalar · `/mutabakat` Ekstre Kontrolü · `/whatsapp` WhatsApp · `/aktarim` Programa Aktar. Panel ekranları `src/app/(panel)/` altında, ortak kenar çubuğu `(panel)/layout.tsx`'te.

## Tasarım

- Renkler `src/app/globals.css` içindeki `@theme` bloğunda: `lacivert-*`, `gri-*`, `altin-*` ve durum renkleri (`basari-*`, `uyari-*`, `hata-*`, `bilgi-*`). Tailwind `slate-*` ve eski `brand-*` sınıfları bu paletin tonlarına yönlendirilir.
- Kurallar: her ekranda tek ana buton (`bg-lacivert-950`), altın sayfa başına en fazla bir vurgu, durum renkleri her zaman ikon + yazıyla.
- Logo `public/logo.png` (geçici). Değiştirmek için dosyayı değiştirin; sekme ikonu `src/app/icon.png` ayrıca güncellenmeli.

## 5 dakikalık demo akışı (mock)

1. **Giriş → Panele gir → Genel Bakış:** KDV işlerinin yüzdesi ve "Sırada ne var?" listesi. Şirket değiştirince kural seti değişir (binek %70/%30, ticari %100, işletme defterinde Defter-Beyan).
2. **Fiş Havuzu:** `rcp_1001` (binek %70/%30), `rcp_1002` (alkol KKEG), `rcp_1003` (12.000 TL üstü, Hatalı), `rcp_1004` (mükerrer), `rcp_1005` (kayıtsız plaka), `rcp_1006` (normal). Yeni fotoğraf yüklerken "Mock senaryo" seçilebilir. Ardından "Tüm Ön Onaylıları Onayla".
3. **Ekstre Mutabakatı:** "Demo Ekstre Yükle", sonra ZARA satırında "WhatsApp'tan Sor".
4. **WhatsApp Simülatör:** "Şahsi Harcama / KKEG" veya "Fatura Yükle" deyip fotoğraf gönderin. Mutabakat ekranı canlı güncellenir.
5. **Aktarım:** Luca / Logo / Mikro / Zirve dosyasını indirin. Borç = Alacak doğrulanır.

## Kota kuralı

`api.analyzeReceipt()` yalnızca "Muse Glimmer ile Analiz Et" ve simülatördeki "Gönder" butonlarıyla çağrılır. İşlem sürerken buton kilitlidir. `useEffect` içinde otomatik çağrılmaz. Polling yalnızca GET uçlarındadır (mesajlar, mutabakat).

## Demo videosu çekimi (`/cekim`)

Sunumda arka planda oynayacak video için. Yalnız örnek (mock) modda çalışır; gerçek API'ye ve Muse Glimmer'a istek gitmez.

1. `npm run build && npx next start` ile açın (geliştirme modundaki Next simgesi görüntüye girmesin), tarayıcıyı 1920 × 1080 tam ekran yapın.
2. `/cekim` sayfasından sahneyi seçin: panel, WhatsApp, araç, KKEG, ekstre, aktarım ya da hepsi art arda.
3. Her sahne örnek verileri sıfırlayıp baştan başlar. Kamera anlatılan kutuya yakınlaşır, imleç düğmelere basar; ekranda açıklama yazısı yoktur. Esc çekimi keser.

Sahneler `src/components/cekim/scenes.ts`'te, kamera ve imleç `src/components/cekim/director.tsx`'te. Kameranın odaklandığı kutular `data-tour` ya da `data-cekim` ile işaretlidir.
