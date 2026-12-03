#!/usr/bin/env node
/**
 * apps/demo için sıfır bağımlılıklı statik sunucu.
 *
 * Neden `python -m http.server` değil: o sunucu Content-Type başlığına
 * charset eklemiyor, tarayıcı Windows-1252'ye düşüyor ve Türkçe karakterler
 * bozuluyor ("Editör" → "EditÃ¶r"). Aynı tuzağa iki kez düşmemek için
 * charset burada açıkça yazılıyor.
 *
 * Kullanım: node scripts/serve-demo.mjs [port] [--derleme-yok]
 */
import { spawnSync } from "node:child_process";
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const PORT = Number(process.argv[2] ?? process.env.PORT ?? 5173);
const KOK = fileURLToPath(new URL("../apps/demo/", import.meta.url));
const KOK_DIZIN = fileURLToPath(new URL("../", import.meta.url));

/**
 * Açılışta paketleri derler.
 *
 * Paketler `dist/`ten, temalar kaynaktan servis ediliyor (aşağıya bakın).
 * Bu asimetri bir kez pahalıya patladı: CSS değişikliği anında görünüyor,
 * TypeScript değişikliği görünmüyor ve Playwright sessizce **eski** JS'i
 * test ediyor — testler geçiyor ama ölçtükleri şey yazılan kod değil.
 *
 * Derlemeyi buraya koymanın sebebi kapsam: hem `pnpm demo` hem de
 * Playwright'ın `webServer` komutu buradan geçiyor, yani tek yerde
 * durdurulamaz hâle geliyor.
 */
function derle() {
	if (process.argv.includes("--derleme-yok")) return;
	const sonuc = spawnSync("pnpm", ["build"], {
		cwd: KOK_DIZIN,
		stdio: "inherit",
		shell: process.platform === "win32",
	});
	if (sonuc.status !== 0) {
		console.error("Derleme başarısız; sunucu başlatılmadı.");
		process.exit(sonuc.status ?? 1);
	}
}

derle();

/**
 * Paket çıktılarını da servis eder.
 *
 * Demo sayfası `@kalem-editor/core`'u **gerçek derlenmiş bundle'dan** yükler —
 * kaynak kodu tekrar etmek yerine. Böylece sayfada görülen davranış, npm'e
 * gidecek olanla birebir aynı.
 */
const PAKETLER = [
	{
		onEk: "/@kalem-editor/core/",
		kok: fileURLToPath(new URL("../packages/core/dist/", import.meta.url)),
	},
	{
		onEk: "/@kalem-editor/viewer/",
		kok: fileURLToPath(new URL("../packages/viewer/dist/", import.meta.url)),
	},
	{
		onEk: "/@kalem-editor/editor/",
		kok: fileURLToPath(new URL("../packages/editor/dist/", import.meta.url)),
	},
	{
		onEk: "/@kalem-editor/ui/",
		kok: fileURLToPath(new URL("../packages/ui/dist/", import.meta.url)),
	},
	{
		onEk: "/@kalem-editor/plugin-image-upload/",
		kok: fileURLToPath(new URL("../packages/plugin-image-upload/dist/", import.meta.url)),
	},
	// Dil paketleri `dist/langs/` altında; önek eşlemesi alt klasörü de
	// taşıyor, yani tarayıcının `import()` çağrısı doğrudan çalışıyor.
	{
		onEk: "/@kalem-editor/plugin-code-highlight/",
		kok: fileURLToPath(new URL("../packages/plugin-code-highlight/dist/", import.meta.url)),
	},
	{
		onEk: "/@kalem-editor/plugin-find-replace/",
		kok: fileURLToPath(new URL("../packages/plugin-find-replace/dist/", import.meta.url)),
	},
	{
		onEk: "/@kalem-editor/plugin-outline/",
		kok: fileURLToPath(new URL("../packages/plugin-outline/dist/", import.meta.url)),
	},
	{
		onEk: "/@kalem-editor/plugin-word-count/",
		kok: fileURLToPath(new URL("../packages/plugin-word-count/dist/", import.meta.url)),
	},
	{
		onEk: "/@kalem-editor/plugin-source-mode/",
		kok: fileURLToPath(new URL("../packages/plugin-source-mode/dist/", import.meta.url)),
	},
	{
		onEk: "/@kalem-editor/plugin-autosave/",
		kok: fileURLToPath(new URL("../packages/plugin-autosave/dist/", import.meta.url)),
	},
	{
		onEk: "/@kalem-editor/wc/",
		kok: fileURLToPath(new URL("../packages/wc/dist/", import.meta.url)),
	},
	// Temalar saf CSS; derleme adımı yok, kaynak doğrudan servis ediliyor.
	{
		onEk: "/@kalem-editor/themes/",
		kok: fileURLToPath(new URL("../packages/themes/css/", import.meta.url)),
	},
];

const TIPLER = {
	".html": "text/html; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".mjs": "text/javascript; charset=utf-8",
	".json": "application/json; charset=utf-8",
	".md": "text/markdown; charset=utf-8",
	".svg": "image/svg+xml; charset=utf-8",
	".png": "image/png",
	".webp": "image/webp",
	".woff2": "font/woff2",
};

createServer((istek, yanit) => {
	const yol = decodeURIComponent((istek.url ?? "/").split("?")[0]);

	// Paket çıktıları ayrı kökten servis edilir.
	const paket = PAKETLER.find((p) => yol.startsWith(p.onEk));
	if (paket !== undefined) {
		const hedef = normalize(join(paket.kok, yol.slice(paket.onEk.length)));
		if (hedef.startsWith(paket.kok) && existsSync(hedef)) {
			yanit.writeHead(200, {
				"Content-Type": TIPLER[extname(hedef)] ?? "application/octet-stream",
				"Cache-Control": "no-store",
			});
			createReadStream(hedef).pipe(yanit);
			return;
		}
		yanit.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
		yanit.end("Paket dosyası bulunamadı — önce `pnpm build` çalıştır");
		return;
	}

	if (yol === "/") {
		yanit.writeHead(302, { Location: "/editor.html" });
		yanit.end();
		return;
	}

	// `..` sızıntısı normalize + KOK önek kontrolü ile kesiliyor (aşağıda).
	let dosya = normalize(join(KOK, yol));
	if (existsSync(dosya) && statSync(dosya).isDirectory()) dosya = join(dosya, "index.html");
	if (!dosya.startsWith(KOK) || !existsSync(dosya)) {
		yanit.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
		yanit.end("Bulunamadı");
		return;
	}
	yanit.writeHead(200, {
		"Content-Type": TIPLER[extname(dosya)] ?? "application/octet-stream",
		"Cache-Control": "no-store",
	});
	createReadStream(dosya).pipe(yanit);
}).listen(PORT, () => {
	console.log(`Kalem demo → http://localhost:${PORT}/editor.html`);
});
