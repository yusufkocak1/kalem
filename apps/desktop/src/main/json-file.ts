/**
 * The app's own JSON files: settings, chats, logins, extensions' data. One
 * that cannot be read (cut short by a power loss, edited by hand) is set
 * aside under another name and told of; it used to count as "nothing kept
 * yet", and the next save wrote over it.
 */
import { copyFileSync, readFileSync, renameSync } from "node:fs";
import { copyFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export interface BrokenFile {
	readonly file: string;
	/** Where the unreadable file is now; `null` when it could not be moved. */
	readonly kept: string | null;
	/** Its last good copy took its place. */
	readonly restored: boolean;
}

/** Files found broken before anyone listened, and who listens. */
const untold: BrokenFile[] = [];
let listener: ((broken: BrokenFile) => void) | null = null;

/** Hears of each file set aside, those found before this call too. */
export function onBrokenFile(tell: ((broken: BrokenFile) => void) | null): void {
	listener = tell;
	if (tell !== null) for (const broken of untold.splice(0)) tell(broken);
}

const BUSY = new Set(["EPERM", "EBUSY", "EACCES"]);

/** A virus scanner may hold a file for a moment on Windows: worth another try, that many times. */
const TRIES = 4;
const isBusy = (error: unknown): boolean =>
	BUSY.has((error as NodeJS.ErrnoException | null)?.code ?? "");

async function patiently<T>(work: () => Promise<T>): Promise<T> {
	for (let attempt = 1; ; attempt++) {
		try {
			return await work();
		} catch (error) {
			if (attempt === TRIES || !isBusy(error)) throw error;
			await new Promise((resolve) => setTimeout(resolve, attempt * 100));
		}
	}
}

function patientlySync<T>(work: () => T): T {
	for (let attempt = 1; ; attempt++) {
		try {
			return work();
		} catch (error) {
			if (attempt === TRIES || !isBusy(error)) throw error;
			Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, attempt * 50);
		}
	}
}

const isMissing = (error: unknown): boolean =>
	(error as NodeJS.ErrnoException | null)?.code === "ENOENT";

type Json = Record<string, unknown>;

/** The object in the text; every file of the app holds one. */
function parseJson(text: string): Json {
	const value: unknown = JSON.parse(text.replace(/^\ufeff/, ""));
	if (typeof value !== "object" || value === null) throw new Error("Not a JSON object");
	return value as Json;
}

const backupOf = (file: string): string => `${file}.bak`;

function setAside(file: string, error: unknown, restored: boolean): void {
	const stamp = new Date().toISOString().replace(/[-:]|\..*$/g, "");
	let kept: string | null = `${file}.broken-${stamp}`;
	try {
		renameSync(file, kept);
	} catch (problem) {
		// Two readers at once: the other one set it aside.
		if (isMissing(problem)) return;
		kept = null;
	}
	console.warn(`${file} could not be read and was set aside as ${kept}:`, error);
	const broken = { file, kept, restored };
	if (listener === null) untold.push(broken);
	else listener(broken);
}

export interface ReadOptions {
	/** Each good read is kept beside the file, to go back to. Not for files with logins in them. */
	readonly backup?: boolean;
}

/** What the file holds; `undefined` when there is none, or it was set aside. */
export async function readJsonFile(
	file: string,
	options: ReadOptions = {},
): Promise<Json | undefined> {
	try {
		const value = parseJson(await patiently(() => readFile(file, "utf8")));
		if (options.backup === true) await copyFile(file, backupOf(file)).catch(() => {});
		return value;
	} catch (error) {
		if (isMissing(error)) return undefined;
		const value =
			options.backup === true
				? await readFile(backupOf(file), "utf8")
						.then(parseJson)
						.catch(() => undefined)
				: undefined;
		setAside(file, error, value !== undefined);
		return value;
	}
}

/** The same at once, for the settings: they are read before the app is ready. */
export function readJsonFileSync(file: string, options: ReadOptions = {}): Json | undefined {
	try {
		const value = parseJson(patientlySync(() => readFileSync(file, "utf8")));
		if (options.backup === true) {
			try {
				copyFileSync(file, backupOf(file));
			} catch {
				// No copy to go back to this time.
			}
		}
		return value;
	} catch (error) {
		if (isMissing(error)) return undefined;
		let value: Json | undefined;
		if (options.backup === true) {
			try {
				value = parseJson(readFileSync(backupOf(file), "utf8"));
			} catch {
				value = undefined;
			}
		}
		setAside(file, error, value !== undefined);
		return value;
	}
}

/**
 * Writes the file whole or not at all: beside it first, down to the disk
 * (`flush`: a power loss would otherwise leave a file of zeros), then in its
 * place.
 */
export async function writeJsonFile(
	file: string,
	value: unknown,
	options: { readonly space?: string | number; readonly mode?: number } = {},
): Promise<void> {
	await mkdir(dirname(file), { recursive: true });
	const temp = `${file}.tmp`;
	await writeFile(temp, JSON.stringify(value, null, options.space), {
		flush: true,
		...(options.mode === undefined ? {} : { mode: options.mode }),
	});
	await patiently(() => rename(temp, file));
}
