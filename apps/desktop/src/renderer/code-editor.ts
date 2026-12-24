/**
 * The code editor: CodeMirror, which draws and colours only the lines on
 * screen. It is loaded with the first code file that is opened, and each
 * language with the first file in it; until then none of it is in memory.
 */
import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import {
	defaultKeymap,
	history,
	historyKeymap,
	indentLess,
	indentMore,
	redo,
	undo,
} from "@codemirror/commands";
import type { StreamParser } from "@codemirror/language";
import {
	bracketMatching,
	codeFolding,
	foldGutter,
	foldKeymap,
	indentOnInput,
	indentUnit,
	LanguageSupport,
	StreamLanguage,
	syntaxHighlighting,
	syntaxTree,
} from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { Compartment, EditorState, Prec, StateEffect, StateField } from "@codemirror/state";
import type { DecorationSet } from "@codemirror/view";
import {
	Decoration,
	drawSelection,
	EditorView,
	highlightActiveLine,
	highlightActiveLineGutter,
	highlightSpecialChars,
	keymap,
	lineNumbers,
} from "@codemirror/view";
import { styleTags, tagHighlighter, tags } from "@lezer/highlight";
import { codeFamily, nameAt } from "../shared/code-symbols.js";
import type { Strings } from "../shared/i18n.js";
import type { TextSurface } from "./text-surface.js";

export interface CodeEditorOptions {
	readonly t: Strings;
	readonly text: string;
	readonly path: string;
	/** As `codeLanguage` names it. */
	readonly language: string;
	readonly mac: boolean;
	readonly lineNumbers: boolean;
	readonly wrap: boolean;
	readonly readOnly: boolean;
	onChange(): void;
	onCaret(): void;
	onFormat(): void;
	/** A name was clicked with Ctrl (Cmd), or F12 pressed on it. */
	onFollow(offset: number): void;
	/** Back to where a name was followed from, or forward again. */
	onTravel(direction: "back" | "forward"): void;
}

/** Kalem's own colours for code, those of a document's code blocks. */
const highlighter = tagHighlighter([
	{ tag: [tags.comment, tags.docComment], class: "kalem-tok-comment" },
	{ tag: [tags.string, tags.regexp, tags.escape], class: "kalem-tok-string" },
	{ tag: tags.number, class: "kalem-tok-number" },
	{ tag: [tags.keyword, tags.self], class: "kalem-tok-keyword" },
	{ tag: [tags.bool, tags.null, tags.atom], class: "kalem-tok-boolean" },
	{ tag: [tags.typeName, tags.className, tags.namespace], class: "kalem-tok-type" },
	{ tag: tags.propertyName, class: "kalem-tok-property" },
	{
		tag: [
			tags.function(tags.variableName),
			tags.function(tags.propertyName),
			tags.function(tags.definition(tags.variableName)),
			tags.function(tags.definition(tags.propertyName)),
		],
		class: "kalem-tok-function",
	},
	{ tag: [tags.tagName, tags.angleBracket], class: "kalem-tok-tag" },
	{ tag: [tags.attributeName, tags.meta, tags.annotation], class: "kalem-tok-attr" },
	{ tag: tags.attributeValue, class: "kalem-tok-string" },
	{ tag: tags.operator, class: "kalem-tok-operator" },
	{ tag: tags.punctuation, class: "kalem-tok-punctuation" },
]);

/** Java's own colouring leaves the names being declared plain. */
async function javaWithDeclarations(): Promise<LanguageSupport> {
	const { javaLanguage } = await import("@codemirror/lang-java");
	const declared = styleTags({
		"MethodDeclaration/Definition": tags.function(tags.definition(tags.variableName)),
		"ClassDeclaration/Definition InterfaceDeclaration/Definition EnumDeclaration/Definition RecordDeclaration/Definition ConstructorDeclaration/Definition":
			tags.definition(tags.className),
		"FieldDeclaration/VariableDeclarator/Definition FieldAccess/Identifier EnumConstant/Definition":
			tags.propertyName,
	});
	return new LanguageSupport(javaLanguage.configure({ props: [declared] }));
}

type Loader = () => Promise<LanguageSupport | StreamParser<unknown>>;

const clike =
	(name: "kotlin" | "csharp" | "c" | "cpp" | "scala"): Loader =>
	async () =>
		(await import("@codemirror/legacy-modes/mode/clike"))[name] as StreamParser<unknown>;

const LOADERS: Readonly<Record<string, Loader>> = {
	java: javaWithDeclarations,
	javascript: async () => (await import("@codemirror/lang-javascript")).javascript(),
	jsx: async () => (await import("@codemirror/lang-javascript")).javascript({ jsx: true }),
	typescript: async () =>
		(await import("@codemirror/lang-javascript")).javascript({ typescript: true }),
	tsx: async () =>
		(await import("@codemirror/lang-javascript")).javascript({ jsx: true, typescript: true }),
	vue: async () => (await import("@codemirror/lang-vue")).vue(),
	html: async () => (await import("@codemirror/lang-html")).html(),
	css: async () => (await import("@codemirror/lang-css")).css(),
	json: async () => (await import("@codemirror/lang-json")).json(),
	xml: async () => (await import("@codemirror/lang-xml")).xml(),
	yaml: async () => (await import("@codemirror/lang-yaml")).yaml(),
	sql: async () => (await import("@codemirror/lang-sql")).sql(),
	python: async () => (await import("@codemirror/lang-python")).python(),
	scss: async () => (await import("@codemirror/legacy-modes/mode/css")).sCSS,
	less: async () => (await import("@codemirror/legacy-modes/mode/css")).less,
	kotlin: clike("kotlin"),
	csharp: clike("csharp"),
	c: clike("c"),
	cpp: clike("cpp"),
	scala: clike("scala"),
	groovy: async () => (await import("@codemirror/legacy-modes/mode/groovy")).groovy,
	go: async () => (await import("@codemirror/legacy-modes/mode/go")).go,
	rust: async () => (await import("@codemirror/legacy-modes/mode/rust")).rust,
	ruby: async () => (await import("@codemirror/legacy-modes/mode/ruby")).ruby,
	swift: async () => (await import("@codemirror/legacy-modes/mode/swift")).swift,
	shell: async () => (await import("@codemirror/legacy-modes/mode/shell")).shell,
	powershell: async () => (await import("@codemirror/legacy-modes/mode/powershell")).powerShell,
	properties: async () => (await import("@codemirror/legacy-modes/mode/properties")).properties,
	toml: async () => (await import("@codemirror/legacy-modes/mode/toml")).toml,
};

async function languageOf(name: string): Promise<Extension> {
	const loaded = await LOADERS[name]?.();
	if (loaded === undefined) return [];
	return "token" in loaded ? StreamLanguage.define(loaded) : loaded;
}

/** What one step in is, as the file's own lines have it: a tab, or so many spaces. */
export function indentOf(text: string): string {
	let tabs = 0;
	const spaces = new Map<number, number>();
	let previous = 0;
	for (const line of text.slice(0, 40_000).split("\n", 600)) {
		if (line.trim() === "") continue;
		if (line.startsWith("\t")) {
			tabs++;
			continue;
		}
		const width = line.length - line.trimStart().length;
		const step = width - previous;
		// One more space is a comment's star under its slash.
		if (step > 1 && step <= 8) spaces.set(step, (spaces.get(step) ?? 0) + 1);
		previous = width;
	}
	const [width, count] = [...spaces].sort((a, b) => b[1] - a[1])[0] ?? [0, 0];
	return count === 0 || tabs > count ? "\t" : " ".repeat(width);
}

/** The name the pointer is on while Ctrl is held: drawn as a link. */
const setLink = StateEffect.define<{ from: number; to: number } | null>();
const link = Decoration.mark({ class: "code-link" });
const linkField = StateField.define<DecorationSet>({
	create: () => Decoration.none,
	update(shown, change) {
		let next = change.docChanged ? Decoration.none : shown;
		for (const effect of change.effects) {
			if (!effect.is(setLink)) continue;
			next =
				effect.value === null
					? Decoration.none
					: Decoration.set(link.range(effect.value.from, effect.value.to));
		}
		return next;
	},
	provide: (field) => EditorView.decorations.from(field),
});

/** The name at `offset` that can be followed: not a comment's word nor the language's own. */
function followable(
	view: EditorView,
	path: string,
	offset: number,
): { from: number; to: number } | null {
	const family = codeFamily(path);
	if (family === null) return null;
	const line = view.state.doc.lineAt(offset);
	const word = nameAt(line.text, offset - line.from, family);
	if (word === null) return null;
	const node = syntaxTree(view.state).resolveInner(line.from + word.start, 1);
	if (/comment/i.test(node.name) || node.name === word.name) return null;
	return { from: line.from + word.start, to: line.from + word.end };
}

function following(options: CodeEditorOptions): Extension {
	const held = (event: MouseEvent | KeyboardEvent): boolean =>
		(options.mac ? event.metaKey : event.ctrlKey) && !event.altKey && !event.shiftKey;
	let pointer: { x: number; y: number } | null = null;
	const show = (view: EditorView, on: boolean): void => {
		const at = on && pointer !== null ? view.posAtCoords(pointer) : null;
		const target = at === null ? null : followable(view, options.path, at);
		const shown = view.state.field(linkField).iter();
		if (target === null ? shown.value === null : shown.from === target.from) return;
		view.dispatch({ effects: setLink.of(target) });
	};
	return [
		linkField,
		Prec.highest(
			EditorView.domEventHandlers({
				mousemove(event, view) {
					pointer = { x: event.clientX, y: event.clientY };
					show(view, held(event));
				},
				mouseleave(_event, view) {
					pointer = null;
					show(view, false);
				},
				keydown(event, view) {
					if (held(event)) show(view, true);
				},
				keyup: (_event, view) => show(view, false),
				blur: (_event, view) => show(view, false),
				mousedown(event, view) {
					if (event.button === 3 || event.button === 4) {
						options.onTravel(event.button === 3 ? "back" : "forward");
						return true;
					}
					if (event.button !== 0 || !held(event)) return false;
					const at = view.posAtCoords({ x: event.clientX, y: event.clientY });
					const target = at === null ? null : followable(view, options.path, at);
					if (target === null) return false;
					event.preventDefault();
					view.focus();
					view.dispatch({ selection: { anchor: target.from }, effects: setLink.of(null) });
					options.onFollow(target.from);
					return true;
				},
			}),
		),
		Prec.highest(
			keymap.of([
				{
					key: "F12",
					run(view) {
						const target = followable(view, options.path, view.state.selection.main.head);
						if (target !== null) options.onFollow(target.from);
						return target !== null;
					},
				},
				...(["back", "forward"] as const).map((direction) => ({
					key: `Alt-Arrow${direction === "back" ? "Left" : "Right"}`,
					mac: `Cmd-Alt-Arrow${direction === "back" ? "Left" : "Right"}`,
					run() {
						options.onTravel(direction);
						return true;
					},
				})),
			]),
		),
	];
}

export async function createCodeEditor(options: CodeEditorOptions): Promise<TextSurface> {
	const { t } = options;
	const language = await languageOf(options.language);
	const wrap = new Compartment();
	const numbers = new Compartment();
	const locked = new Compartment();
	const numbered = (on: boolean): Extension =>
		on ? [lineNumbers(), highlightActiveLineGutter()] : [];
	const lock = (on: boolean): Extension => [
		EditorState.readOnly.of(on),
		EditorView.editable.of(!on),
		// Not editable, it is still read, searched and followed with the keyboard.
		on ? EditorView.contentAttributes.of({ tabindex: "0" }) : [],
	];

	const view = new EditorView({
		doc: options.text,
		extensions: [
			following(options),
			numbers.of(numbered(options.lineNumbers)),
			codeFolding(),
			foldGutter(),
			highlightSpecialChars(),
			history(),
			drawSelection(),
			indentOnInput(),
			indentUnit.of(indentOf(options.text)),
			EditorState.tabSize.of(4),
			bracketMatching(),
			closeBrackets(),
			highlightActiveLine(),
			syntaxHighlighting(highlighter),
			language,
			wrap.of(options.wrap ? EditorView.lineWrapping : []),
			locked.of(lock(options.readOnly)),
			EditorState.phrases.of({
				"Fold line": t.codeFold,
				"Unfold line": t.codeUnfold,
				unfold: t.codeUnfold,
				"folded code": t.codeFolded,
			}),
			EditorView.editorAttributes.of({ class: "code-editor" }),
			EditorView.contentAttributes.of({ "aria-label": t.document, class: "code-text" }),
			keymap.of([
				{
					key: "Tab",
					run(target) {
						const { state } = target;
						if (state.readOnly) return false;
						if (state.selection.ranges.some((range) => !range.empty)) return indentMore(target);
						target.dispatch(state.replaceSelection(state.facet(indentUnit)), {
							scrollIntoView: true,
							userEvent: "input",
						});
						return true;
					},
					shift: indentLess,
				},
				{
					key: "Shift-Alt-f",
					run() {
						options.onFormat();
						return true;
					},
				},
				...closeBracketsKeymap,
				...defaultKeymap,
				...historyKeymap,
				...foldKeymap,
			]),
			EditorView.updateListener.of((update) => {
				if (update.docChanged) options.onChange();
				if (update.docChanged || update.selectionSet || update.focusChanged) options.onCaret();
			}),
		],
	});

	const replace = (from: number, to: number, text: string): boolean => {
		if (view.state.readOnly) return false;
		const insert = view.state.toText(text);
		view.dispatch({
			changes: { from, to, insert },
			selection: { anchor: from + insert.length },
			scrollIntoView: true,
			userEvent: "input.paste",
		});
		return true;
	};
	const within = (offset: number): number => Math.max(0, Math.min(offset, view.state.doc.length));

	return {
		element: view.dom,
		value: () => view.state.doc.toString(),
		selection() {
			const { from, to } = view.state.selection.main;
			return { from, to };
		},
		select: (from, to) => view.dispatch({ selection: { anchor: within(from), head: within(to) } }),
		reveal: (from, to) =>
			view.dispatch({
				selection: { anchor: within(from), head: within(to) },
				effects: EditorView.scrollIntoView(within(from), { y: "center" }),
			}),
		insert(text) {
			const { from, to } = view.state.selection.main;
			return replace(from, to, text);
		},
		replaceAll: (text) => replace(0, view.state.doc.length, text),
		change(changes) {
			if (view.state.readOnly) return false;
			view.dispatch({
				changes: changes.map(({ from, to, text }) => ({
					from,
					to,
					insert: view.state.toText(text),
				})),
				userEvent: "input.replace",
			});
			return true;
		},
		caret() {
			const { head } = view.state.selection.main;
			const line = view.state.doc.lineAt(head);
			return { line: line.number, column: head - line.from + 1 };
		},
		focus: () => view.focus(),
		hasFocus: () => view.hasFocus,
		undo: () => void undo(view),
		redo: () => void redo(view),
		readOnly: () => view.state.readOnly,
		setReadOnly: (on) => view.dispatch({ effects: locked.reconfigure(lock(on)) }),
		setWrap: (on) =>
			view.dispatch({ effects: wrap.reconfigure(on ? EditorView.lineWrapping : []) }),
		setLineNumbers: (on) => view.dispatch({ effects: numbers.reconfigure(numbered(on)) }),
		scrollTop: () => view.scrollDOM.scrollTop,
		scrollTo(top) {
			view.scrollDOM.scrollTop = top;
		},
		destroy: () => view.destroy(),
	};
}
