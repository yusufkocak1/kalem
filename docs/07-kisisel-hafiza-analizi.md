# Kalem Asistanı — Kişisel Hafıza, Ortamlar ve Sırlar (Analiz)

> Tarih: 2026-12-21 · Kapsam: `apps/desktop` · Durum: **H1–H5 uygulandı (Masaüstü 3.55.0)**
>
> Sorun: "Testlerimizi şu URL'de koşuyoruz, kullanıcı adı bu, localde şifresiz
> girilir" bilgisini her seferinde baştan anlatmak gerekiyor; Playwright ve
> asistan bunu unutuyor. İstenen: bu tür bilgiyi **bir kez** söylemek, ortam
> değişkenleri ve **sırlar** (şifre, token) vermek — sırlar modelin eline geçmeden.

---

## 1. Bugün Ne Var

| Parça | Ne yapıyor | Eksik / risk | Dosya |
|---|---|---|---|
| **Çalışma bağlamı** (`assistantContext`) | Profil başına serbest metin (≤ 8000 karakter); her soruda sistem promptuna `<work-context>` olarak gider | Yapısız; her soruda tamamı gider (token); şifre yazılırsa **modele ve sohbet geçmişine düz metin** gider; asistan kendisi ekleyemez | `shared/profiles.ts` (`workContextPrompt`) |
| **Profiller** | Klasörler + Jira projesi + Confluence alanı + çalışma bağlamı + kapalı MCP sunucuları | Ortam (test/local/staging) kavramı yok | `shared/profiles.ts` |
| **MCP sunucu ortam değişkenleri** | Her sunucunun `env` ve `headers` alanı; `${project}` yer tutucusu | Değerler **ayar dosyasında düz metin**; profil/ortam başına değişmiyor; başka sunucunun değişkenine erişim yok | `shared/mcp-servers.ts` |
| **Memory MCP hazır ayarı** | Model, sohbetler arası bilgi grafiğini bir dosyaya yazar | **Onaysız** yazar; şifreyi de yazabilir; kapsam yok (her şey her yerde); kullanıcı göremez/düzenleyemez | `shared/mcp-presets.ts` |
| **Playwright MCP hazır ayarı** | Görünen, açık kalan tarayıcı; oturum açma pencerede kalır | URL/kullanıcı bilgisi yok; her yeni sohbette bağlam sıfır | `shared/mcp-presets.ts` |
| **Şifreli saklama** | API anahtarları ve Confluence/Jira tokenları `safeStorage` ile şifreli | Yalnız bu üç yerde; genel "sır kasası" yok | `main/assistant-store.ts`, `main/confluence-store.ts` |
| **Kalem'in MCP köprüsü** | Açık kalan sunucular (Playwright) Kalem'in yerel köprüsünden geçiyor | Araç girdi/çıktısına müdahale noktası **var ama kullanılmıyor** | `main/mcp-kept.ts` |

**Kök neden:** Kalem'de "bilgi" tek bir serbest metin kutusu; "değişken" sunucuya gömülü düz metin; "sır" diye bir kavram yok. Model neyi, ne zaman, hangi araç için bilmesi gerektiğini bilmiyor; şifreyi güvenle verecek bir yol da yok.

---

## 2. Önerilen Model: Üç Ayrı Şey

| | **Bilgi kartı** (hafıza) | **Ortam değişkeni** | **Sır** |
|---|---|---|---|
| Örnek | "Testleri aktif ortamın adresinde koş; localde giriş ekranı yok" | `BASE_URL=https://test.firma.com`, `TEST_USER=qa.user` | `TEST_PASSWORD`, `API_TOKEN` |
| Model görür mü | Evet (kısaca, ilgili olduğunda) | Evet (adı ve değeri) | **Yalnız adı**: `{{secret:TEST_PASSWORD}}` |
| Nerede saklanır | Profil ayarları (JSON) | Profil ayarları, **ortam başına** | İşletim sistemi kasası (`safeStorage`), ayar dosyasında yok |
| Kim yazar | Kullanıcı, ya da asistan **onay kartıyla** | Kullanıcı | Yalnız kullanıcı (form kartı) |
| Kapsam | Genel / profil / mod / MCP sunucusu / rol | Ortam (local, test, staging…) | Ortam + izin verilen sunucu/araç listesi |

### 2.1 Ortamlar (Environments)

Her profilin bir veya birden fazla ortamı olur; biri **etkindir** (durum çubuğunda seçilir, profil rengi yanında).

```ts
interface Environment {
	readonly id: string;
	readonly name: string;
	readonly variables: Readonly<Record<string, string>>;
	readonly secrets: readonly SecretRef[];
}

interface SecretRef {
	readonly name: string;
	readonly allowedFor: readonly string[];
}
```

- `allowedFor`: sırrın verilebileceği MCP sunucuları/araçlar (`playwright`, `http_request`…). Boşsa hiçbirine verilmez.
- Profil değişince ortam da değişir; "local" ve "test" aynı adları taşır, değerleri farklıdır → bilgi kartları ortamdan bağımsız yazılabilir ("aktif ortamın `BASE_URL`'i").

### 2.2 Sırların akışı — model değeri hiç görmez

```
Model: browser_type(selector="#password", text="{{secret:TEST_PASSWORD}}")
          │
          ▼  Kalem'in MCP köprüsü (mcp-kept.ts) / araç kapısı (runTool)
   1. Bu sır bu sunucuya izinli mi? (allowedFor) → değilse reddet
   2. {{secret:…}} → gerçek değer (safeStorage'dan, bellekte)
          │
          ▼  Playwright MCP gerçek şifreyi yazar
   3. Yanıttaki gerçek değer → [secret:TEST_PASSWORD] ile maskelenir
          │
          ▼
Model: "Şifre alanına [secret:TEST_PASSWORD] yazıldı"
```

- Ek koruma: Playwright MCP'nin kendi `--secrets <dotenv>` seçeneği yanıtlardaki eşleşen metni maskeler; Kalem başlatırken etkin ortamın izinli sırlarından geçici bir dotenv üretip bu seçenekle verir (çift katman; Playwright bunu "güvenlik değil kolaylık" diye tanımladığı için asıl kapı Kalem'in köprüsü olmalı).
- Sırlar sohbet geçmişine, ağ günlüğüne (`network-log.ts`), mod paylaşım dosyalarına, ayar dışa aktarımına **girmez**; sohbet kaydedilmeden önce de maskelenir.
- MCP sunucu ayarlarında `env`/`args`/`headers` içinde `${env:BASE_URL}` ve `${secret:API_TOKEN}` yazılabilir; sunucu başlarken doldurulur. Bugün düz metin duran token'lar için "sırra taşı" uyarısı gösterilir.

### 2.3 Bilgi kartları (yapılandırılmış hafıza)

```ts
interface MemoryCard {
	readonly id: string;
	readonly title: string;
	readonly text: string;
	readonly scope: {
		readonly profile?: string;
		readonly modes?: readonly string[];
		readonly servers?: readonly string[];
		readonly roles?: readonly string[];
	};
	readonly source: "user" | "assistant";
	readonly updated: string;
}
```

**Token diyeti (mevcut "tembel bilgi" ilkesiyle):**
- Her soruda yalnız **kapsamı tutan** kartların **başlıkları** gider (~10 token/kart): `<memory>• Test ortamı ve giriş • Servis adları kebab-case</memory>`.
- Kapsamı bir MCP sunucusu olan kart (ör. `playwright`), o sunucu bu soruda bağlıysa **tam metniyle** gider — Playwright işi başlarken bilgi zaten oradadır.
- Diğerleri `memory_read(id)` aracıyla istenir.

**Asistanın öğrenmesi (onaylı):**
- Yeni araç `memory_propose(title, text, scope)` → onay kartı: *"Bunu hatırlayayım mı? — Testler aktif ortamın BASE_URL'inde koşulur. Kapsam: Playwright · Profil: Sipariş"* [Hatırla] [Düzenle] [Hayır].
- Metinde şifre/token benzeri bir şey varsa (desen + entropi kontrolü) kart **kaydetmeyi reddeder** ve "Bunu sır olarak kaydet" form kartını açar; değer modele geri yansıtılmaz.
- Kullanıcı aynı bilgiyi ikinci kez yazdığında (benzerlik) asistan kendiliğinden önerir: *"Bunu geçen sohbette de söylemiştiniz, hatırlayayım mı?"*
- `/hatirla <metin>` komutu ve Ayarlar → Asistan → **Hafıza** sayfası: kartları listele, düzenle, sil, kapsamını değiştir.

**Takımlarla bağ (06-orkestrasyon):** kartın `roles` kapsamı → Tester rolü test ortamı kartını ve Playwright'ı otomatik alır; Developer almaz.

---

## 3. Senin Örneğin Baştan Sona

Bir kez kurulum (Ayarlar → Profil "Sipariş" → Ortamlar):

| Ortam | Değişkenler | Sırlar |
|---|---|---|
| **local** | `BASE_URL=http://localhost:4200`, `AUTH=none` | — |
| **test** | `BASE_URL=https://test.siparis.firma.com`, `TEST_USER=qa.otomasyon` | `TEST_PASSWORD` (yalnız `playwright`) |

Bilgi kartı (kapsam: Playwright):
> **Test ortamı ve giriş** — UI testlerini etkin ortamın `BASE_URL`'inde koş. `AUTH=none` ise giriş ekranı yoktur, doğrudan sayfaya git. Aksi halde `TEST_USER` ve `{{secret:TEST_PASSWORD}}` ile giriş yap. Giriş sonrası oturumu sakla, tekrar giriş yapma.

Sonra kullanıcı yalnız şunu yazar: **"Sipariş iptal akışını test et."**

Modelin gördüğü (sistem promptunda, ~80 token):
```xml
<environment name="test">BASE_URL=https://test.siparis.firma.com · TEST_USER=qa.otomasyon · secrets: TEST_PASSWORD</environment>
<memory scope="playwright">Test ortamı ve giriş — UI testlerini etkin ortamın BASE_URL'inde koş…</memory>
```

Durum çubuğunda ortamı **local**'e çevirince aynı soru `localhost:4200`'de, girişsiz koşar — hiçbir şey yeniden anlatılmaz.

İlk kez sözlü anlatırsan: *"testleri test.siparis.firma.com'da koşacağız, kullanıcı qa.otomasyon, şifre Abc123!"* → asistan üç kart önerir: ortam değişkeni (`BASE_URL`, `TEST_USER`) için onay kartı, şifre için **sır form kartı** (değer sohbette maskelenir), davranış için bilgi kartı.

---

## 3.1 Uygulama Durumu (Masaüstü 3.55.0)

| Faz | Durum | Not |
|---|---|---|
| H1 — Ortamlar + sır kasası | ✅ | `shared/environments.ts`, `main/secret-store.ts`; Ayarlar → Asistan → Ortamlar ve sırlar; durum çubuğunda ortam seçici; MCP ayarında `${env:…}` / `${secret:…}`; düz metin token için "Sırra taşı" |
| H2 — Sır kapısı | ✅ (kısmen) | `{{secret:…}}` çözümleme, `allowedFor` kontrolü ve yanıt maskeleme Kalem'in açık tuttuğu sunucuların köprüsünde (`main/mcp-kept.ts`): Playwright hazır ayarı bu yoldan gider. Her soruda CLI'ın kendisinin başlattığı sunucularda yer tutucu çözülmez; onlara sır `${secret:…}` ile ayar üzerinden verilir. Playwright'ın `--secrets` dosyası **kullanılmadı**: sırları diske düz metin dosya olarak yazmak gerekirdi; maskelemeyi Kalem'in köprüsü zaten yapıyor |
| H3 — Bilgi kartları | ✅ | `shared/memory.ts`, Ayarlar → Asistan → Hafıza; kapsam (mod, MCP sunucusu, takım rolü), sabitlenen kart tam metin gider, diğerleri başlıkla ve `memory_read` ile; sır içeren kart reddedilir; eski çalışma bağlamı tek tıkla karta taşınır (kendiliğinden taşınmaz, kullanıcı karar verir) |
| H4 — Öğrenme | ✅ | `memory_propose`: asistan, kalıcı bir bilgi söylendiğinde ya da bir şey tekrar anlatıldığında onay kartıyla kart önerir (yönlendirme her soruda modele gider). Öneri şifre içeriyorsa kart olmaz: form kartı açılır, değer kullanıcıya yazdırılır ve ortamın sırrı olarak saklanır, modele dönmez. `/hatirla <metin>` (İngilizce arayüzde `/remember`) onaysız kart ekler. Sınır: kullanıcının sohbete kendi yazdığı şifre o mesajla modele zaten gitmiştir; form yalnız karta, ayara ve paylaşıma girmesini önler |
| H5 — Takım ve paylaşım | ✅ | Rol kapsamı (H3) + Hafıza → "Paylaş…" / "Paylaşılan dosyayı al…": kartlar ve istenirse ortamlar (değişkenler, sırların yalnız adları) JSON dosyası olarak; sır içeren kart dışarıda bırakılır; içe aktarımda yeni olan eklenir, aynı kimlikli kart / aynı adlı ortam güncellenir, hiçbir şey silinmez; değeri girilmesi gereken sırlar listelenir |

## 4. Yol Haritası

| Faz | İçerik | Değer | Risk |
|---|---|---|---|
| **H1 — Ortamlar + sır kasası** | Profil başına ortamlar, durum çubuğunda seçici; `SecretStore` (`safeStorage`, `assistant-store.ts`'teki kutu yeniden kullanılır); MCP ayarlarında `${env:…}`/`${secret:…}`; düz metin token'lar için "sırra taşı" uyarısı | Playwright'a URL/kullanıcı verilir, şifreler ayar dosyasından çıkar | Düşük |
| **H2 — Sır kapısı** | `mcp-kept.ts` köprüsünde ve `runTool`'da `{{secret:…}}` çözümleme + `allowedFor` kontrolü + yanıt maskeleme; sohbet/ağ günlüğü maskeleme; Playwright'a geçici `--secrets` dosyası | Şifre modele hiç gitmeden giriş yapılır | Orta: tüm çıkış yollarını kapsamak |
| **H3 — Bilgi kartları** | `MemoryCard` şeması, kapsam, başlık indeksi + `memory_read`; Ayarlar → Hafıza sayfası; mevcut `assistantContext` "Genel" kart olarak göç eder | Yapılı, düzenlenebilir, az token | Düşük |
| **H4 — Öğrenme** | `memory_propose` onay kartı, sır algılama, tekrar eden bilgiyi önerme, `/hatirla` | "Bir daha anlatmak zorunda kalmamak" | Orta: gereksiz öneri gürültüsü |
| **H5 — Takım ve paylaşım** | Rol kapsamı; kartları ekip içinde paylaşma (sırlar hariç, yalnız adları) | Ekip standardı | Düşük |

**Öneri:** H1 + H2 birlikte (sırları güvenli vermeden hafızayı büyütmek riskli), ardından H3. Memory MCP hazır ayarı kalabilir, ama Kalem'in kendi kartları varsayılan olur.

---

## 5. Güvenlik İlkeleri

1. Sır değeri **asla** sistem promptuna, soruya, sohbet geçmişine, ağ günlüğüne, dışa aktarıma girmez; yalnız araç/sunucu sınırında, bellekte çözülür.
2. Sır yalnız `allowedFor` listesindeki sunucuya verilir; Jira/Confluence içeriği okunduktan sonra gelen bir sır isteği (`afterExternal`) her zaman sorulur (prompt injection'a karşı).
3. Asistan sır **oluşturamaz/okuyamaz**; yalnız adını kullanabilir. Sır ekleme/değiştirme form kartıyla, kullanıcının elinde.
4. `safeStorage` kullanılamıyorsa (Linux `basic_text`) sırlar diske yazılmaz, oturum boyunca bellekte tutulur ve kullanıcıya söylenir (bugünkü API anahtarı davranışı gibi).
5. Bilgi kartı kaydı şifre/token deseni içeriyorsa reddedilir.

---

## 6. Karar Bekleyen Sorular

1. Ortam seçimi **profil başına** mı (önerilen), yoksa sohbet başına mı?
2. Asistan bilgi kartlarını **her zaman onayla** mı kaydetsin, yoksa "bu oturumda sorma" seçeneği olsun mu?
3. Sırlar yalnız **MCP sunucularına** mı verilsin, yoksa Kalem'in kendi araçlarına da (ileride bir `http_request` aracı) açılsın mı?
4. Mevcut `assistantContext` metni otomatik "Genel" karta mı dönüşsün, yoksa yanında mı kalsın?
5. Kartlar ekip arkadaşlarıyla paylaşılabilir olsun mu (mod paylaşımı gibi bir dosya)?
