/**
 * The user's memory cards, read by the model: each question carries their
 * titles, and the model reads the one it needs in full.
 */
import { MEMORY_READ } from "../shared/memory.js";
import type { KalemTool } from "./assistant-tools.js";
import { registerTools } from "./assistant-tools.js";

export const READ_MEMORY: KalemTool = {
	definition: {
		name: MEMORY_READ,
		description:
			"Reads one of the user's memory cards in full, by the id the list of notes gives. Use it when the question touches a note listed only by its title.",
		parameters: {
			type: "object",
			properties: { id: { type: "string", description: "The card's id, as listed." } },
			required: ["id"],
		},
	},
	risk: "read",
	available: (ctx) => ctx.settings().assistantMemory.length > 0,
	async run(input, ctx) {
		const cards = ctx.settings().assistantMemory;
		const card = cards.find((each) => each.id === input.id);
		if (card === undefined)
			return `There is no note ${String(input.id)}. The notes: ${cards.map((each) => each.id).join(", ")}.`;
		return `${card.title}\n\n${card.text}`;
	},
};

registerTools([READ_MEMORY]);
