import type { Session } from "electron";
import { describe, expect, it, vi } from "vitest";
import type { Settings } from "../shared/bridge.js";
import { DEFAULT_SETTINGS } from "../shared/bridge.js";
import type { ConfluenceStore } from "./confluence-store.js";

vi.mock("electron", () => ({
	app: { on: vi.fn(), setProxy: vi.fn(async () => {}) },
	ipcMain: {},
	net: {},
	session: {
		defaultSession: { setProxy: vi.fn(async () => {}), closeAllConnections: vi.fn(async () => {}) },
	},
}));

const { ProxyManager } = await import("./proxy.js");

const store = {
	get: async () => ({ site: "proxy", username: "ayşe", token: "parola" }),
} as unknown as ConfluenceStore;

describe("a session of its own", () => {
	it("goes through the proxy in the settings, and follows it as it changes", async () => {
		let settings: Settings = {
			...DEFAULT_SETTINGS,
			proxyMode: "manual",
			proxyServer: "http://proxy.example:8080",
		};
		const proxy = new ProxyManager(store, () => settings);
		await proxy.start();
		const setProxy = vi.fn(async (_config: unknown) => {});
		await proxy.cover({ setProxy } as unknown as Session);
		expect(JSON.stringify(setProxy.mock.lastCall)).toContain("proxy.example:8080");

		settings = { ...settings, proxyServer: "http://other.example:3128" };
		await proxy.apply();
		expect(JSON.stringify(setProxy.mock.lastCall)).toContain("other.example:3128");
	});

	it("gives the proxy its login, until it keeps refusing it", async () => {
		const proxy = new ProxyManager(store, () => DEFAULT_SETTINGS);
		await proxy.start();
		const asked = { isProxy: true, host: "proxy.example", port: 8080 };
		expect(proxy.loginFor({ ...asked, isProxy: false })).toBeNull();
		const answers = [1, 2, 3, 4].map(() => proxy.loginFor(asked)?.username ?? null);
		expect(answers).toEqual(["ayşe", "ayşe", "ayşe", null]);
	});
});
