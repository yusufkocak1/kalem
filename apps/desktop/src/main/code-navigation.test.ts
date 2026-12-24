import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { extension } from "../shared/paths.js";
import type { CodeProject } from "./code-navigation.js";
import { followSymbol, workspaceProject } from "./code-navigation.js";
import { WorkspaceIndexes } from "./workspace-tools.js";

/** A project in memory. `«name»` marks where a name is followed from; it is taken out of the text. */
function project(files: Record<string, string>): {
	follow(): Promise<string[]>;
	kind(): Promise<string | undefined>;
} {
	let from = { path: "", text: "", offset: 0 };
	const texts = new Map<string, string>();
	for (const [path, marked] of Object.entries(files)) {
		const at = marked.indexOf("«");
		const text = marked.replace(/[«»]/g, "");
		texts.set(`/p/${path}`, text);
		if (at !== -1) from = { path: `/p/${path}`, text, offset: at + 1 };
	}
	const all = [...texts.keys()].map((path) => ({ path, relative: path.slice(3) }));
	const code: CodeProject = {
		files: async () => all,
		read: async (path) => texts.get(path) ?? null,
		withWord: async (word, extensions) =>
			all.filter(
				(file) => extensions.includes(extension(file.path)) && texts.get(file.path)?.includes(word),
			),
	};
	const ask = () => followSymbol(from, code);
	return {
		follow: async () =>
			((await ask())?.matches ?? []).map(
				(each) => `${each.relative}:${each.line} ${each.text.trim()}`,
			),
		kind: async () => (await ask())?.kind,
	};
}

const user = `package com.acme.model;

public class User extends Person implements Named {
	private String email;

	public User(String email) {
		this.email = email;
	}

	public String getEmail() {
		return email;
	}

	public void rename(String first) {}

	public void rename(String first, String last) {}
}
`;
const person = `package com.acme.model;

public abstract class Person {
	protected int age;
	public int getAge() { return age; }
}
`;
const otherUser =
	"package com.other;\n\npublic class User {\n\tpublic String getEmail() { return null; }\n}\n";

const java = (body: string, more: Record<string, string> = {}) =>
	project({
		"src/com/other/User.java": otherUser,
		"src/com/acme/model/User.java": user,
		"src/com/acme/model/Person.java": person,
		"src/com/acme/App.java": `package com.acme;

import com.acme.model.User;
import java.util.List;

public class App {
	private final User owner = null;

${body}
}
`,
		...more,
	});

describe("following a name in Java", () => {
	it("goes to the imported class, not to another of the same name", async () => {
		expect(await java("	«User» found;").follow()).toEqual([
			"src/com/acme/model/User.java:3 public class User extends Person implements Named {",
		]);
	});

	it("goes to a method of the receiver's type, and to the one inherited", async () => {
		expect(await java("	void run() { owner.«getEmail»(); }").follow()).toEqual([
			"src/com/acme/model/User.java:10 public String getEmail() {",
		]);
		expect(
			await java("	void run(List<User> all) { for (User u : all) u.«getAge»(); }").follow(),
		).toEqual(["src/com/acme/model/Person.java:5 public int getAge() { return age; }"]);
	});

	it("follows a chain of calls by what each gives back", async () => {
		expect(
			await java(
				"	User first() { return owner; }\n	void run() { first().«getEmail»(); }",
			).follow(),
		).toEqual(["src/com/acme/model/User.java:10 public String getEmail() {"]);
		expect(await java('	void run() { var u = new User("a"); u.«getEmail»(); }').follow()).toEqual([
			"src/com/acme/model/User.java:10 public String getEmail() {",
		]);
	});

	it("picks the overload that takes as many values", async () => {
		expect(await java('	void run() { owner.«rename»("a(,", "b"); }').follow()).toEqual([
			"src/com/acme/model/User.java:16 public void rename(String first, String last) {}",
		]);
	});

	it("finds nothing for a library's method, though the project has one of the same name", async () => {
		expect(await java("	void run(List<User> all) { all.«getEmail»(); }").follow()).toEqual([]);
	});

	it("tells a local name from a field and from another method's", async () => {
		const body = `	int total;
	void a(int total) { total++; }
	void b() { «total»++; }
	void c() { int total = 1; }`;
		expect(await java(body).follow()).toEqual(["src/com/acme/App.java:9 int total;"]);
		const local = body
			.replace("«total»++; }", "total++; }")
			.replace("{ total++; }", "{ «total»++; }");
		expect(await java(local).follow()).toEqual([
			"src/com/acme/App.java:10 void a(int total) { total++; }",
		]);
	});

	it("goes to the field behind a method Lombok writes", async () => {
		const files = {
			"src/com/acme/Order.java":
				"package com.acme;\n\n@Data\npublic class Order {\n\tprivate String code;\n}\n",
		};
		expect(await java("	void run(Order o) { o.«getCode»(); }", files).follow()).toEqual([
			"src/com/acme/Order.java:5 private String code;",
		]);
	});

	it("goes to an enum's constant", async () => {
		const files = {
			"src/com/acme/State.java":
				'package com.acme;\n\npublic enum State {\n\tOPEN("a"),\n\tCLOSED("b");\n\tState(String s) {}\n}\n',
		};
		expect(await java("	State s = State.«CLOSED»;", files).follow()).toEqual([
			'src/com/acme/State.java:5 CLOSED("b");',
		]);
	});

	it("lists where a method is used, leaving out comments, strings and declarations", async () => {
		const used = project({
			"a/User.java": "class User {\n\tString «getEmail»() { return null; }\n}\n",
			"a/App.java":
				'class App {\n\t// getEmail()\n\tString s = "getEmail()";\n\tvoid run(User u) {\n\t\tu.getEmail();\n\t}\n}\n',
			"a/Mail.java": "import a.User;\nclass Mail {\n\tMail(User u) { send(u.getEmail()); }\n}\n",
		});
		expect(await used.kind()).toBe("usages");
		expect(await used.follow()).toEqual([
			"a/App.java:5 u.getEmail();",
			"a/Mail.java:3 Mail(User u) { send(u.getEmail()); }",
		]);
	});

	it("lists a class's uses without its imports, and a local's only in its method", async () => {
		const used = project({
			"a/User.java": "package a;\nclass «User» {\n\tUser() {}\n}\n",
			"b/App.java": "import a.User;\nclass App {\n\tUser u = new User();\n}\n",
		});
		expect(await used.follow()).toEqual([
			"b/App.java:3 User u = new User();",
			"b/App.java:3 User u = new User();",
		]);
		const local = project({
			"A.java":
				"class A {\n\tvoid a() {\n\t\tint «n» = 1;\n\t\tn++;\n\t}\n\tvoid b(int n) { n++; }\n}\n",
		});
		expect(await local.follow()).toEqual(["A.java:4 n++;"]);
	});
});

describe("following a name in scripts and pages", () => {
	const api = `export const load = async (id: string) => id;
export function save(user: User): void {}
export default class Client {
	send(body: string) {}
}
export interface User { name: string }
`;

	it("goes through imports: named, renamed, default, passed on, and by an alias", async () => {
		const shared = { "src/api/client.ts": api, "src/api/index.ts": 'export * from "./client";\n' };
		const from = (text: string) => project({ ...shared, "src/pages/home.ts": text }).follow();
		expect(await from('import { save } from "../api/client.js";\n«save»(u);\n')).toEqual([
			"src/api/client.ts:2 export function save(user: User): void {}",
		]);
		expect(await from('import { load as get } from "@/api";\n«get»("1");\n')).toEqual([
			"src/api/client.ts:1 export const load = async (id: string) => id;",
		]);
		expect(await from('import Api from "../api/client";\nnew «Api»();\n')).toEqual([
			"src/api/client.ts:3 export default class Client {",
		]);
		expect(await from('import { save } from "../«api»/client";\n')).toEqual([
			"src/api/client.ts:1 export const load = async (id: string) => id;",
		]);
		expect(await from('import { useState } from "react";\n«useState»();\n')).toEqual([]);
	});

	it("prefers a local name, and knows a function's parameters", async () => {
		const text = "const n = 1;\nfunction f(n) {\n\treturn «n» + 1;\n}\nconst g = (x) => x + n;\n";
		expect(await project({ "a.js": text }).follow()).toEqual(["a.js:2 function f(n) {"]);
		expect(
			await project({ "a.js": text.replace("«n»", "n").replace("x + n", "x + «n»") }).follow(),
		).toEqual(["a.js:1 const n = 1;"]);
		expect(
			await project({ "a.js": "list.map((item) => {\n\tuse(«item»);\n});\n" }).follow(),
		).toEqual(["a.js:1 list.map((item) => {"]);
	});

	it("goes from a Vue template to its script, and from a component's tag to its file", async () => {
		const files = {
			"src/UserCard.vue": "<template><p>it's</p></template>\n",
			"src/App.vue": `<template>
	<UserCard @click="open" />
	<p>{{ title }}</p>
</template>
<script>
import UserCard from "./UserCard.vue";
export default {
	data() { return { title: "a" }; },
	methods: {
		open() { this.title = "b"; },
	},
};
</script>
`,
		};
		const at = (from: string, to: string) =>
			project({ ...files, "src/App.vue": files["src/App.vue"].replace(from, to) }).follow();
		expect(await at('@click="open"', '@click="«open»"')).toEqual([
			'src/App.vue:10 open() { this.title = "b"; },',
		]);
		expect(await at("{{ title }}", "{{ «title» }}")).toEqual([
			'src/App.vue:8 data() { return { title: "a" }; },',
		]);
		expect(await at("<UserCard", "<«UserCard»")).toEqual([
			"src/UserCard.vue:1 <template><p>it's</p></template>",
		]);
	});

	it("lists every method of a name when the object is not known", async () => {
		const files = {
			"a.ts": "class A {\n\trun() {\n\t}\n}\n",
			"b.ts": "class B {\n\tasync run(): Promise<void> {\n\t}\n}\n",
			"c.ts": "function go(x) {\n\tx.«run»();\n}\n",
		};
		expect(await project(files).follow()).toEqual([
			"a.ts:2 run() {",
			"b.ts:2 async run(): Promise<void> {",
		]);
	});

	it("finds an exported name's uses, in templates of strings too", async () => {
		const files = {
			"a.ts": "export const «title» = 1;\n",
			"b.ts": 'import { title } from "./a";\n// title\nshow(`x ${title} title`);\n',
		};
		expect(await project(files).follow()).toEqual(["b.ts:3 show(`x ${title} title`);"]);
	});
});

describe("the open folders as a project", () => {
	const made: string[] = [];
	afterAll(() => Promise.all(made.map((folder) => rm(folder, { recursive: true, force: true }))));

	it("follows a name to another file, and only within the file outside the folders", async () => {
		const root = await mkdtemp(join(tmpdir(), "kalem-code-"));
		made.push(root);
		const files = {
			"src/Şube.java": "class Şube {\n\tvoid aç() {}\n}\n",
			"src/App.java": "class App {\r\n\tvoid run(Şube s) { s.aç(); }\r\n}\r\n",
		};
		for (const [path, text] of Object.entries(files)) {
			await mkdir(dirname(join(root, path)), { recursive: true });
			await writeFile(join(root, path), text);
		}
		const path = join(root, "src/App.java");
		const text = files["src/App.java"].replace(/\r\n/g, "\n");
		const query = { path, text, offset: text.indexOf("aç") };
		const inside = await followSymbol(
			query,
			workspaceProject([root], new WorkspaceIndexes(), path),
		);
		expect(inside).toMatchObject({
			searched: true,
			matches: [{ relative: "src/Şube.java", line: 2, column: 6, length: 2 }],
		});
		const outside = await followSymbol(query, workspaceProject([], new WorkspaceIndexes(), path));
		expect(outside).toMatchObject({ searched: false, matches: [] });
	});
});
