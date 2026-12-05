# Yol haritası (2026-12-05)

Bu plan, ürün anlatımındaki ([pitch/urun-anlatimi.md](pitch/urun-anlatimi.md)) her iddianın demoda gerçekten çalışmasını ve müşavirin günlük işini kısaltan ekranların eklenmesini hedefler. Sözleşmeye (`API_CONTRACT.md`) eklenen alanlar “(ek)” olarak işaretlenir; 2026-12-05 itibarıyla hepsi ekip tarafından onaylandı.

Durum: ⬜ yapılacak · 🔄 sürüyor · ✅ bitti · 👤 insan gerektirir

## Faz 1 — Anlatımdaki iddiaları doğru yap

| # | İş | Neden | Durum |
| :--- | :--- | :--- | :--- |
| 1.1 | WhatsApp'tan gelen Excel / CSV / PDF ekstreyi otomatik tanıyıp ekstre olarak işlemek | Anlatım "WhatsApp'tan ekstre girdisi alıyoruz" diyor; önceden her belge fiş sayılıyordu. | ✅ |
| 1.2 | Mükellefe birden çok WhatsApp numarası (ör. "Şoför", "Muhasebe sorumlusu") | "Şirkete tanımlı numaralardan" iddiası; önceden tek numara vardı. Yanıt gönderen numaraya gider. | ✅ (numara düzenleme ekranı Genel Bakış'ta) |
| 1.3 | e-Fatura / e-Arşiv XML (UBL-TR) ve ZIP okuma, yapay zekasız | "e-Fatura dosyalarını da alıyoruz"; jürinin "e-Fatura zaten var" sorusunun cevabı. | ✅ |
| 1.4 | Büroya özel Excel (.xlsx) çıktısı | "Kendi bürolarına özel Excel çıktıları" iddiası; önceden yalnız CSV/XML vardı. | ✅ |

## Faz 2 — Müşavirin önüne düşen ekranlar

| # | İş | Neden | Durum |
| :--- | :--- | :--- | :--- |
| 2.1 | Hatırlatma önerileri: sistem önerir, müşavir tek tıkla WhatsApp'tan gönderir | Evrak kovalama işini bitirir; karar yine müşavirde. Üç kural: belgesi eksik harcama, gelmeyen kart ekstresi, 7 gündür belge yok. Aynı hatırlatma 3 gün tekrar önerilmez; mesaj göndermeden önce değiştirilebilir. Mükellefler ve Genel Bakış ekranlarında. | ✅ |
| 2.2 | Mükellef özeti: tek bakışta durum + istenirse detay; yapay zekanın yazdığı kısa özet (rakamlar koddan) | Müşavir mükellefe baktığında her şeyi basitçe görür; yapay zekanın rolü büyür. Muse Glimmer yalnız butonla çağrılır, yazdığı her rakam koddaki rakamlarla denetlenir; rakamlar değişmedikçe yeniden çağrılmaz. Canlı deneme: 3/3 kabul, yaklaşık 5 sn ve 1.200 token. | ✅ |
| 2.3 | Müşavir düzeltmesi: yanlış okunan alanı (tarih, plaka, kalem, KDV oranı…) düzeltip onaylamak (#33) | Bugün tek seçenek Reddet'ti; mükellef fişi yeniden gönderiyordu. Vergi motoru düzeltilmiş veriyle kodla yeniden çalışır, yapay zekâ çağrılmaz; kaydetmeden önce önizleme; denetim izi (AI ne okudu → müşavir ne girdi). | ✅ |

## Faz 3 — Ürünleşme (kayıt, deneme, paket, büro)

| # | İş | Neden | Durum |
| :--- | :--- | :--- | :--- |
| 3.1 | Kayıt / giriş; büro; kullanıcı rolleri (büro sahibi, SMMM, eleman); Netflix tarzı kullanıcı ekleme; hangi müşavirin hangi mükelleflere baktığı paneli | Büro paketi ve sorumluluk takibi. Kesin onay yalnız SMMM rolünde. | ✅ (Giriş ekranında profil seçimi; "Büro ve Kullanıcılar" sayfası; eleman karar veremez, kararı verenin adı fişte görünür. Varsayılan `AUTH_MODE=optional` ile demo girişsiz de açılır.) |
| 3.2 | Deneme turu (tutorial): demo verisiyle sekmeler gezilir | İlk deneyim; satın alma öncesi ürünü tanıtır. | ✅ (Kayıttan sonra ve kullanıcı menüsünden başlar. 41 adım: her adımda yalnız anlatılan kutu aydınlanır, ekranın geri kalanı karartılır; ekranda olmayan kutu atlanır.) |
| 3.3 | Paket ekranı: aylık abonelik, fiyat yalnız mükellef sayısına göre (Başlangıç 25 / 1.499 TL, Standart 75 / 2.999 TL, Profesyonel 150 / 4.499 TL, Büyük 300 / 7.999 TL, Kurumsal görüşmeyle) | Ekip kararı (05.12.2026): deneme sürümü yok (deneme turu var), solo / büro ayrımı yok, her pakette kullanıcı sınırsız (Netflix profilleri gibi). | ✅ (Mükellef sınırı sunucuda uygulanır; kullanıcı sınırı yok.) |
| 3.4 | WhatsApp bağlama ekranı: Meta Embedded Signup + coexistence (müşavir mevcut numarasını korur) | Kurulumu elle yapmak ölçeklenmez. Gerçek bağlantı Meta uygulama onayı ister. | ✅ Altyapı hazır: Meta anahtarları `.env`'e girilince gerçek numarayla çalışır ([whatsapp-kurulum.md](whatsapp-kurulum.md)); 24 saat dışı mesajlar onaylı şablonla gider. Ekran hazır; "Meta ile bağla" (Embedded Signup + coexistence) ürünleşmede açılır 👤. Sunumda anlatılır, demo simülatörle yapılır. |
| 3.5 | Mükellef listesini Excel'den içe alma; şirket kartlarını ilk ekstreden, plakaları fişlerden önerme | Kurulum yükünü sıfıra yaklaştırır; müşavir yalnız onaylar. | ✅ (Önce önizleme, sonra kayıt; öneriler Genel Bakış'ta tek tıkla eklenir.) |

## Faz 4 — İnsan gerektirenler 👤

- ~~Muse Glimmer fiş başına maliyet ölçümü (issue #16)~~ ✅ 2026-12-05: yapay zekâyla okunan belge başına ≈ 0,17 TL, karekodlu/XML belge 0 TL; görsel küçültme doğruluğu düşürdüğü için uygulanmadı ([cost-report.md](cost-report.md)). Kalan: yerel GPU sunucu maliyeti.
- Aktarım dosyalarının gerçek bir Luca / Zirve / Mikro / Logo programına yüklenip denenmesi.
- Müşavir anketi: büroda kaç kişi (SMMM + eleman), kaç mükellef, kullanılan program, belgeler hangi kanaldan geliyor, belge toplamaya ve ekstre eşleştirmeye ayda kaç saat gidiyor, paket fiyatlarına tepki, kendi numarası mı ortak numara mı, KVKK kaygısı.
- Meta resmi fiyat sayfası ve coexistence belgelerinin doğrulanması; KVKK ifadeleri için hukukçu görüşü.
- Meta uygulama incelemesi (Embedded Signup için Tech Provider onayı). Hackathon için zorunlu değil; gerçek numarayla deneme istenirse [whatsapp-kurulum.md](whatsapp-kurulum.md) yeterli.
