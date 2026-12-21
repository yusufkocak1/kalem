/**
 * Memory cards in Settings → Assistant: what the assistant is to remember,
 * a card each, with where it applies (modes, MCP servers, team roles) and
 * whether it is always told in full. A card that holds a secret is not
 * kept: secrets belong to an environment. The old work context notes can
 * be moved into a card.
 */
import type { Settings } from "../shared/bridge.js";
import type { Strings } from "../shared/i18n.js";
import { format } from "../shared/i18n.js";
import type { MemoryCard, MemoryScope } from "../shared/memory.js";
import { cardFromContext, holdsSecret, MAX_CARD_TEXT } from "../shared/memory.js";
import { MODE_LABELS, MODES } from "../shared/modes.js";
import { resolveRoles, sampleNamesOf } from "../shared/orchestration.js";
import { el } from "./dom.js";

export interface MemoryEditorOptions {
	readonly t: Strings;
	settings(): Settings;
	update(patch: Partial<Settings>): void;
	/** Shows the environments, where a secret is kept. */
	openEnvironments(): void;
	/** Writes the cards (and the environments, when asked) to a file; what it came to. */
	exportMemory(withEnvironments: boolean): Promise<string | null>;
	/** Takes in a teammate's file; what it came to. */
	importMemory(): Promise<string | null>;
}

const today = (): string => new Date().toISOString().slice(0, 10);

const newId = (taken: readonly string[]): string => {
	let id = `card-${Math.random().toString(36).slice(2, 8)}`;
	while (taken.includes(id)) id = `card-${Math.random().toString(36).slice(2, 8)}`;
	return id;
};

export function createMemoryEditor(options: MemoryEditorOptions): {
	readonly element: HTMLElement;
	refresh(): void;
} {
	const { t } = options;
	const element = el("div", { class: "settings-block memory-editor" });
	/** The card whose text was refused, with why. */
	let refused: { id: string; text: string } | null = null;

	const cards = (): readonly MemoryCard[] => options.settings().assistantMemory;
	const save = (next: readonly MemoryCard[]): void => {
		options.update({ assistantMemory: next });
		draw();
	};
	const change = (id: string, next: Partial<MemoryCard>): void =>
		save(cards().map((card) => (card.id === id ? { ...card, ...next, updated: today() } : card)));

	function scopeRow(
		card: MemoryCard,
		key: keyof MemoryScope,
		label: string,
		choices: readonly { value: string; label: string }[],
	): HTMLElement | null {
		const kept = card.scope[key];
		const all = [
			...choices,
			...kept
				.filter((each) => !choices.some((choice) => choice.value === each))
				.map((each) => ({ value: each, label: each })),
		];
		if (all.length === 0) return null;
		return el("div", {
			class: "memory-scope",
			children: [
				el("span", { class: "mode-label", text: label }),
				...all.map((choice) => {
					const box = el("input", { attrs: { type: "checkbox" } });
					box.checked = kept.includes(choice.value);
					box.addEventListener("change", () =>
						change(card.id, {
							scope: {
								...card.scope,
								[key]: box.checked
									? [...kept, choice.value]
									: kept.filter((each) => each !== choice.value),
							},
						}),
					);
					return el("label", { class: "memory-chip", children: [box, choice.label] });
				}),
			],
		});
	}

	function cardView(card: MemoryCard): HTMLElement {
		const settings = options.settings();
		const title = el("input", {
			class: "publish-input memory-title",
			attrs: { type: "text", maxlength: "120", "aria-label": t.memoryCardTitle },
		});
		title.value = card.title;
		title.addEventListener("change", () => {
			const value = title.value.trim();
			if (value !== "") change(card.id, { title: value });
		});
		const text = el("textarea", {
			class: "publish-input mode-step-text",
			attrs: { rows: "3", maxlength: String(MAX_CARD_TEXT), "aria-label": t.memoryCardText },
		});
		text.value = refused?.id === card.id ? refused.text : card.text;
		text.addEventListener("change", () => {
			const value = text.value.trim();
			if (holdsSecret(value)) {
				refused = { id: card.id, text: value };
				draw();
				return;
			}
			refused = null;
			change(card.id, { text: value });
		});
		const pinned = el("input", { attrs: { type: "checkbox" } });
		pinned.checked = card.pinned;
		pinned.addEventListener("change", () => change(card.id, { pinned: pinned.checked }));
		const remove = el("button", {
			class: "mode-icon-button team-remove",
			text: "×",
			attrs: {
				type: "button",
				"aria-label": format(t.memoryRemove, card.title),
				title: format(t.memoryRemove, card.title),
			},
		});
		remove.addEventListener("click", () => save(cards().filter((each) => each.id !== card.id)));
		const modes = [
			...MODES.map((mode) => ({ value: mode as string, label: t[MODE_LABELS[mode]] })),
			...settings.assistantCustomModes.map((mode) => ({ value: mode.id, label: mode.name })),
		];
		const servers = settings.assistantMcpServers.map((server) => ({
			value: server.name,
			label: server.name,
		}));
		const roles = resolveRoles(settings.assistantOrchestration, sampleNamesOf(t)).map((role) => ({
			value: role.name,
			label: role.name,
		}));
		const scopes = [
			scopeRow(card, "modes", t.memoryScopeModes, modes),
			scopeRow(card, "servers", t.memoryScopeServers, servers),
			scopeRow(card, "roles", t.memoryScopeRoles, roles),
		].filter((each): each is HTMLElement => each !== null);
		const everywhere =
			card.scope.modes.length === 0 &&
			card.scope.servers.length === 0 &&
			card.scope.roles.length === 0;
		return el("li", {
			class: "team-row memory-card",
			attrs: { "data-card": card.id, ...(card.pinned ? { "data-pinned": "" } : {}) },
			children: [
				el("div", {
					class: "team-row-head",
					children: [title, remove],
				}),
				text,
				...(refused?.id === card.id
					? [
							el("div", {
								class: "assistant-error memory-refused",
								attrs: { role: "alert" },
								children: [
									el("span", { text: t.memorySecretRefused }),
									(() => {
										const go = el("button", {
											class: "assistant-link",
											text: t.memoryGoEnvironments,
											attrs: { type: "button" },
										});
										go.addEventListener("click", () => options.openEnvironments());
										return go;
									})(),
								],
							}),
						]
					: []),
				el("details", {
					class: "memory-where",
					children: [
						el("summary", {
							children: [
								el("span", { text: t.memoryScope }),
								el("span", {
									class: "memory-where-now",
									text: everywhere
										? t.memoryEverywhere
										: [
												...card.scope.modes.map(
													(mode) => modes.find((each) => each.value === mode)?.label ?? mode,
												),
												...card.scope.servers,
												...card.scope.roles,
											].join(" · "),
								}),
							],
						}),
						...scopes,
					],
				}),
				el("label", { class: "settings-check", children: [pinned, t.memoryPinned] }),
			],
		});
	}

	let shared = "";
	let withEnvironments = false;

	function shareRow(): HTMLElement {
		const box = el("input", { attrs: { type: "checkbox" } });
		box.checked = withEnvironments;
		box.addEventListener("change", () => {
			withEnvironments = box.checked;
		});
		const run = (work: () => Promise<string | null>) => async () => {
			try {
				shared = (await work()) ?? shared;
			} catch (error) {
				shared = error instanceof Error ? error.message : String(error);
			}
			draw();
		};
		const exportButton = el("button", {
			class: "assistant-link",
			text: t.memoryExport,
			attrs: { type: "button" },
		});
		exportButton.addEventListener(
			"click",
			run(() => options.exportMemory(withEnvironments)),
		);
		const importButton = el("button", {
			class: "assistant-link",
			text: t.memoryImport,
			attrs: { type: "button" },
		});
		importButton.addEventListener(
			"click",
			run(() => options.importMemory()),
		);
		return el("div", {
			class: "memory-share",
			children: [
				exportButton,
				el("label", { class: "settings-check", children: [box, t.memoryExportWithEnvironments] }),
				importButton,
				...(shared === ""
					? []
					: [el("p", { class: "mode-section-hint", attrs: { role: "status" }, text: shared })]),
			],
		});
	}

	function draw(): void {
		const list = cards();
		const notes = options.settings().assistantContext.trim();
		const add = el("button", {
			class: "assistant-link",
			text: `+ ${t.memoryAdd}`,
			attrs: { type: "button" },
		});
		add.addEventListener("click", () => {
			const id = newId(list.map((card) => card.id));
			save([
				...list,
				{
					id,
					title: t.memoryNewTitle,
					text: "",
					scope: { modes: [], servers: [], roles: [] },
					pinned: false,
					updated: today(),
				},
			]);
			element.querySelector<HTMLTextAreaElement>(`[data-card="${id}"] textarea`)?.focus();
		});
		element.replaceChildren(
			el("div", {
				class: "mode-panel-head",
				children: [
					el("div", {
						children: [
							el("h3", { class: "mode-panel-title", text: t.memoryTitle }),
							el("p", { class: "mode-panel-hint", text: t.memoryHint }),
						],
					}),
				],
			}),
			...(notes === "" || list.some((card) => card.id === "work-context")
				? []
				: [
						el("div", {
							class: "environment-plain memory-move",
							children: [
								el("p", { class: "mode-section-hint", text: t.memoryMoveContext }),
								(() => {
									const move = el("button", {
										class: "assistant-link",
										text: t.memoryMoveContextButton,
										attrs: { type: "button" },
									});
									move.addEventListener("click", () => {
										const card = cardFromContext(notes, t.memoryContextTitle, today());
										if (card === null) return;
										options.update({ assistantMemory: [card, ...list], assistantContext: "" });
										draw();
									});
									return move;
								})(),
							],
						}),
					]),
			shareRow(),
			el("ul", { class: "team-list", children: list.map(cardView) }),
			...(list.length === 0 ? [el("p", { class: "mode-section-hint", text: t.memoryEmpty })] : []),
			add,
		);
	}

	draw();
	return { element, refresh: draw };
}
