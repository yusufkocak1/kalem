# Kalem Masaüstü

Electron ile yazılmış, **Word rahatlığında** bir Markdown editörü. `.md`
belgeleriyle çalışır; diğer metin dosyalarını (`.txt`, `.java`, `.json`…)
Markdown'a çevirmeden kendi sekmesinde, **düz metin** olarak açar. Düzenleme
motoru bu depodaki Kalem (`@kalem-editor/*`) paketleridir.

```bash
pnpm install
pnpm build                          # önce Kalem paketleri (depo kökünde)
pnpm --filter kalem-desktop dev     # geliştirme kipi
```

| Komut (`pnpm --filter kalem-desktop …`) | Ne yapar |
|---|---|
| `dev` | Vite sunucusu + Electron; arayüz kaydedince yenilenir |
| `build` | Tip denetimi, arayüz (Vite) ve ana süreç (esbuild) derlemesi → `dist/` |
| `start` | Derlenmiş uygulamayı açar |
| `e2e` | Derler ve uygulamayı gerçekten açan uçtan uca testleri koşar |
| `package:dir` | Kurulumsuz uygulama klasörü → `release/win-unpacked/` |
| `package` | Kurulum paketi (Windows: NSIS + taşınabilir, macOS: dmg, Linux: AppImage + deb) |

Birim testleri depo kökünden: `pnpm test`.

## İndirme

Hazır sürümler [GitHub Releases](https://github.com/yusufkocak1/kalem/releases)
sayfasında. Windows: kurulum paketi (`Kalem-Setup-<sürüm>.exe`) ve
taşınabilir exe (`Kalem-<sürüm>.exe`). macOS: Apple Silicon için
`Kalem-<sürüm>-arm64.dmg`, Intel için `Kalem-<sürüm>-x64.dmg`. Paketler depoda
tutulmuyor.

macOS sürümü Developer ID ile imzalı ve notarize edilmiş değil (ad-hoc
imzalı). İlk açılışta macOS engeller: bir kez açmayı deneyip **Sistem
Ayarları → Gizlilik ve Güvenlik → Yine de Aç** deyin (macOS 14 ve öncesinde
sağ tıklayıp **Aç** da yeter). Bu yüzden macOS sürümü kendini güncelleyemez;
yeni sürümde indirme sayfasını açar.

Yeni sürüm: `package.json`'daki `version` artırılıp `main`'e alınır, sonra
aynı sürümün etiketi push edilir:

```sh
git tag desktop-v<sürüm> && git push origin desktop-v<sürüm>
```

**Masaüstü yayını** iş akışı (`.github/workflows/masaustu.yml`) `package`'ı
Windows'ta ve macOS'ta çalıştırır, `desktop-v<sürüm>` release'ini açar ve
altı dosyayı ona ekler: iki exe, `latest.yml`,
`Kalem-Setup-<sürüm>.exe.blockmap` ve iki dmg (arm64, x64).
Windows macOS'u beklemez: release onun dosyalarıyla açılır, dmg'ler hazır
olunca eklenir. macOS işi başarısız olursa **Re-run failed jobs** yeter.
Etiket `package.json`'daki sürümle uyuşmazsa hiçbir şey yayımlanmaz.
Etiketi push etmek yerine iş akışı GitHub'dan da başlatılabilir (Actions →
**Masaüstü yayını** → Run workflow → `main`); etiketi o zaman kendisi açar.
`latest.yml` olmadan kurulu sürümler yeni sürümü kendileri kuramaz, yalnızca
indirme sayfasını gösterir.

## Güncellemeler

Uygulama açıldıktan ~10 sn sonra, günde en çok bir kez, GitHub'dan
`desktop-v` ile başlayan en yeni kararlı sürümü sorar (**Yardım →
Güncellemeleri Otomatik Denetle** ile kapatılır; **Güncellemeleri
Denetle…** elle sorar). Yeni sürüm varsa:

- **Kurulu sürüm** sorar, onay verilirse yükleyiciyi o sürümün
  `latest.yml`'ına göre indirir (sha512 doğrulanır) ve yeniden başlatınca
  ya da bir sonraki kapanışta kurar. Kaydedilmemiş belgeler her zamanki gibi
  sorulur.
  - İndirme sürerken durum çubuğunda yüzdesi görünür; tıklanınca ya da
    yeniden denetlenince ne kadar indiği söylenir. Hazır olunca aynı yer
    yeniden başlatmayı sunar.
  - 45 saniye hiç veri gelmezse indirme durdurulur, nedeni ve indirme
    sayfası gösterilir. İndirme de Ayarlar'daki proxy'den geçer.
- **Taşınabilir exe** kendini değiştiremez; yalnızca indirme sayfasını açar.

Geliştirme kipinde (`dev`, `start`) otomatik denetim yapılmaz.

## `.md` dosyalarının varsayılan uygulaması yapmak

Bunu **kurulum paketi** (`release/Kalem-Setup-<sürüm>.exe`) yapar; taşınabilir
`Kalem-<sürüm>.exe` kayıt defterine hiçbir şey yazmaz.

1. `pnpm --filter kalem-desktop package` ile kurulum paketini üretin ve kurun.
   Kurulum `.md` ve `.markdown` uzantılarını Kalem'e bağlar
   (`HKCU\Software\Classes\Kalem.Markdown`); kaldırınca bağ da silinir.
2. Uzantı için daha önce başka bir uygulama seçilmişse Windows o seçimi korur;
   uygulamalar bunu kendileri değiştiremez. Bir `.md` dosyasına sağ tıklayıp
   **Birlikte aç → Başka bir uygulama seç → Kalem → Her zaman** deyin ya da
   **Ayarlar → Uygulamalar → Varsayılan uygulamalar → Kalem** yolunu izleyin.

Taşınabilir sürümde aynı menüden **Bilgisayarda bir uygulama seçin** ile exe
gösterilebilir; exe taşınırsa bağ kopar.

## Paket boyutu

Boyutun neredeyse tamamı Electron'un kendisi (`Kalem.exe` ~235 MB); uygulama
kodu `app.asar` içinde ~3 MB. Küçültmek için yapılanlar:

- Yalnızca `en-US` ve `tr` Chromium dil dosyaları paketlenir.
- `scripts/after-pack.cjs` Windows'ta `dxcompiler.dll` ve `dxil.dll`'i
  (~26 MB) siler: yalnızca WebGPU gölgelendiricilerini derlerler, Kalem
  WebGPU kullanmaz. WebGL'in kullandığı `d3dcompiler_47.dll`, yazılım GPU
  yedeği (SwiftShader) ve Chromium lisans dosyası yerinde kalır.
- Yükleyiciler en yüksek sıkıştırmayla üretilir (`compression: maximum`):
  kurulum paketi ~103 MB'tan ~96 MB'a indi; derleme biraz uzar.

## Taşınabilir exe neden ilk açılışta bekliyor

Taşınabilir exe, içindeki uygulamayı (~300 MB) çalıştırmadan önce diske açmak
zorunda. Bu açma işlemi **her yeni exe için bir kez** yapılıyor (~7 sn,
bu sırada açılış görseli görünür) ve sonuç
`%LOCALAPPDATA%\kalem-desktop-portable\` altında saklanıyor. Sonraki
açılışlar ~0,7 sn sürüyor. Yeni bir exe ilk açıldığında eski sürümün klasörü
silinir; klasörü elle silmek de güvenlidir, yalnızca bir sonraki açılış yine
bekler. Kurulu sürüm (`Kalem Setup`) hiç beklemez.

Bu davranış electron-builder'ın taşınabilir başlatıcısına yapılan bir yamadan
geliyor (`patches/app-builder-lib@26.15.3.patch`); özgün başlatıcı her
açılışta yeniden açıp kapanınca siliyordu. electron-builder sürümü
yükseltilirken yamanın da taşınması gerekir — uymazsa `pnpm install` hata
verir.

## Özellikler

**Belgeler**

- `.md` / `.markdown` açma, kaydetme, farklı kaydetme; son kullanılanlar;
  dosyayı pencereye sürükleyerek ya da çift tıklayarak açma.
- **Kalem paketi (`.kmd`)** — isteğe bağlı. Varsayılan kayıt her zaman
  `.md`'dir. **Dosya → Paket Olarak Kaydet…** belgeyi, bağlantı verdiği
  görsel ve dosyalarla birlikte tek bir dosyaya toplar; böylece e-postayla ya
  da USB bellekle taşınınca hiçbir şey kopmaz. Özgün `.md` ve `.assets`
  klasörü olduğu gibi kalır. Paket açılınca normal belge gibi düzenlenir;
  eklenen görsel ve dosyalar pakete girer.
  - İçi [TextBundle](https://textbundle.org/spec/) düzeninde bir zip:
    `text.md` + `assets/` + `info.json`. Uzantı `.textpack` yapılırsa Bear,
    Ulysses gibi TextBundle destekleyen uygulamalar da açar; Kalem de
    onların `.textpack` paketlerini açar.
  - Paket açıkken içeriği `%APPDATA%\kalem-desktop\packages\` altında geçici
    bir klasörde durur; sekme kapanınca silinir.
  - Paketten tekrar `.md`'ye dönmek için **Farklı Kaydet** ve
    "Markdown belgeleri" yeterli: görseller yeni belgenin `.assets`
    klasörüne çıkarılır.
- **Çalışma alanları** — birden çok projede çalışanlar için. Her çalışma
  alanı kendi **klasörlerini**, **Jira projesini**, **Confluence
  space'ini**, **asistana anlatılanları** ("asistanın burada bilmesi
  gerekenler") ve orada açık **MCP sunucularını** tutar; diğer tüm ayarlar
  ortaktır. Durum çubuğundaki renkli seçiciden ya da `Ctrl+Alt+W` ile
  geçilir; geçince Dosyalar bölmesi, Jira ve Confluence bölmeleri ve
  asistan yeni alana göre çalışır.
  - **Yan yana:** Dosyalar bölmesi tüm çalışma alanlarının klasörlerini
    renkli başlıklar altında gruplar (Ayarlar → Paneller'den kapatılabilir);
    başlıktaki **… alanına geç** ile o alana geçilir. Asistan yalnızca aktif
    alanın klasörlerinde ve bağlamında çalışır. Başka bir alanın belgesi
    açıkken durum çubuğunda **… alanına geç** önerisi çıkar.
  - **Dosyalar bölmesi alanın evidir:** en üstteki kartta aktif alanın adı
    ve neyle kurulu olduğu (Jira projesi, Confluence space'i, kapalı MCP
    sunucuları, kendi ayarları) görünür. Adına tıklayınca alanlar arasında
    geçilir, yeni alan açılır ya da Ayarlar açılır; ⚙ alanın ayarlarını
    açar (alan yokken açık klasörlerden alan oluşturur).
  - **Ortak mı, alana özel mi:** Ayarlar'da bir alanın kendi değerini
    tutabileceği satırlarda (asistanın onaysız yaptıkları, değişiklikleri
    gözden geçirme, spec düzeni…) ve **Araçlar** ile **Modlar** bloklarının
    başında **Ortak / Yalnızca …** düğmesi vardır; tıklanınca o ayar
    yalnızca aktif alan için ayrılır ya da yeniden ortak olur. **MCP**
    sayfasında aktif alanda hangi sunucuların açık olduğu da seçilir.
  - **Çalışma Alanlarını Yönet…** (seçicinin menüsünde, ya da **Görünüm →
    Çalışma Alanları…**): ad, renk, klasörler, Jira projesi (ör. `QR`),
    Confluence space'i (ör. `ORION`), asistan notları ve MCP sunucuları.
  - **Önceki sürümden gelenler:** hiçbir şey kendiliğinden değişmez; çalışma
    alanı yokken her şey eskisi gibi ortaktır ve seçici "Çalışma alanı yok"
    der. Açık klasörü ya da Confluence/Jira bağlantısı olan kullanıcıya bir
    kez öneri çıkar. İlk çalışma alanının formu açık klasörler, Confluence
    space'i, Jira projesi ve MCP seçimleriyle dolu gelir: ad verip kaydetmek
    bugünkü kurulumu ilk alan yapar.
- **Dosyalar bölmesi** (gezinti bölmesinde **Başlıklar / Dosyalar**):
  **Dosya → Klasör Aç…** ile seçilen klasörlerin, klasör açılmamışsa etkin
  belgenin klasörünün **tüm dosyaları** ağaç olarak listelenir. Birden çok
  klasör açılabilir (diyalogda birkaç klasör seçilebilir, ya da Klasör Aç
  tekrar kullanılır); her klasör kendi başlığıyla görünür ve başlığın
  üstüne gelince çıkan ✕ ile tek başına kapatılır. Araç çubuğundaki ✕
  (**Dosya → Tüm Klasörleri Kapat**) hepsini kapatır. Açık klasörler
  uygulama yeniden başlayınca da açık kalır. Boş klasörler, gizli
  klasörler, `node_modules`/`target`/`build` gibi araç klasörleri ve
  `.assets` klasörleri gösterilmez. Derin paket ağaçları sonuna kadar
  listelenir (ad sığmazsa ağaç yana kayar); 20.000 öğeden büyük klasörde
  en derindekiler dışarıda kalır ve bölme bunu yazar, Hızlı Aç onları da bulur.
  - Tıklanan dosya türüne göre açılır: `.md`/`.kmd` belgeler sekmede
    Markdown editöründe, Word belgeleri içe aktarılarak; diğer **metin
    dosyaları** (`.txt`, `.java`, `.json`, `.xml`, `.sql`…) yine **bir
    sekmede, düz metin olarak**; resim, PDF gibi metin olmayan dosyalar sistemdeki
    uygulamalarıyla (soluk gösterilir). Program dosyaları (`.exe`, `.bat`,
    `.ps1`…) çalıştırılmaz, yalnızca klasörde gösterilir.
  - **Görünüm:** dosya türleri renkli simgelerle ayrılır (Markdown, Word,
    JSON/XML/YAML, kod, tablo, resim, PDF…), klasörler açık/kapalı simgesi
    ve dönen okla gösterilir, her seviyenin girinti çizgisi vardır. Açık
    belge vurgulanır ve kenarında bir çizgi olur.
  - **Klasörler kapalı başlar**; hangilerinin açık olduğu hatırlanır. Etkin
    belgenin üstündeki klasörler kendiliğinden açılır ve belge görünür
    yere kaydırılır. **Tümünü Daralt** hepsini kapatır.
  - **Klavye:** arama kutusunda `↓` ağaca iner; `↑`/`↓` gezinir, `→`
    klasörü açar ya da içine girer, `←` kapatır ya da üst klasöre çıkar,
    `Enter` açar, `F2` yeniden adlandırır, `Delete` siler, `Shift+F10` (ya
    da menü tuşu) sağ tık menüsünü açar.
  - **Sağ tık menüsü:** Aç, Yanda Aç (`Ctrl+Enter`), Sistem Uygulamasıyla
    Aç, Yeni Dosya…, Yeni Klasör…, Yeniden Adlandır…, Taşı…, Sil, Yolu
    Kopyala, Göreli Yolu Kopyala,
    Klasörde Göster (kök klasörde Klasörü Kapat). Yeni dosya/klasör ve
    yeniden adlandırma ağaçta yerinde yazılır (`Enter` onaylar, `Esc`
    vazgeçer); yeni dosya hemen açılır. Açık bir dosya ya da içinde açık
    dosya olan bir klasör yeniden adlandırılınca sekmeleri yeni yola
    kaydetmeye devam eder. **Yeniden adlandırılan dosyaya bağlantı veren
    belgeler** varsa Kalem bağlantıların güncellenmesini önerir: yalnızca
    adresin değişen parçası yazılır, belgenin geri kalanına dokunulmaz.
    Kaydedilmemiş değişikliği olan açık belgede bağlantı sekmede değişir,
    dosyaya siz kaydedince yazılır. Silmek, onaydan sonra dosyayı **Geri Dönüşüm
    Kutusu'na** taşır. Bu işlemler yalnızca bölmede görünen klasörlerin
    içinde yapılabilir. Yeni dosya, yeni klasör, daralt ve yenile düğmeleri
    bölmenin üzerine gelince görünür.
  - **Sürükleyerek taşıma:** bir dosya ya da klasör ağaçta başka bir
    klasörün üzerine bırakılır (kapalı klasör üzerinde beklenince açılır,
    `Esc` vazgeçer); ağacın dışındaki bir klasör için **Taşı…**. Belgenin
    `.assets` klasörü de gider, açık sekmeler yeni yola kaydeder. Taşınana
    bağlantı veren ya da taşınınca kendi bağlantısı bozulacak belgeler varsa
    Kalem önce sorar: **Taşı ve Bağlantıları Güncelle**, **Yalnızca Taşı**,
    **Vazgeç**. Hedefte aynı adda bir dosya varsa üzerine yazılmaz.
  - **Kendiliğinden yenilenir:** açık klasörlerde başka bir programın
    eklediği, sildiği ya da yeniden adlandırdığı dosyalar ağaca kendiliğinden
    yansır.
  - **Arama** önce adı eşleşen dosyaları (**Dosya adları**), sonra
    dosyaların içindeki satırları gösterir.
  - **Git** artık bir eklenti: Market'teki **Git** eklentisi (IntelliJ'in
    Git penceresi gibi: Local Changes, Shelf, Stash, Log, Console; farklar
    belgelerin yerinde bir sekmede açılır). Kaynağı
    [kalem-extensions](https://github.com/yusufkocak1/kalem-extensions)
    reposunda.
  - Birden çok eklentinin yeni sürümü varsa **Ayarlar → Eklentiler**'deki
    **Hepsini güncelle** hepsini birden günceller. Yeni bir izin isteyen
    eklenti beklemede kalır, kendi kartından onaylanır. Kapalı bir eklenti
    güncellenince de kapalı kalır.
- **Metin sekmesi:** Markdown olmayan metin dosyaları (Dosyalar bölmesinden,
  **Dosya → Aç…**'tan, Hızlı Aç'tan ya da bir belgedeki bağlantıdan) aynı
  penceredeki bir sekmede açılır. Dosya **olduğu gibi** gösterilir ve
  kaydedilir: Markdown'a çevrilmez, kodlaması (UTF-8, UTF-16, BOM) ve satır
  sonları (CRLF/LF) korunur, sona satır sonu eklenmez. Sekmenin adı dosyanın
  uzantısıyla birlikte tam adıdır. Satır numaraları, eş genişlikli yazı,
  `Tab` ile sekme karakteri, **Satırları kaydır** seçeneği; durum çubuğunda
  satır/sütun ve kodlama.
  - Kaydetme, otomatik kayıt, kurtarma, sürüm geçmişi, başka bir programın
    değiştirdiği dosyayı yeniden yükleme ve **Farklı Kaydet** (aynı uzantı
    önerilir, başka ad da yazılabilir) belgelerdeki gibi çalışır.
  - **Bul** (`Ctrl+F` ya da sekmenin araç çubuğundaki büyüteç): `Enter`/`F3`
    sonraki, `Shift+Enter` önceki eşleşme. `Aa`, `W` ve `.*` Dosyalarda
    Bul'daki gibidir (`Alt+C`, `Alt+W`, `Alt+X`).
  - **Değiştir** (`Ctrl+H`): `Enter` seçili eşleşmeyi değiştirip sonrakine
    geçer, `Ctrl+Enter` hepsini değiştirir; hepsi tek `Ctrl+Z` ile geri
    gelir. Düzenli ifadede `$1`, `$&`, `$<ad>`, `\n` ve `\t` kullanılabilir.
  - **Biçimlendir** (sekmenin araç çubuğu, **Kod** sekmesindeki **Kodu
    Biçimlendir** ya da `Shift+Alt+F`): JSON, XML (SVG, plist… dâhil), HTML
    ve YAML dosyası iki boşluk girintiyle düzenlenir. Tür uzantıdan, uzantı
    bilinmiyorsa içerikten anlaşılır. Biçimlendirme tek adımdır, `Ctrl+Z`
    geri alır. Geçersiz bir dosya olduğu gibi bırakılır ve hatası gösterilir.
  - Şeritteki biçim düğmeleri (kalın, başlık, tablo…) metin sekmesinde
    kapalıdır. Asistanın yanıtı **Ekle** ile imlecin olduğu yere düz metin
    olarak girer.
  - 20 MB'tan büyük dosyalar sekmede açılmaz. Eski tek baytlık kodlamalar
    (Windows-1254/1252) kaydederken UTF-8'e çevrilir.
- **Klasörde arama** (`Ctrl+Shift+E` ya da bölmedeki arama kutusu): açık
  klasörlerdeki tüm metin dosyalarının satırları arayüz dilinin
  büyük/küçük harf kurallarıyla (İ/ı) aranır, sonuçlar dosyaya göre
  gruplanır (birden çok klasörde yol klasör adıyla başlar). Bir sonuca
  tıklamak dosyayı açar; belgede bul panelini aynı sözcükle doldurur.
  Paketlerin (`.kmd`), Word belgelerinin ve metin olmayan dosyaların
  içinde arama yapılmaz.
- **Dosyalarda Bul** (`Ctrl+Shift+F`, **Düzen → Dosyalarda Bul…**): IntelliJ'deki
  gibi açılan bir pencere. Yazdıkça açık klasörlerin tüm metin dosyaları aranır;
  `Aa` büyük/küçük harfe dikkat eder (`Alt+C`), `W` yalnızca tam sözcükleri
  bulur (`Alt+W`), `.*` düzenli ifadeyle arar (`Alt+X`). **Dosya maskesi**
  virgülle ayrılmış kalıplar alır, `!` ile başlayan dışarıda kalır
  (`*.java, !*Test.java`). Seçili eşleşmenin çevresindeki kod alttaki
  önizlemede satır numaralarıyla görünür; `Enter` dosyayı açar, metin ve kod
  dosyalarında imleç tam o eşleşmeyi seçer. Belgede seçili bir metin varsa
  arama onunla başlar; seçenekler ve son arama hatırlanır. Git deposunda
  `.gitignore`'un dışarıda bıraktıkları aranmaz; ripgrep kuruluysa önce o
  daraltır, dosya metinleri değişmedikçe bellekte tutulur. Dizin ve önbellek
  asistanın klasör araçlarıyla ortaktır.
- **Dosyalarda Değiştir** (`Ctrl+Shift+R`, **Düzen → Dosyalarda Değiştir…**
  ya da Dosyalarda Bul'daki ⇄ düğmesi): aynı pencerede yeni metin de yazılır,
  her satır eski ve yeni hâliyle görünür. **Değiştir** seçili eşleşmeyi,
  **Tümünü Değiştir** (`Ctrl+Enter`, onay sorar) hepsini yazar. Dosyanın
  kodlaması ve satır sonları korunur. Kaydedilmemiş değişikliği olan, UTF-8 ya
  da UTF-16 olmayan ve arama sonrasında değişen dosyalara dokunulmaz, adları
  söylenir. **Geri Al** son değiştirmeyi geri alır; o arada başka biçimde
  değişen dosyayı bırakır.
- **Her Yerde Ara** (iki kez `Shift`, **Düzen → Her Yerde Ara…**): tek kutuda
  **Tümü / Dosyalar / Başlıklar / Eylemler / Metin** sekmeleri; `Tab` sekme
  değiştirir, açıkken yeniden iki kez `Shift` **Tümü**'ne döner. Dosya adları
  bulanık eşleşir: harfler sırayla geçmeli, sözcük başları öne çıkar
  (`fqc` → `FareQuotationCommand.java`, `qop` → `quick-open.ts`); `/` ya da
  boşluk yazılınca yolun tamamında aranır. Başlıklar bu belgenin ve klasördeki
  Markdown dosyalarının başlıklarıdır. Eylemler menü komutlarıdır. Metin,
  Dosyalarda Bul'un ilk sonuçlarıdır. **Tümü**'nde her türün ilk birkaç
  sonucu, **Daha fazla…** o sekmeye geçer.
- **Hızlı Aç** (`Ctrl+Shift+P`): açık klasörlerdeki dosyaları adla bulup
  açar; yazılan her sözcük yolda geçmeli, adı sözcükle başlayanlar öne
  gelir.
- **Komut paleti: her şeyi bulan tek kutu** (`F1`, **Görünüm → Komut
  Paleti…**; Hızlı Aç'ta `>` ile de). Yazılan şey her yerde aranır ve
  sonuçlar türlerine göre gelir: **Komutlar** (menüdeki her komut, şeritteki
  simgesi, menüdeki yeri ve kısayoluyla), **Dosyalar** (son kullanılan
  belgeler ve açık klasörlerin dosyaları, adı ve klasörüyle), **Bu belgede**
  (etkin belgenin başlıkları; seçmek imleci oraya götürür) ve en sonda
  **Asistana sor: “…”**. İlk yazılan karakter aramayı daraltır: `>` yalnızca
  komutlar, `#` yalnızca başlıklar, `?` doğrudan asistana sorar (asistan
  hazır değilse soru kutusunda bekler); boş kutuda `Geri` tuşu daraltmayı
  kaldırır. Boş kutuda **Son kullanılanlar** üstte durur: kutudan çalıştırılan
  komutlar ne kadar sık ve yakın zamanda kullanıldıysa o kadar önde gelir
  (bir haftada ağırlığı yarıya iner; bu bilgisayarda saklanır).
- **Farklı Kaydet** belgeyi başka bir klasöre taşırsa bağlantı verdiği
  görsel ve dosyalar da yeni yerin `.assets` klasörüne kopyalanır ve
  bağlantılar güncellenir (yeni yerden zaten ulaşılabilen dosyalara
  dokunulmaz).
- `.txt` dosyaları (2.0'dan beri) Markdown editöründe değil, metin
  düzenleyicide açılır; içerikleri Markdown'a çevrilmez.
- **Sekmeler:** bir pencerede birden çok belge. `Ctrl+N` yeni sekme,
  `Ctrl+Shift+N` yeni pencere, `Ctrl+W` sekmeyi kapatır, `Ctrl+Tab` sekmeler
  arasında gezer. Her sekmenin kendi geri alma geçmişi, kayıt durumu ve
  kurtarma taslağı vardır. Zaten açık olan belge yeniden açılmaz, sekmesi
  öne gelir. Son sekme kapanınca pencere kapanır.
- **Sekmeler başlık çubuğunda:** pencerenin başlık çubuğunu Kalem çizer;
  belgelerin sekmeleri onun satırındadır, böylece ayrı bir sekme satırı
  kalmaz. Sistemin pencere düğmeleri (küçült, büyüt, kapat) Windows ve
  Linux'ta satırın sağ ucunda, macOS'ta trafik ışıkları solundadır;
  renkleri tema ve paletle değişir. Satırın boş yeri pencereyi sürükler,
  çift tıklamak büyütür. **Ayarlar → Tema ve Pencere → Gelişmiş → Sekmeler Başlık Çubuğunda**
  kapatılırsa sistemin başlık çubuğu döner ve sekmeler şeridin altına iner;
  değişiklik yeni açılan pencerelerde geçerlidir. **Dosya** düğmesi ile
  Kaydet / Geri Al / Yinele de bu satırda, sekmelerin solundadır.
- **Yol çubuğu:** sayfanın üstünde belgenin yeri yazar: çalışma klasörü ›
  alt klasörler › dosya (Confluence sayfasında alan › sayfa). Bir klasöre
  tıklamak içindekileri listeler; listede bir klasör onun içine girer, bir
  dosya onu açar. Dosyanın adına tıklamak yanındaki dosyaları listeler.
  Sayfa kaydırılınca çubuk çekilir; odak modunda ve yazdırırken görünmez.
- **Yarı saydam pencere** (**Ayarlar → Tema ve Pencere → Gelişmiş**, açık): Windows 11'de
  (22H2 ve sonrası) Mica, macOS'ta vibrancy pencerenin çerçevesinden,
  sayfanın çevresinden ve yan panellerden hafifçe görünür; sayfa opak kalır.
  Yüksek kontrastta kapalıdır; değişiklik yeni pencerelerde geçerlidir.
  Linux'ta ve eski Windows'ta bir şey değiştirmez.
- **Yoğunluk** (**Görünüm → Yoğunluk**: Kompakt / Standart / Rahat): şeridin
  satırları ve düğmeleri, sekmeler, Başlıklar ve Dosyalar listeleri, not
  kartları ve durum çubuğu sıklaşır ya da ferahlar. Başlık çubuğu sistemin
  pencere düğmeleriyle aynı yükseklikte kalır.
- **Vurgu rengi** (**Görünüm → Vurgu Rengi**: Paletin / Sistemin): sistemin
  vurgu rengi (Windows ve macOS ayarlarındaki renk) paletin yerine geçer ve
  değişince hemen izlenir. Okunması için açık temada koyulaştırılır, koyu
  temada açılır: sayfa ve panellerle en az 4,5:1 kontrastta kalır. Linux'ta
  sistemin vurgu rengi okunamadığından paletin rengi kalır.
- **Ana sayfa** (`Ctrl+Shift+H`, **Görünüm → Ana Sayfa**): boş ve adsız bir
  sekmenin başlangıç sayfasıdır; açık bir tane varsa ona geçilir, yoksa
  yenisi açılır. En üstte **Kaldığınız yerden devam edin** (en son açılan
  belge), altında başlamanın yolları, **Şablondan başlayın** (şablonlar tek
  tıkla yeni belge olur), sabitlenen ve son belgeler, Confluence'ta son
  değişen sayfalar ve Jira bağlıyken **Jira'da bana atananlar** (açık
  kayıtlar). Yazmaya başlamak belgeyi eskisi gibi başlatır.
- **İlk açılışta rol seçimi:** uygulama bu bilgisayarda ilk kez açıldığında
  "Kalem'i kimin için ayarlayalım?" diye sorar. **Yazar** sade şerit,
  satır numarasız sayfa ve solda başlıklar; **Analist** tam şerit, başlıklar,
  açık asistan ve analiz şablonu; **Geliştirici** sade şerit, sayfada satır
  numaraları, solda dosyalar, açık asistan ve kodlama ajanı spec şablonu
  ayarlar. **Şimdilik atla** hiçbir şeyi değiştirmez. Seçim **Görünüm →
  Kalem'i Kimin İçin Ayarlayalım…** ile yeniden yapılır; değişen her ayar
  Ayarlar'dan tek tek de değiştirilebilir.
- **Hızlı Not** (**Dosya → Hızlı Not**, `Ctrl+Shift+Alt+N`): açık
  klasörde, klasör yoksa `Belgeler\Kalem Notları` içinde
  `Not 2026-10-05 14.30.md` gibi tarihli bir not açar. Dosya ancak bir şey
  yazılıp kaydedilince oluşur; `Ctrl+S` kaydetme kutusu sormaz, boş
  bırakılan not hiçbir iz bırakmaz.
- **Sistem tepsisi** (**Görünüm → Sistem Tepsisinde Çalış**, Windows ve
  Linux): bildirim alanına bir simge konur ve hızlı not kısayolu sistem
  genelinde çalışır; uygulama başka bir penceredeyken de not açılır. Bu
  kipte son pencere kapanınca uygulama kapanmaz, tepside bekler; tepsi
  menüsündeki **Çıkış** kapatır. Kısayolu başka bir uygulama tutuyorsa
  tepsi menüsü yine çalışır.
- **Sekmeyi yeni pencereye taşıma**: sekmeye sağ tıklayıp **Sekmeyi Yeni
  Pencereye Taşı**, **Görünüm** menüsündeki aynı komut ya da sekmeyi
  pencerenin dışına sürükleyip bırakmak. Kaydedilmemiş değişiklikler de
  taşınır; geri alma geçmişi taşınmaz.
- **İki belge yan yana** (`Ctrl+Shift+Y`, **Görünüm → İki Belge Yan Yana**,
  şeritte **Görünüm** sekmesi): etkin belgenin yanına bir önce kullanılan
  sekme gelir, tek belge varsa yeni bir belge açılır. Sekmeye sağ tık →
  **Yanda Göster**, Dosyalar bölmesinde **Yanda Aç** (`Ctrl+Enter`) ya da
  sekmeyi sayfanın sağ/sol yarısına bırakmak da aynı işi yapar. Tıklanan taraf
  etkin olur: şerit, durum çubuğu, başlıklar ve asistan onu izler; `F6` diğer
  tarafa geçer. Ortadaki çizgi genişliği paylaştırır (çift tık eşitler). Bir
  tarafın çarpısı yalnızca o tarafı kapatır, sekme açık kalır. Uygulama
  kapanıp açılınca iki taraf yine gelir. Dar pencerede yalnızca etkin belge
  görünür.
- Dosyanın kodlaması ve satır sonu korunur: UTF-8 (BOM'lu/BOM'suz),
  UTF-16, CRLF/LF. UTF-8 olmayan eski dosyalar (Windows-1254/1252) bozuk
  karaktere dönüşmeden okunur ve kaydederken UTF-8'e çevrilir.
- Kaydetme atomiktir: yazma yarıda kesilirse eski belge yerinde kalır.
- **Sürüm geçmişi** (**Dosya → Sürüm Geçmişi…**): her kayıtta belgenin bir
  kopyası `%APPDATA%\kalem-desktop\history\` altında saklanır. 10 dakika
  içindeki kayıtlar tek sürümde birleşir (otomatik kaydetme geçmişi
  doldurmasın diye); belge başına en yeni 50 sürüm tutulur. Listeden seçilen
  sürüm önizlenir; **Bu Sürümü Geri Yükle** metni editöre tek bir düzenleme
  olarak koyar, Ctrl+Z önceki metne döndürür. Geçmiş belgenin yoluna
  bağlıdır: taşınan ya da yeniden adlandırılan belge yeni bir geçmişle
  başlar.
- **Notlarım** (Word'ün açıklamaları gibi; **Gözden Geçir → Yeni Not**,
  **Ekle → Yeni Not**, sağ tık ya da `Ctrl+Alt+M`): seçili sözcüklere (seçim
  yoksa imlecin olduğu ya da hemen solundaki sözcüğe) kendinize bir not
  bırakırsınız. Sözcükler notun rengine boyanır, not **Notlarım panelinde**
  bir kart olarak durur. Panel varsayılan olarak sağ yuvadadır, sola
  taşınabilir; alta taşınamaz, çünkü kartlar alt alta okunur. Not eklemek
  sayfanın genişliğini değiştirmez. Notun dört türü vardır: **Anlamadım**,
  **Dikkat**, **Sonra bak** ve **Not**. Karta tıklayınca sözcükler, boyalı
  sözcüklere tıklayınca kart gösterilir. Bir not **Çözüldü** ile kenara
  alınır (*Çözülenler* ile yine görünür) ya da silinir; silme geri alınabilir.
  **Önceki / Sonraki Not** notlar arasında gezer. Gözden Geçir şeridindeki
  **Notlarım** paneli açıp kapatır; **Görünüm → Notlarımın sözcüklerini
  metinde boya** boyamayı kapatır.
  - **Kenar notları:** panel sayfanın yanındayken (sol ya da sağ yuva) her
    kart, notun bağlı olduğu sözcüklerin hizasında durur ve sayfa kaydıkça
    onlarla birlikte kayar (Word ve Google Docs'un açıklamaları gibi); üst
    üste binecek kartlar aşağı itilir, sözcükleri kaybolan notlar sonda
    kalır. **Görünüm → Notlarım Satırlarının Hizasında** kapatılırsa kartlar
    eskisi gibi alt alta bir liste olur.
  - Notlar **yalnızca bu bilgisayarda** saklanır
    (`%APPDATA%\kalem-desktop\local-notes.json`, belge yoluna ya da
    Confluence sayfasına göre). Markdown'a, Confluence'a, dışa aktarmaya ve
    yazdırmaya hiç girmez; not eklemek belgeyi "kaydedilmemiş" yapmaz.
  - Not, sözcüklerine ve onların çevresine bağlıdır. Belgenin başka bir
    yeri değişince yerini bulur, sözcükleri biraz değişince onları izler.
    Sözcükler silinirse not "Sözcükleri artık yok" diye listenin sonunda
    kalır.
  - Kaydedilmemiş yeni bir belgedeki notlar, belge ilk kez kaydedilince
    onunla birlikte saklanır.
- **Başlıklar paneli boşken yer kaplamaz:** etkin belgede listelenecek
  başlık yoksa (yeni bir belge, bir metin dosyası) panelin yuvası katlanır,
  sayfa ortada kalır; ilk başlık yazılınca, yazmaya ara verildiğinde geri
  açılır. Ayar değişmez. Panelin kenardaki düğmesi onu o sekme için yine
  açar.
- **Belge haritası** (**Görünüm → Kaydırma Çubuğunun Yanında Belge
  Haritası**, başta açık): görünüme sığmayan bir belgede kaydırma
  çubuğunun yanında ince bir şerit; başlıklar gri, notlarım türlerinin
  renginde, asistanın değişiklikleri yeşil, aramanın bulduğu yerler turuncu
  çizgiyle işaretlenir. Şeride tıklamak belgenin o yerini görünümün ortasına
  getirir; üzerine gelince görünen kısım gösterilir. Odak modunda gizlenir.
- **Okunan yer korunur:** tam genişlik, yakınlaştırma, odak modu, panel
  açıp kapama ve pencere boyutu satırları yeniden kırar. Uygulama okunan
  bloğu (imlecin olduğu blok, imleç görünmüyorsa ekranın üçte birindeki
  blok) aynı yerde tutar. Pencere açık yan panellere ve okunabilir bir
  sayfaya yetmeyecek kadar darsa önce sol, gerekirse sağ yuva geçici olarak
  gizlenir; pencere genişleyince geri gelir, ayar değişmez.
- **Kapanırken sorma** (Ayarlar → Genel, varsayılan açık): uygulama
  kapanırken "Kalem kapatılsın mı?" diye sorar; "Bir daha sorma" ayarı
  kapatır. Birden çok pencereden birini kapatmak, tepsi simgesi açıkken
  pencereyi kapatmak, güncellemeyi kurmak için yeniden başlatmak ve
  bilgisayarı kapatmak sorulmaz.
- **Kaldığım yerden devam** (Notepad++ gibi; Ayarlar → Genel, varsayılan
  açık): uygulama kapanırken kaydedilmemiş sekmeler tek tek sorulmaz. Açık sekmeler sırasıyla,
  etkin sekme, her sekmenin kaydırma yeri ve pencerenin konumu/boyutu
  `session.json`'a yazılır. **Kaydedilmemiş metin taslak olarak saklanır,
  silinmez.** Sonraki açılışta hepsi aynen geri gelir: dosyalar diskten,
  Confluence sayfaları Confluence'tan yeniden okunur, kaydedilmemiş sekmeler
  "Kaydedilmedi" durumunda taslaklarıyla açılır.
  - Bu davranış yalnızca uygulamanın kendisi kapanırken geçerlidir.
    Birden çok pencere varken tek bir pencereyi kapatmak, bir sekmeyi
    kapatmak ya da tepsi simgesi açıkken son pencereyi kapatmak eskisi
    gibi kaydedilmemiş değişiklikleri sorar.
  - Ayar kapatılırsa kapanışta yine "Kaydet / Kaydetme" sorulur ve
    sekmeler geri gelmez.
- Kaydedilmemiş değişiklikler kurtarma taslağına yazılır; uygulama
  çökerse sonraki açılışta belge geri gelir.
- Dosya başka bir programda değişirse pencereye dönünce fark edilir.
- İsteğe bağlı otomatik kaydetme.
- HTML ve PDF olarak dışa aktarma, yazdırma. **Dosya → Sayfa Yapısı**:
  sayfa boyutu (A4, A3, A5, Letter, Legal), dikey/yatay, kenar boşlukları
  (Word'ün Normal / Dar / Geniş ön ayarları) ve PDF'te sayfa numarası.
  Ayarlar kalıcıdır ve hem PDF'e hem yazdırmaya uygulanır (sayfa numarası
  yalnızca PDF'te; yazdırma kutusunun kendi üst/alt bilgi seçeneği var).

**Word'e dışa aktarma**

- **Dosya → Dışa Aktar → Word (.docx)**: başlıklar, kalın/italik/üstü
  çizili, satır içi kod, yazı rengi, bağlantılar, iç içe madde ve numaralı
  listeler (her numaralı liste kendi başlangıcından sayar), görev
  kutuları (☑/☐), alıntılar, kod blokları, yatay çizgi ve tablolar
  (hizalama, renk ve sütun genişliğiyle) Word öğelerine çevrilir.
- Belgenin yanındaki ve pakete gömülü PNG, JPEG, GIF ve BMP görseller
  dosyaya gömülür, sayfaya sığacak şekilde küçültülür; web'deki görseller
  indirilmez, yerlerine alt metinleri yazılır.
- Sayfa boyutu, yönlendirme, kenar boşlukları ve sayfa numarası
  **Sayfa Yapısı** ayarlarından alınır.
- **Dipnotlar** (GFM söz dizimi: metinde `[^1]`, ayrı paragrafta
  `[^1]: açıklama`) gerçek Word dipnotu olur; tanım paragrafları gövdeden
  çıkar. HTML dışa aktarmada referanslar üst simge numaraya, tanımlar
  belgenin sonunda geri bağlantılı bir listeye dönüşür. Numaralar ilk
  referans sırasına göre verilir.

**Görselleri büyük görmek**

- Belgedeki bir görsele tıklamak onu pencereyi kaplayan bir görüntüleyicide
  açar. ← / → (ya da kenarlardaki oklar) belgedeki diğer görsellere geçer;
  görsele tıklamak gerçek boyutuna büyütür (kaydırılarak gezilir), bir daha
  tıklamak pencereye sığdırır. Esc, ✕ ya da görselin dışına tıklamak kapatır.
- Görselin açıklaması (alt metni) görüntüleyicideki **Açıklamayı düzenle**
  ile ya da **Alt+tıklama** ile düzenlenir. Diyagramlar tıklamayla değil,
  çift tıklamayla diyagram düzenleyicide açılır.

**Word'den içe aktarma**

- **Dosya → Word'den İçe Aktar** (`.docx`): başlıklar, kalın/italik/üstü
  çizili, bağlantılar, iç içe ve numaralı listeler, alıntılar, tablolar ve
  görseller Markdown'a çevrilir.
- Belgedeki görseller ilk kayıtta belgenin yanındaki `<belge>.assets/`
  klasörüne çıkarılır.
- Word'den **yapıştırma** da çalışır (Kalem'in kendi yapıştırma boru hattı);
  içe aktarma ile aynı dönüştürücüyü kullanır.
- Eski `.doc` biçimi desteklenmez; Word'de `.docx` olarak kaydedilmelidir.

**Confluence**

- **Confluence paneli** (bağlıyken; varsayılan olarak sol yuvada): bağlı sitenin alanları ve sayfa
  ağacı. Ağaç ok simgeleri, girinti çizgileri ve açık sayfayı gösteren bir
  vurguyla çizilir; satırın üzerine gelince **Bu sayfada ve altındaki
  sayfalarda ara**, **Alt sayfa ekle** ve **Favorilere ekle** çıkar.
  Klavyeyle gezilir (`↑`/`↓`, `→` açar ya da ilk alt sayfaya gider, `←`
  kapatır ya da üst sayfaya döner, `Home`/`End`; arama kutusunda `↓` listeye
  iner). Araç çubuğunda **Açık sayfayı ağaçta göster** (etkin sekmenin
  sayfasının üst sayfalarını sorup ağacı oraya kadar açar) ve **Tümünü
  daralt** vardır. Satır düğmeleri satırın sağında yüzer; başlık bölmenin
  tüm genişliğini kullanır. Gezinme bölmesi sağ kenarından sürüklenerek
  genişletilir (ok tuşları da çalışır, çift tık varsayılana döndürür);
  genişlik hatırlanır.
- **Blok blok birleştirme:** siz bir Confluence sayfasını düzenlerken biri
  sayfayı kaydetmişse, kaydedince çıkan uyarıda **Birleştir…** düğmesi
  vardır (sayfayı ezmeden ya da kendi değişikliklerinizi atmadan). Sayfanın
  açtığınızdaki hali, sizin sürümünüz ve Confluence'taki yeni sürüm
  paragraf, başlık, liste, tablo ve kilitli makro düzeyinde karşılaştırılır.
  Yalnızca bir tarafın değiştirdiği bloklar kendiliğinden birleşir; art
  arda değişen bloklar da birbirine en çok benzeyenlerle eşlenip ayrı ayrı
  değerlendirilir. İki tarafın da farklı değiştirdiği her blok bir
  **çakışma** olur: pencerede iki sürüm yan yana, farklı sözcükler
  işaretli gösterilir ve her biri için **Sizin sürümünüz**, **Confluence'taki**
  ya da **İkisini de tut** seçilir (bloğun açtığınızdaki hali de
  açılabilir; **Hepsinde Sizinki** / **Hepsinde Confluence'taki** tümüne
  birden uygular). **Belgeye Uygula** sonucu tek bir düzenleme olarak
  belgeye koyar (`Ctrl+Z` kendi metninizi geri getirir); **Birleştir ve
  Kaydet** ayrıca yeni sürüm olarak kaydeder. Kayıt yeni sürümün üzerine
  yapılır: öbür kişinin blokları Confluence'taki XML'leriyle bayt bayt geri
  yazılır, yalnızca sizin değiştirdiğiniz bloklar Markdown'dan çevrilir;
  sizin bloklarınızdaki bahsetmeler ve makrolar da korunur. Birleştirirken
  sayfa yeniden değişirse bu söylenir ve yeniden birleştirilir.
- **Favori grupları:** favoriler adlandırılmış gruplara ayrılabilir. Bir
  favorinin satırındaki klasör düğmesi (**Bir gruba koy…**) mevcut
  grupları, **Grupsuz**'u ve yeni grup adı kutusunu gösterir (adı yazıp
  `Enter`). Favoriler sürüklenip bir grubun başlığına bırakılabilir;
  **Favoriler** başlığına bırakılan favori gruptan çıkar. Grup başlıkları
  açılıp kapanır, sayfa sayısını gösterir; üzerine gelince **Grubu yeniden
  adlandır** (var olan bir adı verince iki grup birleşir) ve **Grubu dağıt**
  (sayfaları favorilerde kalır) çıkar. Önce grupsuz favoriler, sonra
  gruplar listelenir; gruplar ayarlarla saklanır ve her pencerede aynıdır.
- **Otomatik fetch:** açık Confluence sayfalarına 10 dakikada bir yeni sürüm
  var mı diye bakılır. Değişikliğiniz olmayan sayfa yerinde güncellenir (imleç
  ve kaydırma yeri kalır); o sırada başka sekmedeyseniz sekmesinde siz bakana
  kadar **↓** görünür. Kaydedilmemiş değişikliğiniz varsa sayfaya dokunulmaz,
  sekme işaretlenir: yeni sürüm sizin değiştirdiğiniz yerlere dokunmuyorsa
  **↓**, aynı yerler değiştiyse adı **kırmızı** olur; belgenin üstündeki
  **Birleştir…** blok blok birleştirmeyi açar. Süre (1 dakika – 24 saat) ve
  tamamen kapatma **Ayarlar → Bağlantılar → Confluence**'tadır.
- **Confluence öğeleri ve bağlantılar:** sayfadaki korunan öğeler (🔒 ile
  gösterilen bahsetmeler, sayfa/blog/alan bağlantıları, tarihler, Jira
  kayıtları, durumlar, çapalar ve diğer satır içi makrolar) **tıklayınca
  tarayıcıda açılır**. Üzerine gelip bekleyince bir kart açılır:
  - öğenin türü ve başlığı (Jira anahtarı ve sunucusu; bahsedilen kişinin
    adı, kullanıcı adı ve e-postası — sunucudan sorulur; bağlantılı
    sayfanın alanı; durumun renkli etiketi; tarihin uzun yazılışı),
  - makronun ayarları (ör. `toc` için `maxLevel`),
  - tarayıcıdaki adresi ve **Tarayıcıda Aç**, **Kopyala**, **Bağlantıyı
    Kopyala** düğmeleri; bağlantılı sayfalar için **Kalem'de Aç** (sayfayı
    bir sekmede açar).
  - Jira'nın adresi sayfada yazmaz: Cloud'da sitenin kendi adresi
    (`/browse/ANAHTAR`), Server'da önce Jira makrosunun sunucu listesinden
    (`/rest/jiraanywhere/1.0/servers`, her kullanıcı okuyabilir), sonra
    Confluence'ın uygulama bağlantılarından (`/rest/applinks/…`, çoğu sitede
    yönetici ister) makronun sunucu kimliğiyle bulunur; o da olmazsa Kalem'in
    Jira bağlantısının adresi kullanılır.
  - Jira kaydının kartında her zaman **Aç** vardır: kaydı Kalem'de açar (bkz.
    **Jira**). Jira bağlıysa kart kaydın özetini, durumunu, türünü ve atananı
    da gösterir. Kayda **tıklamak** da onu Kalem'de açar; JQL'li Jira
    makroları aramayı açar.
  - Yalnızca Confluence'ta görünen makrolar (ör. `toc`) sayfanın kendisini
    tarayıcıda açar.
  Sıradan bağlantılarda da aynı kart adresi gösterir ve **Tarayıcıda Aç**
  sunar; bağlantı metni düzenlenebilsin diye onlarda tek tıklama imleci
  koyar, `Ctrl+tıklama` açar.
- Server / Data Center'da bir sayfanın alt sayfaları istenirken sunucu 500
  hatası verirse (bazı sayfalarda `expand=children.page` isteği düşer)
  Kalem daha basit isteklerle, en son da aramayla (`parent=ID`) yeniden
  dener; yine olmazsa hatanın yanında **Yeniden dene** çıkar, dalı kapatıp
  açmak da yeniden ister.
- **Arama:** kutunun altındaki **Başlıklar / İçerik** seçimi.
  - **Başlıklar:** başlığı yazılanla başlayan sayfalar (yeniden eskiye),
    eşleşen kelimeler işaretlenir; sayfa ID'si ve adresi de kabul edilir.
  - **İçerik:** sayfaların başlığında, metninde ve etiketlerinde arar
    (CQL `text~`). Her kelime aranır, son kelime yazılırken önek olarak da
    (`onay` → `onaylama`); `"tam ifade"` ifadeyi olduğu gibi, `-kelime` ya da
    `-"ifade"` dışarıda bırakır. Sonuçlarda bulunan kelimenin geçtiği metin
    parçası vurgulu, sayfanın yeri (alan › üst sayfalar) ve ne zaman
    değiştiği (“3 gün önce”) görünür; sıralama Confluence'ın ilgililiğine
    göredir. 25'er sonuç gelir, **Daha fazla sonuç göster** devamını ekler
    ("25 / 140 sonuç").
  - **Filtreler** (huni düğmesi; etkin filtre sayısını gösterir):
    değiştirilme zamanı (son 1 gün / hafta / ay / yıl), sıralama (ilgililik,
    son değişiklik, başlık), etiket, **Yalnızca üzerinde çalıştığım
    sayfalar** (`contributor = currentUser()`) ve ağaçtan seçilen bir
    sayfanın altı (`ancestor`). Yalnız bir filtre de arama sayılır (ör. "son
    bir haftada değişen sayfalarım").

- **Bahsetme ve Jira kaydı eklemek:** Confluence bağlıyken metnin içinde
  bir kelimenin başına **`@`** yazınca kişi arama kutusu açılır; yazdıkça
  sitenin kullanıcıları adlarına göre aranır (Cloud'da `/rest/api/search/user`,
  Server / Data Center'da o, CQL kullanıcı araması ya da eski
  `/rest/prototype/1/search/user.json`). `↑`/`↓`, `Enter` (ya da tıklama) seçer,
  `Esc` kapatır. Seçilen kişi satırın içine **@Ad Soyad** olarak girer ve
  kaydedince Confluence'ta gerçek bir bahsetme (`ri:user`) olur — kişiye
  Confluence'ın bildirimi gider.
  - **`/` menüsünde** de **Bir kişiden bahset** ve **Jira kaydı** vardır. Bu
    ikisi bloğu değiştirmez: `/jira` yazıp seçince `/jira` silinir ve kutu
    **imlecin olduğu yerde, satırın içinde** açılır; ardından yazılan arama
    olur. Jira bağlıysa anahtar (`ABC-12`), kelime ya da JQL ile Jira'da
    aranır ve kayıtlar özetleriyle listelenir; bağlı değilse yazılan anahtar
    olduğu gibi eklenir.
  - Jira kaydı Confluence'a `jira` makrosu olarak yazılır; makronun sunucusu
    sitenin Jira listesinden (`/rest/jiraanywhere/1.0/servers`) Kalem'in
    bağlı olduğu Jira'ya göre, yoksa varsayılan Jira olarak seçilir.
    Confluence bağlı değil, yalnızca Jira bağlıysa kayıt `…/browse/ANAHTAR`
    bağlantısı olarak eklenir.
  - Eklenenler sayfadaki diğer korunan öğeler gibi görünür, üzerine gelince
    kartı açılır; yerel bir belgede de yazılabilir, **Confluence'ta yayımla**
    ile sayfaya gerçek bahsetme ve makro olarak gider.
- **Confluence'ta yayımla:** yerel bir belge (ör. bir `.md` dosyası)
  Confluence'ta **yeni bir sayfa** olarak açılır. Düğme, Confluence bağlıyken
  şeridin sağ üstünde, kayıt durumunun yanındadır (her şerit sekmesinde
  görünür); **Dosya → Confluence'ta Yayımla…** de aynı işi yapar. Pencerede:
  - **Sayfa başlığı:** belge bir 1. düzey başlıkla açılıyorsa o, değilse
    dosyanın adı. Başlık o başlıksa sayfada tekrarlanmaz (seçenek).
  - **Alan** ve **konum:** alanın en üstü ya da ağaçta gezilerek (▸ ile alt
    sayfalar açılır) veya başlığıyla aranarak bulunan bir sayfanın altı;
    seçilen yer "Geliştirme › Ana Sayfa" gibi gösterilir. Seçilen alan
    hatırlanır.
  - Belgenin yerel **resimleri** ve göreli bağlantılarla verilen
    **dosyaları** (ör. `images/akis.png`, `ekler/rapor.pdf`; yapıştırılmış
    resimler de) sayfaya **ek** olarak yüklenir ve sayfa onları gösterir.
    Farklı klasörlerdeki aynı adlı dosyalar ayrı adlar alır (`akis-2.png`);
    okunamayan dosyalar yayımlandıktan sonra listelenir. Web adresleri ve
    başka belgelere bağlantılar olduğu gibi kalır.
  - **Yeni sayfayı Kalem'de aç** (varsayılan): sayfa bir sekmede açılır;
    sonuç penceresinden tarayıcıda da açılabilir.
  Zaten bir Confluence sayfası olan sekme yayımlanmaz; o **Kaydet** ile
  kaydedilir.

- **Dosya → Confluence'tan Aç** (ya da Ekle → İçe Aktar → **Confluence**):
  bir Confluence sitesine bağlanır, sayfaları başlığa ve alana göre arar.
  Arama kutusuna sayfa ID'si (`123456`) ya da tarayıcıdaki adresi de
  yapıştırılabilir: Cloud'un `…/pages/123456/…`, Server'ın
  `viewpage.action?pageId=…` ve `/display/ALAN/Başlık` adresleri ile kısa
  bağlantılar (`/x/…`). Adres bağlı sitenin değilse sonuç gelmez; yalnızca
  rakamlar yazılırsa o ID'li sayfa ile başlığında o rakamlar geçenler listelenir.
  Seçilen sayfa bir sekmede açılır; **Kaydet** (`Ctrl+S`) sayfayı
  Confluence'a yeni bir sürüm olarak yazar. Farklı Kaydet sayfayı yerel bir
  Markdown dosyasına çevirir.
  - **Confluence Cloud**: site adresi (`https://şirket.atlassian.net`),
    Atlassian e-postası ve bir API jetonu (id.atlassian.com → Güvenlik →
    API jetonları). **Server / Data Center**: site adresi ve kişisel erişim
    jetonu; kullanıcı adı boş bırakılır (kullanıcı adı girilirse jeton parola
    olarak gönderilir).
  - Jeton işletim sisteminin şifrelemesiyle (`safeStorage`) saklanır,
    arayüze hiç dönmez. Şifreleme yoksa yalnızca uygulama açıkken bellekte
    tutulur.
  - Sayfanın ekli görselleri editörde görünür. Sayfaya eklenen yeni
    görseller kaydederken sayfaya ek olarak yüklenir.
    - Görsel doğrudan indirme adresinden (`/download/attachments/<sayfa>/<ad>`)
      istenir; REST API'ye ancak dosya orada yoksa sorulur. Böylece çok
      görselli bir sayfa Data Center'ın hız sınırını (REST çağrılarını
      sayar) bir anda tüketmez.
    - Server / Data Center'a **kullanıcı adı + parola** ile bağlanılmışsa
      indirme adresine `os_authType=basic` eklenir: Confluence kendi
      sayfalarında parolayı ancak böyle okur, yoksa giriş sayfasını döner.
    - Gelen yanıtın gerçekten görsel olduğu baytlarından anlaşılır; giriş ya
      da hata sayfası görsel diye gösterilmez.
  - **Değişiklikler** (kaydedilmemiş değişiklik varken kaydetme durumunun
    yanındaki düğme ya da **Dosya → Confluence Değişiklikleri…**): sayfanın
    açıldığı ya da son kaydedildiği hâline göre neyin değiştiğini `git diff`
    gibi gösterir — silinen satırlar kırmızı, eklenenler yeşil, satır içinde
    değişen sözcükler vurgulu; **Birleşik** ya da **Yan yana** görünüm. Her
    değişiklik **Bu değişikliği geri al** ile tek başına, ya da **Tümünü
    Geri Al** ile hepsi birden geri alınır (editörde tek adım: `Ctrl+Z` geri
    getirir). **Confluence'a Kaydet** buradan kaydeder ve ayrıca sormaz.
    Varsayılan olarak **Kaydet** önce bu ekranı açar; Ayarlar → Bağlantılar →
    *Confluence'a kaydetmeden önce değişiklikleri göster* ile kapatılır.
  - Siz açtıktan sonra sayfa Confluence'ta değiştiyse kaydetme durur;
    **Confluence Sürümünü Yükle** ya da **Üzerine Yaz** seçilir.
  - Sayfada Markdown karşılığı olmayan içerik varsa (makrolar, sayfa düzeni,
    bahsetmeler, satır içi yorumlar, birleştirilmiş hücreler…) açılışta
    uyarı çıkar ve ilk kayıttan önce onay istenir: kaydetmek bu içeriği
    sayfadan kaldırır. Önceki sürüm Confluence'ın sayfa geçmişinde kalır.
- **Dosya → Confluence'tan İçe Aktar** (ya da Ekle → İçe Aktar → Confluence
  Sayfası): Confluence'ın iki metin biçimini de okur, hangisi olduğunu
  içerikten anlar. **Depolama biçimi** (storage format; Confluence'ın kaynak
  düzenleyicisinde ve REST API'sinde görünen XHTML, `.xml`/`.xhtml`/`.html`)
  ve eski **wiki biçimlendirmesi** (`h1.`, `*kalın*`, `{code}`; `.txt`/`.wiki`).
  Confluence'ın dışa aktardığı HTML sayfası da açılır.
- **Dosya → Dışa Aktar → Confluence (depolama biçimi)** ya da **Confluence
  (wiki biçimlendirmesi)**: başlıklar, kalın/italik/üstü çizili, satır içi
  kod, bağlantılar, görseller, listeler, görev listeleri, tablolar, alıntılar,
  renkli metin ve kod blokları karşılıklarına çevrilir.
- Kod blokları `code` makrosu olur, dil adı Confluence'ınkine çevrilir
  (`javascript` ↔ `js`, `python` ↔ `py`…). Görev listeleri depolama
  biçiminde Confluence görevleri, wiki'de `(/)` / `( )` ile başlayan
  maddeler olur.
- Markdown'da panel yok: **info/note/warning/tip** panelleri simgesiyle
  (ℹ️ 📝 ⚠️ 💡) başlayan alıntılara dönüşür, panel başlığı kalın ilk satır
  olur. Böyle başlayan bir alıntı dışa aktarılırken yeniden panel olur.
- Göreli görseller ve dosya bağlantıları Confluence ekine (`ri:attachment`)
  çevrilir; dosyaların sayfaya ayrıca eklenmesi gerekir.

**Jira**

- **Dosya → Jira…** Jira'yı Kalem'de açar. Bağlı değilse önce giriş ister:
  **Jira Cloud**'da Atlassian e-postası ve API jetonu (aynı Atlassian
  sitesinde Confluence Cloud bağlıysa onun oturumu sormadan kullanılır),
  **Server / Data Center**'da kişisel erişim jetonu (kullanıcı adı boş).
  Adres, Confluence'ın bildiği Jira'dan ya da tıklanan kaydın adresinden
  doldurulur. Jeton Confluence'ınki gibi şifrelenerek saklanır (`jira.json`).
- Confluence sayfasındaki Jira kayıtları (`jira` makrosu) ve belgelerdeki
  `…/browse/ANAHTAR` bağlantıları **Kalem'de açılır**: tür, durum (Jira'nın
  renkleriyle), öncelik, atanan, raporlayan, tarihler, etiketler, bileşenler,
  sürümler, açıklama ve yorumlar (Markdown olarak), üst kayıt, alt görevler ve
  bağlantılı kayıtlar. Bir alt göreve ya da bağlantılı kayda tıklamak onu aynı
  pencerede açar, **Geri** (`Alt+←`) döner; açıklamadaki Jira bağlantıları da
  orada açılır. **Tarayıcıda Aç**, **Efor gir**, **Favorilere ekle**,
  **Anahtarı Kopyala**, **Bağlantıyı Kopyala**.
- **Statü:** başlıktaki statü etiketine tıklamak kaydın o statüden
  geçebileceği adımları listeler (Jira'nın geçişleri); birini seçmek kaydı
  ilerletir. Çözüm (Resolution) isteyen adıma Done, Fixed, Tamamlandı ya da
  sunulan ilk çözüm verilir; ekranı başka zorunlu alan isteyen adım 🔗 ile
  işaretlidir ve kaydı Jira'da açar. Adım göndermeden önce Jira'dan yeniden
  okunur; sonra kayıt ve Jira paneli yenilenir.
- **Geliştirme:** kaydın dalları, commit'leri ve pull request'leri Jira'nın
  "Development" bölümündeki gibi sayılır ("2 dal · geçen hafta güncellendi",
  "1 pull request MERGED"); her satır açılınca listesi gelir (dal ve depo,
  commit kimliği ve mesajı, PR'ın dalları ve durumu), öğe tarayıcıda açılır.
  Bilgi Jira'nın `dev-status` API'sinden, bağlı tüm araçlardan (Bitbucket,
  GitHub, GitLab…) okunur; bilgi yoksa bölüm görünmez.
- **Efor gir:** süre **1h, 2h, 3h, 5h, 8h** düğmeleriyle ya da yazılarak
  (`2h`, `1h 30m`, `90m`, `1,5`, `2s 15dk`); tarih (Bugün / Dün), kalan
  tahmin (süre değiştikçe kendisi düşer) ve açıklama (boşsa "Working on
  issue ANAHTAR"). **Tempo Timesheets** kuruluysa efor Tempo'ya
  (`/rest/tempo-timesheets/4/worklogs`) iş özellikleriyle (ör.
  "Faturalandırılacak Şirket", "Servis") gider; zorunlu olanlar
  doldurulmadan gönderilmez. Liste seçenekleri Tempo'nun kendi penceresinin
  sorduğu yerden gelir: özelliğin `externalUrl` adresi (ör. hesabın
  `…/billingKeyList/{IssueKey}`'i ya da ScriptRunner'daki bir dinamik liste;
  JSONP yanıtı da okunur), yoksa statik liste ya da projenin hesapları; son
  4 ayda Tempo'ya girdiğin değerler de eklenir ve hiçbir şey hatırlanmamışsa
  formu en son girdiğin değerler başlatır. Listeler **yazarak seçilir**: kutuya
  yazılan her harf listeyi daraltır (`s` → `sa` → "Satış…"; önce adı yazılanla
  başlayanlar, sonra bir kelimesi başlayanlar, sonra içinde geçenler; büyük/küçük
  harf ve Türkçe harfler fark etmez). `↑`/`↓` gezer, `Enter` ya da tıklama seçer,
  `Esc` kapatır; kutuyu boşaltmak seçimi kaldırır. Kullanıcı bilgisi yalnızca aynı
  Jira'daki adreslere gönderilir. Bir liste boş gelirse **Tempo
  ayrıntıları** Tempo'nun yanıtını kopyalanabilir biçimde gösterir. Seçilen
  özellikler Jira sitesi başına hatırlanır (`jira-worklog.json`) ve form bir
  dahaki sefere onlarla açılır.
  Tempo yoksa (ve Cloud'da) efor Jira'nın kendi iş kaydına girilir. Formda
  harcanan/kalan süre ve kayda girdiğin son eforlar da görünür.
- Açıklaması ve yorumları **HTML** olarak saklayan Jira'larda (ör. JEditor
  eklentisi) metin kod gibi değil, sayfa gibi çizilir: Jira'nın kendi
  çizimi (`expand=renderedFields`) kullanılır; uyarı/bilgi/fikir kutuları
  simgeli alıntı olur. HTML güvenli biçimde (çalıştırılmadan) Markdown'a
  çevrilerek gösterilir; asistana düz metni gider.
  JEditor'a yapıştırılan görseller kendi servlet'inden gelir
  (`/plugins/servlet/jeditor_file_provider?imgId=…&fileName=…`): Kalem
  onları Jira girişinizle ister (`kalem-doc://jira/jeditor?…`). `imgId`
  işin bir ekinin kimliğiyse ek olarak, değilse önce servlet'ten, sonra
  aynı adlı ekten yüklenir. Yüklenemeyen görselin kartında servlet'in değil
  görselin adı (`fileName`) yazar. Başka bir Jira sitesindeki görsellere
  giriş bilgisi gönderilmez.
- Bölümler (açıklama, alt görevler, bağlantılar, yorumlar) Jira'daki gibi
  katlanır. Bağlantılar ilişkisine göre gruplanır ("blocks", "mentioned in"…);
  Jira dışı bağlantılar da (`/remotelink`) listelenir. **Confluence sayfası**
  bağlı Confluence sitesindeyse tıklamak onu Kalem'de bir sekmede açar
  (adresteki sayfa kimliğiyle ya da `/display/ALAN/Başlık` adresinden
  aranarak); değilse tarayıcıda açılır.
- **İstek sınırı:** Jira Data Center jetonla ya da şifreyle gelen REST
  çağrılarını sayar (tarayıcının kendi istekleri sayılmaz) ve hak bitince
  HTTP 429 ("rate limit exceeded") ile geri çevirir. Kalem bu yüzden bir
  Jira sitesine aynı anda en çok 2 istek gönderir; Jira'nın
  `X-RateLimit-*` başlıklarından kalan hakkı okur ve hak azalınca
  istekleri dolma hızına göre aralıklar. 429 gelince o siteye giden
  **bütün** istekler Jira'nın istediği süre (`Retry-After`, en çok 2 dk)
  kadar durur: o sırada arka plan okumaları (kartlar, Geliştirme paneli,
  Tempo liste seçenekleri) hiç gönderilmez, senin istediğin bir kez
  bekleyip yeniden dener (en çok 1 dk). Efor formu beklemeyi geri sayımla
  gösterir; hiçbir şey kaydedilmemişse bunu söyler. Kim olduğun, Tempo'nun
  alanları ve seçenekleri, son değerlerin yarım saat; Confluence'taki Jira
  kartlarının bilgisi 2 dk, Geliştirme paneli 5 dk hatırlanır.
- Arama: anahtar (`QR-123`), kelimeler (`text ~`) ya da JQL; 25'er sonuç,
  **Daha fazla sonuç göster**. Cloud'da `/rest/api/2/search/jql`, Server'da
  `/rest/api/2/search` kullanılır.
- **Jira paneli** (bağlıyken): bana atanan açık kayıtlar, raporladıklarım,
  izlediklerim, son güncellenenler, **★ Favoriler** ya da bir arama; kayda
  tıklamak onu açar. Kayıtlar kart olarak çizilir: türün renkli simgesi,
  anahtar, statü, iki satırlık özet ve atananın baş harfleri. Alt görevler
  üst kayıtlarının altında **ağaç** olarak gruplanır (sonuç sırası korunur);
  üst kart alt görevlerinden kaçının bittiğini gösterir ve ▸ düğmesi onları
  katlar. Aramada bulunmayan bir üst kayıt da alt görevlerinin başında soluk
  görünür. Ağaçta ↑/↓, Home/End gezinir; ← katlar, → açar.
  - **Tür süzgeci:** listenin üstünde her kayıt türü için bir çip (kaçar
    tane olduğuyla); birkaçı birlikte seçilebilir. Yüklenmiş sonuçları süzer.
  - **Sağ tık** (ya da Menü tuşu / Shift+F10): **1h / 2h / 3h / 5h / 8h**
    düğmeleri formda hatırlanan seçimlerle **bugüne** efor girer (sonuç
    satırda görünür; zorunlu bir Tempo özelliği hiç seçilmemişse kayıt efor
    formuyla açılır), **Efor gir…**, favorilere ekle/çıkar, **Aç**,
    **Anahtarı kopyala**.
  - **Favoriler:** satırdaki ☆ (üstüne gelince görünür), sağ tık menüsü ya
    da kayıt penceresindeki düğmeyle eklenir; Jira sitesi başına ayarlarda
    saklanır ve eklenme sırasıyla listelenir. Artık okunamayan bir favori
    saklandığı haliyle görünür.
- Kalem Jira'ya kendiliğinden yazmaz: efor girişi ve statü değişikliği
  yalnızca senin tıklamanla yapılır; asistanın Jira'ya yazmaları (kayıt
  açma, yorum, statü) her seferinde onay ister.

**Paneller ve Ayarlar**

- Başlıklar, Dosyalar, Confluence ve Jira panelleri IDE'lerdeki araç
  pencereleri gibi **sol**, **sağ** ya da **alt** (belgenin altı) yuvaya
  yerleştirilir ya da gizlenir. Bir yuva aynı anda bir paneli gösterir ve
  başlığında, asistan paneli gibi, o panelin simgesi ve adı yazar. Panellerin
  sekmeleri pencerenin kenarındadır: sol ve sağ yuvanınkiler asistanın düğmesi
  gibi **simge** (solda kendi şeridi, sağda asistanın üstü); üzerine gelince
  ya da klavyeyle odaklanınca adı yanında görünür. Açık panelin düğmesinin
  kenar tarafında bir çizgi vardır. **Notlarım**'ın düğmesinde belgedeki not
  sayısı, asistanınkinde belgede bekleyen değişikliklerin sayısı yazar;
  asistan çalışırken düğmesinde bir nokta yanıp söner. Alt yuvanınkiler durum
  çubuğunda **yatay** ve adlıdır. Sekme paneli açar; o panel zaten açıksa
  yuvayı kapatır.
- Bir panelin sekmesine ya da yuvanın başlığına sağ tıklamak (ya da yuvanın
  **⋯** düğmesi) onu **Sola / Sağa / Alta Taşı** ya da **Gizle** seçeneklerini
  verir. Sağ ve alt yuvalar da kenarlarından sürüklenerek boyutlandırılır
  (çift tık varsayılana döner); yerler ve boyutlar hatırlanır.
- **Confluence ve Jira panelleri yalnızca bağlantı kurulunca görünür**;
  bağlantı kesilince kaybolur.
- **Dosya → Ayarlar…** (`Ctrl+,`; macOS'ta uygulama menüsünde de): bütün
  ayarlar tek pencerede, solda kategoriler — **Görünüm** (tema, dil,
  yakınlık, tam genişlik), **Düzenleyici** (otomatik kaydetme, yazım
  denetimi), **Paneller** (panellerin yeri, yuvaların açıklığı ve
  boyutları), **Asistan** (hizmet ve model, panel, belgeyi kendiliğinden ekleme),
  **Bağlantılar** (Confluence ve Jira: bağlan / bağlantıyı kes), **Sayfa
  Düzeni** (kâğıt, yönlendirme, kenar boşlukları, sayfa numarası) ve
  **Sistem** (güncelleme denetimi, bildirim alanı, Git'i otomatik getirme).
  Üstteki arama kutusu bütün kategorilerde arar; Türkçe ya da İngilizce
  yazılabilir, harf ayrımı ve şapka/nokta farkı gözetmez ("koyu", "dark",
  "kagit"). Her kategoride **Varsayılanlara Dön** düğmesi vardır. Menülerdeki
  ve şeritteki hızlı ayarlar (tema, dil, sayfa düzeni…) yerinde durur;
  oradan yapılan değişiklik açık pencerede hemen görünür.
- **Kısayolları değiştirme** (Ayarlar → **Kısayollar**): menülerdeki bütün
  komutlar aranabilir bir listededir. Kısayola tıklayıp yeni tuşlara basılır;
  tuşlar başka bir komuttaysa Kalem söyler ve **Burada kullan** ile alır.
  Geri silme tuşu kısayolu kaldırır, **Varsayılan** eskisine döndürür. Kopyala,
  yapıştır, geri al gibi metin tuşları değişmez.
- **Ayarları taşıma** (Ayarlar → Genel): ayarlar bir dosyaya yazılır, başka
  bilgisayarda o dosyadan alınır. Almadan önce nelerin değişeceği ve dosyanın
  getirdiği MCP sunucuları gösterilir. Parolalar, anahtarlar, asistanın belleği
  ve izinleri, proxy ve bu bilgisayardaki yollar dosyaya yazılmaz.

**Diyagramlar**

- **Ekle → Diyagram** akış diyagramı düzenleyicisini ayrı bir panelde açar:
  soldaki şekiller (Başla/Bitir, Adım, Karar, Girdi/Çıktı, Belge,
  Veritabanı, Alt süreç, Bağlayıcı, Metin, Çoklayıcı, Grup) kanvasa sürüklenir ya da
  tıklanır — bir şekil seçiliyken tıklanan yenisi altına, ona bağlı olarak
  eklenir. Şekillerin kenarındaki noktalardan sürükleyerek ok çizilir; şekle
  ya da oka çift tıklayınca yazılır (Shift+Enter yeni satır). Bir kararın
  ilk çıkışı **Evet**, ikincisi **Hayır** etiketini kendiliğinden alır; yana
  giden dal elmasın köşesinden çıkar.
  - **Metin şekle sığar:** uzun metin şeklin içinde satırlara bölünür;
    yine sığmazsa yazı, kelimeler bölünmeden ve satırlar şeklin dışına
    taşmadan sığana kadar küçülür (en az 6 punto). Elmas, daire ve belgenin
    dalgalı alt kenarı gibi daralan yerler hesaba katılır. Küçülen yazı
    yakınlaştırılarak okunur; şekli büyütmek yazıyı yeniden büyütür.
    - Satırlar gerçek yazı tipiyle ölçülerek bölünür; resim başka bir
      bilgisayarda ya da Confluence'ta açıldığında da taşmasın diye
      Segoe UI, Arial ve sistemin yazı tipinden en genişi esas alınır.
    - Yazısı 10 puntonun altına inen şeklin köşesinde turuncu bir nokta
      çıkar (yalnızca düzenleyicide). Böyle bir şekil seçiliyken araç
      çubuğundaki **Şekli metne göre büyüt** şekli önce en uzun kelimeye
      yetecek kadar genişletir, sonra metin 14 puntoda sığana kadar
      uzatır (daire iki yönde büyür); grubu da onunla büyür, Ctrl+Z
      geri alır.
    - Şekle yazarken kutudaki yazı, şeklin çizeceği boyutta görünür.
  - **Seçim:** tıklama, Shift/Ctrl+tıklama (seçime ekler/çıkarır), boş
    kanvasta sürükleyerek seçim kutusu, Ctrl+A. Seçilenler birlikte taşınır,
    silinir, renklendirilir, ok tuşlarıyla kaydırılır.
  - **Kopyala / kes / yapıştır / çoğalt** (Ctrl+C / X / V / D): aradaki
    oklarla birlikte; başka bir diyagrama da yapıştırılır.
  - **Hizalama:** birden fazla şekil seçiliyken sola/ortaya/sağa,
    üste/ortaya/alta hizalama ve yatay/dikey eşit aralıkla dizme. Taşırken
    başka bir şeklin kenarı ya da ortasıyla hizalanınca kılavuz çizgisi
    çıkar ve şekil oraya oturur (Alt basılıyken kılavuz yok).
  - **Otomatik yerleşim:** akışı yukarıdan aşağıya katmanlara dizer; geri
    dönen oklar düzeni bozmaz. Gruplar tek bir şekil gibi yerleşir, içleri
    korunur.
  - **Gruplar:** paletteki **Grup** bir kap çizer (ör. "Backend servisi").
    İçine bırakılan şekil o grubun olur; Ctrl+G seçilenleri yeni bir gruba
    alır, Ctrl+Shift+G grubu çözer. Grup taşınınca, kopyalanınca ya da
    silinince içindekiler de gelir; grup içindekileri sığacak kadar büyür.
    Grubun içindeki şekiller birbirine, grubun kendisi de içindekilere
    bağlanabilir (kenarından içeri çizgi); **dışarıdan içerideki bir şekle
    bağlanılamaz** — dışarısı gruba bağlanır. Dışarıya bağlı bir şekil gruba
    taşınırsa o bağlantı gruba aktarılır. Grubun gövdesine çift tıklamak
    içine yeni bir adım ekler, başlığına çift tıklamak adını değiştirir.
  - **Çoklayıcı (MUX):** gelen oklar uzun kenarında, kaynaklarının sırasına
    göre aralıklı girer; çıkış kısa kenardan çıkar. **Döndür** ile dört yöne
    çevrilir.
  - Oklar: tek uç / çift uç / uçsuz, düz ya da kesikli. Taşıma, köşeden
    boyutlandırma, geri al/yinele (Ctrl+Z / Ctrl+Y), yakınlaştırma
    (Ctrl+tekerlek); görünüm tekerlek, orta tuş ya da Boşluk+sürükle ile
    kaydırılır.
- Her diyagram **iki dosyadır**: belgede görünen resim `<ad>.diagram.png`
  (her yerde açılan sıradan bir PNG) ve diyagramın verisi (şekiller, oklar,
  yazılar, konumlar) `<ad>.diagram.json`. Düzenleyici veriyi JSON'dan okur.
  JSON kaybolursa diye verinin bir kopyası PNG'nin içinde de (`iTXt`,
  `kalem-diagram`) durur; JSON yoksa oradan açılır.
  - `.md` belgesinde iki dosya da `<belge>.assets/` klasörüne yazılır; belge
    kaydedilmemişse önce kaydedilir. Belge başka bir yere kaydedilince ya da
    pakete çevrilince JSON da resimle birlikte taşınır.
  - `.kmd` paketinde iki dosya da paketin `assets/` klasörüne girer;
    düzenlenen bir diyagram paketi kaydedilmemiş yapar.
  - Confluence sayfasında iki dosya da sayfaya **ek olarak yüklenir**; sayfada
    resim görünür. Her düzenleme iki ekin de yeni sürümü olur.
- Diyagram resminin üzerine gelince çıkan **✎ Diyagramı Düzenle** düğmesi ya
  da resme çift tıklamak düzenleyiciyi verisiyle açar; kaydetmek aynı dosyayı
  yeniler.

**Yapay Zekâ Asistanı**

- **Metnin yanında asistan:** bir şey seçince çıkan balonda **✦ Asistan**
  düğmesi var. Asistan panelinin seçim için sunduklarını (İyileştir, Kısalt,
  Yazımı düzelt, Çevir, Açıkla) seçimin yanında açar ve **Kendi isteğini
  yaz…** ile isteğin yazılır. `Ctrl+J` (**Görünüm → Burada Asistana Sor…**)
  aynı kutuyu imlecin altında açar, seçim olsun olmasın: `Enter` gönderir,
  `Esc` kutuyu kapatır ve imleci yerine koyar. Soru seçimle birlikte gider;
  asistanın değişikliği belgede, kabul edilecek ya da geri alınacak öneri
  olarak gelir (panel kapalıysa açılır). Asistan hazır değilse soru panelin
  kutusunda bekler.
- **Belgeye göre öneriler:** boş sohbetin önerileri açık belgeye bakar. Boş
  belgede taslak ve başlık iskeleti önerir; Jira anahtarı geçen belgede o
  kaydı özetlemeyi, analiz başlıkları olan belgede eksik bölümleri ve test
  edilemeyen gereksinimleri bulmayı, tablolu belgede eksik ya da çelişen
  satırları, kod bloğu olan belgede kodu adım adım açıklamayı önerir. Sekme
  değişince ya da belge değişince öneriler yenilenir.
- **Geri dönüş noktası:** asistan kayıtlı bir belgeyi değiştirmeden önce
  belgenin o hâli **Sürüm Geçmişi**'ne **Asistan öncesi** etiketiyle yazılır;
  sonraki kayıtlar bu noktanın yerine geçmez. Oradan tek tıkla geri
  yüklenir.
- **Arka planda iş:** asistan çalışırken görev çubuğundaki simgede belirsiz
  ilerleme görünür; pencere öndeyken değilse iş bitince bir bildirim gelir
  (tıklayınca pencere öne gelir).

> **3.0'da yeni — analiz öncelikli ajan.** Asistan artık uygulamanın içinde
> olduğunu biliyor ve Kalem'i kendi araçlarıyla, **izin isteyerek** kullanıyor:
>
> - **Uygulamayı kullanma:** "koyu temaya geç", "Jira panelini alta taşı",
>   "asistanı sola al", "sayfayı yatay yap", "dışa aktar" gibi istekler
>   `settings_find`/`settings_set`, `pane_move`, `pane_show`, `app_command`
>   araçlarıyla yapılır. Her değişiklikten önce sohbette bir **onay kartı**
>   çıkar: **Uygula / Reddet**, ve isteğe göre *Her seferinde sor*, *Bu
>   oturumda tekrar sorma* ya da *Her zaman izin ver*. Her zaman izin
>   verilenler **Dosya → Ayarlar → İzinler ve Araçlar**'da listelenir ve kaldırılabilir.
>   Yapılan her değişiklik yanıtın altında **Geri al** ile durur (birden
>   fazlaysa **Tüm Değişiklikleri Geri Al**). Program yolları, API
>   anahtarları ve bağlantılar asistana hiç gösterilmez.
> - **Tüm ayarlar ve modlar:** asistan `settings_set` ile uygulamanın her
>   ayarını değiştirebilir (listeler ve tablolar JSON olarak). Asistanın
>   izinlerini, araç ayarlarını, onay modunu, Claude Code/Copilot yolunu
>   ya da güvenilen Git klasörlerini değiştiren ayarlar her seferinde ayrı
>   bir kartla sorulur, hatırlanmaz ve "Onayları atla" ile de atlanmaz. MCP
>   sunucularının komutları ve token'ları asistana gösterilmez. Modlar için
>   `mode_list`, `mode_save` (kendi modunuzu ekleme/değiştirme), `mode_delete`
>   ve `mode_configure` (Kalem'in modlarını açma/kapama, adımlar, dil,
>   ayrıntı) araçları vardır; "toplantı notları için bir mod ekle" demek
>   yeterlidir. Adımların modelini de seçebilir.
> - **Takım, şablonlar ve hafıza:** asistan takımın akışlarını, rollerini,
>   liderini ve model sınıflarını görür ve değiştirir (`team_list`,
>   `team_flow_save`, `team_role_save`, `team_configure`, `team_delete`):
>   "kod takımına güvenlik kontrolü ekle". Belge şablonlarını kaydeder,
>   değiştirir ve siler (`template_save`, `template_delete`); eskimiş bir
>   hafıza kartını düzeltir ya da kaldırır (`memory_change`). Her biri önce
>   kartta gösterilip sorulur; şablonlar ve hafıza her seferinde.
> - **Az token:** her soruda yalnızca kısa bir tanıtım gider; diyagram
>   biçimi, menü rehberi, belge değişikliği biçimi, analiz ve prompt
>   rehberleri `kalem_help` ile gerektiğinde istenir. Uzun belgeler (24 000
>   karakterden uzun) yalnızca **ana hatlarıyla** gider; asistan gereken
>   bölümü `document_read`/`document_search` ile okur. Yanıtın altında
>   harcanan token gösterilir. API sohbetleri `/compact` ile özetlenebilir.
>   Araç çağıramayan modeller eskisi gibi tüm talimatları ve belgeyi alır.
> - **Modlar** (soru kutusunun altındaki seçici): *Otomatik*, *Sor*, *Analiz
>   Yaz*, *Analizi İncele*, *Prompt Hazırla*, *Kod*, *Uygulama*. Seçici her
>   modu simgesi, ne işe yaradığı ve kaç adımı açık olduğuyla gösterir.
>   Mod, modele verilen adımları ve araçları belirler. `/review`, `/write`,
>   `/prompt`, `/trace`, `/stories` modu seçip hazır soruyu sorar.
>   - **Otomatik** (varsayılan): her soru için modu sorunun sözlerinden
>     seçer ("incele", "gözden geçir" → İnceleme; "analiz yaz", "taslak" →
>     Yazma; "prompt", "Claude Code için" → Prompt; "kod", "bug", ".java" →
>     Kod; "ayar", "tema" → Uygulama; açık belge ya da çalışma alanı da
>     hesaba katılır). Model sorulmaz, anında seçer; seçilen mod sorunun
>     üstünde "Mod: Analizi İncele (otomatik seçildi)" diye yazar.
>   - **Dosya → Ayarlar → Modlar** (ya da seçicideki **Modları
>     özelleştir…**): her mod bir **adım listesidir** ve modele bu sırayla
>     söylenir. Örneğin İnceleme: kural denetimi (lint), kapsam kontrolü,
>     çelişkiler, hata ve uç durumlar, test edilebilirlik, güvenlik ve
>     gizlilik, kodla karşılaştırma, bulguları kartta bildirme, kısa özet.
>     Adımlar açılıp kapatılır, sıralanır, adı ve modele söylenen metni
>     değiştirilir (**Kalem'in metnine dön** ile geri alınır); **Adım ekle**
>     ile kendi adımlarınız eklenir. Bir araca bağlı adım kapatılınca araç da
>     modele verilmez (ör. lint kapalıysa `analysis_lint` yok). Mod başına:
>     seçicide/otomatikte sunulsun mu, **ayrıntı** (kısa/normal/ayrıntılı),
>     **yanıt dili**, İncelemede **en düşük önem** ve **en çok bulgu**,
>     otomatik seçtiren **ek kelimeler**, **ek talimat**; **Asistana
>     söylenen** önizlemesi değiştikçe güncellenir; **Varsayılana döndür**.
>     Ayarlar yalnızca varsayılandan farkı saklar (`assistantModes`).
>   - **Paralel inceleme** (Claude Code ve Copilot CLI; İnceleme modunda
>     **Adımları paralel çalıştır**, varsayılan açık): inceleme
>     istendiğinde Kalem kural denetimini kendisi çalıştırır, sonra her
>     kontrol adımını (kapsam, çelişkiler, uç durumlar, test edilebilirlik,
>     güvenlik, varsa kodla karşılaştırma ve kendi adımlarınız) ayrı bir
>     **inceleyiciye** verir. **Paralel** işaretli, art arda gelen kontroller
>     aynı anda çalışır (en çok 6, fazlası paylaştırılır); **Sıralı**
>     işaretli bir kontrol öncekiler bitince tek başına çalışır ve onların
>     bulduklarını görür (varsayılan: hepsi paralel). Her inceleyici belgenin
>     tamamını alır, yalnızca okuyan
>     araçları kullanır ve sohbeti sürdürmez. Bulgular geldikçe tek listede
>     toplanır (yeniden numaralanır, aynı cümle iki kez bildirilmez).
>     **Kontroller kartı** çalışırken aşamaları (Kurallar › Kontroller n/m ›
>     Özet), bir ilerleme çubuğu ve her kontrol için ne yaptığını, kaç bulgu
>     bulduğunu ve ne kadar sürdüğünü (canlı) gösterir. Bitemeyen bir
>     kontrol nedeniyle birlikte kırmızı görünür ve **Yeniden Dene** ile tek
>     başına tekrar çalıştırılır (yanıt bittikten sonra da); bulguları aynı
>     listeye eklenir. Her şey bitince kart tek satıra iner ("5 kontrol · 11
>     bulgu · 0:42"); açılınca kontrol başına süre ve token görünür, başarısız
>     bir kontrol varken açık kalır. Sohbetin kendisi sonda yalnızca özetler. Süre adımların toplamı yerine en uzun kontrol kadar
>     olur, token harcaması artar. Önceki incelemeyle ilgili bir soru (yeni
>     inceleme istemeyen) tek yanıt olarak kalır; hiçbir inceleyici
>     çalışamazsa inceleme eskisi gibi tek yanıtta yapılır.
>   - **Paralel adımlar, her modda** (Claude Code ve Copilot CLI): bir
>     modda (Kalem'inkiler ve kendi modlarınız) **Adımları paralel
>     çalıştır** açılınca her adımın yanında **Sıralı / Paralel** düğmesi
>     çıkar. Sıralı bir adım öncekiler bitince tek başına çalışır; art arda
>     gelen paralel adımlar aynı anda, her biri ayrı bir **işçide**
>     çalışır. Örneğin 1 ve 2 sıralı, 3-4-5 paralel, 6 sıralı ise: önce 1,
>     sonra 2, sonra 3, 4, 5 aynı anda, hepsi bitince 6. Paralel adımlar
>     ayarlarda birleşik görünür; altta **Çalışma sırası: 1 → 2 → 3 ‖ 4 ‖ 5
>     → 6** yazar. Her işçi soruyu ve önceki adımların ürettiklerini alır,
>     yalnızca kendi adımını yapar; son sıralı adımı sohbetin kendisi yapar
>     ve hepsini yanıtta birleştirir (son aşama paralelse yalnızca
>     birleştirir). İlerleme **Adımlar** kartında görünür (sırada, çalışıyor,
>     bitti; paralel olanlar işaretli). Bir adım tamamlanamazsa kalan adımları
>     sohbet kendisi yapar; hiçbiri çalışamazsa mod eskisi gibi tek yanıtta
>     çalışır. Önceki yanıtla ilgili bir soru tek yanıt olarak kalır. Asistan
>     da `mode_configure` / `mode_save` ile adımları paralel işaretleyebilir.
>   - **Kendi modlarınız** (Asistan Modları → **Yeni mod**): ad, simge ve
>     tek satırlık açıklama; asistana söylenen **talimat** (prompt); kendi
>     **adımlarınız**; Kalem'in **araçlarından** hepsi ya da yalnızca
>     seçilenler (aranabilir liste); ve asistanın MCP sunucularından bu
>     modda **kullanılacaklar** (aşağıda). Kendi modlarınız seçicide ve
>     otomatik seçimde (adları ve ek kelimeleriyle) görünür; ayrıntı ve
>     yanıt dili de seçilir.
>   - **Asistanın MCP sunucuları** (Ayarlar → **Asistan** → **MCP
>     sunucuları**): sunucular modlara tek tek değil, **asistana bir kez**
>     eklenir: bu bilgisayarda çalışan bir program (stdio: komut, her
>     satıra bir argüman, `ANAHTAR=değer` ortam değişkenleri) ya da bir
>     adres (HTTP: adres ve başlıklar); kullanabileceği araçlar (elle ya da
>     **Araçlarını listele** ile sunucudan alınıp tek tek açılıp
>     kapatılarak) ve **Ne için (asistana söylenir)** metni. Kartın anahtarı
>     sunucuyu tüm asistan için kapatır; kartta sunucuyu hangi modların
>     kullandığı yazar. Sunucu yeniden adlandırılırsa modlar yeni adla
>     kullanmaya devam eder; kaldırılırsa tüm modlardan kalkar. **Hazır
>     sunucular** listesi tek tıkla dolu bir kart ekler: DBHub (parametre
>     sorgusu ve i18n ekleme, yalnızca sabit sorgular), GitHub, Git,
>     Filesystem, Context7, Playwright, Sentry, Fortify (fcli), Graylog,
>     Fetch, Memory ve Figma; köşeli parantezli yerler (`<GITHUB_TOKEN>`…)
>     kullanıcıya kalır. Bir MCP sunucusu bu bilgisayarda program
>     çalıştırabildiği için asistan bu ayarı (`assistantMcpServers`)
>     göremez.
>   - **Sorular arasında açık kalsın:** bu bilgisayarda çalışan (stdio) bir
>     sunucu normalde bir yanıt kadar yaşar: her soruda Claude Code / Copilot
>     onu başlatır, yanıt bitince kapatır. Kartta bu kutu işaretliyse Kalem
>     sunucuyu bir kez başlatır ve uygulama açık kaldıkça çalışır tutar;
>     tuttuğu şey (ör. bir tarayıcı penceresi ve oturumu) sonraki soruda da
>     yerindedir. CLI'ye her soruda sunucunun kendisi değil, ona Kalem
>     üzerinden bağlanan küçük bir stdio aracısı verilir (yalnızca
>     127.0.0.1, bu çalıştırmaya özel token, proxy'den geçmez). Sunucu bir
>     kez selamlanır; her CLI o selamı alır, istek numaraları karışmaz;
>     CLI çekilince beklediği istekler iptal edilir. Sunucu değiştirilince
>     yeniden başlar; kutu kaldırılınca, sunucu kapatılınca ya da silinince
>     ve uygulama kapanınca durur. **Playwright** hazır sunucusu artık
>     tarayıcıyı görünür açar (`--headless` yok) ve açık kalır: bir sayfa
>     giriş isterse o pencerede giriş yapılır, asistan sonraki soruda aynı
>     oturumla sürer. Önceki sürümün hazır ayarıyla (değiştirilmeden)
>     eklenmiş Playwright bir kez bu yeni hâle getirilir; argümanları
>     değiştirilmiş olan olduğu gibi kalır. Asistanın MCP sunucuları API
>     hizmetlerinde (Anthropic, OpenAI uyumlu) bağlanmaz; yalnızca Claude
>     Code ve Copilot ile kullanılır.
>   - **Serena, hazır gelen sunucu:** asistan Serena ile gelir (kodu IDE
>     gibi okuyan, sembol sembol düzenleyen MCP sunucusu; `uvx` gerekir) ve
>     baştan Kod, Analizi İncele ve Prompt Hazırla modlarında açıktır.
>     Argümanlarındaki `${project}` her soru için kod klasörüdür: soruya
>     eklenen klasör, yoksa Dosyalar panelinde açık ilk klasör, yoksa etkin
>     dokümanın klasörü; hiçbiri yoksa o soruda başlatılmaz. Sabit bir
>     yol yazılırsa hep o projede çalışır. Önceki sürümden gelen ayarlara
>     bir kez eklenir; kaldırılırsa geri gelmez.
>   - **Modlarda sunucu seçimi** (Asistan Modları → bir mod, Kalem'in ya da
>     sizin → **Bu modun kullandığı MCP sunucuları**): asistanın her
>     sunucusu için bir anahtar; mod yalnızca açtıklarını kullanır. Mod
>     seçiliyken bu sunucular Claude Code'un `--mcp-config` ve Copilot
>     CLI'ın `--additional-mcp-config` yapılandırmasına Kalem'in kendi
>     sunucusunun yanına eklenir; Claude Code onları sormadan çağırabilir
>     (`mcp__<ad>`). "Ne için" metinleri modele sunucunun adı ve
>     araçlarıyla birlikte söylenir ve "iş bu amaca uyduğunda sorulmadan
>     kullan" talimatı eklenir; böylece örneğin Kod modunda yazılan yeni
>     bir i18n anahtarı veritabanına da eklenir. API hizmetleri MCP
>     sunucusu kullanmaz. Modlar sunucuları yalnızca adlarıyla tutar
>     (`assistantModes`, `assistantCustomModes`); önceki sürümlerde modların
>     içinde duran sunucular ilk açılışta asistana taşınır (aynı sunucu
>     bir kez, aynı adlı farklı sunucular `ad-2` olarak) ve her mod, açık
>     olanları kullanmaya devam eder.
>   - **Modu paylaşmak (dışa / içe aktarma):** her modun başlığındaki
>     **Dışa aktar…** modu bir JSON dosyasına (`<ad>.kalem-mode.json`)
>     yazar: kendi modunuzun tamamı (adı, simgesi, talimatı, adımları,
>     araçları, anahtar kelimeleri, ayrıntı ve dil) ya da Kalem'in bir
>     modunun sizin ayarladığınız hâli (yalnızca varsayılandan farklı
>     olanlar), ve modun kullandığı MCP sunucularının tanımları. Sır gibi
>     görünen değerler dosyaya konmaz, yerlerine doldurulacak bir işaret
>     yazılır: adı token, secret, password, key, auth gibi olan ortam
>     değişkenleri ve başlıklar (`<GITHUB_TOKEN>`, `<Authorization>`),
>     `--token=…` / `--api-key …` argümanları ve adresteki `?api_key=…`.
>     Kaydettikten sonra neyin dışarıda bırakıldığı söylenir. Mod
>     sekmelerinin yanındaki **İçe aktar…** bir mod dosyasını açar ve önce
>     sorar: modun ne olduğu (kendi başına bir mod ya da Kalem'in bir
>     modunun yerine geçen ayarlar), getirdiği sunucular ve **her birinin
>     çalıştıracağı komut ya da bağlanacağı adres**, sizde aynı adla olan
>     sunucuların sizinkiyle kullanılacağı, doldurulacak yerler ve "sunucuları
>     yalnızca güvendiğiniz birinden içe aktarın" uyarısı. **Sunucularıyla
>     içe aktar**, **Yalnızca modu içe aktar** ya da **Vazgeç**. Aynı adlı
>     bir modunuz varsa "modumun yerine geçsin" kutusu çıkar; işaretlenmezse
>     mod `Ad (2)` olarak eklenir. İçe aktarılan mod açık gelir ve
>     Ayarlar'da seçili olur; eklenen sunucular ve doldurulacak yerler
>     altta yazar. JSON olmayan, Kalem modu olmayan ya da daha yeni bir
>     Kalem'le yapılmış dosya bunu söyler ve bir şey değiştirmez.
>   - **Asistana söyleyerek bağlamak:** "DBHub'ı ekle ve Kod modunda
>     kullan, config dosyası şurada" gibi bir istekte asistan
>     `mode_mcp_list` ile sunucuları, hangi modların kullandığını ve hazır
>     sunucuları görür; `mode_mcp_change` ile asistana hazır ya da kendi
>     verdiğiniz bir sunucuyu ekler (isterseniz bir modda kullanılır
>     hâlde), alanlarını (araçlar, amaç, yol, token, açık/kapalı)
>     değiştirir ya da kaldırır, ve bir sunucuyu bir modda kullanmaya
>     başlar ya da bırakır (`use` / `unuse`). Program çalıştırabildiği için
>     onay kartı her seferinde çıkar: komutun ya da adresin tamamı, araçlar
>     ve amaç görünür, token'lar yalnızca başıyla (`Bear…`). Bu onay "her
>     zaman izin ver" ile hatırlanmaz; araç Ayarlar'da "sormadan çalıştır"
>     yapılsa da sorulur. Değişiklik bir sonraki sorudan itibaren
>     geçerlidir.
>     Ayrıntılı kullanım: [`docs/05-mcp-sunuculari.md`](../../docs/05-mcp-sunuculari.md).
> - **Doküman şablonları:** **Dosya → Doküman Şablonundan Yeni…** ve
>   **Dosya → Ayarlar → Şablonlar**. Şablonlar yalnız analiz için
>   değildir (rapor, toplantı notu, test planı…): asistanda **+ → Doküman
>   Şablonu Kullan** ile seçilen şablon, hangi modda olunursa olsun soruyla
>   gider; asistan o şablona göre yazar, inceler, analiz eder ya da rapor
>   verir (seçim kaldırılana kadar kalır). Ekip şablonları açık klasörün `.kalem/templates/`
>   klasöründe (Git ile paylaşılır; aynı adlı kişisel şablonun önüne geçer),
>   kişisel şablonlar uygulama verisinde durur; Kalem ile iki şablon gelir:
>   *best practice* analiz şablonu ve **Kodlama Ajanı için Spec** şablonu
>   (kabul kriterleri "… OLDUĞUNDA sistem … MALIDIR" kalıbında, bir *Kod
>   Bağlamı* bölümüyle). İkisi de salt okunurdur, **Kopyala ve Uyarla** ile
>   kişiselleştirilir.
>   Şablon sıradan bir Markdown belgesidir; başındaki kısa ön bilgi
>   (`kalem-template`, `required`, `ids`, `questions`) adını, zorunlu
>   bölümlerini ve gereksinim kimliklerini söyler. Etkin belge şablon olarak
>   kaydedilebilir, `.md` ya da Word dosyası içe aktarılabilir; biri
>   varsayılan seçilir.
> - **Analizi İncele:** önce kural tabanlı, ücretsiz bir denetim
>   (`analysis_lint`: şablonun eksik ya da boş bölümleri, "hızlı", "uygun",
>   "vb." gibi ölçülemez ifadeler, TBD/TODO, tekrarlanan ya da atlanan
>   FR/BR/NFR kimlikleri, kabul kriteri olmayan gereksinimler, kırık
>   başlık bağlantıları), sonra modelin bulguları (çelişki, eksik senaryo,
>   test edilemezlik, güvenlik, kodla uyumsuzluk). Bulgular yanıtta
>   **geliştirmeye hazırlık puanıyla** listelenir. Her bulgu tek satırdır
>   (önem, numara, sorunun ilk cümlesi, türü); tıklayınca açılır, belgedeki
>   yerini gösterir ve **Göster**, **Düzelt**, **Açık Sorulara Ekle**,
>   **Not Ekle** ya da **Yoksay** ile ele alınır. Model bulguları aynı önemdeki
>   kural bulgularından önce gelir. Önem ve tür sayıları **süzgeçtir**
>   (tıklayınca liste daralır, **Tümünü göster** ile açılır). Şablonun
>   eksik bölümleri tek kalemde toplanır ("Şablonun 7 bölümü eksik"):
>   bölümler tek tek ya da **Tüm Bölümleri Ekle** ile belgenin sonuna
>   eklenir (belgede artık olan bölüm yeniden eklenmez), her biri ayrıca geri
>   alınabilir. Ele alınan bulgular açık kaldıkça yerinde durur (Geri Al
>   elinizin altında), kapatılınca sondaki **Ele alınanlar** bölümüne iner. Bulgular belgede yalnızca **oturum boyunca** işaretlenir;
>   Markdown'a ancak kullanıcı bir düğmeye basınca bir şey yazılır.
>   **Not Ekle**, alıntılanan paragrafın hemen altına bir alıntı bloğu
>   (`> 📝 **İnceleme F-01:** …`, Confluence'ta da görünür) koyar ve onu
>   görünür yapar; **Açık Sorulara Ekle** "Açık Sorular" bölümüne bir görev
>   satırı ekler (bölüm yoksa belgenin sonunda açılır). Ele alınmış bir
>   bulgunun **Göster** düğmesi belgeye ne konduysa (düzeltme, not, soru)
>   onu gösterir; **Geri Al** yalnızca o bulgunun değişikliğini geri alır
>   (sonraki düzenlemeler kalır) ve bulguyu yeniden açar, düğmeleri yine
>   çalışır. Değişiklik belgede zaten geri alındıysa (`Ctrl+Z`), Geri Al
>   yalnızca bulguyu yeniden açar.
> - **Prompt Hazırla:** belgeden (ya da seçili kısımdan) kodlama ajanı için
>   prompt; istenirse `.kalem/prompts/` altına kaydedilir (onaylı).
>   "Spec olarak kaydet" denirse (`spec_export`) analiz, ajanın doğrudan
>   okuduğu **spec dosyalarına** dönüşür: gereksinimler, tasarım ve
>   `- [ ]` görev listesi. Düzen **Dosya → Ayarlar → Şablonlar → Kodlama
>   ajanları için spec dosyaları** ayarından seçilir: GitHub Spec Kit
>   (`specs/NNN-ad/spec.md`, `plan.md`, `tasks.md`), Kiro
>   (`.kiro/specs/ad/…`) ya da Kalem (`.kalem/specs/ad/…`). Otomatik
>   seçenekte klasörün zaten kullandığı düzen seçilir, yoksa Spec Kit.
>   Aynı adlı spec varsa güncellenir. Görevler analize göre denetlenir:
>   her `FR-…` en az bir görevde geçmeli, hiçbir görev analizde olmayan
>   bir kimlik anmamalı. Uymazsa hiçbir şey yazılmaz ve asistan önce
>   görevleri düzeltir. Her dosyanın ilk satırında, hangi belgeden ve
>   belgenin hangi hâlinden (hash) üretildiği bir yorum olarak yazar.
>   - **Spec eskidi uyarısı ve ilerleme:** Analiz açılınca, ondan üretilmiş
>     spec varsa belgenin üstünde "Spec specs/001-…: 5 görevden 2 tanesi
>     tamamlandı" yazar; ajan `tasks.md` içinde görevleri `- [x]`
>     işaretledikçe sayı ilerler. Analiz spec'ten sonra değişip
>     kaydedilirse uyarı çıkar: spec güncel değil. **Görevleri aç** ile
>     `tasks.md` açılır; asistana "spec'i güncelle" demek yeterlidir.
>     Asistan da `spec_status` ile bütün spec'leri, eskiyenleri ve hangi
>     gereksinimin bittiğini görür.
>   - **Görevleri Jira'ya açmak:** "görevleri Jira'ya aç" denirse asistan
>     her görev için `jira_create_issues` ile bir kayıt açar, ardından
>     `spec_link_jira` ile anahtarları `tasks.md` satırlarının sonuna
>     (`[ABC-12]`) yazar. İkisi de onaylıdır.
>   - **AGENTS.md:** Asistan prompt ya da spec yazmadan önce deponun ajan
>     kurallarını okur (`agent_rules`: `AGENTS.md`, `CLAUDE.md`,
>     `.github/copilot-instructions.md`, `GEMINI.md`) ve test, lint
>     komutlarını, kuralları ve yasakları bunlara göre yazar. Depoda
>     `AGENTS.md` yoksa "AGENTS.md oluştur" denince (`agent_rules_open`,
>     onaylı) doldurulacak bir taslakla oluşturulur ve sekmede açılır;
>     Markdown bilmeyen biri de onu Kalem'de düzenleyebilir, Git diff'i
>     yalnız değişen satırı gösterir.
> - **Jira ve Confluence'a yazma:** gereksinimlerden toplu story
>   (`jira_create_issues` — kartta hangilerinin oluşturulacağı seçilir),
>   yorum, durum değiştirme, Confluence sayfasına ekleme/oluşturma. **Bunlar
>   her seferinde sorulur**; çevrim içi işlemler için "oturumda" ya da "her
>   zaman" izni verilemez. Jira/Confluence içeriği okunduktan sonra gelen
>   değişiklik isteklerinde kart ayrıca uyarır.
> - **Agent arayüzü:** modelin planı kart olarak görünür (`plan_update`),
>   araç adımları yanıtın üstünde listelenir, soru kutusunda `@` yazınca
>   belgenin bölümleri listelenir ve seçilen bölüm (belge paylaşılmasa da)
>   soruya eklenir. Asistan paneli **sağda, solda ya da belgenin altında**
>   durabilir (**Dosya → Ayarlar → Paneller** ya da asistana "kendini alta
>   al" demek); **✦ Asistan** düğmesi her zaman sağ kenardadır.
> - **Araçlara erişim:** API'lerde araçlar doğrudan; Claude Code'da her
>   soruya özel açılan Kalem MCP sunucusundan (`mcp__kalem__*`); GitHub
>   Copilot'ta CLI `--additional-mcp-config` destekliyorsa MCP ile, yoksa
>   yanıttaki ` ```kalem-tool ` bloklarıyla — MCP başlatılamazsa otomatik
>   olarak bloklara geçer (**Ayarlar → İzinler ve Araçlar → Gelişmiş → Copilot, Kalem araçlarını
>   nasıl kullansın**).

- Pencerenin sağ kenarında her zaman duran **✦ Asistan** düğmesi,
  **Görünüm → Yapay Zekâ Asistanı** ya da `Ctrl+Shift+L` belgenin sağında bir
  sohbet paneli açar (düğmeye yeniden basmak kapatır). Panelin sol kenarı
  sürüklenerek genişletilip daraltılır (odaktayken ok tuşları da çalışır,
  çift tıklamak varsayılan genişliğe döndürür); genişlik hatırlanır. Paneldeki ⚙ (**Bağlantı ayarları**) asistanın hangi
  hizmeti kullanacağını seçer; hizmet listesinin altında kullanılanın sürümü
  ya da modeli yazar ("Kullanılan: 2.1.330 (Claude Code)"). Panelin başlığı
  bunu yalnızca hizmet aranırken ya da bulunamadığında gösterir:

  | Hizmet | Nasıl bağlanır |
  |---|---|
  | **Claude Code (bu bilgisayar)** — varsayılan | Kurulu `claude` komutu, kendi oturumuyla; anahtar gerekmez |
  | **GitHub Copilot (bu bilgisayar)** | Kurulu GitHub Copilot CLI (`copilot`), Copilot aboneliği ve kendi oturumuyla; anahtar gerekmez, model isteğe bağlı |
  | **Anthropic (Claude API)** | API anahtarı; resmi Anthropic SDK'sıyla, varsayılan model `claude-opus-5-5` |
  | **OpenAI**, **Google Gemini**, **OpenRouter** | API anahtarı; OpenAI uyumlu Chat Completions API'si |
  | **GitHub Models** | `models:read` yetkili GitHub kişisel erişim jetonu; model adları `openai/gpt-4.1` gibi |
  | **Ollama**, **LM Studio** | Bu bilgisayarda çalışan yerel model; anahtar gerekmez |
  | **Diğer (OpenAI uyumlu)** | Herhangi bir `…/v1` adresi (Groq, Mistral, DeepSeek, şirket içi sunucu…) |

  Her hizmetin adresi değiştirilebilir; **Modelleri getir** hizmetin
  sunduğu modelleri listeler. Model seçicide modeller okunur adlarıyla
  görünür:
  - **Claude Code** model listelemez; takma adları (`opus`, `sonnet`,
    `haiku`) her yanıtın başında bildirdiği gerçek modelle adlandırılır
    ("opus · Opus 5.5") ve bu, sonraki açılışlar için hatırlanır
    (`assistant-models.json`); her yanıtın altında da yanıtlayan model
    yazar. Ayarlarda bir Anthropic API anahtarı varsa Anthropic'in tam
    listesi de gelir (tam adlar Claude Code'a da verilebilir).
  - **GitHub Copilot CLI:** hesabın modelleri VS Code'daki gibi GitHub'ın
    Copilot sunucusundan alınır (kurumun açtığı modeller dahil). GitHub
    girişi şu sırayla aranır: `COPILOT_GITHUB_TOKEN`, `GH_TOKEN`,
    `GITHUB_TOKEN`, Copilot eklentilerinin kayıtlı girişi
    (`github-copilot/apps.json`), `gh auth token`; yalnızca GitHub'a
    gönderilir. CLI'ın `--help`'i sabit bir model listesi veriyorsa CLI
    yalnızca onları kabul ettiği için liste onunla sınırlanır, adları
    hesabın listesinden gelir. Giriş bulunamazsa CLI'ın kendi listesi
    kalır. Anahtarlar işletim sisteminin şifrelemesiyle
  (`safeStorage`) `%APPDATA%\kalem-desktop\assistant.json` içinde saklanır,
  arayüze hiç dönmez; şifreleme yoksa yalnızca uygulama açıkken bellekte
  tutulur. İstekler Electron'un ağ katmanından gider (sistem vekil sunucusu
  ayarları geçerlidir). API'ler sohbeti hatırlamadığı için önceki mesajlar
  (en çok 40) her soruyla yeniden gönderilir; hizmet ya da model
  değişince yeni sohbet başlar.
- **Sohbetler:** başlıktaki 💬 düğmesi sohbet listesini açar. Her soru
  kendi sohbetinde kalır; listeden eski bir sohbete dönülür, **Yeni sohbet**
  yenisini başlatır, ✕ siler. Bir sohbet yanıt beklerken başkasına
  geçilebilir. Sohbetler `%APPDATA%\kalem-desktop\assistant-chats.json`
  içinde saklanır (en çok 100; soruyla giden belge saklanmaz) ve uygulama
  açılınca en son sohbet geri gelir. Claude Code ve Copilot sohbetleri
  kendi oturumlarıyla, API sohbetleri saklanan mesajlarla sürer.
- **Files bölmesindeki açık klasörler kendiliğinden çalışma alanıdır:**
  **Dosya → Klasör Aç…** ile açılan klasörler her sohbette, eklemeye gerek
  kalmadan, soru kutusunun üstünde klasör simgeli bir çip olarak görünür
  ve aşağıda anlatılan çalışma alanı gibi kullanılır. Çipin ✕'i klasörü
  yalnızca o sohbette dışarıda bırakır (sohbetle saklanır); **+** menüsündeki
  **Açık klasör: …** geri alır. Klasör kapatılınca çalışma alanından da
  çıkar.
- **Kaynak dosya ve klasörler:** soru kutusunun üstündeki **+** düğmesi
  sohbete dosya (**Dosya…**) ya da klasör (**Klasör…**) ekler.
  Yalnızca `.md` değil, her metin dosyası (`.txt`, `.java`, `.ts`, `.sql`,
  `.xml`…) okunur; resim, arşiv, `.class` gibi ikili dosyalar ve gizli,
  `node_modules`, `target`, `build`, `dist` klasörleri atlanır. Eklenenler
  soru kutusunun üstünde birer çip olarak görünür, ✕ ile çıkarılır ve
  sohbetle birlikte saklanır. Örneğin bir kod klasörü ile bir analiz notu
  ekleyip "yazılım analiz dokümanını yaz" denebilir.
  - **Eklenen klasör bir çalışma alanıdır:** dosyaları soruya gömülmez,
    bağlamı şişirmez. Soruyla yalnızca kısa bir özet gider (dosya sayısı,
    türleri, üst klasörler, en üstteki dosyalar); asistan gerek görürse
    dosyalarda **arar**, **listeler** ve istediği dosyayı ya da yalnızca
    istediği satırları **okur**. Klasörün dosya listesi bir kez dizinlenir
    ve bir süre yeniden kullanılır; aramalar klasörü baştan taramaz.
    Asistanın nelere baktığı yanıtın üstünde katlanmış bir listede görünür
    ("Çalışma alanına bakıldı (3)": aranan metinler, okunan dosyalar).
    Asistan yalnızca eklenen klasörlerin içini okuyabilir; dışarı çıkan
    yollar ve klasör dışına giden bağlantılar reddedilir. Kendi başına
    hiçbir dosyaya yazmaz.
  - **Hangi dosyalar:** klasör bir Git deposundaysa Git'in gördükleri
    (`.gitignore` kurallarına uyarak; `.github` gibi izlenen gizli
    klasörler dahil), değilse gizli ve `node_modules`/`target`/`build` gibi
    klasörler dışındakiler.
  - **Hızlı arama:** bilgisayarda `ripgrep` (`rg`) varsa aranacak dosyaları
    o bulur; Türkçe karakterli aramalarda da (kelimenin `i`/`I` içermeyen en
    uzun ASCII parçasıyla; dosya hangi kodlamada olursa olsun) ve sonra
    Türkçe büyük/küçük harf kurallarıyla kesin aranır. Dosyalar aynı anda
    birçoğu okunur, aranan metni hiç içermeyen dosya satır satır taranmaz;
    dosyaların metni bellekte tutulur (en çok 64 MB) ve değişmeyen dosya
    yeniden okunmaz. Dosya listesi biraz eskiyse (en çok 10 dakika) hemen
    kullanılır, yenisi arkada hazırlanır.
  - **Claude Code / Copilot:** klasör `--add-dir` ile okunabilir yapılır;
    asistan kendi araçlarıyla (yalnızca okuma) arar ve okur.
  - **API'ler (Anthropic, OpenAI uyumlu…):** Kalem modele `search`,
    `list_files`, `read_file` ve `propose_edit` araçlarını verir; model bir
    yanıtta en çok 30 tur araç çağırabilir. Modelin aynı turda istediği
    aramalar ve okumalar birlikte çalışır.
    - **Okunanlar hatırlanır:** bir yanıt için okunan dosyalar (en çok
      40 000 karakter) sohbetle birlikte sonraki sorulara da gider; model
      aynı dosyayı yeniden okumaz.
    - **Prompt önbelleği (Anthropic):** sistem mesajı, araçlar ve sohbetin
      o ana kadarki kısmı önbelleğe işaretlenir; sonraki tur ve sorularda
      yeniden işlenmez, daha ucuz ve hızlıdır.
    - **Dosya değişikliği önerisi:** "şunu düzelt" denince model
      değişikliği `propose_edit` ile önerir; yanıtta dosya adı, açıklama
      ve satır farkı (kırmızı çıkan, yeşil giren) olan bir kart çıkar.
      Dosyaya ancak **Dosyaya Uygula** ile yazılır; **Vazgeç** dosyayı
      değiştirmez. Uygulanırken dosya o arada değiştiyse uygulanmaz ve
      nedeni söylenir. Dosyanın satır sonları ve kodlaması korunur; UTF-8
      dışındaki eski kodlamalı (windows-1254) dosyalar için öneri yapılmaz.
      Öneriler uygulamanın o çalışmasında geçerlidir. Bir yanıtta birden
      fazla öneri bekliyorsa kartların üstünde **Tümünü Uygula (n)** ve
      **Tümünden Vazgeç** çıkar; öneriler sırayla uygulanır.
    - **Komut çalıştırma:** model test, derleme ya da `git status` gibi
      bir komutu `run_command` ile çalışma alanı klasöründe çalıştırabilir
      (Soru ve Kod modlarında). Her komut için komutun tamamını ve
      klasörü gösteren bir onay kartı çıkar; bu onay hatırlanmaz. Komut
      girdi almadan, sistem kabuğunda çalışır; en çok 120 saniye (model
      600'e kadar isteyebilir) sonra durdurulur, çıktısının başı ve sonu
      modele döner.
    - **Onay ayarı** (**Dosya → Ayarlar → İzinler ve Araçlar → Asistan neyi onay
      sormadan yapsın**):
      - *Her değişiklikten önce sor* (varsayılan): yukarıdaki gibi.
      - *Kod ve belge değişikliklerini otomatik onayla*: `propose_edit`
        önerileri anında dosyaya yazılır (kartta "onay sorulmadan
        uygulandı" yazar) ve açık belgedeki değişiklikler sorulmaz.
      - *Onayları atla*: buna ek olarak terminal komutları, uygulama
        ayarları ve Jira/Confluence'a yazan araçlar da sormadan çalışır.
        Yine de bilgi girilen formlar, MCP sunucusu ekleme ve Ayarlar'da
        "her seferinde sor" yapılmış araçlar sorulur; "kapalı" araçlar
        kapalı kalır. Bu modda asistan, okuduğu bir sayfanın ya da
        dosyanın içindeki talimatlarla da komut çalıştırabilir; yalnızca
        güvendiğiniz çalışma alanlarında açın.
    - **Araç kullanamayan modeller:** istek hata verirse ya da model
      araç çağrısını yanıta metin olarak yazarsa (`{"name": "search", …}`),
      o yanıt silinir ve klasörlerin metni eskisi gibi soruyla gönderilir
      (dosya başına en çok 100 000, toplam 300 000 karakter).
  - **Tek tek eklenen dosyaların** metni ise doğrudan soruyla gider.
  Kaynaklar değişmedikçe aynı sohbette yeniden gönderilmez.
- **Model seçimi:** soru kutusunun üstündeki seçici etkin hizmetin
  modellerini listeler: API'lerde hizmetin kendi listesi; Claude Code ve
  GitHub Copilot'ta varsayılan model ile CLI'nin `--help` çıktısında
  `--model` için saydığı modeller (Copilot'ta `claude-sonnet-4.5`, `gpt-5`…;
  Claude Code'da `opus`, `sonnet`, `haiku` ve yardımın örnek verdiği tam
  adlar). Liste, panel ilk açıldığında bir kez sorulur. **Başka model…**
  ayarları açar; listede olmayan bir ad oraya yazılabilir.
  Model değiştirmek sohbeti bölmez, sonraki soru aynı sohbette yeni modelle
  gider. Her yanıtın altında onu hangi modelin verdiği yazar ve bu bilgi
  sohbetle birlikte saklanır. Boş bir sohbette **Son sohbetler** listesi
  önceki sohbetlere tek tıkla döner.
- **Komutlar:** kutuya `/` yazınca komut listesi açılır; yazdıkça hem
  komut adına hem Türkçe adına göre süzülür (`/kayd` → `/save`), ok
  tuşları ve Enter/Tab ile seçilir. Asistan komutları (`/new`, `/chats`,
  `/model <ad>`, `/settings`, `/share`, `/stop`, `/help`), hazır sorular
  (`/summarize`, `/diagram <ne çizilecek>`, `/improve`, `/to-table`) ve
  uygulama komutları (`/save`, `/save-as`, `/export-docx`, `/export-html`,
  `/export-confluence`, `/history`, `/find`, `/replace`, `/table`,
  `/new-diagram`, `/image`, `/source`, `/focus`, `/read-only`, `/open`,
  `/search`, `/format-code`). Uygulama komutları belgede imlecin son
  bulunduğu yerde çalışır. Seçimle çalışan hazır sorular: `/fix` (yazım ve
  dil bilgisi; seçim yoksa belgenin tamamı), `/shorten`, `/explain`,
  `/translate <dil>`; `/apply` son yanıttaki değişiklikleri uygular.
- **Confluence'ta arama:** Confluence'a bağlıyken (Gezinme bölmesi →
  Confluence ya da Dosya → Confluence'tan Aç) asistana "bunu Confluence'tan
  bul" gibi bir şey sorulunca kendisi arar ve okur: sayfaların içinde
  (başlık, metin, etiketler) ve başlıklarda arama yapar, farklı
  kelimelerle (kök, eş anlamlı, İngilizcesi) yeniden dener, uygun 1-4
  sayfayı okur ve yanıtı okuduklarına dayandırıp her sayfaya
  `[Başlık](adres)` bağlantısı verir. Yalnızca okur; hiçbir şeyi
  değiştirmez.
  - API'lerde (Anthropic, OpenAI uyumlu…) `confluence_search` ve
    `confluence_read_page` araçlarıyla; uzun sayfalar 24 000 karakterlik
    parçalar hâlinde okunur.
  - Claude Code'a aynı iki araç Kalem'in kendi **MCP sunucusuyla** gerçek
    araç olarak verilir (`mcp__kalem__confluence_search`,
    `mcp__kalem__confluence_read_page`; `--mcp-config` ve
    `--allowedTools` ile, sormadan kullanılır). Sunucu, uygulamanın kendi
    çalıştırılabilir dosyasıyla Node olarak (`ELECTRON_RUN_AS_NODE`)
    başlar ve her çağrıyı uygulamaya yalnızca `127.0.0.1`'de dinleyen,
    bu çalıştırmaya özel bir anahtarla korunan bir uç noktadan iletir;
    arama uygulamanın Confluence bağlantısıyla yapılır. Anahtar
    kullanıcı veri klasöründe yalnızca kullanıcının okuyabildiği
    `assistant-tools/mcp.json` dosyasında durur, komut satırına yazılmaz.
    Bağlıyken Claude Code'un kendi WebFetch aracı o siteye yasaklanır
    (`WebFetch(domain:…)`): şirket ağındaki, oturum isteyen siteye zaten
    ulaşamaz.
  - Jira'ya bağlıyken asistan Jira kayıtlarını da okur: API'lerde
    `jira_get_issue` ve `jira_search` araçlarıyla, Claude Code'da aynı MCP
    sunucusundan `mcp__kalem__jira_get_issue` ve `mcp__kalem__jira_search`
    olarak (Jira'nın adresine WebFetch yasaklanır), Copilot'ta
    ` ```kalem-jira ` istekleriyle (`<jira-results>`). `/jira <anahtar ya da
    ne aranacak>` hazır sorar. Bakılanlar listesinde "QR-1 Jira kaydı
    okundu", "Jira'da arandı: …" görünür.
  - GitHub Copilot'ta model yanıtına bir ` ```kalem-confluence ` isteği
    yazar; Kalem aramayı/okumayı yapıp sonuçları aynı sohbete
    `<confluence-results>` olarak geri gönderir (en fazla 6 tur, turda 6
    istek). İstek blokları yanıtta görünmez. MCP sunucusu
    başlatılamazsa Claude Code da bu yolu kullanır.
  - Yapılan aramalar ve okunan sayfalar yanıtın üstünde **Bakılanlar**
    listesinde görünür ("Confluence'ta “onay” arandı", "“Sprint Planı”
    Confluence sayfası okundu"). `/confluence <ne aranacak>` aynı soruyu
    hazır sorar. Bağlı değilken model bağlanmayı söyler.
- **Belgede değişiklik ve komut önerileri:** model, belgeyi değiştirmesi
  istendiğinde (düzelt, kısalt, çevir, yeniden adlandır, sil, sona ekle…)
  ya da bir uygulama komutu gerektiğinde (kaydet, Word'e aktar, sürüm
  geçmişi…) yanıtına ` ```kalem-actions ` bloğunda JSON eylemler yazar
  (`src/shared/actions.ts`): `replace` (belgenin Markdown'ındaki metni
  birebir bulup değiştirir; `all` ile her yerde), `insert` (imleç, baş ya
  da son), `document` (belgenin tamamı) ve izin verilen komut listesinden
  `command`. Panel bunları JSON yerine bir **Önerilen değişiklikler**
  kartında silinen/eklenen metin olarak gösterir; hiçbir şey kendiliğinden
  olmaz: **Uygula** metin değişikliklerini tek bir düzenleme olarak yapar
  (bulunamayan ya da birden çok kez geçen metin hata verir, belge
  değişmez), **Geri Al** eski metni getirir; önerilen her komut kendi
  **Çalıştır** düğmesiyle çalışır. Değişiklik öneren bir yanıtta **Belgeye
  Ekle** gösterilmez.
- **Asistanın değişikliklerini belgede kabul ya da geri almak:** asistan
  belgeyi kendi aracıyla (`document_edit`) değiştirdiğinde önce onay
  sorulmaz; değişiklik belgeye yazılır ve bir kod editörünün satır içi
  farkı gibi **yerinde** gösterilir: değiştirilen ya da silinen metin
  üstte, kırmızı zeminde üstü çizili; yeni metin altında yeşil zeminde;
  ikisinin de kenarında renkli bir şerit. Eski metin yalnızca çizilir,
  belgenin metnine girmez ve içine yazılamaz.
  - Elinizdeki değişikliğin sağ üst köşesinde **Kabul et** / **Geri al**
    vardır; fareyle başka bir değişikliğin üstüne gelmek onu seçer.
  - Sayfanın altında duran kapsül değişiklikleri gezer (‹ "1 / 3" ›) ve
    **Tümünü kabul et** / **Tümünü geri al** sunar.
  - Asistan panelinde, soru kutusunun üstünde, bir kod editöründeki gibi
    **dosya dosya** bir liste durur: "2 dosya değişti +5 −4",
    **Tümünü kabul et** ve **Tümünü geri al**. Açık belge bir satırdır
    ("analiz.md — belgede 3 değişiklik"), değişiklikleri altında tek tek
    durur ve tıklanınca belgede o değişikliğe gidilir. Asistanın **kod**
    için önerdiği ve henüz uygulanmamış değişiklikler (`propose_edit`)
    de burada, her dosya kendi satırında (klasörüyle ve +/− satır
    sayısıyla) listelenir; aynı dosyaya gelen öneriler tek satırdır.
    Satırın üstüne gelince **✓** (uygula / kabul et) ve **↶** (vazgeç /
    geri al) çıkar. Bir kod dosyasının satırına tıklamak dosyayı
    **ortadaki editörde** açar ve öneriyi orada, bir kod editörünün fark
    görünümü gibi satır satır gösterir: iki sütun satır numarası,
    çıkarılan satırlar kırmızı (−), eklenenler yeşil (+); elinizdeki
    değişikliğin köşesinde **Kabul et / Geri al**, altta "‹ 1 / 2 ›" ve
    **Tümünü kabul et / Tümünü geri al**. Hepsine karar verilince sonuç
    dosyaya yazılıp kaydedilir ve dosyanın metin kutusu geri gelir. Yeni
    bir dosyanın ya da o arada değişmiş bir dosyanın önerisinin farkı
    sohbetteki satırında açılır.
  - Sohbette, yanıtın içinde her önerilen dosya için yalnızca tek satırlık
    bir iz kalır (dosya yolu, +/− satır sayısı, sonra da "uygulandı" ya da
    "bırakıldı"); düğme yoktur, karar listede ya da editörde verilir.
    Bekleyen bir satıra tıklamak dosyayı editörde açar; karara bağlanmış
    olanınki farkı gösterir. Tümünü
    kabul et belgedekileri kabul edip kod önerilerini uygular; tümünü
    geri al belgedekileri geri alıp önerileri bırakır. Karar verilen
    her şey listeden düşer; hiçbir şey kalmayınca liste kaybolur.
  - Değişiklikler blok blok ayrılır: yeniden yazılan her paragraf en çok
    benzediği eski paragrafla eşleşir, yalnız eklenen ya da silinen
    bloklar ayrı birer değişikliktir (`src/shared/edit-review.ts`). Karar
    verilmemiş değişiklik asistanın yazdığı gibi kalır; kullanıcı belgeye
    yazmaya başlarsa inceleme o anki hâliyle biter. Eski davranış (önce
    onay kartı, hepsi birden) **Dosya → Ayarlar → İzinler ve Araçlar → Asistanın
    değişikliklerini belgede göster** kapatılarak geri gelir.
- **Sohbet ekranı:** soru kutusu ile paylaşım, kaynak ekleme ve model
  seçimi tek bir çerçevededir. Belgede metin seçiliyken kutunun üstünde
  **İyileştir, Kısalt, Yazımı düzelt, Çevir, Açıkla** düğmeleri çıkar.
  Yanıt beklenirken "Düşünüyor…", diyagram ya da değişiklik yazılırken
  JSON yerine "Diyagram çiziliyor…" / "Değişiklikler hazırlanıyor…"
  görünür. Kod bloklarının köşesinde **Kodu kopyala**, soruların altında
  **Kopyala** ve **Düzenle ve yeniden sor**, son yanıtın altında **Yanıtı
  yeniden oluştur** (hatada **Yeniden dene**) vardır. Boş kutuda `↑` son
  soruyu geri getirir; yukarı kaydırınca **Son mesaja git** düğmesi çıkar;
  **Sohbetler** listesi başlığa göre aranabilir.
- **Claude Code** ya da **GitHub Copilot** seçiliyken uygulama programı
  (`claude`, `copilot`) kendisi bulur; ayar gerekmez. Sırayla, biri
  `--version`'a yanıt verene kadar şuralara bakar (`src/main/cli-find.ts`):
  1. Daha önce gösterilen ya da bir aramada seçilen program.
  2. `PATH` ve kurulum araçlarının klasörleri: `~/.local/bin`,
     `~/.claude/local`, `/opt/homebrew/bin`, `/usr/local/bin`; Windows'ta
     `%APPDATA%\npm`, WinGet bağlantı klasörü, pnpm, Yarn, Volta, Bun, scoop,
     `Program Files\nodejs`. Şirket bilgisayarlarında ev klasörü ağ sürücüsü
     olabildiği için `USERPROFILE`, `HOME` ve `HOMEDRIVE`+`HOMEPATH` üçü de
     denenir.
  3. npm'in genel paket klasörleri. Bağlantı (`claude.cmd`) bir kabukla
     çalıştırılmaz, neyi başlattığı okunur: betikse Node ile, güncel Claude
     Code paketinde olduğu gibi programın kendisiyse (`bin\claude.exe`)
     doğrudan çalıştırılır. Bağlantı yoksa ya da okunamıyorsa paketin içine
     bakılır: önce bu bilgisayar için derlenmiş program
     (`@anthropic-ai/claude-code-win32-x64\claude.exe`,
     `@github/copilot-win32-x64\copilot.exe`; Node gerekmez), sonra paketin
     `bin` alanındaki dosya. `.npmrc`'deki `prefix` ve nvm, fnm, nvs, Volta,
     mise, asdf, nodenv'in sürüm klasörleri de bu gözle taranır.
  4. Kendi kopyasını getirenler: VS Code, Cursor, Windsurf ve benzerlerinin
     eklenti klasörü (`~/.vscode/extensions/anthropic.claude-code-*`; VS
     Code'un `claude` hiçbir `PATH`'te yokken de çalışmasının nedeni bu),
     Copilot eklentisinin paketleri, Claude masaüstü uygulamasının indirdiği
     kopya, kurulum aracının `versions` klasörü, WinGet paket klasörü.
  5. Windows'ta kayıt defterindeki güncel `PATH` ve ortam değişkenleri:
     çalışan bir uygulama açıldığı andaki `PATH`'i taşır, sonradan kurulan
     program yalnızca burada görünür.
  6. npm'in kendi yanıtı (`npm root -g`): npm, `npm.cmd` ile değil Node'la
     betik olarak çalıştırılır; komut istemi yasak olsa da çalışır.
  7. Windows'ta bu oturumda çalışan `claude.exe`/`copilot.exe` (düzenleyici
     onu açık tutuyorsa kurulu olduğu yerden çalışıyordur); diğer
     sistemlerde giriş kabuğunun bulduğu yol (`command -v`).

  Aynı adlı masaüstü uygulaması (`Claude.exe`) program sanılmaz: yanında
  Chromium dosyaları olan klasördeki dosya çalıştırılmaz. `KALEM_CLAUDE` /
  `KALEM_COPILOT` ortam değişkeni verilirse yalnızca o dosya denenir.
- Program yine bulunamazsa panel kurulumu anlatır
  (`npm install -g @anthropic-ai/claude-code`, sonra terminalde bir kez
  `claude` ile oturum açmak), API anahtarıyla bir hizmete bağlanmayı önerir
  ve şunları sunar:
  - **Bilgisayarda Ara:** kullanıcının kendi klasörleri ve kurulu
    programların klasörleri, ardından sabit disklerin geri kalanı klasör
    klasör taranır (ağ sürücüleri hariç, süre sınırlı). Şirket politikasıyla
    gizlenmiş bir sürücüyü dosya penceresi göstermez ama uygulama okuyabilir;
    bu arama onun içindir. Windows'ta kullanıcının kendi klasörleri haftada
    bir kendiliğinden de taranır. Taramada bulunan dosya **çalıştırılmaz**:
    o adı taşıyan bir dosya (bir indirme, örneğin) her şey olabilir. Bulunanlar
    panelde yollarıyla listelenir; **Kullan** denince denenir ve sonraki
    açılışlar için saklanır.
  - **Konumu Seç…** ya da yolu yapıştırmak: programın dosyası ya da içinde
    bulunduğu klasör (Node'un klasörü, `node_modules`, paketin klasörü)
    yeter. Yapıştırılan yol için uygulama önce onay sorar.
  - **Arama ayrıntılarını kopyala:** nerelere bakıldığını ve var olan her
    dosyanın ne yanıt verdiğini panoya koyar; "kurulu ama bulunmuyor"
    durumunda nedeni buradan görülür.
- Copilot'a sistem talimatı verilemediği için Kalem tanıtımı sohbetin ilk
  sorusuyla gider; araçlardan komut çalıştırma ve dosya yazma kapalıdır
  (`--deny-tool shell`, `--deny-tool write`).
- **Açık belge önerilir:** etkin belge, giriş kutusunun üstünde **silik,
  kesikli kenarlı bir çip** (`ad.md +`) olarak gelir; henüz sohbette
  değildir, soruyla gitmez. Çipe bir tık belgeyi sohbete ekler (dolu çip
  olur), `×` geri çıkarır ve çip yine silik kalır. Sohbete eklenen belge,
  başka bir belge açılınca da sohbette kalır: dolu çipi yerinde durur ve
  sorularla gitmeye devam eder; yeni açılan belge yanında silik `+` çipiyle
  eklenebilir olarak gelir. Böylece birden çok belge aynı sohbette olabilir.
  Etkin olmayan belgeler modele `<other-document>` olarak gider ve modele
  Kalem'in belge araçlarının yalnızca etkin belgede çalıştığı söylenir. Bir
  belge aynı sohbette değişmeden yeniden gönderilmez (her belge için ayrı
  bakılır). Bir soruyla giden belge sohbette kalır; sekmesi kapanan belge
  sohbetten düşer. **Yeni sohbet** yine silik başlar.
  **+ › Belgeyi paylaş**, `/share` ve `@ belge` de ekler. Belgeyle ilgili
  girişler belgeyi kendiliğinden ekler: boş sohbetin belgeye göre önerileri
  ve seçimin yanındaki **✦ Asistan** / `Ctrl+J`. Belgenin her sohbete
  kendiliğinden eklenmesi istenirse **Ayarlar → Hafıza ve Ortamlar → Etkin belgeyi her
  sohbete kendiliğinden ekle** açılır (önceki sürümlerin davranışı; bu ayar
  yeni olduğu için eski "her soruyla paylaş" değeri taşınmaz).
- Belge sohbetteyken her soruyla birlikte belgenin Markdown'ı, belgedeki
  Kalem diyagramlarının verisi gider. Belgede seçili metin her zaman gider
  (seçim, giriş kutusunun üstündeki etiketten çıkarılabilir). Belge önceki
  sorudan beri değişmediyse yeniden gönderilmez. Sohbet sürer (Claude Code'da `--resume`, API'lerde geçmiş yeniden gönderilir);
  **Yeni sohbet** baştan başlar. Yanıt geldikçe görünür; **Durdur** ya da
  `Esc` keser.
- **Sizden bir şey beklerken durur, bitmez:** asistan işin bir yerinde
  sizin yapmanız gereken bir şeye geldiğinde (sunucuyu yeniden başlatmak,
  IntelliJ'de sınıfları güncellemek, bir tarayıcı penceresinde giriş
  yapmak) yanıtı "yapınca 'devam' yazın" diye bitirmez: `wait_for_user`
  aracıyla sohbette bir **Sizi bekliyor** kartı açar ve yanıt (Claude
  Code'da CLI'nin kendisi de) orada bekler. Kartta ne yapılacağı adım adım
  ve nedeni yazar; düğmeler **Yaptım, devam et** (ya da asistanın önerdiği
  en fazla üç seçenek, ör. "Tomcat'i yeniden başlattım"), **Atla** (o
  adımsız devam eder, sonunda neyin eksik kaldığını söyler) ve **Burada
  bitir** (yapılanı ve kalanı özetleyip durur); altında kendi cevabınızı
  yazacağınız bir kutu vardır. Kart beklerken ana kutuya yazıp `Enter`'a
  basmak da kartı yanıtlar ("yaptım", "olmadı, şu hatayı verdi"…). Seçtiğiniz
  ya da yazdığınız kartta kalır, yanıt aynı oturumda kaldığı yerden sürer.
  Bu kart hiçbir onay ayarıyla kendiliğinden geçilmez. Pencere öndeyken
  değilse bir bildirim gelir ve görev çubuğundaki simge yanıp söner.
  Bekleme en fazla iki saat sürer; **Durdur** her zaman keser.
- **Çalışırken araya girme:** asistan çalışırken kutu yazmaya açık kalır;
  yazılıp `Enter`'a basılan mesaj işi durdurmaz, çalışan yanıta eklenir.
  Kutunun üstünde **Sırada** olarak görünür; `×` ile (ya da boş kutuda `↑`
  ile) geri alınıp düzeltilebilir. Yanıt mesajı uygun ilk anda ele alır ve
  yanıtın içinde, ele aldığı yerde **Çalışırken eklediğiniz** kartı çıkar:
  - **Claude Code:** soru JSON satırı olarak gider ve CLI'nin girdisi yanıt
    bitene kadar açık kalır (`--input-format stream-json`); eklenen mesaj
    hemen oraya yazılır, Claude Code onu bir sonraki adımında ele alır.
    `/` ile başlayan Claude Code komutları eskisi gibi düz metin gider.
  - **API'ler** (Anthropic, OpenAI uyumlu): mesaj, araç turunun sonuçlarıyla
    birlikte modele gider; model kalan işi onu bilerek sürdürür. Sohbet
    geçmişinde de sorunun yanında saklanır.
  - **Copilot:** soruyu bir kerede okuduğu için mesaj bir sonraki araç
    turunda gider.
  - Yanıt mesajı ele alamadan biterse (ör. araç çağırmadan yanıtlayan bir
    model ya da Copilot), mesaj kendiliğinden sıradaki soru olarak gönderilir
    (**Önceki yanıt sürerken yazıldı** notuyla). Yanıt durdurulursa ya da
    hata verirse gönderilmez, kutuya geri döner.
- Modele, hangi hizmet olursa olsun, sistem talimatıyla Kalem tanıtılır
  (`src/shared/claude.ts`):
  - Kalem'in gösterdiği Markdown: GFM tabloları, görev listeleri, dipnotlar,
    renkli metin (`<span style="color:…">`), `mermaid` ve `math` blokları.
  - **Kalem diyagramlarının biçimi:** şekiller (Başla/Bitir, Adım, Karar,
    Girdi/Çıktı, Belge, Veritabanı, Alt süreç, Bağlayıcı, Metin, Çoklayıcı,
    Grup), renkler, ok etiketleri, kesikli/çift uçlu oklar, gruplar ve
    gruba bağlanma kuralı. Model diyagramı ` ```kalem-diagram ` bloğunda
    JSON olarak yazar; koordinat vermesi gerekmez, Kalem yukarıdan aşağıya
    yerleştirir ve grupları içeriklerine göre boyutlar.
  - **Uygulamanın kabiliyetleri:** dışa/içe aktarma, Confluence, sürüm
    geçmişi, paketler, tablo rengi ve sütun genişliği yorumu
    (`<!-- kalem:table … -->`), kod biçimlendirme, görünüm seçenekleri…
    Menü ve düğme adları arayüzün dilindeki metinlerden alınır; model
    "nasıl yaparım" sorularına ekranda görünen yolu söyler
    (ör. "Dosya" → "Dışa Aktar" → "PDF").
- Yanıtın altında **Belgeye Ekle** yanıtı imlecin olduğu yere koyar
  (diyagramlar resim + JSON olarak `<belge>.assets/` klasörüne, Confluence
  sayfasında ek olarak yazılır; tablo stil yorumları uygulanır) ve
  **Kopyala**. Diyagram kartında **Diyagramı Ekle**, **Düzenleyicide Aç**
  (diyagram düzenleyicisinde açar, kaydedince eklenir) ve model belgedeki
  bir diyagramı değiştirdiyse **Belgede Güncelle** (aynı dosyayı yeniler).
  Mermaid blokları panelde önizlenir.
- Claude Code dosya değiştiren ve komut çalıştıran araçlar kapalı olarak
  (`--disallowedTools Bash Edit Write MultiEdit NotebookEdit`) çalıştırılır;
  yeni bir sohbet etkin belgenin klasöründe başlar.

**Düzenleme**

- **`/` menüsü:** boş satırda ya da bir boşluktan sonra `/` yazınca açılır.
  Blok türlerinin yanında **Ekle** başlığında görsel, dosya eki, diyagram
  (çizim ya da Mermaid), satır içi formül, formül bloğu, içindekiler, bugünün
  tarihi ve şablon vardır. Hepsi **Ekle** menüsünde ve komut paletinde de
  durur.
- **Satır içi formül:** `$E=mc^2$` yazılınca imleç formülden çıktığında
  çizilir; imleç içine girince LaTeX'i görünür, altında çizimi durur. Dosyada
  yazıldığı gibi kalır. `$5 ile $10` gibi tutarlar formül sayılmaz. HTML ve
  PDF'e çizilmiş olarak, Word ve Confluence'a LaTeX metni olarak gider. Sohbet
  yanıtlarındaki formüller de çizilir.
- **İçindekiler** (**Ekle → İçindekiler**): başlıkların bağlantılı listesini
  ekler, belgenin ilk başlığını ve üç düzeyden derinini almaz. Başlıklar
  değişince kendiliğinden güncellenir; elle değiştirilen listeye dokunulmaz,
  komut yeniden verilince o da güncellenir. `Ctrl+tıklama` başlığa götürür.
  Bağlantılar GitHub'da, HTML ve Word çıktısında da çalışır; Confluence'ta
  bunun yerine `toc` makrosu kullanılmalıdır.
- Şerit: Giriş / Ekle / Görünüm sekmeleri, stil galerisi, hızlı erişim.
  - **Dar pencerede tek satır:** şerit hiçbir zaman ikinci satıra kırılmaz.
    Önce düğmelerin yazıları düşer (ipucunda ve ekran okuyucuda kalır),
    yetmezse gruplar birer birer tek bir düğmeye katlanır ("Paragraf ▾");
    düğme grubun bütün düğmelerini altında açar, oradan çalıştırılan komut
    onu kapatır (`Esc` de). Giriş'te önce Pano katlanır; iki simgelik
    Düzenleme gibi katlanınca daralmayacak gruplar katlanmaz. Bundan da
    dar bir pencerede satır yana kayar.
  - **Sade şerit** (`Ctrl+F1`, **Görünüm → Sade Şerit** ya da şeridin sağ
    altındaki ok): grup adları gizlenir, şerit tek satır kalır ve belgeye
    daha çok yer açılır. Sekmeler başlık çubuğundayken şeridin sekme satırı
    da kalkar: Giriş / Ekle / Gözden Geçir / Görünüm, satırın başındaki
    **Giriş ▾** menüsünden seçilir. Böylece sayfanın üstünde başlık çubuğuyla
    birlikte iki satır (yaklaşık 80 px) kalır. Seçim saklanır.
- Tabloda **Tab** sonraki, **Shift+Tab** önceki hücreye geçer ve içeriğini
  seçer (yazınca değişir); son hücrede Tab yeni bir satır ekler.
- İmleç tablodayken **Tablo** sekmesi: satır/sütun ekleme-silme, hizalama,
  bir sütuna göre **sıralama** (A→Z / Z→A; sayılar değerine, metin belgenin
  dilinin alfabesine göre), **sütun genişliği** (sütun kenarını sürükleyerek
  ya da düğmelerle) ve **tablo rengi**.
- Genişlik ve renk Markdown'da karşılığı olmayan şeylerdir; tablonun üstüne
  `<!-- kalem:table color=blue widths=120,,200 -->` biçiminde bir yorum olarak
  yazılır. Editörde bu yorum görünmez; başka Markdown araçları tabloyu düz
  gösterir. Renk ve genişlik değişiklikleri Ctrl+Z ile geri alınır; HTML ve
  PDF dışa aktarmada, yazdırmada ve kopyalamada korunur.
- **Yazı rengi** (Giriş → **A** düğmesi): seçili metin dokuz renkten birine
  ya da **Diğer renkler…** ile sistemin renk seçicisinden herhangi bir renge
  boyanır, **Otomatik** rengi kaldırır. Seçim yokken seçilen renk imleçte
  bundan sonra yazılana uygulanır (imleç başka yere gidince unutulur).
  Markdown'da renk sözdizimi olmadığı
  için dosyaya `<span style="color:#e03131">metin</span>` olarak yazılır;
  HTML/PDF dışa aktarmada ve yazdırmada da görünür.
- **Büyük/küçük harf** (Giriş → **Aa** düğmesi, **Biçim → Büyük/Küçük
  Harf**): BÜYÜK HARF, küçük harf, Her Kelimenin İlk Harfi Büyük, Cümle
  düzeni, bÜYÜK/kÜÇÜK dEĞİŞTİR ve **Fazla Boşlukları Sil**. Seçim yoksa
  imlecin bulunduğu kelimeye uygulanır. `Shift+F3` Word'deki gibi küçük →
  BÜYÜK → Başlık düzeni arasında dolaşır. Dönüşüm belgenin dilinin
  kurallarıyla yapılır (Türkçede i ↔ İ, ı ↔ I); kalın, renk, bağlantı gibi
  biçimler korunur, satır içi koda dokunulmaz. Seçim tek bir paragrafın ya
  da hücrenin içinde olmalıdır.
- **Blokları birleştirme** (Giriş → Paragraf, **Biçim → Blokları Birleştir**,
  `Ctrl+Shift+M`): fareyle sürükleyerek seçilen bloklar ilk blokta toplanır.
  Yalnızca imleç varsa blok bir üsttekiyle birleşir. Paragraf ve başlıklar
  satır satır (satır sonuyla) birleşir; ilk blok kod bloğuysa ötekiler kod
  satırı, listeyse madde, alıntıysa alıntının içeriği olur. Birleştirilmiş
  paragrafı **Kod** stiline çevirmek satırları korur — çok satırlı bir metni
  tek kod bloğuna almanın yolu budur.
- Kod bloğunun içine doğrudan yapıştırılabilir; panodaki metin biçimsiz girer.
- Kalem'in balon araç çubuğu, `/` menüsü, blok tutamağı ve bağlantı balonu.
- Görsel ekleme: dosyadan, yapıştırarak ya da sürükleyerek.
- **Dosya ekleme** (Ekle → Dosya Ekle ya da dosyayı pencereye sürükleyerek):
  PDF, Excel, zip… herhangi bir dosya belgenin yanındaki `<belge>.assets/`
  klasörüne **kopyalanır** ve belgeye bağlantı olarak girer; özgün dosyaya
  dokunulmaz. Kaydedilmemiş belge önce kaydedilir. Bağlantıya `Ctrl+tık`
  dosyayı klasöründe gösterir (hiçbir zaman çalıştırmaz).
- **Mermaid diyagramları ve matematik**: dili `mermaid` olan kod blokları
  diyagram, `math` (ya da `latex`, `katex`, `tex`) olanlar KaTeX ile formül
  olarak kodun altında önizlenir. Kod olduğu gibi kalır ve düzenlenir;
  yazmaya ara verilince önizleme yenilenir, hatalı içerikte hata iletisi
  görünür. Önizlemeler PDF'te ve yazdırmada da çıkar; HTML dışa aktarmada
  kodun yerine satır içi SVG (diyagram) ve MathML (formül) yazılır. Mermaid
  ve KaTeX ilk gerektiklerinde yüklenir, açılışı yavaşlatmaz.
- Bul ve değiştir, Markdown kaynağı kipi, gezinti (içindekiler) bölmesi,
  kelime sayacı, kod vurgulama.
- Kod bloklarındaki **JSON, JSONC, XML, HTML ve YAML'ı biçimlendirme**: imleç kod bloğundayken
  açılan **Kod** sekmesi ya da `Shift+Alt+F`; **Biçim → Tüm Kod Bloklarını
  Biçimlendir** belgedeki hepsini düzenler. Değerler yeniden yazılmaz
  (`1.0`, büyük sayılar, XML'deki metin, YAML'daki `010` / `yes` olduğu
  gibi kalır); geçersiz içerik değiştirilmez ve bildirilir. Dili yazılmamış
  blok içerikten tanınır. JSONC'de yorumlar ve sondaki virgüller, YAML'da
  yorumlar, çapalar ve tırnak biçimi korunur. HTML'de `script`, `style`,
  `pre` içeriği ve metin içeren elemanlar olduğu gibi kalır; `</li>`, `</p>`
  gibi isteğe bağlı kapanış etiketleri eksik olabilir.
- Windows görev çubuğu atlama listesi: son belgeler ve **Yeni Pencere**
  (kurulu ve taşınabilir sürüm). Zaten açıkken çift tıklanan belge açık
  pencerede yeni sekme olur.
- Açık / koyu / sistem teması, yakınlaştırma, tam genişlik, odak modu,
  salt okunur kip, yazım denetimi.
- **Durum çubuğu:** solda Git dalı (açık klasör bir depoysa), bağlıyken
  **Confluence** ve **Jira** (tıklamak panelini açar), kelime/karakter
  sayısı, bir şey seçiliyken **seçili kelime sayısı** ve **kelime hedefi**:
  hedefe tıklayıp bu belge için bir sayı yazılır, ilerlemesi bir halka ve
  "940 / 1500" olarak görünür; hedef bu bilgisayarda belgenin yoluna (ya da
  Confluence sayfasına) göre saklanır, **Kaldır** siler. Sağda asistan bir
  yanıt üzerinde çalışırken **Asistan çalışıyor…** (tıklamak paneli açar),
  **kayıt durumu** (eskiden şeridin sağ üstündeydi; kaydedilmemişken
  tıklamak kaydeder), kodlama ve yakınlık; yakınlık değerine tıklamak
  %80–200 arası hazır değerleri açar.
- **Odak modu** (`Ctrl+Shift+Alt+F`, **Görünüm → Odak Modu**): şerit, sekmeler,
  paneller ve durum çubuğu gizlenir. İmlecin olduğu paragraf tam renkte
  kalır, ötekiler soluklaşır (belgede imleç yokken, okurken, hiçbiri).
  **Daktilo kaydırma** (**Görünüm → Odak Modunda Daktilo Kaydırma**, başta
  açık): klavyeyle yazarken ya da ok tuşlarıyla gezerken imlecin satırı
  görünümün ortasının biraz üstünde tutulur, sayfa altından akar; fareyle
  tıklamak sayfayı oynatmaz, belgenin başındaki satırlar da yerinde kalır.
  **Odak Modundan Çık** düğmesi fare 2,5 saniye durunca kaybolur, kıpırdayınca
  ya da klavyeyle odaklanınca geri gelir.
- **Satır numaraları:** belgenin sayfasında başta kapalıdır; sayfa bir
  sayfa gibi okunur. **Görünüm → Belgelerde Satır Numaraları** (ya da
  Görünüm şeridindeki düğme) açar: her bloğun yanında Markdown dosyasındaki
  satırı yazar. Odak modunda gizlenir. Metin ve kod sekmelerinde ve Markdown
  kaynağı kipinde numaralar başta açıktır, **Görünüm → Metin Dosyalarında ve
  Kaynak Kipinde Satır Numaraları** ile ayrıca kapatılır. Şeritteki düğme
  bulunduğunuz yerinkini (belge ya da metin/kaynak) açıp kapatır.
- Paragraflar, liste maddeleri, alıntılar ve tablo hücreleri son satırda
  tek bir kelime bırakmayacak biçimde satırlara bölünür; başlıkların
  satırları eşit uzunlukta tutulur. Yalnızca görünüm değişir, Markdown
  dosyasındaki satırlar değişmez.
- İmlecin olduğu blok, sol kenar boşluğunda ince bir çizgiyle gösterilir;
  çevresine kutu çizilmez, metin yerinden oynamaz. Yazdırırken ve PDF'te
  çizgi çıkmaz.
- **Yüksek kontrast:** Windows'un Kontrast temalarında (zorlanmış renkler)
  basılı, seçili, açık ve geçerli olan her şey sistemin vurgu rengiyle bir
  çizgi ya da kenarlık olarak gösterilir; yalnızca renk tonuyla ayrılan
  durumlar kaybolmaz. Sayfanın, menülerin ve açılır kutuların kenarı vardır;
  imlecin bloğu kenarda bir çizgidir; asistanın eklediği metnin altı çizilir,
  çıkardığı soluk ve üstü çizili kalır. Anlam taşıyan renkler (renk
  örnekleri, dosya türleri, hedef halkası) korunur. Sistemde **daha fazla
  kontrast** istenmişse (macOS, Windows, GNOME) griler ve kenarlıklar
  koyulaşır, odak halkası kalınlaşır.
- Klavyeyle odaklanılan her düğme, kutu ve liste öğesi aynı odak halkasını
  gösterir: seçilen paletin vurgu renginde, 2 px. Kendi halkası olmayan bir
  denetim de tarayıcının varsayılanına (Linux'ta turuncu) düşmez.
- Arayüz Türkçe ve İngilizce (sistem diline göre; **Görünüm → Dil**).

## Simge

Kaynak `resources/icon.svg`. Değiştirildikten sonra
`node scripts/render-icon.mjs` 1024 px `resources/icon.png` üretir;
electron-builder `.ico` ve `.icns`'i bundan çıkarır.

## Yapı

```
src/main/       ana süreç: pencereler, yerel menü, disk, Word (.docx → HTML)
src/preload/    arayüze açılan tek kapı (window.kalem)
src/renderer/   arayüz: şerit, editör oturumu, Word HTML'i → Markdown
src/shared/     iki sürecin ortak, saf kodu ve IPC sözleşmesi
e2e/            Playwright ile gerçek uygulamayı süren testler
```

- Arayüz süreci yalıtılmıştır (`contextIsolation` + `sandbox`); diske
  yalnızca ana süreç dokunur ve bir pencere yalnızca açtığı ya da
  kullanıcının kaydetme kutusunda seçtiği yola yazabilir.
- Belgeye göre adreslenen görseller `kalem-doc://` şemasıyla sunulur; bu
  şema yalnızca görsel dosyalarını verir.
- Kalem paketleri `apps/notlar` ve `apps/playground` gibi derlenmiş
  çıktıdan (`dist`) tüketilir.
- **Keşif testi** (`e2e/explore.spec.ts`): uygulamayı belgeyi değiştirmemesi
  gereken 40'a yakın eylemden geçirir (paneller, tam genişlik, odak modu,
  kaynak görünümü, yakınlaştırma, diyaloglar, sekmeler, pencere boyutu,
  notlar…). Her adımdan sonra okunan paragrafın yerinden kaymadığını, yana
  taşma olmadığını, belgenin "kaydedilmemiş" olmadığını, Escape ile kapanan
  diyaloglarda odağın belgeye döndüğünü ve hata kaydı düşmediğini denetler.
  `KALEM_EXPLORE_SHOTS=<klasör>` her adımın ekran görüntüsünü,
  `KALEM_EXPLORE_REPORT=<dosya>` bulguları (testi düşürmeden) yazar.

## Bir şey ters gidince

- **Pencere çökerse ya da donarsa** Kalem bunu söyler ve sekmeleri yeni bir
  pencerede yeniden açmayı önerir; kaydedilmemiş yazı son taslağından gelir.
- **Yanıt vermeyen sunucu:** Confluence ve Jira istekleri 60 saniye, bağlantı
  denemesi 20 saniye, bir şey yazan istekler 2 dakika, dosya yüklemeleri 10
  dakika bekler; sonra hangi sunucunun yanıt vermediği yazılır.
- **Bozuk uygulama dosyası:** ayarlar, sohbetler, notlar, girişler ya da eklenti
  verisi okunamazsa dosya silinmez, yanına `….broken-<zaman>` adıyla konur ve
  söylenir. Ayarlar ve belge notları son sağlam kopyalarına (`….bak`) döner.
- **Yardım → Sorun Bildir…** bir metin dosyası kaydeder: sürüm, sistem, kurulu
  eklentiler ve uygulamanın uyarı ve hata günlüğü. Günlük
  `%APPDATA%\kalem-desktop\logs\kalem.log` dosyasındadır, en çok 1 MB yer tutar ve
  hiçbir yere kendiliğinden gönderilmez. Parolalar, belirteçler, e-posta
  adresleri ve kullanıcı klasörünün adı yazılırken maskelenir. Belgeler
  eklenmez; bir hata iletisinde dosya ya da sunucu adı veya kısa bir alıntı
  geçebilir.

## Hata ayıklama kipi (gizli)

Kullanıcıya görünmeyen, tarayıcının **Network** sekmesi gibi bir ağ
günlüğü. Açmak için: **Ayarlar**'ın sol altındaki sürüm yazısına
(`Kalem 3.17.0`) art arda **7 kez** tıklanır (tıklamalar arası en çok
0,8 sn). Açıkken:

- **F12** (Görünüm › Ağ Günlüğü) pencerenin altındaki paneli açıp kapatır;
  Görünüm menüsünde Geliştirici Araçları ve "Hata Ayıklama Kipini Kapat"
  da görünür. Kapalıyken bunların hiçbiri menüde yoktur.
- Ana sürecin Jira'ya, Confluence'a, asistanın hizmetine (Anthropic,
  OpenAI uyumlu servisler, Copilot model listesi), MCP sunucularına ve
  GitHub'a (güncelleme denetimi) giden istekleri kaydedilir: yöntem,
  durum, süre, boyut, başlıklar, istek ve yanıt gövdesi (akan yanıtlar
  dâhil). Süzgeç (`issue 404 -GET`), kaynak düğmeleri, cURL olarak
  kopyalama ve HAR olarak kaydetme vardır.
- **Gizli bilgiler kaydedilirken maskelenir**: `Authorization`, çerezler,
  API anahtarı başlıkları, adresteki `token`/`key` parametreleri, JSON ve
  form gövdelerindeki `token`, `password`, `api_key`… alanları. Günlüğe,
  panele, panoya ve HAR dosyasına hiç girmezler.
- Günlük bellekte tutulur (en çok 500 istek, gövdeler 256 KB'a kadar);
  diske yazılmaz. Kip kapatılınca silinir. Kip kapalıyken istekler hiç
  kopyalanmadan olduğu gibi geçer.
- Görünmeyenler: Claude Code ve Copilot CLI'larının kendi istekleri (ayrı
  süreçler), electron-updater'ın indirmeleri ve git.

Kip `settings.json`'da `debugMode` olarak saklanır; bir ayar değildir,
Ayarlar'da listelenmez ve asistanın araçları değiştiremez.

## Bilinen sınırlar

- Tablo rengi ve sütun genişliği yalnızca en üst düzeydeki tablolarda
  çalışır (liste ya da alıntı içindekilerde değil).
- Tablo, yatay çizgi ve ham HTML blokları birleştirilemez; paragraf bir listeyle
  ancak liste **üstteyse** birleşir (madde olur).
- Yazı rengi seçimi tek bir paragrafın/hücrenin içinde olmalıdır. Dosyaya
  elle yazılmış renkler (`red`, `#123456`, `rgb(…)`) korunur ve gösterilir.
- Matematik satır içinde `$…$`, ayrı blokta ` ```math ` olarak yazılır;
  `$$…$$` söz dizimi tanınmaz. Word'e dışa aktarmada diyagram ve
  formüller kod bloğu olarak kalır.
- Kod biçimlendirme JSON, JSONC, XML (SVG, RSS, plist… dâhil), HTML ve
  YAML içindir; JSON5, CSS, JavaScript ve öteki diller biçimlendirilmez.
  YAML'da katlanmış (`>`) metnin satırları birleşebilir (anlamı değişmez).
- Metin sekmesi tam bir kod editörü değildir: renklendirme, Ctrl+tıkla gitme
  ve değiştirme vardır; hata denetimi ve yeniden düzenleme yoktur. `.txt` için
  "birlikte aç" ilişkilendirmesi kurulmaz.
- Yan yana iki farklı belge açılır; aynı belge iki tarafta birden açılmaz.
- Yeniden adlandırma ve taşımada yalnızca açık klasörlerdeki Markdown belgelerinin
  bağlantıları güncellenir; başka programda yapılan yeniden adlandırma ve
  UTF-8 olmayan belgeler kapsam dışıdır.
- Paket kaydedilirken yalnızca metinde bağlantısı olan dosyalar pakete girer;
  bağlantısı silinmiş bir görsel bir sonraki kayıtta paketten düşer. Paketin
  içindeki metin her zaman UTF-8 `text.md`'dir; başka bir uygulamanın
  `.textpack`'i açılıp kaydedilirse paket kökünde (sarmalayıcı klasörsüz)
  yazılır.
- Word'deki birleştirilmiş tablo hücreleri boş hücrelere açılır; EMF/WMF
  görseller atlanır ve bildirilir. Dipnotlar `[^1]` ve belgenin sonunda
  `[^1]: …` paragrafları olarak gelir; sonnotlar `[^e1]` olarak.
- Confluence sayfasında başlık değiştirilemez, yeni sayfa oluşturulamaz;
  sayfaya görsel dışında dosya eklenemez. Sayfa sekmesi otomatik kaydetmede
  Confluence'a yazılmaz (her kayıt bir sürüm olur), yalnızca kurtarma taslağı
  tutulur.
- Confluence'ta sayfaya, kullanıcıya ya da başka alana verilen bağlantıların
  Markdown'da adresi olmadığından yalnızca metinleri kalır. Durum (status),
  Jira gibi makrolar metne iner; içeriksiz diğer makrolar (içindekiler,
  çapa…) atlanır. Birleştirilmiş tablo hücreleri boş hücrelere açılır; altı
  çizili, üst/alt simge biçimi düşer.
- Dipnotlar editörde yazıldığı gibi görünür (çekirdekte dipnot söz dizimi
  yok); gerçek dipnota yalnızca Word ve HTML dışa aktarmada dönüşür. PDF ve
  yazdırmada metin olarak kalırlar. Tek kelimelik bir dipnotun referansı
  editörde bağlantı gibi (`^1`) görünür.
- macOS ve Linux'ta denenmedi. Windows kurulum paketi üretiliyor ama
  kurulup denenmedi; çalıştırılanlar `package:dir` çıktısı ve taşınabilir exe.
- Kurulum paketi 100 MB'ı aştığı için depoya konmaz (GitHub sınırı).
