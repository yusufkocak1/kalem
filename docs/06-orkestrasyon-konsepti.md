# Kalem Asistanı — Orkestrasyon Konsepti (Roller, Takımlar, Akışlar)

> Tarih: 2026-12-21 · Kapsam: `apps/desktop` · Durum: **konsept, değerlendirme için**
>
> Hedef: Bir işi tek modele yaptırmak yerine **yönetici, analist, developer,
> tester, reviewer** gibi rollere bölmek; her rolü **farklı bir sağlayıcı/modelle**
> (Claude API, Claude Code, Copilot CLI, Gemini, Ollama…) çalıştırmak; roller
> arasında **yapılandırılmış teslim** ve **geri dönüş döngüsü** (tester → developer)
> kurmak. Bunu yaparken "asistan modları"nı da yeniden düşünmek.

---

## 1. Bugün Ne Var, Neden Yetmiyor

Kodda orkestrasyonun yarısı aslında var:

| Parça | Bugün | Dosya |
|---|---|---|
| Sağlayıcı bağlantıları | Her sağlayıcının adresi, modeli ve anahtarı **ayrı ayrı saklanıyor**, ama yalnız biri `active()` | `main/assistant-store.ts` |
| Mod | Talimat + adımlar + dışarıda bırakılan araçlar + MCP sunucuları | `shared/mode-config.ts`, `shared/modes.ts` |
| Worker'lar | Bir modun adımları sırayla/paralel CLI süreçlerinde (`StepRun`), inceleme kontrolleri (`ReviewRun`), en fazla 6 paralel | `main/step-run.ts`, `main/review-run.ts`, `shared/step-stages.ts` |
| Araç kayıt defteri + izin kapısı | Tek tanım, üç taşıma (API / MCP / Copilot blok), onaylar main süreçte | `main/assistant-tools.ts`, `main/assistant-permissions.ts` |

**Eksikler (orkestrasyon açısından):**

1. **Tek model:** worker'lar `connection.model` ve `program` ile, yani konuşmanın sağlayıcı ve modeliyle çalışıyor. "Bu adım Haiku, şu adım Copilot" denemiyor.
2. **Yalnız CLI:** `askWorker` sadece Claude Code / Copilot CLI'ı çalıştırıyor; API sağlayıcılarında (Anthropic, OpenAI uyumlu) worker yok.
3. **Tek yönlü boru hattı:** adımlar ileri akıyor; tester "olmadı" diyince developer'a geri gönderecek bir yol yok.
4. **Serbest metin teslim:** bir adımın çıktısı düz metin olarak sonrakine ekleniyor (`withEarlierSteps`). Durum (bitti / takıldı / düzeltme lazım), bulgular ve üretilen parçalar yapılandırılmış değil.
5. **Görünürlük:** kullanıcı kimin ne yaptığını, ne kadar token harcadığını, nerede takıldığını tek bakışta göremiyor.

### 1.1 Asistan modları neden efektif olmadı (teşhis)

- **Mod "nasıl konuşayım" sorusuna cevap veriyor, "işi kim yapacak" sorusuna değil.** Kullanıcı soru sormadan önce bir kip seçiyor; bu, iş tanımı değil bir ton/şablon seçimi gibi hissettiriyor.
- **Otomatik mod kelimeye bakıyor** (`mode-detect.ts`); yanlış tahmin model tarafından `use_mode` ile düzeltiliyor, yani her soruda tüm modların araçları bağlama giriyor — token diyeti bozuluyor.
- **Sohbet ile iş karışık.** "Bu cümle ne demek?" ile "PRJ-123 için analiz yaz, incele, geliştirme promptu çıkar" aynı kutudan, aynı akışla gidiyor. İkincisinin hedefi, bitti kriteri, ara ürünleri ve süresi var; sohbet bunları taşıyamıyor.
- **Adım düzenleyici güçlü ama soyut.** Adım listesi + "paralel" işareti, kafada bir iş akışı canlandırmıyor; kim, hangi modelle, neyi teslim ediyor görünmüyor.

### 1.2 Piyasada görülen "master + işçiler" yaklaşımı neden yetmiyor

Örnek bir arayüz: Ayarlar → Orkestrasyon; bir **master motor** seçilir (ör. GitHub Copilot), **işçi motorlar** işaretlenir, her işçiye "Ne için iyi?" notu ve "Dosya değiştirebilir" kutusu; "Orkestrasyonla yeni oturum aç" düğmesi.

| Sorun | Neden | Bu konseptte |
|---|---|---|
| **Motor merkezli, iş merkezli değil** | Kullanıcı "Copilot" ve "Claude" seçiyor; kimin hangi işi yapacağını master serbest metin nota bakıp **tahmin ediyor** | **Rol** seçilir (Developer, Tester…); model rolün bir özelliği. Hangi işi kimin yapacağı akışta belli |
| **Yönlendirme öngörülemez** | "Kod okumada hızlı" gibi bir not, iki çalıştırmada farklı dağıtıma yol açar | Sabit akış ya da akışla sınırlanmış yönetici (hibrit, §3.2) |
| **Önceden karar zorunlu** | Orkestrasyon ayrı bir oturum türü; işe başlamadan "orkestrasyonlu mu" seçmek gerekiyor | Yönetici triyajı: aynı kutuya yazılır, gerekirse plan kartı çıkar (§2) |
| **Döngü ve bitti kriteri yok** | Master "gerekirse yeni tur açar" — ne zaman, kaç kez, neye göre belirsiz | `onResult` geçişleri, `maxLoops`, `doneWhen` |
| **Master'ın bağlamı şişer** | Master, oturum boyunca süren tek bir CLI konuşması; işçi çıktıları birikir | Yönetici yalnız `summary` görür; artifact'lar referansla taşınır |
| **Tek boyutlu izin** | "Dosya değiştirebilir" evet/hayır | Kalem'in izin kapısı + rol bazlı `canWrite` + akış kontrol noktaları |
| **Görünürlük yok** | Kim ne yaptı, kaç token, nerede takıldı görünmüyor | İş panosu + rol bazlı maliyet |
| **Ayar formu, deneyim değil** | Kullanıcı soyut bir form dolduruyor; sonucu çalıştırmadan göremiyor | Hazır takım şablonları + panoda canlı akış |

Kısacası o yaklaşım "birden fazla model bağla" sorusunu çözüyor; asıl ihtiyaç olan "**işi böl, sırayla/döngüyle ilerlet, sonucu doğrula**" kısmını modele bırakıyor.

---

## 2. Yeni Bakış Açısı: "Mod" Değil "Sohbet" + "Görev"

Asistanın iki ayrı kullanım biçimi olsun:

| | **Sohbet** | **Görev** |
|---|---|---|
| Ne için | Soru-cevap, küçük düzeltme, açıklama | Çok adımlı iş: analiz yaz → incele → prompt çıkar → kodla → test et |
| Kim yapar | Tek ajan (bugünkü asistan) | Bir **takım**: roller, her biri kendi modeliyle |
| Nasıl görünür | Mesaj akışı | **İş panosu**: görevler, sahipleri, durumları, çıktılar, maliyet |
| Bitti ne demek | Yanıt geldi | **Bitti kriterleri** sağlandı (tester geçti, inceleme temiz…) |
| Süre | Saniyeler | Dakikalar; arka planda sürebilir, durdurulup devam ettirilebilir |

Bugünkü **modlar kaybolmaz, dönüşür**:

- `ask` → Sohbet.
- `write`, `review`, `prompt`, `code`, `app` → tek rollü **hazır akışlar** (playbook). Bugünkü adımları birebir taşınır; kullanıcının ayarları kaybolmaz.
- Kullanıcının kendi modları → kendi akışları.
- "Otomatik" → **Yönetici triyajı**: soru sohbet mi, görev mi? Görevse hangi akış? Yönetici bir **plan önerir**, kullanıcı onaylar (ya da "bu sefer sohbette kalsın" der).

Böylece kullanıcı "hangi modu seçeyim" diye düşünmez; ya soru sorar, ya da "şunu yapın" der ve takımı izler.

---

## 3. Kavramlar

### 3.1 Rol (Agent Profile)

Bir rol = **kim** + **hangi model** + **neye erişir**.

```ts
interface AgentRole {
	readonly id: string;
	readonly name: string;
	readonly instructions: string;
	readonly binding: ModelBinding;
	readonly fallback?: readonly ModelBinding[];
	readonly tools: readonly string[];
	readonly mcp: readonly string[];
	readonly canWrite: "never" | "propose" | "auto";
	readonly budget?: { readonly maxTokens?: number; readonly maxTurns?: number };
}

type ModelBinding =
	| { readonly kind: "provider"; readonly provider: ProviderId; readonly model: string }
	| { readonly kind: "class"; readonly modelClass: ModelClass };

type ModelClass = "strong" | "fast" | "code" | "local";
```

**Model sınıfı** neden var: akışlar paylaşılabilir (`mode-share.ts` zaten var). Paylaşılan bir akış "Developer = `code` sınıfı" der; her kullanıcı kendi ayarında `code` → *Copilot CLI / gpt-5* ya da *Claude Code / sonnet* eşlemesini yapar. Anahtarı olmayan sağlayıcıya bağlı akış da böylece kırılmaz.

Hazır gelen roller (kopyalanıp uyarlanabilir):

| Rol | Önerilen sınıf | Örnek eşleme | Araçlar | Yazma |
|---|---|---|---|---|
| **Yönetici** | strong | Claude API · Opus | `delegate`, `ask_user`, `board_*`, okuma araçları | never |
| **Analist** | strong | Claude Code · sonnet | belge, şablon, Jira/Confluence okuma | propose |
| **Developer** | code | Copilot CLI · gpt-5 | çalışma alanı, `propose_edit` | propose |
| **Tester** | fast | Claude API · Haiku | okuma, test senaryosu üretme, (ileride) test çalıştırma | never |
| **Reviewer** | fast/strong | Gemini · flash | `analysis-lint`, okuma | never |

### 3.2 Takım ve Akış (Team + Playbook)

Akış = rollerin bir **graf** üzerinde nasıl çalıştığı + bitti kriterleri + bütçe.

```ts
interface Playbook {
	readonly id: string;
	readonly name: string;
	readonly roles: readonly string[];
	readonly flow: readonly FlowNode[];
	readonly doneWhen: readonly string[];
	readonly budget: { readonly maxTokens: number; readonly maxLoops: number };
	readonly checkpoints: readonly ("plan" | "before-write" | "before-external")[];
	readonly strategy: "fixed" | "managed";
}

interface FlowNode {
	readonly id: string;
	readonly role: string;
	readonly task: string;
	readonly after?: readonly string[];
	readonly onResult?: Partial<Record<ResultStatus, string>>;
}

type ResultStatus = "done" | "needs_changes" | "blocked";
```

`onResult` geri dönüşü sağlar: tester `needs_changes` derse iş, bulgularıyla birlikte developer düğümüne geri gider; `maxLoops` sonsuz döngüyü keser.

İki strateji:

- **`fixed` (sabit akış):** graf olduğu gibi çalışır. Öngörülebilir, ucuz, test edilebilir. Bugünkü `StepRun`'ın doğal devamı.
- **`managed` (yönetilen):** Yönetici rolü `delegate(role, task, inputs)` aracıyla işi dağıtır, sonuçların yalnız **özetini** görür, gerekirse yeni görev açar. Esnek ama pahalı ve daha az öngörülebilir.

**Öneri: hibrit.** Akış izin verilen rolleri ve geçişleri tanımlar; yönetici yalnız bu çerçevede karar verir (örn. "developer'a geri gönder" ya da "reviewer'ı atla" diyebilir, akışta olmayan bir role iş veremez).

### 3.3 Yapılandırılmış Teslim (`submit_result`)

Her rol işini serbest metinle değil, tek bir araçla bitirir:

```ts
interface AgentResult {
	readonly status: ResultStatus;
	readonly summary: string;
	readonly artifacts: readonly ArtifactRef[];
	readonly findings?: readonly Finding[];
	readonly question?: string;
}

type ArtifactRef =
	| { readonly kind: "document-section"; readonly heading: string }
	| { readonly kind: "edit"; readonly editId: string }
	| { readonly kind: "text"; readonly id: string; readonly title: string }
	| { readonly kind: "jira"; readonly key: string };
```

- Sonraki rol **tüm transkripti değil**, yalnız `summary` + ihtiyaç duyduğu artifact'ları alır → bağlam izolasyonu, düşük token.
- `findings` bugünkü inceleme bulgularıyla aynı tip (`Finding`) → mevcut inceleme kartı ve belge işaretleri yeniden kullanılır.
- Bir model `submit_result` çağırmadan biterse (Copilot blok yolu, eski CLI), son metni `done` + `summary` olarak sarmalanır; bugünkü davranış bozulmaz.

### 3.4 İş Panosu (Blackboard)

Bir görev çalışırken main süreçte tek bir durum tutulur:

```ts
interface TaskRun {
	readonly id: string;
	readonly playbook: string;
	readonly goal: string;
	readonly nodes: readonly NodeState[];
	readonly artifacts: ReadonlyMap<string, StoredArtifact>;
	readonly usage: Readonly<Record<string, Usage>>;
	readonly status: "planning" | "running" | "waiting-user" | "done" | "failed" | "stopped";
}
```

Pano diske yazılır (`assistant-chats.ts` yanında) → uygulama kapanırsa görev kaldığı yerden sürer; sohbet listesinde "görev" olarak görünür.

### 3.5 Runner Soyutlaması (asıl teknik iş)

Bugün "bir ajana bir iş yaptır" mantığı `assistant-ipc.ts` içinde (`answer`, `askWorker`) sağlayıcıya göre dallanıyor. Orkestrasyon için bu tek bir arayüze çıkarılmalı:

```ts
interface AgentRunner {
	run(job: AgentJob, signal: AbortSignal): Promise<AgentResult>;
}

interface AgentJob {
	readonly role: AgentRole;
	readonly binding: ResolvedBinding;
	readonly system: string;
	readonly task: string;
	readonly inputs: readonly StoredArtifact[];
	readonly tools: readonly ToolDefinition[];
	onEvent(event: ClaudeEvent): void;
}
```

Üç uygulama, hepsi mevcut koddan çıkar:

| Runner | Kaynak | Araç taşıma |
|---|---|---|
| `ApiRunner` | `main/llm.ts` + API araç döngüsü | Sağlayıcının kendi tool-call'u |
| `ClaudeCodeRunner` | `claudeArgs` + `runCli` | Kalem MCP sunucusu |
| `CopilotRunner` | `copilotArgs` + `runCli` + blok yolu | MCP, yoksa ` ```kalem-tool ` blokları |

İzin kapısı **değişmez**: hangi runner olursa olsun araç çağrısı main süreçteki `runTool` → `gate` üzerinden geçer. Onay kartında artık **hangi rolün** istediği de yazar ("Developer (Copilot) şu dosyayı değiştirmek istiyor").

`ResolvedBinding` çözülürken `assistant-store.ts`'den o sağlayıcının bağlantısı ve anahtarı alınır (bugün `active()` yalnız seçili olanı veriyor; `connectionOf(provider)` eklemek yeterli). Bağlanamazsa `fallback` sırası denenir ve panoda "Developer: Copilot bulunamadı → Claude Code'a düştü" yazar.

---

## 4. Örnek: Bir Görev Baştan Sona

> **Kullanıcı:** "PRJ-123 story'si için analizi yaz, incele, sonra geliştir ve test et."

**Takım:** Yönetici = Claude API (Opus) · Analist = Claude Code (sonnet) · Developer = Copilot CLI (gpt-5) · Tester = Claude API (Haiku) · Reviewer = Gemini (flash)

```
Yönetici ─ plan ─► [kullanıcı onayı]
   │
   ├─► Analist     : PRJ-123'ü oku, kurum şablonuyla analiz yaz      → done   (belge §1–§6)
   ├─► Reviewer    : analizi analysis-lint + checklist ile incele      → needs_changes (3 bulgu)
   ├─► Analist     : 3 bulguyu düzelt                                  → done
   ├─► Reviewer    : tekrar incele                                     → done
   ├─► Developer   : §4 kabul kriterlerine göre kodla (propose_edit)   → done   (4 diff kartı)
   ├─► Tester      : kabul kriterlerine karşı diff'leri kontrol et     → needs_changes (1 bulgu: boş liste durumu)
   ├─► Developer   : bulguyu düzelt                                    → done   (1 diff kartı)
   ├─► Tester      : tekrar kontrol                                    → done
   └─► Yönetici    : özet + bitti kriterleri ✔ + maliyet tablosu
```

Panoda görünen maliyet (örnek):

| Rol | Model | Tur | Token (girdi/çıktı) |
|---|---|---|---|
| Yönetici | Opus (API) | 4 | 9k / 2k |
| Analist | sonnet (Claude Code) | 2 | 38k / 7k |
| Reviewer | Gemini flash | 2 | 22k / 1.5k |
| Developer | gpt-5 (Copilot) | 2 | — (abonelik) |
| Tester | Haiku (API) | 2 | 14k / 1k |

Yönetici hiçbir zaman analizin ya da kodun tamamını görmez; yalnız `summary` ve bulgu sayılarını görür. Pahalı model az token, ucuz modeller çok token harcar.

Bu akışın tıklanabilir prototipi: [`06-orkestrasyon-prototip.html`](06-orkestrasyon-prototip.html) — tarayıcıda açıp rollerin modellerini değiştirerek, döngü sınırıyla oynayarak çalıştırılabilir.

---

## 5. Arayüz

1. **Asistan paneli girişinde iki sekme değil, tek kutu:** kullanıcı yazar; yönetici "Bu bir görev gibi duruyor: *Analiz → İnceleme → Geliştirme → Test* akışını önerim. [Başlat] [Planı düzenle] [Sohbet olarak yanıtla]" kartı çıkarır.
2. **İş panosu görünümü:** soldan sağa düğümler (rol rozeti + model rozeti + durum), aktif olan nabız atar; tıklayınca o rolün transkripti açılır. Döngüler "↺ 2. tur" olarak görünür.
3. **Tek ajanı durdur/yönlendir:** bugünkü steering (`assistant-steering.ts`) rol bazına iner: "Developer'a: test dosyalarına dokunma."
4. **Takım ayarları (Ayarlar → Asistan → Takımlar):** roller listesi, her rolde model seçici (bağlı sağlayıcılardan), model sınıfı eşleme tablosu, akış düzenleyici. Akış düzenleyici ilk sürümde **liste + "sonucu şuysa şuraya git"** seçimleriyle yeterli; sürükle-bırak graf sonraya.
5. **Maliyet sayacı:** bugünkü token sayacı rol bazına bölünür; bütçe dolmadan önce uyarı kartı.

---

## 6. Yol Haritası

| Faz | İçerik | Kazanç | Risk |
|---|---|---|---|
| **0 — Runner** | `AgentRunner` arayüzü; `askWorker` ve API yolunu buna taşı; `connectionOf(provider)`. Davranış değişmez. | Sonraki her şeyin temeli; `assistant-ipc.ts` (1751 satır) incelir | Orta: geniş refaktör, e2e kapsamı iyi |
| **1 — Adım başına model** | Mod düzenleyicide her adıma "model: konuşmanınki / şu sağlayıcı·model" seçimi; `StepRun`/`ReviewRun` bunu kullanır; worker'lar API sağlayıcılarda da çalışır | **Hızlı kazanç**: "kontrolleri Haiku yapsın, sonucu Opus toparlasın" bugün mümkün olur | Düşük |
| **2 — Teslim + pano** | `submit_result`, `TaskRun` durumu, pano görünümü, rol bazlı maliyet | Görünürlük, token tasarrufu | Düşük–orta |
| **3 — Roller + akışlar** | `AgentRole`, `Playbook`, `onResult` döngüleri, kontrol noktaları; modlar → hazır akışlar (göç) | Developer↔Tester döngüsü, gerçek iş bölümü | Orta: göç, ayar uyumluluğu |
| **4 — Yönetici** | Triyaj (sohbet mi görev mi), `delegate` ile `managed` strateji, arka planda süren/devam eden görevler | "Modu ben seçmeyeyim" deneyimi | Yüksek: maliyet, öngörülemezlik |
| **5 — Paylaşım** | Model sınıfları, akış paylaşımı (`mode-share`), hazır takım şablonları | Kurum içi standart takımlar | Düşük |

Faz 0+1 tek başına bile değer üretir ve geri alınabilir; Faz 3'ten önce bir değerlendirme noktası koymak mantıklı.

---

## 7. Riskler ve Önlemler

| Risk | Önlem |
|---|---|
| Maliyet patlaması | Görev ve rol bütçesi, `maxLoops`, yöneticiye yalnız özet, ucuz model varsayılanları, bütçe uyarı kartı |
| Sonsuz developer↔tester döngüsü | `maxLoops` (varsayılan 2); aşılırsa `waiting-user` ve "devam / dur / ben düzelteyim" kartı |
| Paralel ajanların aynı dosyayı değiştirmesi | Dosya başına kilit; `propose_edit` aynı dosya için sıraya girer; çakışan diff'ler tek kartta |
| Bağlam kaybı (ajan önceki işi bilmiyor) | Artifact referansları + her rolün okuma araçları; gerekirse "önceki tur bulguları" otomatik eklenir |
| Copilot CLI'ın kısıtları (resim yok, MCP her sürümde yok) | Mevcut otomatik MCP/blok algılama; rol tanımında "resim gerekir" işareti → uygun olmayan bağlamaya uyarı |
| Sağlayıcı yok/anahtar yok | `fallback` zinciri + model sınıfları; görev başlamadan "bu takım için eksik bağlantılar" kontrolü |
| İzin deneyiminin karmaşıklaşması | İzin kapısı tek kalır; kartta rol adı; kontrol noktaları akışta açıkça tanımlı |
| Hata ayıklama zorluğu | Her rolün transkripti panodan açılır; görev günlüğü dışa aktarılabilir |

---

## 8. Değerlendirme İçin Açık Sorular

1. **Sohbet / Görev ayrımı** mantıklı mı, yoksa modlar görünür kalsın ve yalnız arkaplana roller mi eklensin?
2. İlk sürümde **sabit akış** (öngörülebilir) mı, yoksa doğrudan **yönetici** (esnek) mi?
3. Developer rolü kodu **yalnız öneri** (diff kartı) olarak mı bırakmalı, yoksa izinli klasörde **otomatik yazıp** tester'a mı vermeli?
4. Tester ilk etapta yalnız **okuyup kabul kriterine karşı kontrol** mi etsin, yoksa **test komutu çalıştırma** (bugün Kalem'de komut çalıştırma yok — bilinçli karar) açılmalı mı?
5. Görevler **arka planda** sürebilmeli mi (pencere kapalıyken tepsi bildirimiyle)?
6. Hazır takım şablonları hangileri olsun? (örn. *Analiz Takımı*, *Analiz→Kod Takımı*, *İnceleme Kurulu*)

**Önerim:** Faz 0 + Faz 1 ile başlamak (runner soyutlaması + adım başına model). Mevcut modlar ve adım düzenleyicisi üzerinde, kullanıcıya yeni kavram öğretmeden "farklı adımlar farklı modellerle" deneyimini verir; gerçek kullanımda hangi rollerin/akışların tuttuğunu gördükten sonra Görev/Pano/Yönetici katmanına geçilir.
