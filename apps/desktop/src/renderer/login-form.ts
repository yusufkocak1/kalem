import type { Strings } from "../shared/i18n.js";
import { format } from "../shared/i18n.js";
import { el } from "./dom.js";

export interface Credentials {
	readonly site: string;
	readonly username: string;
	readonly token: string;
}

export interface LoginForm {
	readonly element: HTMLFormElement;
	/** Fills in what is known, and puts the cursor in the first field left to type in. */
	fill(known: { readonly site?: string; readonly username?: string }): void;
	/** An address to start from, when none was typed meanwhile. */
	suggest(site: string): void;
	focus(): void;
}

/** The one form Jira and Confluence are connected with. */
export function createLoginForm(options: {
	readonly t: Strings;
	readonly siteLabel: string;
	readonly sitePlaceholder: string;
	readonly hint: string;
	readonly intro?: string;
	readonly error?: string;
	readonly submit: string;
	readonly submitting: string;
	/** Says why connecting failed; `{0}` is the reason. */
	readonly failed: string;
	/** Other ways on, before the button that connects. */
	readonly others?: readonly HTMLButtonElement[];
	errorText(error: unknown): string;
	connect(credentials: Credentials): Promise<void>;
}): LoginForm {
	const { t } = options;
	const field = (label: string, input: HTMLInputElement): HTMLLabelElement =>
		el("label", { class: "confluence-field", children: [el("span", { text: label }), input] });
	const site = el("input", {
		class: "field",
		attrs: { type: "url", placeholder: options.sitePlaceholder, autocomplete: "url" },
	});
	const username = el("input", {
		class: "field",
		attrs: { type: "text", autocomplete: "username" },
	});
	const token = el("input", {
		class: "field",
		attrs: { type: "password", autocomplete: "current-password" },
	});
	const error = el("p", {
		class: "confluence-error",
		attrs: { role: "alert" },
		text: options.error ?? "",
	});
	const submit = el("button", {
		class: "button primary",
		text: options.submit,
		attrs: { type: "submit" },
	});
	const element = el("form", {
		class: "dialog-form confluence-login",
		children: [
			el("div", {
				class: "dialog-body login-fields",
				children: [
					...(options.intro === undefined
						? []
						: [el("p", { class: "jira-message", text: options.intro })]),
					field(options.siteLabel, site),
					field(t.confluenceUsername, username),
					field(t.confluenceToken, token),
					el("p", { class: "confluence-hint", text: options.hint }),
					error,
				],
			}),
			el("div", { class: "dialog-foot", children: [...(options.others ?? []), submit] }),
		],
	});
	element.addEventListener("submit", (event) => {
		event.preventDefault();
		submit.disabled = true;
		submit.textContent = options.submitting;
		error.textContent = "";
		options
			.connect({ site: site.value, username: username.value, token: token.value })
			.then(() => {
				token.value = "";
			})
			.catch((failure: unknown) => {
				error.textContent = format(options.failed, options.errorText(failure));
			})
			.finally(() => {
				submit.disabled = false;
				submit.textContent = options.submit;
			});
	});
	const focus = (): void => (site.value === "" ? site : token).focus();
	return {
		element,
		fill(known) {
			error.textContent = options.error ?? "";
			token.value = "";
			if (known.site !== undefined) site.value = known.site;
			if (known.username !== undefined) username.value = known.username;
		},
		suggest(known) {
			if (site.value === "") site.value = known;
		},
		focus,
	};
}
