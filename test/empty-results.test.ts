import assert from "node:assert/strict";
import { test } from "node:test";
import { anatomy } from "../src/anatomy.ts";
import { emphasisView } from "../src/emphasis.ts";
import { courseHash, parseCourse } from "../src/inspect.ts";
import { languageView } from "../src/language.ts";
import { buildReport, renderHtml } from "../src/report.ts";
import { traceView } from "../src/trace.ts";

function html(content: string, partial = false, block: object = { id: "b1", type: "text", line: 3, data: { content } }) {
	const course = parseCourse(JSON.stringify(partial ? {
		ok: true, schema: "praxity-inspect/1", projectionVersion: 2, studioVersion: "synthetic", revision: "c".repeat(64), course: { title: "Pumps", locale: "en" },
		lessons: [{ file: "a.prax", title: "Pumps", sha256: "synthetic", narration: [], unlinkedNarration: [], unlinkedNarrationCount: 0, pages: [
			{ ref: "a/page/1", id: null, number: 1, title: "Valves", blocks: [{ ref: "a/1", parentRef: null, id: null, type: "text", location: { file: "a.prax", startLine: 3, endLine: 3 }, coverage: "text", texts: [{ ref: "a/1/text/content", role: "body", value: content, format: "html", location: { file: "a.prax", startLine: 3, endLine: 3 } }] }] },
		] }],
	} : {
		ok: true, schema: "praxity-inspect/0", studioVersion: "0.2.0", course: { title: "Pumps", locale: "en" },
		lessons: [{ file: "a.prax", title: "Pumps", sha256: "x", pages: [{ id: "p1", number: 1, title: "Valves", blocks: [block] }] }],
	}));
	const shape = anatomy(course);
	return renderHtml(buildReport(course.course, { schema: course.schema, studioVersion: course.studioVersion }, courseHash(course), shape, traceView(course, shape.lessons, {}), languageView(course), emphasisView(course)));
}

const view = (page: string, id: string) => page.match(new RegExp(`<div class="view" id="view-${id}" data-view="${id}">[\\s\\S]*?\\n</div>`))?.[0] ?? "";

test("a measured empty Acronyms or Emphasis view keeps its heading and says nothing was found, without a question, table, chart, guidance or controls", () => {
	const page = html("<p>Close the valve before you open the drain.</p>");
	for (const [id, title, message] of [["acronyms", "Acronyms", "No acronyms found."], ["emphasis", "Emphasis", "No emphasised text found."]]) {
		assert.equal(view(page, id!), `<div class="view" id="view-${id}" data-view="${id}">\n<div class="view-head"><h3>${title}</h3></div>\n<p class="rule">${message}</p>\n</div>`);
	}
	assert.match(page, /<a [^>]*href="#view-acronyms"[^>]*>/);
	assert.match(page, /<a [^>]*href="#view-emphasis"[^>]*>/);
});

test("an empty Acronyms or Emphasis result says when Trace read only part of the text, or found none to read", () => {
	const partial = html("<p>Close the valve before you open the drain.</p>", true);
	assert.match(view(partial, "acronyms"), /<p class="rule">No acronyms found in the text Trace could read \(see <a href="#coverage">coverage note<\/a>\)\.<\/p>/);
	assert.match(view(partial, "emphasis"), /<p class="rule">No emphasised text found in the text Trace could read \(see <a href="#coverage">coverage note<\/a>\)\.<\/p>/);
	const blank = html("");
	assert.match(view(blank, "acronyms"), /<p class="rule">Trace found no text to check for acronyms\.<\/p>/);
	assert.match(view(blank, "emphasis"), /<p class="rule">Trace found no on-screen text to check for emphasis\.<\/p>/);
});

test("a quiz-only course with no acronyms says none were found, not that it had no text to check", () => {
	const quiz = (question: string) => html("", false, { id: "b1", type: "assessment", line: 3, data: { question, assessmentType: "single", options: [{ text: "Close the valve", correct: true }, { text: "Open the drain", correct: false }] } });
	assert.match(view(quiz("Which step comes first?"), "acronyms"), /<p class="rule">No acronyms found\.<\/p>/);
	assert.match(view(quiz("Which PPE comes first?"), "acronyms"), /<th scope="row"[^>]*>PPE<\/th>/);
});

test("Acronyms and Emphasis with results keep their question, table and method", () => {
	const page = html("<p>Close the <strong>valve</strong> before the PSV check.</p>");
	for (const id of ["acronyms", "emphasis"]) {
		const shown = view(page, id);
		assert.match(shown, /<p class="view-question">/);
		assert.match(shown, /<table/);
		assert.match(shown, /<details class="method">/);
	}
	assert.match(view(page, "acronyms"), /<th scope="row"[^>]*>PSV<\/th>/);
});
