import type { TextChange } from "../shared/replace.js";

/** What a text file is written in: a plain text box, or the code editor. */
export interface TextSurface {
	readonly element: HTMLElement;
	value(): string;
	selection(): { readonly from: number; readonly to: number };
	/** Selects without scrolling. */
	select(from: number, to: number): void;
	/** Selects, with the text in the middle of the view. */
	reveal(from: number, to: number): void;
	/** Puts `text` in place of the selection, as one undoable edit. */
	insert(text: string): boolean;
	/** Puts `text` in place of everything, as one undoable edit. */
	replaceAll(text: string): boolean;
	/** Makes the changes, in the text's order and apart from each other, as one undoable edit. */
	change(changes: readonly TextChange[]): boolean;
	/** From 1. */
	caret(): { readonly line: number; readonly column: number };
	focus(): void;
	hasFocus(): boolean;
	undo(): void;
	redo(): void;
	readOnly(): boolean;
	setReadOnly(readOnly: boolean): void;
	setWrap(on: boolean): void;
	setLineNumbers(on: boolean): void;
	scrollTop(): number;
	scrollTo(top: number): void;
	destroy(): void;
}
