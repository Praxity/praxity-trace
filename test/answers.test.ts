import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { parseAlignment, PROMPT_VERSION as ALIGNMENT_VERSION } from "../src/alignment.ts";
import { parseConcepts, PROMPT_VERSION as CONCEPTS_VERSION } from "../src/concepts.ts";
import { parseDistinctions, PROMPT_VERSION as DISTINCTIONS_VERSION } from "../src/distinctions.ts";
import { courseHash, parseCourse } from "../src/inspect.ts";
import { parseRecommendations, PROMPT_VERSION as RECOMMENDATIONS_VERSION } from "../src/recommendations.ts";
import type { Report } from "../src/report.ts";
import { parseTasks, PROMPT_VERSION as TASKS_VERSION, TAXONOMY_VERSION } from "../src/tasks.ts";
import { parseTerms, PROMPT_VERSION as TERMS_VERSION } from "../src/terms.ts";
import { parseVisuals, PROMPT_VERSION as VISUALS_VERSION } from "../src/visuals.ts";

const course = parseCourse(await readFile(new URL("fixtures/lantern-marsh/inspect.json", import.meta.url), "utf8"));
const ASSESSMENTS = ["1.3.3", "2.3.3", "3.3.3", "4.3.3", "5.2.3", "6.3.3", "7.3.3", "8.3.3"];

test("every model view rejects a blank or example model name", () => {
	const views = [
		["alignment", ALIGNMENT_VERSION, (json: string) => parseAlignment(json, course)],
		["tasks", TASKS_VERSION, (json: string) => parseTasks(json, course)],
		["concepts", CONCEPTS_VERSION, (json: string) => parseConcepts(json, course)],
		["terms", TERMS_VERSION, (json: string) => parseTerms(json, course)],
		["visuals", VISUALS_VERSION, (json: string) => parseVisuals(json, course)],
		["distinctions", DISTINCTIONS_VERSION, (json: string) => parseDistinctions(json, course)],
		["recommendations", RECOMMENDATIONS_VERSION, (json: string) => parseRecommendations(json, course, {} as Report)],
	] as const;
	for (const [view, version, parse] of views) {
		for (const model of [undefined, "", "   ", "<your model name>", " <actual model> "]) {
			const json = JSON.stringify({ view, promptVersion: `${version}-projection-2`, taxonomyVersion: TAXONOMY_VERSION, courseHash: courseHash(course), model });
			assert.throws(() => parse(json), /model must name the actual model/, `${view} accepted ${JSON.stringify(model)}`);
		}
	}
});

const alignment = (checks: unknown[]) => JSON.stringify({ view: "alignment", promptVersion: `${ALIGNMENT_VERSION}-projection-2`, courseHash: courseHash(course), model: "claude-opus-5-5", objectives: [], checks, overlaps: [], interpretation: [] });
const check = (ref: string, purpose = "knowledge") => ({ ref, purpose, pre: false, objectives: [], support: [] });

test("alignment covers each assessment in the bundle inventory once and keeps extra reflections and worksheets", () => {
	const parsed = parseAlignment(alignment([...ASSESSMENTS.map(ref => check(ref)), check("1.2.5", "reflection"), check("2.2.4", "worksheet"), check("3.2.3", "reflection")]), course);
	assert.deepEqual(parsed.checks.map(item => item.ref), [...ASSESSMENTS, "1.2.5", "2.2.4", "3.2.3"]);
	assert.equal(parseAlignment(alignment(ASSESSMENTS.map((ref, i) => check(ref, i === 0 ? "reflection" : "survey"))), course).checks[0]!.purpose, "reflection");
	assert.throws(() => parseAlignment(alignment(ASSESSMENTS.slice(1).map(ref => check(ref))), course), /checks must list assessment 1\.3\.3 exactly once/);
	assert.throws(() => parseAlignment(alignment([...ASSESSMENTS.map(ref => check(ref)), check("8.3.3", "reflection")]), course), /checks must list assessment 8\.3\.3 exactly once/);
});

test("alignment rejects an answer that gives two objectives the same id", () => {
	const objective = (id: string, text: string) => ({ id, text, ref: "1.1.1" });
	const answer = (ids: string[]) => JSON.stringify({ ...JSON.parse(alignment(ASSESSMENTS.map(ref => check(ref)))), objectives: ids.map((id, i) => objective(id, `Objective ${i}`)) });
	assert.equal(parseAlignment(answer(["O1", "O2"]), course).objectives.length, 2);
	assert.throws(() => parseAlignment(answer(["O1", "O1"]), course), /objective ids must be unique/);
});
