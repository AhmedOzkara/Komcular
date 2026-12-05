# Ürün anlatımı (pitch metni)

Bu metin ekibin ürün ve iş tarafını yürüten üyesinin kendi anlatımıdır. Konuşma tarzı ve genel yapı korunmuştur. Yalnızca sıralama değiştirildi; jüride itiraz alabilecek teknik ve hukuki pürüzler düzeltildi. Pitch deck ve sunum konuşması bu metne dayanır.

## Anlatım

Öncelikle en basitinden bir mükellef ile mali müşavir arasındaki ilişki, fişlerin ve faturaların toplanıp gider olarak kaydedilmesidir. Bu işlemlerde mali müşavirler fişleri ya kendileri okuyor ya da eski usul OCR'ler ile sisteme girip tek tek kontrol ediyor. Ay sonunda en çok vakit de eksik fişleri mükelleflerden tek tek istemeye gidiyor.

Bizim projemiz mali müşavirlerin bu yükünü azaltmak amacıyla yapılmış bir yapay zeka asistanı. Mali müşavirlerin mükelleflerini takip etmelerini, fiş okuma ve ayırma süreçlerini ve harcamaların ekstreler ile eşleştirilmesi ile ilgili işlemleri yapay zeka desteği ile kolaylaştırıp, son onayı mali müşavirde kalan otomatik bir sistem haline getiren bir B2B projesi.

Biz bu fiş ve faturaları alıp Meta'nın Muse Glimmer modeli ile satır satır okuyoruz. Buruşuk bir fişi, tek fotoğraftaki birden çok fişi ya da PDF bir faturayı da okuyabiliyor. Yapay zeka okuyor ve anlıyor; KDV, matrah ve sınır hesaplarını ise yapay zekaya bırakmıyoruz, matematiksel kurallarla kendimiz hesaplayıp sisteme çekiyoruz. Bunu yaparken aynı zamanda Kanunen Kabul Edilmeyen Gider yani KKEG dediğimiz harcamaları da tespit ediyoruz; örneğin restoran fişindeki alkol satırını. Bunları mali müşavirin onayı doğrultusunda ayrı hesaba ayırıp vergi matrahına eklenecek şekilde işaretliyoruz. Aynı şekilde 12.000 TL fatura sınırını aşan fişleri ve binek araç giderlerindeki %70 / %30 ayrımını da sistem kendisi yakalıyor. Sistem hiçbir zaman kesin kayıt atmıyor; belgeleri "ön onaylı" olarak hazırlıyor, son onay her zaman mali müşavirde.

Ve bunları yaparken mükellefin alışkanlığına hiç dokunmadan, yıllardır mesajlaşmada yaygın olarak kullanılan Meta'nın WhatsApp'ı üzerinden yapıyoruz. WhatsApp API'si ile mükellefin şirketine tanımlı numaralardan gelen fotoğrafları, PDF'leri, e-Fatura dosyalarını ve Excel dosyalarını okuyup buradan fiş, fatura ve ekstre girdisi alabiliyoruz. Tabii ki aynı zamanda mali müşavir dilediği mükellefine bu belgeleri sistemden kendisi de girebiliyor.

Bilanço esasına tabi mükelleflerde, yani tüm limited ve anonim şirketlerde ve bazı şahıs şirketlerinde, her banka ve kart hareketinin kayda alınıp bir belgeye dayanması gerekiyor. Sistemimiz ekstrelerdeki harcamalar ile fişleri eşleştiriyor; belgesi bulunmayan harcamayı da mükellefe WhatsApp'tan kendisi soruyor. Mükellef tek tuşla fişini gönderebiliyor ya da durumu bildirebiliyor. Mali müşavirin en çok vakit kaybettiği evrak kovalama işi de böylece ortadan kalkıyor.

Burada KVKK'ya değinmem gerekirse, Meta'nın Muse Glimmer modeli açık ağırlıklı (Apache 2.0) bir model olduğundan dolayı yapay zeka işlemesi ve mükellef verilerinin saklanması, geçici veya kalıcı olsun, yurt dışına çıkmadan Türkiye'deki sunucularda yapılabilir.

Ayriyeten mükelleflerin alışkanlıklarını değiştirmediğimiz gibi mali müşavirlerin de alışkanlıklarını değiştirmiyoruz. Mali müşavirler bu fiş ve faturaların çıktılarını kullandıkları Luca, Zirve gibi programlara aktarılabilir halde alabilir veya kendi bürolarına özel Excel çıktıları şeklinde alabilirler.

Yani amacımız mükelleflerin alışkanlıklarını değiştirmeden hem mali müşavirlerin iş yükünü azaltmak hem de bu azalan iş yüküyle daha çok mükellef alıp çaplarını genişletme fırsatı sunmak.

## Ne değişti, neden

| Önceki ifade | Yeni ifade | Neden |
| :--- | :--- | :--- |
| Ürün tanımıyla başlıyordu | Müşavir–mükellef ilişkisiyle (sorunla) başlıyor | Jüri önce sorunu duyunca çözümü daha kolay benimser. |
| "otonom bir sistem" | "son onayı mali müşavirde kalan otomatik bir sistem" | "Otonom" dersek "sorumluluk kimde?" sorusu gelir. VUK Mük. 227 gereği kesin kaydı müşavir yapar. |
| "giderden düşünülmesi" | "gider olarak kaydedilmesi" | Meslek dilindeki karşılığı. |
| "metanın glimmer modeli ile işleyip" | Yapay zekanın ne okuduğu tek tek söyleniyor | Yapay zeka hackathonundayız: yapay zekanın rolü açık ve somut olmalı. |
| "KKEG'leri fişlerden çıkarıp" | "ayrı hesaba ayırıp vergi matrahına eklenecek şekilde işaretliyoruz" | KKEG kayıttan çıkarılmaz; 689 hesabına yazılır ve matraha eklenir. Müşavir jüri üyesi bunu hemen fark eder. |
| (yoktu) | 12.000 TL sınırı, binek araç %70/%30, "ön onaylı" havuz | Mevzuat bilgisinin kanıtı ve insan onayı ilkesi. |
| "excel dosyaları fotoğraflar ve pdfler" | "fotoğrafları, PDF'leri, e-Fatura dosyalarını ve Excel dosyalarını" | e-Fatura / e-Arşiv de alınabiliyor. |
| "limited ve anonim şirketler için zorunlu olan harcamaların eşleştirilmesi" | "Bilanço esasına tabi mükelleflerde her banka ve kart hareketinin kayda alınıp bir belgeye dayanması gerekiyor" | Kanunda "ekstre eşleştirmesi zorunlu" diye bir madde yok. Zorunlu olan, hareketin kayda alınması ve belgeye dayanması. |
| (yoktu) | Belgesi olmayan harcamanın WhatsApp'tan mükellefe sorulması | Ürünün en güçlü farkı; müşavirin en çok vakit kaybettiği iş. |
| "açık kaynaklı olduğundan" / "yurtdışına çıkmadan" | "açık ağırlıklı (Apache 2.0)" / "yapay zeka işlemesi ve saklama Türkiye'de yapılabilir" | Model ağırlıkları açık; eğitim verisi değil. WhatsApp mesajları Meta'nın sunucularından geçtiği için "hiçbir veri yurt dışına çıkmıyor" demek tam doğru olmaz. |
| "luca zirve gibi programlara uyumlu" | "aktarılabilir halde" | Aktarım dosyaları gerçek bir müşavir programında denenene kadar "uyumlu" iddiası riskli. Denendikten sonra "uyumlu" denebilir. |

## Jüri sorularına hazır cevaplar

**"e-Fatura zaten var, neden fiş okuyorsunuz?"**
e-Fatura ve e-Arşiv dosyalarını da alıyoruz; bunları yapay zekasız, doğrudan dosyadan okuyoruz. Ama yakıt, yemek, küçük alımlar hâlâ kağıt ÖKC fişi. Asıl iş de okumak değil; belgeyi mükelleften toplamak, mevzuata göre ayırmak ve banka hareketine bağlamak.

**"Yapay zeka yanlış okursa sorumlu kim?"**
Sistem kesin kayıt atmaz. Okunan her belge "ön onaylı" ya da "inceleme bekliyor" olarak müşavire gelir; son onay müşavirindir. Hesaplar yapay zekaya değil koda yaptırılır. Okunamayan veya şüpheli belge sessizce geçmez, işaretlenir.

**"Veriler nerede? Demonuz şu an nerede çalışıyor?"**
Hackathon demosunda model bulut API'si üzerinden çalışıyor. Üründe Muse Glimmer açık ağırlıklı olduğu için Türkiye'deki sunucuda, dışarıya veri çıkarmadan çalıştırılabiliyor. TCKN ve IBAN gibi bilgiler yapay zekaya gitmeden maskeleniyor. WhatsApp kanalı mükellefin zaten kullandığı kanal; isteyen mükellef belgeyi web üzerinden de yükleyebiliyor.

**"WhatsApp mesajları pahalı değil mi?"**
Mükellef belge gönderdiğinde açılan 24 saatlik pencerede verdiğimiz cevaplar ücretsiz. Ücret yalnızca bizim başlattığımız hatırlatmalarda çıkıyor; Türkiye'de bilgilendirme mesajı başı yaklaşık 0,001–0,007 dolar. 100 mükellefli bir büroda ayda birkaç dolar eder. (Sunumdan önce Meta'nın güncel fiyat sayfasından doğrulanmalı.)

**"Müşavir bu ürünü neden alsın?"**
Belge toplama ve eksik belge kovalama süresini kısaltıyor, aynı kadroyla daha çok mükellefe bakabiliyor. Bunu anket ve pilot görüşmelerdeki ölçülmüş süre kazancıyla anlatacağız (rakamları uydurmuyoruz, ölçüyoruz).

## Sunumdan önce doğrulanacaklar

- Meta'nın Türkiye WhatsApp fiyatları (resmi fiyat sayfası).
- WhatsApp "coexistence" (aynı numaranın hem WhatsApp Business uygulamasında hem API'de kullanılması) Meta belgelerinden.
- Luca / Zirve / Mikro / Logo aktarım dosyalarının gerçek bir programa yüklenmesi.
- Muse Glimmer fiş başına maliyet ölçümü (issue #16).
- TÜRMOB güncel meslek mensubu sayısı, kaynağıyla.
- KVKK yurt dışı aktarım ifadeleri için bir hukukçu görüşü.
