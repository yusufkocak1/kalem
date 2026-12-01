import { describe, expect, it } from "vitest";
import {
	assignedBugsJql,
	bugTypeIds,
	bugWatchStateOf,
	fieldNamesOf,
	linkedBugsOf,
	markSeen,
	mergeBugs,
	nextBugState,
	ownedIssuesJql,
	peopleFieldClauses,
} from "./jira-bug-watch.js";

const linked = (key: string, type: string, category = "new") => ({
	key,
	fields: {
		summary: `${key} summary`,
		issuetype: { id: type === "Bug" ? "1" : "3", name: type },
		status: { statusCategory: { key: category } },
	},
});

describe("jira bug watch", () => {
	it("finds the bug types and the people fields", () => {
		expect(
			bugTypeIds([
				{ id: "1", name: "Bug" },
				{ id: "2", name: "Hata" },
				{ id: "3", name: "Task" },
			]),
		).toEqual(["1", "2"]);
		expect(
			peopleFieldClauses(
				[
					{ id: "customfield_10050", name: "Developer", custom: true, schema: { type: "user" } },
					{
						id: "customfield_10051",
						name: "Analist",
						custom: true,
						schema: { type: "array", items: "user" },
					},
					{ id: "customfield_10052", name: "Tester", custom: true, schema: { type: "user" } },
					{ id: "customfield_10053", name: "Developer", custom: true, schema: { type: "string" } },
				],
				fieldNamesOf(" developer , ANALIST,"),
			),
		).toEqual(["cf[10050]", "cf[10051]"]);
	});

	it("writes the queries", () => {
		expect(assignedBugsJql(["1", "2"])).toBe(
			"assignee = currentUser() AND issuetype in (1, 2) AND resolution = Unresolved",
		);
		expect(ownedIssuesJql(["cf[10050]", "cf[10051]"], false)).toBe(
			"(cf[10050] in (currentUser()) OR cf[10051] in (currentUser())) AND updated >= -30d",
		);
		expect(ownedIssuesJql(["cf[10050]"], true)).toBe(
			"(cf[10050] in (currentUser()) OR watcher = currentUser()) AND updated >= -30d",
		);
		expect(ownedIssuesJql([], false)).toBeNull();
	});

	it("keeps the open bugs linked to the user's issues", () => {
		const issues = [
			{
				key: "APP-1",
				fields: {
					issuelinks: [
						{ inwardIssue: linked("APP-10", "Bug") },
						{ outwardIssue: linked("APP-11", "Task") },
						{ outwardIssue: linked("APP-12", "Bug", "done") },
					],
				},
			},
			{ key: "APP-2", fields: { issuelinks: [{ outwardIssue: linked("APP-10", "Bug") }] } },
		];
		expect(linkedBugsOf(issues, ["1"])).toEqual([
			{ key: "APP-10", summary: "APP-10 summary", via: "APP-1" },
		]);
	});

	it("announces each new bug once and counts it until opened", () => {
		const bug = (key: string) => ({ key, summary: "", via: null });
		const first = nextBugState(null, [bug("A-1")]);
		expect(first.fresh).toEqual([]);
		const second = nextBugState(first.state, mergeBugs([bug("A-1"), bug("A-2")], [bug("A-2")]));
		expect(second.fresh.map((each) => each.key)).toEqual(["A-2"]);
		expect(second.state.unseen).toEqual(["A-2"]);
		const third = nextBugState(second.state, [bug("A-1"), bug("A-2"), bug("A-3")]);
		expect(third.fresh.map((each) => each.key)).toEqual(["A-3"]);
		expect(third.state.unseen).toEqual(["A-2", "A-3"]);
		expect(markSeen(third.state, ["A-2"]).unseen).toEqual(["A-3"]);
		expect(nextBugState(third.state, [bug("A-1")]).state.unseen).toEqual([]);
	});

	it("reads a kept state", () => {
		expect(bugWatchStateOf({ known: ["A-1", "bad", 3], unseen: ["A-1"] })).toEqual({
			known: ["A-1"],
			unseen: ["A-1"],
		});
		expect(bugWatchStateOf(null)).toBeNull();
	});
});
