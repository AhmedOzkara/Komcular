# WhatsApp Cloud API kurulumu

Komcular'ın WhatsApp altyapısı hazır. Yapılması gereken tek şey Meta'dan anahtarları almak ve `.env` dosyasına yazmak. Anahtar yoksa sistem simülatörde çalışır, hiçbir şey çökmez.

Hazır olanlar:
- **Webhook:** `GET` ve `POST /api/webhook/whatsapp`. `WHATSAPP_APP_SECRET` doluysa her isteğin imzası doğrulanır; WhatsApp bağlıyken boş bırakılırsa POST istekleri 401 ile reddedilir (zorunlu).
- **Gelen belgeler:** fotoğraf, PDF, e-Fatura XML/ZIP ve Excel/CSV ekstre. Belge, gönderen numaranın tanımlı olduğu mükellefe işlenir.
- **Giden mesajlar:** analiz sonucu, eksik belge talebi (butonlu) ve hatırlatmalar.
- **Butonlu yanıtlar:** "Fiş yükleyeceğim", "Şahsi harcama", "Fiş kayıp".
- **24 saat kuralı:** Mükellef son 24 saatte yazmadıysa Meta serbest metni reddeder (hata 131047). Sistem bu durumda mesajı onaylı şablonla yeniden gönderir (aşağıdaki 5. adım).

## 1. Meta uygulaması

1. developers.facebook.com → **My Apps → Create App**. Kullanım amacı olarak WhatsApp'ı seçin.
2. Uygulamaya **WhatsApp** ürününü ekleyin. Meta bir test numarası ve test işletme hesabı verir.
3. **WhatsApp → API Setup** sayfasından şunları alın:
   - **Phone number ID** → `WHATSAPP_PHONE_NUMBER_ID`
   - Geçici erişim anahtarı → `WHATSAPP_ACCESS_TOKEN`. Bu anahtar 24 saatte biter; kalıcısı 2. adımda.
   - Test modunda mesaj yalnız doğrulanmış alıcılara gider. "To" listesine en çok 5 numara ekleyip SMS koduyla doğrulayın.
4. **App settings → Basic → App secret** → `WHATSAPP_APP_SECRET`

## 2. Kalıcı erişim anahtarı (demo günü bitmesin)

1. business.facebook.com → **İşletme ayarları → Sistem kullanıcıları → Ekle** (Admin).
2. **Varlık ata:** uygulamayı ve WhatsApp hesabını bu kullanıcıya verin.
3. **Anahtar oluştur:** `whatsapp_business_messaging` ve `whatsapp_business_management` izinlerini seçin.
4. Çıkan anahtarı `WHATSAPP_ACCESS_TOKEN` olarak yazın.

## 3. Sunucuyu dışarı açmak (webhook için HTTPS)

Meta yalnız herkese açık bir HTTPS adresine istek atar. Yerel bilgisayarda en kolay yol bir tünel açmaktır:

```bash
cloudflared tunnel --url http://localhost:4000
# ya da: ngrok http 4000
```

Çıkan adres (ör. `https://xxxx.trycloudflare.com`) webhook adresinin başıdır.

## 4. Webhook'u bağlamak

**WhatsApp → Configuration → Webhook → Edit**:
- **Callback URL:** `https://<tünel-adresi>/api/webhook/whatsapp`
- **Verify token:** `.env` içindeki `WHATSAPP_VERIFY_TOKEN` değeri ile birebir aynı.

Sonra **Webhook fields** listesinden **messages** alanına abone olun (Subscribe).

## 5. Hatırlatma şablonu (24 saat dışı mesajlar için)

**WhatsApp Manager → Mesaj şablonları → Oluştur:**
- **Kategori:** Utility (Hizmet)
- **Ad:** `belge_hatirlatma` → `WHATSAPP_TEMPLATE_NAME`
- **Dil:** Türkçe (`tr`) → `WHATSAPP_TEMPLATE_LANGUAGE` (varsayılan `tr`)
- **Gövde** (tek değişken; Meta değişkenle başlayıp bitmesine izin vermez):

  > Merhaba, mali müşavirinizden bilgilendirme: {{1}} Belgelerinizi bu numaraya fotoğraf ya da dosya olarak gönderebilirsiniz.

- **Örnek değer:** `Mart ekstrenizde 2 harcamanın fişi eksik.`

Sistem, gönderilecek mesajı tek satıra indirip `{{1}}` yerine koyar. Şablonda buton yoktur. Mükellef yanıt yazınca 24 saatlik pencere açılır ve sonraki mesajlar butonlu gider.

## 6. `.env` örneği

```env
WHATSAPP_VERIFY_TOKEN=kendi_belirlediginiz_uzun_bir_metin
WHATSAPP_ACCESS_TOKEN=...        # 2. adım
WHATSAPP_PHONE_NUMBER_ID=...     # 1. adım
WHATSAPP_APP_SECRET=...          # 1. adım
WHATSAPP_TEMPLATE_NAME=belge_hatirlatma
WHATSAPP_TEMPLATE_LANGUAGE=tr
# Test modunda tüm giden mesajları tek bir doğrulanmış numaraya yönlendirmek için (isteğe bağlı):
WHATSAPP_TEST_RECIPIENT=
# Tanımsız bir numaradan gelen belgeyi şu mükellefe bağla (yalnız demo için, isteğe bağlı):
WHATSAPP_DEFAULT_COMPANY_ID=
```

API'yi yeniden başlatın ve `GET /api/health` isteğini atın. Yanıtta `"whatsappConfigured": true` görünmeli. Büro sayfasındaki WhatsApp kartında da "Bağlı" yazar.

## 7. Deneme

1. Mükellefin WhatsApp numaralarına kendi (doğrulanmış) numaranızı ekleyin. Uluslararası biçimde yazın, ör. `+90555…`.
2. Test numarasına bir fiş fotoğrafı gönderin. Fiş birkaç saniye içinde Fişler ekranına düşer, analiz sonucu WhatsApp'tan geri gelir.
3. Mutabakat ekranında eksik belgeli bir satır için "WhatsApp'tan iste"ye basın. Telefona butonlu mesaj gelir.

## Kendi numarasını korumak (coexistence) ve "Meta ile bağla"

Müşavirin WhatsApp Business uygulamasında kullandığı numarayı hem telefonda hem panelde kullanmak (coexistence) ve kurulumu müşavirin kendisinin yapması yalnız **Embedded Signup** ile mümkündür. Embedded Signup için Meta'nın uygulamamızı Tech Provider olarak onaylaması gerekir. Bu, ürünleşme aşamasının işidir. O zamana kadar:
- demoda Meta test numarası ya da yeni bir hat kullanılır;
- ilk müşterilerde kurulumu ekip bu belgeyle elle yapar.
