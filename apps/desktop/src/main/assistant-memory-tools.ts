/**
 * The user's memory cards, for the model: it reads the one it needs in
 * full, and proposes a new one when the user tells it something lasting.
 * A proposal is kept only once the user says so, on a card in the chat. A
 * proposal that holds a secret is not kept as a card: the user is offered
 * to keep it as a secret of the environment instead, typed on a form the
 * model never reads back.
 */

import { isVariableName } from "../shared/environments.js";
import { format } from "../shared/i18n.js";
import {
	holdsSecret,
	MAX_CARD_TEXT,
	MAX_CARDS,
	MEMORY_PROPOSE,
	MEMORY_READ,
} from "../shared/memory.js";
import type { KalemTool } from "./assistant-tools.js";
import { registerTools } from "./assistant-tools.js";

const text = (value: unknown, max: number): string =>
	typeof value === "string" ? value.trim().slice(0, max) : "";

const names = (value: unknown): string[] =>
	Array.isArray(value)
		? [...new Set(value.map((each) => text(each, 80)).filter((each) => each !== ""))].slice(0, 20)
		: [];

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

export const PROPOSE_MEMORY: KalemTool = {
	definition: {
		name: MEMORY_PROPOSE,
		description:
			"Offers to remember something lasting the user told you about their work (how tests are run, addresses, names, conventions, who decides what), or something they had to tell you again. The user sees it on a card and keeps it or not. Give: title (a few words), text (what to remember, in the user's language, short and exact), and where it applies when it is not everywhere: modes, servers (MCP server names), roles (team role names); pinned when it should always be told in full. Never put a password or token in it: write {{secret:NAME}} where one is needed. Propose one card at a time, only what is worth keeping.",
		parameters: {
			type: "object",
			properties: {
				title: { type: "string" },
				text: { type: "string" },
				modes: { type: "array", items: { type: "string" } },
				servers: { type: "array", items: { type: "string" } },
				roles: { type: "array", items: { type: "string" } },
				pinned: { type: "boolean" },
				reason: { type: "string", description: "Why it is worth remembering, in a few words." },
			},
			required: ["title", "text"],
		},
	},
	risk: "ui",
	available: () => true,
	async run(input, ctx) {
		const t = ctx.t;
		const title = text(input.title, 120);
		const body = text(input.text, MAX_CARD_TEXT);
		if (title === "" || body === "") return "Give a title and the text to remember.";
		const settings = ctx.settings();
		if (holdsSecret(`${title}\n${body}`)) {
			if (ctx.keepSecret === undefined)
				return "Not kept: it holds a secret. Tell the user to keep it in Settings → Assistant → Memory & Environments, then propose the note again with {{secret:NAME}} in its place.";
			const servers = settings.assistantMcpServers.map((server) => server.name);
			const answer = await ctx.approve({
				tool: MEMORY_PROPOSE,
				risk: "ui",
				permission: "memory:secret",
				title: t.memorySecretFormTitle,
				lines: [t.memorySecretFormLine],
				fields: [
					{
						name: "name",
						label: t.envName,
						type: "text",
						required: true,
						value: "PASSWORD",
						maxLength: 64,
					},
					{ name: "value", label: t.memorySecretFormValue, type: "secret", required: true },
					...(servers.length === 0
						? []
						: [
								{
									name: "server",
									label: t.envAllowedFor,
									type: "choice" as const,
									required: false,
									options: servers.map((server) => ({ value: server, label: server })),
								},
							]),
				],
				everyTime: true,
				mustAsk: true,
			});
			const name = String(answer.values?.name ?? "").trim();
			const value = String(answer.values?.value ?? "");
			if (!answer.approved || !isVariableName(name) || value === "") {
				return "Not kept: it holds a secret, and the user did not keep it as one. Do not propose it again with the secret in it.";
			}
			const server = String(answer.values?.server ?? "");
			const where = await ctx.keepSecret(name, value, server === "" ? null : server);
			return `The secret was kept as {{secret:${name}}} in the environment ${where}; its value is not shown to you. Propose the note again with {{secret:${name}}} in place of the secret.`;
		}
		if (settings.assistantMemory.length >= MAX_CARDS)
			return "The user's memory is full: say so, and do not propose more.";
		const scope = {
			modes: names(input.modes),
			servers: names(input.servers),
			roles: names(input.roles),
		};
		const where = [...scope.modes, ...scope.servers, ...scope.roles];
		const reason = text(input.reason, 300);
		const answer = await ctx.approve({
			tool: MEMORY_PROPOSE,
			risk: "ui",
			permission: "memory:write",
			title: format(t.memoryProposeTitle, title),
			lines: [
				body,
				where.length === 0 ? t.memoryEverywhere : format(t.memoryProposeWhere, where.join(", ")),
			],
			everyTime: true,
			...(reason === "" ? {} : { reason }),
		});
		if (!answer.approved) return "The user did not want it remembered. Do not propose it again.";
		const now = ctx.settings().assistantMemory;
		const taken = new Set(now.map((card) => card.id));
		let id = `note-${Math.random().toString(36).slice(2, 8)}`;
		while (taken.has(id)) id = `note-${Math.random().toString(36).slice(2, 8)}`;
		ctx.changeSettings({
			assistantMemory: [
				...now,
				{
					id,
					title,
					text: body,
					scope,
					pinned: input.pinned === true,
					updated: new Date().toISOString().slice(0, 10),
				},
			],
		});
		return `Kept as the user's note ${id}. Say it in a few words; do not repeat the note.`;
	},
};

registerTools([READ_MEMORY, PROPOSE_MEMORY]);
