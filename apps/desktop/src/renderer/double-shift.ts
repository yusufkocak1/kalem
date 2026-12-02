/** Shift pressed twice on its own, as in IntelliJ: typing a capital letter does not count. */

export interface KeyLike {
	readonly key: string;
	readonly repeat: boolean;
	readonly ctrlKey: boolean;
	readonly altKey: boolean;
	readonly metaKey: boolean;
}

export interface DoubleShift {
	keydown(event: KeyLike, now: number): boolean;
	keyup(event: KeyLike, now: number): void;
	reset(): void;
}

export const DOUBLE_SHIFT_GAP = 400;

export function createDoubleShift(gap = DOUBLE_SHIFT_GAP): DoubleShift {
	let alone = false;
	let releasedAt = Number.NEGATIVE_INFINITY;

	const reset = (): void => {
		alone = false;
		releasedAt = Number.NEGATIVE_INFINITY;
	};

	return {
		keydown(event, now) {
			if (event.key !== "Shift" || event.ctrlKey || event.altKey || event.metaKey) {
				reset();
				return false;
			}
			if (event.repeat) return false;
			if (now - releasedAt <= gap) {
				reset();
				return true;
			}
			alone = true;
			return false;
		},
		keyup(event, now) {
			if (event.key !== "Shift") return;
			releasedAt = alone ? now : Number.NEGATIVE_INFINITY;
			alone = false;
		},
		reset,
	};
}

/** Calls `action` on a double Shift anywhere in the window. */
export function listenForDoubleShift(action: () => void, target: Window = window): () => void {
	const detector = createDoubleShift();
	const down = (event: KeyboardEvent): void => {
		if (detector.keydown(event, event.timeStamp)) action();
	};
	const up = (event: KeyboardEvent): void => detector.keyup(event, event.timeStamp);
	const blur = (): void => detector.reset();
	target.addEventListener("keydown", down, true);
	target.addEventListener("keyup", up, true);
	target.addEventListener("blur", blur);
	return () => {
		target.removeEventListener("keydown", down, true);
		target.removeEventListener("keyup", up, true);
		target.removeEventListener("blur", blur);
	};
}
