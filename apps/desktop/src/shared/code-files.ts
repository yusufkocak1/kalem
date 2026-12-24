import { extension } from "./paths.js";

/** The language each kind of file is coloured in, by its extension. */
const LANGUAGES: Readonly<Record<string, string>> = {
	...of("java", "java"),
	...of("javascript", "js mjs cjs"),
	...of("jsx", "jsx"),
	...of("typescript", "ts mts cts"),
	...of("tsx", "tsx"),
	...of("vue", "vue"),
	...of("html", "html htm xhtml jsp jspx svelte"),
	...of("css", "css"),
	...of("scss", "scss"),
	...of("less", "less"),
	...of("json", "json jsonc json5 webmanifest"),
	...of("xml", "xml xsd xsl xslt wsdl svg fxml plist csproj config"),
	...of("yaml", "yaml yml"),
	...of("sql", "sql ddl"),
	...of("python", "py pyw"),
	...of("kotlin", "kt kts"),
	...of("groovy", "groovy gradle"),
	...of("csharp", "cs"),
	...of("c", "c h"),
	...of("cpp", "cc cpp cxx hpp"),
	...of("go", "go"),
	...of("rust", "rs"),
	...of("ruby", "rb"),
	...of("swift", "swift"),
	...of("scala", "scala"),
	...of("shell", "sh bash zsh"),
	...of("powershell", "ps1 psm1"),
	...of("properties", "properties ini env cfg"),
	...of("toml", "toml"),
};

function of(language: string, extensions: string): Record<string, string> {
	return Object.fromEntries(extensions.split(" ").map((each) => [each, language]));
}

/** The language of a code file; `null` for a text that is not code. */
export function codeLanguage(path: string): string | null {
	const ext = extension(path);
	return Object.hasOwn(LANGUAGES, ext) ? (LANGUAGES[ext] as string) : null;
}
