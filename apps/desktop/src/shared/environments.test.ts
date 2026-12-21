import { describe, expect, it } from "vitest";
import {
	activeEnvironment,
	environmentPrompt,
	fillPlaceholders,
	fillServer,
	looksSecret,
	maskSecrets,
	moveToSecret,
	parseEnvironments,
	plainSecrets,
} from "./environments.js";
import type { McpServer } from "./mcp-servers.js";

const server = (name: string, change: Partial<McpServer> = {}): McpServer => ({
	name,
	transport: "stdio",
	command: "npx",
	args: [],
	env: {},
	url: "",
	headers: {},
	tools: [],
	purpose: "",
	preset: "",
	enabled: true,
	keepAlive: false,
	...change,
});

const [test] = parseEnvironments([
	{
		id: "test",
		name: "Test",
		variables: { BASE_URL: "https://test.example.com", TEST_USER: "qa.user", "bad name": "x" },
		secrets: [
			{ name: "TEST_PASSWORD", allowedFor: ["playwright"] },
			{ name: "API_TOKEN", allowedFor: ["github"] },
			{ name: "UNUSED", allowedFor: [] },
		],
	},
	{ id: "test", name: "Again" },
	{ id: "Bad Id", name: "x" },
]);
const secrets = new Map([
	["TEST_PASSWORD", "s3cret!pass"],
	["API_TOKEN", "ghp_abcdefghijklmnop"],
]);

describe("environments", () => {
	it("keeps what is valid", () => {
		expect(test?.variables).toEqual({
			BASE_URL: "https://test.example.com",
			TEST_USER: "qa.user",
		});
		expect(test?.secrets.map((secret) => secret.name)).toEqual([
			"TEST_PASSWORD",
			"API_TOKEN",
			"UNUSED",
		]);
		expect(activeEnvironment(test ? [test] : [], "test")?.name).toBe("Test");
		expect(activeEnvironment(test ? [test] : [], "")).toBeNull();
	});

	it("fills a server's settings, and a secret only where it is allowed", () => {
		const filled = fillServer(
			server("playwright", {
				args: ["--base", "${env:BASE_URL}"],
				env: { PASS: "${secret:TEST_PASSWORD}", TOKEN: "${secret:API_TOKEN}", X: "${env:NOPE}" },
			}),
			test ?? null,
			secrets,
		);
		expect(filled.server.args).toEqual(["--base", "https://test.example.com"]);
		expect(filled.server.env).toEqual({ PASS: "s3cret!pass", TOKEN: "", X: "" });
		expect(filled.missing).toEqual(["API_TOKEN", "NOPE"]);
	});

	it("fills placeholders in a tool call for an allowed server, and refuses the others", () => {
		const input = {
			element: "#password",
			text: "{{secret:TEST_PASSWORD}}",
			nested: ["{{secret:API_TOKEN}}"],
		};
		const allowed = fillPlaceholders({ text: input.text }, "playwright", test ?? null, secrets);
		expect(allowed).toEqual({
			input: { text: "s3cret!pass" },
			used: ["TEST_PASSWORD"],
			denied: [],
		});
		const refused = fillPlaceholders(input, "playwright", test ?? null, secrets);
		expect(refused.denied).toEqual(["API_TOKEN"]);
	});

	it("masks a secret in what comes back", () => {
		expect(
			maskSecrets(
				{ content: [{ type: "text", text: "typed s3cret!pass into #password" }] },
				secrets,
			),
		).toEqual({
			content: [{ type: "text", text: "typed {{secret:TEST_PASSWORD}} into #password" }],
		});
	});

	it("tells the model the variables, and the secrets by name only", () => {
		const prompt = environmentPrompt(test ?? null);
		expect(prompt).toContain("BASE_URL = https://test.example.com");
		expect(prompt).toContain("{{secret:TEST_PASSWORD}} — for playwright");
		expect(prompt).not.toContain("s3cret");
		expect(prompt).not.toContain("UNUSED");
		expect(environmentPrompt(null)).toBe("");
	});

	it("finds secrets kept in plain text, and moves one to the environment", () => {
		expect(looksSecret("GITHUB_PERSONAL_ACCESS_TOKEN", "ghp_123456789")).toBe(true);
		expect(looksSecret("Authorization", "Bearer abcdefgh")).toBe(true);
		expect(looksSecret("BASE_URL", "https://x")).toBe(false);
		expect(looksSecret("TOKEN", "${secret:TOKEN}")).toBe(false);
		const servers = [
			server("github", { env: { GITHUB_TOKEN: "ghp_123456789" } }),
			server("jira", {
				transport: "http",
				headers: { Authorization: "Bearer abcdefgh" },
			}),
		];
		const found = plainSecrets(servers);
		expect(found).toEqual([
			{ server: "github", where: "env", key: "GITHUB_TOKEN" },
			{ server: "jira", where: "headers", key: "Authorization" },
		]);
		const moved = test === undefined ? null : moveToSecret(servers, test, found[1] as never);
		expect(moved?.value).toBe("abcdefgh");
		expect(moved?.name).toBe("JIRA_AUTHORIZATION");
		expect(moved?.servers[1]?.headers.Authorization).toBe("Bearer ${secret:JIRA_AUTHORIZATION}");
		expect(moved?.environment.secrets.at(-1)).toEqual({
			name: "JIRA_AUTHORIZATION",
			allowedFor: ["jira"],
		});
	});
});
