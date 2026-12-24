/**
 * The app's log: its warnings and errors, and those of its windows, in a
 * small file of the app's data folder, for "Report a Problem". It is written
 * masked (`maskLogText`) and stays on this computer.
 */
import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { format } from "node:util";
import { maskLogText } from "../shared/log-text.js";

export type LogLevel = "info" | "warn" | "error";

/** Past this the file becomes the older one, and the one before that goes. */
const MAX_FILE = 512 * 1024;
const MAX_LINE = 8 * 1024;
/** A window that fails over and over does not fill the disk. */
const MAX_PER_MINUTE = 200;

export class AppLog {
	readonly folder: string;
	readonly #file: string;
	readonly #older: string;
	readonly #home: string;
	readonly #now: () => Date;
	#size: number | null = null;
	#last = "";
	#repeated = 0;
	#minute = 0;
	#written = 0;

	constructor(folder: string, home = homedir(), now: () => Date = () => new Date()) {
		this.folder = folder;
		this.#file = join(folder, "kalem.log");
		this.#older = join(folder, "kalem.old.log");
		this.#home = home;
		this.#now = now;
	}

	write(level: LogLevel, ...parts: readonly unknown[]): void {
		const text = maskLogText(format(...parts).slice(0, MAX_LINE), this.#home);
		const line = `${level} ${text}`;
		if (line === this.#last) {
			this.#repeated++;
			return;
		}
		const minute = Math.floor(this.#now().getTime() / 60_000);
		if (minute !== this.#minute) {
			this.#minute = minute;
			this.#written = 0;
		}
		if (++this.#written > MAX_PER_MINUTE) return;
		this.#sayRepeated();
		this.#last = line;
		this.#append(`${this.#now().toISOString()} ${line}\n`);
	}

	/** The older file's lines, then this one's. */
	read(): string {
		this.#sayRepeated();
		return [this.#older, this.#file]
			.map((file) => {
				try {
					return readFileSync(file, "utf8");
				} catch {
					return "";
				}
			})
			.join("");
	}

	#sayRepeated(): void {
		if (this.#repeated === 0) return;
		const times = this.#repeated;
		this.#repeated = 0;
		this.#append(`${this.#now().toISOString()} info (the line before came ${times} more times)\n`);
	}

	// At once: the next thing to happen may be the end of the process.
	#append(text: string): void {
		try {
			if (this.#size === null) {
				mkdirSync(this.folder, { recursive: true });
				try {
					this.#size = statSync(this.#file).size;
				} catch {
					this.#size = 0;
				}
			}
			if (this.#size > MAX_FILE) {
				renameSync(this.#file, this.#older);
				this.#size = 0;
			}
			appendFileSync(this.#file, text);
			this.#size += Buffer.byteLength(text);
		} catch {
			// A log that cannot be written must not stop anything else.
		}
	}
}

/** What the main process warns of goes to the log too, and what nobody caught. */
export function logConsole(log: AppLog): void {
	const warn = console.warn.bind(console);
	const error = console.error.bind(console);
	console.warn = (...parts: unknown[]) => {
		warn(...parts);
		log.write("warn", ...parts);
	};
	console.error = (...parts: unknown[]) => {
		error(...parts);
		log.write("error", ...parts);
	};
	// Only watched: what Electron does about an uncaught error stays as it is.
	process.on("uncaughtExceptionMonitor", (thrown, origin) => log.write("error", origin, thrown));
	process.on("unhandledRejection", (reason) => console.error("Unhandled rejection:", reason));
}
