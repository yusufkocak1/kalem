import type { FindMatch } from "./find.js";

/** A name followed from the code editor: the file as it is there, unsaved edits too. */
export interface SymbolQuery {
	readonly path: string | null;
	readonly text: string;
	readonly offset: number;
}

export interface SymbolResult {
	readonly name: string;
	/** Where the name is declared, or, asked at its declaration, where it is used. */
	readonly kind: "definition" | "usages";
	readonly matches: readonly FindMatch[];
	readonly truncated: boolean;
	/** Whether the file is in an open folder, so that other files were searched too. */
	readonly searched: boolean;
}
