import { describe, expect, it } from "vitest";
import type { KeyLike } from "./double-shift.js";
import { createDoubleShift } from "./double-shift.js";

const key = (name: string, extra: Partial<KeyLike> = {}): KeyLike => ({
	key: name,
	repeat: false,
	ctrlKey: false,
	altKey: false,
	metaKey: false,
	...extra,
});

describe("createDoubleShift", () => {
	it("fires on the second Shift pressed soon after the first", () => {
		const shift = createDoubleShift(400);
		expect(shift.keydown(key("Shift"), 0)).toBe(false);
		shift.keyup(key("Shift"), 80);
		expect(shift.keydown(key("Shift"), 200)).toBe(true);
	});

	it("does not fire when the second press comes too late", () => {
		const shift = createDoubleShift(400);
		shift.keydown(key("Shift"), 0);
		shift.keyup(key("Shift"), 80);
		expect(shift.keydown(key("Shift"), 600)).toBe(false);
	});

	it("does not fire after typing a capital letter", () => {
		const shift = createDoubleShift(400);
		shift.keydown(key("Shift"), 0);
		shift.keydown(key("A", {}), 30);
		shift.keyup(key("Shift"), 80);
		expect(shift.keydown(key("Shift"), 200)).toBe(false);
	});

	it("does not fire with Ctrl held, or for a held-down Shift", () => {
		const shift = createDoubleShift(400);
		shift.keydown(key("Shift"), 0);
		expect(shift.keydown(key("Shift", { repeat: true }), 50)).toBe(false);
		shift.keyup(key("Shift"), 80);
		expect(shift.keydown(key("Shift", { ctrlKey: true }), 150)).toBe(false);
	});

	it("needs a fresh pair after it fired", () => {
		const shift = createDoubleShift(400);
		shift.keydown(key("Shift"), 0);
		shift.keyup(key("Shift"), 50);
		expect(shift.keydown(key("Shift"), 100)).toBe(true);
		shift.keyup(key("Shift"), 150);
		expect(shift.keydown(key("Shift"), 200)).toBe(false);
	});
});
