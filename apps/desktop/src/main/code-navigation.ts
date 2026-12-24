/**
 * Follows a name in code to where it is declared, or lists where it is
 * used. Nothing is kept or watched for it: files are looked up when a name
 * is followed, a class by its file's name first, so that most questions
 * read a file or two.
 */
import { basename, dirname, join, normalize } from "node:path";
import type { SymbolQuery, SymbolResult } from "../shared/code-navigation.js";
import type { CodeFamily, Declaration } from "../shared/code-symbols.js";
import {
	codeFamily,
	countArguments,
	declarations,
	inScript,
	javaImports,
	javaParents,
	javaTypeAround,
	javaTypeBefore,
	maskCode,
	nameAt,
	occurrences,
	relatedExtensions,
	scriptModule,
	visibleDeclaration,
} from "../shared/code-symbols.js";
import type { FindMatch } from "../shared/find.js";
import { clipLine } from "../shared/find.js";
import { extension } from "../shared/paths.js";
import { isInside } from "./workspace-files.js";
import type { WorkspaceIndexes } from "./workspace-tools.js";
import { MAX_SEARCH_BYTES, mapLimit, PARALLEL_FILES, wordFiles } from "./workspace-tools.js";

const MAX_USAGES = 500;
const MAX_DEPTH = 8;

export interface ProjectFile {
	readonly path: string;
	/** As it is shown: below its folder, with `/`. */
	readonly relative: string;
}

/** The files a name may lead to. */
export interface CodeProject {
	files(): Promise<readonly ProjectFile[]>;
	read(path: string): Promise<string | null>;
	/** The files with one of the extensions that have `word` in them (or may have). */
	withWord(word: string, extensions: readonly string[]): Promise<readonly ProjectFile[]>;
}

/** The open folders as a project; `null` when `path` is in none of them. */
export function workspaceProject(
	roots: readonly string[],
	indexes: WorkspaceIndexes,
	path: string | null,
): CodeProject | null {
	if (path === null || !isInside(path, roots)) return null;
	const all = (async () => {
		const found = await Promise.all(roots.map((root) => indexes.get(root).catch(() => null)));
		return found.filter((index) => index !== null);
	})();
	const shown = (root: string, file: string): ProjectFile => ({
		path: join(root, file),
		relative: roots.length > 1 ? `${basename(root)}/${file}` : file,
	});
	return {
		files: async () =>
			(await all).flatMap((index) => index.files.map((file) => shown(index.root, file.path))),
		read: (file) => indexes.text(file),
		async withWord(word, extensions) {
			const found: ProjectFile[] = [];
			for (const index of await all) {
				const names = await wordFiles(index, word, extensions);
				for (const file of index.files) {
					if (file.size > MAX_SEARCH_BYTES || !extensions.includes(extension(file.path))) continue;
					if (names === null || names.has(file.path)) found.push(shown(index.root, file.path));
				}
			}
			return found;
		},
	};
}

/** A file being read for a question: its text, and its code without comments and strings. */
interface Source {
	readonly file: ProjectFile;
	readonly text: string;
	readonly code: string;
	readonly family: CodeFamily;
}

interface Place {
	readonly source: Source;
	readonly offset: number;
	readonly length: number;
}

const key = (path: string): string => normalize(path).replace(/\\/g, "/");

class Navigator {
	readonly #project: CodeProject | null;
	readonly #stopped: () => boolean;
	readonly #sources = new Map<string, Promise<Source | null>>();
	#files: Promise<Map<string, ProjectFile>> | null = null;
	#names: Promise<Map<string, ProjectFile[]>> | null = null;

	constructor(project: CodeProject | null, stopped: () => boolean) {
		this.#project = project;
		this.#stopped = stopped;
	}

	/** The file asked from, with its unsaved text. */
	own(file: ProjectFile, text: string, family: CodeFamily): Source {
		const source = { file, text, code: maskCode(text, family), family };
		this.#sources.set(key(file.path), Promise.resolve(source));
		return source;
	}

	#paths(): Promise<Map<string, ProjectFile>> {
		this.#files ??= (async () =>
			new Map((await (this.#project?.files() ?? [])).map((file) => [key(file.path), file])))();
		return this.#files;
	}

	#named(name: string): Promise<readonly ProjectFile[]> {
		this.#names ??= (async () => {
			const names = new Map<string, ProjectFile[]>();
			for (const file of (await this.#paths()).values()) {
				const own = basename(file.path);
				const same = names.get(own);
				if (same === undefined) names.set(own, [file]);
				else same.push(file);
			}
			return names;
		})();
		return this.#names.then((names) => names.get(name) ?? []);
	}

	#source(file: ProjectFile): Promise<Source | null> {
		const kept = this.#sources.get(key(file.path));
		if (kept !== undefined) return kept;
		const read = (async () => {
			const family = codeFamily(file.path);
			const text = family === null ? null : ((await this.#project?.read(file.path)) ?? null);
			return text === null || family === null
				? null
				: { file, text, code: maskCode(text, family), family };
		})();
		this.#sources.set(key(file.path), read);
		return read;
	}

	/** Read a batch at a time: whoever has enough stops, and the rest is never read. */
	async *#each(files: readonly ProjectFile[]): AsyncGenerator<Source> {
		for (let start = 0; start < files.length; start += PARALLEL_FILES) {
			if (this.#stopped()) return;
			const batch = files.slice(start, start + PARALLEL_FILES);
			for (const source of await mapLimit(batch, PARALLEL_FILES, (file) => this.#source(file))) {
				if (source !== null) yield source;
			}
		}
	}

	/** The files with the word, those closest to `near` first. */
	async *#withWord(word: string, near: Source): AsyncGenerator<Source> {
		// The file as it is in the editor may have the name when the saved one does not.
		yield near;
		if (this.#project === null) return;
		const files = await this.#project.withWord(word, relatedExtensions(near.file.path));
		const own = key(near.file.path);
		const distance = (path: string): number => {
			let same = 0;
			while (same < own.length && own[same] === path[same]) same++;
			return -same;
		};
		yield* this.#each(
			files
				.map((file) => ({ file, path: key(file.path) }))
				.filter(({ path }) => path !== own)
				.map(({ file, path }) => ({ file, far: distance(path) }))
				.sort((a, b) => a.far - b.far)
				.map(({ file }) => file),
		);
	}

	/** Every declaration of the name in the project, leaving out what is local to a function. */
	async #everywhere(name: string, near: Source, calls: boolean): Promise<Place[]> {
		const places: Place[] = [];
		for await (const source of this.#withWord(name, near)) {
			if (places.length > MAX_USAGES) break;
			if (!source.code.includes(name)) continue;
			for (const each of declarations(source.code, name, source.family)) {
				if (each.scope !== null || each.kind === "property") continue;
				if (calls && source.family === "java" && !isCall(source.code, each.offset + name.length)) {
					continue;
				}
				places.push({ source, offset: each.offset, length: name.length });
			}
		}
		return places;
	}

	// --- Java ---

	async #javaType(name: string, from: Source): Promise<Place[]> {
		const inFile = (source: Source): Place[] =>
			declarations(source.code, name, "java")
				.filter((each) => each.kind === "type")
				.map((each) => ({ source, offset: each.offset, length: name.length }));
		const own = inFile(from);
		if (own.length > 0) return own;
		const paths = await this.#paths();
		const fileOf = async (full: string): Promise<Place[]> => {
			const parts = full.split(".");
			// `a.b.Outer.Inner` is in Outer.java.
			for (let end = parts.length; end > 0; end--) {
				const tail = `/${parts.slice(0, end).join("/")}.java`;
				for (const file of await this.#named(`${parts[end - 1]}.java`)) {
					if (!key(file.path).endsWith(tail)) continue;
					const source = await this.#source(file);
					if (source !== null) return inFile(source);
				}
			}
			return [];
		};
		const imports = javaImports(from.code);
		const imported = imports.names.get(name);
		// Imported from a library: another class of the same name is not it.
		if (imported !== undefined) return fileOf(imported);
		const sibling = paths.get(key(join(dirname(from.file.path), `${name}.java`)));
		if (sibling !== undefined) {
			const source = await this.#source(sibling);
			if (source !== null) return inFile(source);
		}
		for (const wild of imports.wild) {
			const found = await fileOf(`${wild}.${name}`);
			if (found.length > 0) return found;
		}
		const named: Place[] = [];
		for await (const source of this.#each(await this.#named(`${name}.java`))) {
			named.push(...inFile(source));
		}
		if (named.length > 0) return named;
		for await (const source of this.#withWord(name, from)) named.push(...inFile(source));
		return named;
	}

	/** A member of a type, or of the types it takes after. */
	async #javaMember(
		type: Place,
		name: string,
		call: boolean,
		seen: Set<string> = new Set(),
	): Promise<Place[]> {
		const { source } = type;
		const typeName = source.code.slice(type.offset, type.offset + type.length);
		const id = `${key(source.file.path)}#${typeName}`;
		if (seen.has(id) || seen.size > 12) return [];
		seen.add(id);
		const members = declarations(source.code, name, "java").filter(
			(each) => each.kind === "member" && isCall(source.code, each.offset + name.length) === call,
		);
		const own = members.filter(
			(each) => (javaTypeAround(source.code, each.offset) ?? typeName) === typeName,
		);
		if (own.length > 0) {
			return own.map((each) => ({ source, offset: each.offset, length: name.length }));
		}
		if (call) {
			// Written by Lombok, or a record's own: the field is what there is to see.
			const field = /^(?:get|set|is)([A-Z].*)$/.exec(name)?.[1];
			const names = [name, ...(field === undefined ? [] : [lowerFirst(field)])];
			const generated = /@(?:Data|Getter|Setter|Value|Builder)\b|\brecord\s/.test(source.code);
			for (const each of generated ? names : []) {
				const found = await this.#javaMember(type, each, false, new Set());
				if (found.length > 0) return found;
			}
		}
		for (const parent of javaParents(source.code, typeName)) {
			for (const place of await this.#javaType(parent, source)) {
				const found = await this.#javaMember(place, name, call, seen);
				if (found.length > 0) return found;
			}
		}
		return [];
	}

	/**
	 * The type of what ends at `end` (before a `.`): `null` when it cannot
	 * be told, an empty list when it is not in the project.
	 */
	async #javaTypeOf(source: Source, end: number, depth: number): Promise<Place[] | null> {
		if (depth > MAX_DEPTH) return null;
		const { code } = source;
		let at = end;
		while (at > 0 && /\s/.test(code[at - 1] as string)) at--;
		let call = false;
		if (code[at - 1] === ")") {
			let open = at - 1;
			for (let level = 0; open >= 0; open--) {
				if (code[open] === ")") level++;
				else if (code[open] === "(" && --level === 0) break;
			}
			call = true;
			at = open;
			while (at > 0 && /\s/.test(code[at - 1] as string)) at--;
			const made = /\bnew\s+([\p{L}\p{N}_$.]+?)(?:\s*<[^()]*>)?$/u.exec(
				code.slice(Math.max(0, at - 200), at),
			);
			if (made !== null) return this.#javaType((made[1] as string).split(".").pop() ?? "", source);
		}
		const word = nameAt(code, at, "java");
		if (word === null || word.end !== at) return null;
		const { name, start } = word;
		if (name === "this" || name === "super") {
			const around = javaTypeAround(code, start);
			if (around === null) return null;
			if (name === "this") return this.#javaType(around, source);
			const parents = javaParents(code, around);
			return (await Promise.all(parents.map((each) => this.#javaType(each, source)))).flat();
		}
		const places = await this.#javaDefinition(source, name, start, call, depth + 1);
		const place = places[0];
		if (place === undefined) return /^\p{Lu}/u.test(name) && !call ? [] : null;
		const declared = declarations(place.source.code, name, "java").find(
			(each) => each.offset === place.offset,
		);
		if (declared?.kind === "type") return [place];
		const type = javaTypeBefore(place.source.code, place.offset);
		if (type === null || type === "void") return null;
		if (type !== "var") return this.#javaType(type, place.source);
		const value = /^\s*=\s*new\s+([\p{L}\p{N}_$]+)/u.exec(
			place.source.code.slice(place.offset + place.length, place.offset + place.length + 200),
		);
		return value === null ? null : this.#javaType(value[1] as string, place.source);
	}

	async #javaDefinition(
		source: Source,
		name: string,
		start: number,
		call: boolean,
		depth = 0,
	): Promise<Place[]> {
		const { code } = source;
		const place = (each: Declaration): Place => ({
			source,
			offset: each.offset,
			length: name.length,
		});
		const line = code.slice(code.lastIndexOf("\n", start - 1) + 1, start);
		const importing = /^\s*import\s+(static\s+)?([\p{L}\p{N}_$.]*)$/u.exec(line);
		const receiver = /(?:\.|::)\s*$/.exec(code.slice(Math.max(0, start - 40), start));
		const reference = receiver?.[0].startsWith("::") === true;
		const calls = call || reference;
		if (importing !== null) {
			if (/^\p{Lu}/u.test(name)) {
				const types = await this.#javaType(name, source);
				if (types.length > 0) return types;
			}
			if (importing[1] === undefined) return [];
		}
		if (receiver !== null) {
			const types = await this.#javaTypeOf(source, start - receiver[0].length, depth);
			// A library's: what the project has under the same name is something else.
			if (types !== null && types.length === 0) return [];
			for (const type of types ?? []) {
				const found = [
					...(await this.#javaMember(type, name, calls)),
					...(importing !== null && !calls ? await this.#javaMember(type, name, true) : []),
				];
				if (found.length > 0) return this.#fitting(found, code, start + name.length, call);
				const inner = declarations(type.source.code, name, "java").filter(
					(each) => each.kind === "type",
				);
				if (inner.length > 0) {
					return inner.map((each) => ({
						source: type.source,
						offset: each.offset,
						length: name.length,
					}));
				}
			}
			return this.#everywhere(name, source, calls);
		}
		const made = /\bnew\s+$/.test(code.slice(Math.max(0, start - 20), start));
		if (!call) {
			const local = visibleDeclaration(declarations(code, name, "java"), start);
			if (local !== null) return [place(local)];
		}
		if (!made) {
			const around = javaTypeAround(code, start);
			const types = around === null ? [] : await this.#javaType(around, source);
			for (const type of types) {
				const found = await this.#javaMember(type, name, call);
				if (found.length > 0) return this.#fitting(found, code, start + name.length, call);
			}
			// An inner class sees what the class around it has.
			const outer = declarations(code, name, "java").filter(
				(each) => each.kind === "member" && isCall(code, each.offset + name.length) === call,
			);
			if (outer.length > 0) return this.#fitting(outer.map(place), code, start + name.length, call);
		}
		if (/^\p{Lu}/u.test(name)) {
			const types = await this.#javaType(name, source);
			if (types.length > 0) return types;
		}
		if (made) return [];
		const { members, wildMembers } = javaImports(code);
		const from = members.get(name);
		for (const owner of from === undefined ? wildMembers : [from]) {
			for (const type of await this.#javaType(owner.split(".").pop() ?? "", source)) {
				const found = await this.#javaMember(type, name, call);
				if (found.length > 0) return this.#fitting(found, code, start + name.length, call);
			}
		}
		return call && from === undefined ? this.#everywhere(name, source, true) : [];
	}

	/** Of overloads, those that take as many values as the call gives. */
	#fitting(places: readonly Place[], code: string, end: number, call: boolean): Place[] {
		if (!call || places.length < 2) return [...places];
		const count = countArguments(code, code.indexOf("(", end));
		const same = places.filter(({ source, offset, length }) => {
			const open = source.code.indexOf("(", offset + length);
			return open !== -1 && countArguments(source.code, open) === count;
		});
		return same.length > 0 ? same : [...places];
	}

	// --- JavaScript, TypeScript, Vue and HTML ---

	async #module(from: Source, address: string): Promise<ProjectFile | null> {
		const paths = await this.#paths();
		const bases: string[] = [];
		if (address.startsWith(".")) bases.push(join(dirname(from.file.path), address));
		else if (/^[@~]\//.test(address)) {
			// `@/` is the nearest `src` above, or a folder that has the file.
			const rest = address.slice(2);
			for (let folder = dirname(from.file.path); ; folder = dirname(folder)) {
				if (basename(folder) === "src") bases.push(join(folder, rest));
				bases.push(join(folder, "src", rest), join(folder, rest));
				if (dirname(folder) === folder) break;
			}
		}
		for (const base of bases) {
			const plain = key(base);
			const bare = plain.replace(/\.(?:js|jsx|mjs|cjs)$/, "");
			for (const start of new Set([plain, bare])) {
				for (const end of MODULE_ENDS) {
					const file = paths.get(start + end);
					if (file !== undefined) return file;
				}
			}
		}
		return null;
	}

	async #exported(file: ProjectFile, name: string, depth = 0): Promise<Place[]> {
		const source = await this.#source(file);
		if (source === null) return [{ source: emptySource(file), offset: 0, length: 0 }];
		if (depth > MAX_DEPTH) return [];
		const top = (local: string): Place[] =>
			declarations(source.code, local, source.family)
				.filter((each) => each.scope === null && each.kind !== "property" && each.kind !== "member")
				.map((each) => ({ source, offset: each.offset, length: local.length }));
		if (name === "*") return [{ source, offset: 0, length: 0 }];
		const { exports, all } = scriptModule(source.text);
		if (name === "default") {
			const written =
				/\bexport\s+default\s+(?:async\s+)?(?:(?:function\s*\*?|class)\s*)?([\p{L}\p{N}_$]*)/u.exec(
					source.code,
				);
			const local = written?.[1] ?? "";
			const found = local === "" ? [] : top(local);
			if (found.length > 0) return found;
			if (source.family === "markup") return [{ source, offset: 0, length: 0 }];
			if (written !== null) return [{ source, offset: written.index, length: 0 }];
		} else {
			const found = top(name);
			if (found.length > 0) return found;
		}
		for (const each of exports.filter((entry) => entry.name === name)) {
			if (each.module === null) {
				const found = top(each.local);
				if (found.length > 0) return found;
				const { imports } = scriptModule(source.text);
				const passed = imports.find((entry) => entry.local === each.local);
				const next = passed === undefined ? null : await this.#module(source, passed.module);
				if (next !== null && passed !== undefined)
					return this.#exported(next, passed.name, depth + 1);
				continue;
			}
			const next = await this.#module(source, each.module);
			if (next !== null) return this.#exported(next, each.local, depth + 1);
		}
		for (const module of all) {
			const next = await this.#module(source, module);
			if (next === null) continue;
			const found = await this.#exported(next, name, depth + 1);
			if (found.length > 0) return found;
		}
		return [];
	}

	async #scriptDefinition(source: Source, word: string, start: number): Promise<Place[]> {
		const { code, text } = source;
		const module = scriptModule(text);
		const tag =
			source.family === "markup" && /<\/?$/.test(text.slice(Math.max(0, start - 2), start));
		const name = tag && word.includes("-") ? pascal(word) : word;

		// A module's address opens the module.
		const statement = module.statements.find((each) => start >= each.start && start < each.end);
		if (statement !== undefined && start >= statement.end - quotedLength(text, statement.end)) {
			const file = await this.#module(source, statement.module);
			return file === null ? [] : this.#exported(file, "*");
		}

		const found = declarations(code, name, source.family);
		const here = (list: readonly Declaration[]): Place[] =>
			list.map((each) => ({ source, offset: each.offset, length: name.length }));
		const before = code.slice(Math.max(0, start - 80), start);
		const receiver = /([\p{L}\p{N}_$]+|[)\]])\s*[?!]?\.\s*$/u.exec(before);
		if (receiver !== null) {
			const members = found.filter((each) => each.kind === "member");
			if (receiver[1] === "this") {
				if (members.length > 0) return here(members);
				const properties = found.filter((each) => each.kind === "property");
				if (properties.length > 0) return here(properties);
			}
			const from = module.imports.find((each) => each.local === receiver[1]);
			if (from !== undefined) {
				const file = await this.#module(source, from.module);
				if (file !== null) {
					if (from.name === "*") return this.#exported(file, name);
					const target = await this.#source(file);
					const own =
						target === null
							? []
							: declarations(target.code, name, target.family).filter(
									(each) => each.scope === null,
								);
					if (target !== null && own.length > 0) {
						return own.map((each) => ({
							source: target,
							offset: each.offset,
							length: name.length,
						}));
					}
				} else if (!/^[.@~]/.test(from.module)) return [];
			}
			return this.#everywhere(name, source, false);
		}

		const inCode = source.family !== "markup" || inScript(code, start);
		if (inCode) {
			const local = visibleDeclaration(found, start);
			if (local !== null) return here([local]);
		}
		const top = found.filter(
			(each) => each.scope === null && each.kind !== "property" && each.kind !== "member",
		);
		if (top.length > 0) return here(top.slice(0, 1));
		const imported = module.imports.find((each) => each.local === name);
		if (imported !== undefined) {
			const file = await this.#module(source, imported.module);
			if (file !== null) return this.#exported(file, imported.name);
			if (/^[.@~]\/?/.test(imported.module) === false) {
				// A package: of this repository when something here exports the name.
				return (await this.#everywhere(name, source, false)).filter(({ source: each, offset }) =>
					/\bexport\s[^\n;]*$/.test(each.code.slice(Math.max(0, offset - 80), offset)),
				);
			}
			return [];
		}
		if (!inCode) {
			// A template's names come from its script's data, props and methods.
			const own = found.filter((each) => each.scope === null);
			if (own.length > 0) return here(own);
		}
		if (tag) {
			const files: Place[] = [];
			for await (const each of this.#each(await this.#named(`${name}.vue`))) {
				files.push({ source: each, offset: 0, length: 0 });
			}
			return files;
		}
		return (await this.#everywhere(name, source, false)).filter(({ source: each, offset }) =>
			declarations(each.code, name, each.family).some(
				(one) => one.offset === offset && one.kind !== "member",
			),
		);
	}

	// --- Both ways ---

	definition(source: Source, name: string, start: number): Promise<Place[]> {
		if (source.family === "java") {
			return this.#javaDefinition(source, name, start, isCall(source.code, start + name.length));
		}
		if (source.family === "other") return this.#everywhere(name, source, false);
		return this.#scriptDefinition(source, name, start);
	}

	async usages(
		source: Source,
		name: string,
		declaration: Declaration,
	): Promise<{ places: Place[]; truncated: boolean }> {
		const { scope } = declaration;
		if (scope !== null) {
			const places = occurrences(source.code, name)
				.filter((at) => at > scope.open && at < scope.close && at !== declaration.offset)
				.filter((at) => !/[^.]\.\s*$/.test(source.code.slice(Math.max(0, at - 20), at)))
				.map((offset) => ({ source, offset, length: name.length }));
			return { places, truncated: false };
		}
		const owner =
			source.family === "java" && declaration.kind === "member"
				? javaTypeAround(source.code, declaration.offset)
				: null;
		const calls = isCall(source.code, declaration.offset + name.length);
		const sure: Place[] = [];
		const others: Place[] = [];
		let truncated = false;
		for await (const each of this.#withWord(name, source)) {
			if (sure.length + others.length >= MAX_USAGES || this.#stopped()) {
				truncated = true;
				break;
			}
			const declared = new Set(
				declarations(each.code, name, each.family)
					.filter((one) => one.kind !== "property")
					.map((one) => one.offset),
			);
			const related = each === source || owner === null || occurrences(each.code, owner).length > 0;
			for (const at of occurrences(each.code, name)) {
				if (declared.has(at) || isImported(each, at)) continue;
				if (owner !== null && isCall(each.code, at + name.length) !== calls) {
					if (!/::\s*$/.test(each.code.slice(Math.max(0, at - 10), at))) continue;
				}
				(related ? sure : others).push({ source: each, offset: at, length: name.length });
			}
		}
		const places = [...sure, ...others];
		return {
			places: places.slice(0, MAX_USAGES),
			truncated: truncated || places.length > MAX_USAGES,
		};
	}
}

const MODULE_ENDS = [
	"",
	...[".ts", ".tsx", ".d.ts", ".js", ".jsx", ".mjs", ".cjs", ".vue"],
	...["/index.ts", "/index.tsx", "/index.js", "/index.jsx", "/index.vue"],
];

const lowerFirst = (text: string): string =>
	(text[0] ?? "").toLocaleLowerCase("en") + text.slice(1);

const pascal = (tag: string): string =>
	tag
		.split("-")
		.map((part) => (part[0] ?? "").toLocaleUpperCase("en") + part.slice(1))
		.join("");

const isCall = (code: string, end: number): boolean => /^\s*\(/.test(code.slice(end, end + 40));

const emptySource = (file: ProjectFile): Source => ({ file, text: "", code: "", family: "other" });

/** How far the quoted address at a statement's end reaches back. */
function quotedLength(text: string, end: number): number {
	const quote = text[end - 1] as string;
	return end - text.lastIndexOf(quote, end - 2);
}

/** Whether the name is only being imported: not a use of it. */
function isImported({ code, text, family }: Source, at: number): boolean {
	const line = code.slice(code.lastIndexOf("\n", at - 1) + 1, at);
	if (family === "java") return /^\s*(?:import|package)\b/.test(line);
	if (family === "other") return /^\s*(?:import|from|using|use)\b/.test(line);
	return scriptModule(text).statements.some((each) => at >= each.start && at < each.end);
}

function toMatch({ source, offset, length }: Place): FindMatch {
	const { text, file } = source;
	const start =
		Math.max(text.lastIndexOf("\n", offset - 1), text.lastIndexOf("\r", offset - 1)) + 1;
	const rest = /[\r\n]/.exec(text.slice(offset));
	const line = text.slice(start, rest === null ? text.length : offset + rest.index);
	const column = offset - start;
	return {
		path: file.path,
		relative: file.relative,
		line: (text.slice(0, start).match(/\r\n|\r|\n/g) ?? []).length + 1,
		column,
		length,
		...clipLine(line, column),
	};
}

/** Where the name at the place asked from is declared; at its declaration, where it is used. */
export async function followSymbol(
	query: SymbolQuery,
	project: CodeProject | null,
	stopped: () => boolean = () => false,
): Promise<SymbolResult | null> {
	const path = query.path ?? "";
	const family = codeFamily(path);
	if (family === null) return null;
	const word = nameAt(query.text, query.offset, family);
	if (word === null) return null;
	const known = (await project?.files())?.find((file) => key(file.path) === key(path));
	const navigator = new Navigator(project, stopped);
	const source = navigator.own(
		{ path, relative: known?.relative ?? basename(path) },
		query.text,
		family,
	);
	const { name, start } = word;
	const searched = project !== null;
	const declaration = declarations(source.code, name, family).find((each) => each.offset === start);
	const imported = declaration !== undefined && isImported(source, start);
	if (declaration !== undefined && !imported) {
		const { places, truncated } = await navigator.usages(source, name, declaration);
		return { name, kind: "usages", matches: places.map(toMatch), truncated, searched };
	}
	const seen = new Set<string>();
	const matches = (await navigator.definition(source, name, start)).map(toMatch).filter((each) => {
		const id = `${key(each.path)}:${each.line}:${each.column}`;
		return !seen.has(id) && seen.add(id);
	});
	return {
		name,
		kind: "definition",
		matches: matches.slice(0, MAX_USAGES),
		truncated: matches.length > MAX_USAGES,
		searched,
	};
}
