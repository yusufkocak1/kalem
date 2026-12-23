/**
 * The user's memory cards, for the model: it reads the one it needs in
 * full, proposes a new one when the user tells it something lasting, and
 * changes or removes one that is out of date.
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
	MEMORY_CHANGE,
	MEMORY_PROPOSE,
	MEMORY_READ,
} from "../shared/memory.js";
import { foldSearch } from "../shared/settings-schema.js";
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

export const CHANGE_MEMORY: KalemTool = {
	definition: {
		name: MEMORY_CHANGE,
		description:
			"Changes one of the user's memory cards that is wrong or out of date, or removes it (delete true), when the user asks or tells you so. Only the fields given change. The user sees the change on a card and allows it or not. Never put a password or token in it.",
		parameters: {
			type: "object",
			properties: {
				card: { type: "string", description: "The card's id or title." },
				title: { type: "string" },
				text: { type: "string", description: "The whole new text." },
				modes: { type: "array", items: { type: "string" } },
				servers: { type: "array", items: { type: "string" } },
				roles: { type: "array", items: { type: "string" } },
				pinned: { type: "boolean" },
				delete: { type: "boolean" },
				reason: { type: "string", description: "Why, in a few words, in the user's language." },
			},
			required: ["card"],
		},
	},
	risk: "ui",
	available: (ctx) => ctx.settings().assistantMemory.length > 0,
	async run(input, ctx) {
		const t = ctx.t;
		const cards = ctx.settings().assistantMemory;
		const wanted = text(input.card, 200);
		const card =
			cards.find((each) => each.id === wanted) ??
			cards.find((each) => foldSearch(each.title.trim()) === foldSearch(wanted.trim()));
		if (card === undefined)
			return `There is no note "${wanted}". The notes: ${cards.map((each) => `${each.id} (${each.title})`).join(", ")}.`;
		const list = (key: "modes" | "servers" | "roles"): readonly string[] =>
			Array.isArray(input[key]) ? names(input[key]) : card.scope[key];
		const next = {
			...card,
			title: text(input.title, 120) || card.title,
			text: text(input.text, MAX_CARD_TEXT) || card.text,
			scope: { modes: list("modes"), servers: list("servers"), roles: list("roles") },
			pinned: typeof input.pinned === "boolean" ? input.pinned : card.pinned,
		};
		const remove = input.delete === true;
		if (!remove) {
			if (holdsSecret(`${next.title}\n${next.text}`))
				return "Not changed: it would hold a secret. Write {{secret:NAME}} in its place.";
			if (JSON.stringify(next) === JSON.stringify(card))
				return "Nothing to change: the note is already so.";
		}
		const where = (scope: typeof card.scope): string =>
			format(
				t.memoryProposeWhere,
				[...scope.modes, ...scope.servers, ...scope.roles].join(", ") || t.memoryEverywhere,
			);
		const lines = remove
			? [card.text]
			: [
					...(next.title === card.title ? [] : [`${card.title} → ${next.title}`]),
					...(next.text === card.text ? [] : [`− ${card.text}`, `+ ${next.text}`]),
					...(where(next.scope) === where(card.scope)
						? []
						: [`${where(card.scope)} → ${where(next.scope)}`]),
					...(next.pinned === card.pinned
						? []
						: [`${t.memoryPinned}: ${next.pinned ? t.modeStateOn : t.modeStateOff}`]),
				];
		const reason = text(input.reason, 300);
		const answer = await ctx.approve({
			tool: MEMORY_CHANGE,
			risk: "ui",
			permission: "memory:write",
			title: format(remove ? t.approvalMemoryDelete : t.approvalMemoryChange, card.title),
			lines,
			everyTime: true,
			...(reason === "" ? {} : { reason }),
		});
		if (!answer.approved)
			return "The user did not allow it: the note is as it was. Do not try again unless they ask.";
		const now = ctx.settings().assistantMemory;
		ctx.changeSettings({
			assistantMemory: remove
				? now.filter((each) => each.id !== card.id)
				: now.map((each) =>
						each.id === card.id
							? { ...next, updated: new Date().toISOString().slice(0, 10) }
							: each,
					),
		});
		return remove ? `The note "${card.title}" is gone.` : `The note "${next.title}" is changed.`;
	},
};

registerTools([READ_MEMORY, PROPOSE_MEMORY, CHANGE_MEMORY]);
