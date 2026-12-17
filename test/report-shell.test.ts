import assert from "node:assert/strict";
import { previewText } from "../src/text.ts";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { anatomy } from "../src/anatomy.ts";
import { emphasisView, renderEmphasis } from "../src/emphasis.ts";
import { courseHash, parseCourse } from "../src/inspect.ts";
import { languageView } from "../src/language.ts";
import { lessonHeading, where } from "../src/places.ts";
import { buildReport, renderHtml } from "../src/report.ts";
import { FLOW_SCRIPT } from "../src/flow.ts";
import { MODES_SCRIPT, reflowTables } from "../src/modes.ts";
import { SCROLL_HINT_SCRIPT } from "../src/scrollhint.ts";
import { THEME_SCRIPT } from "../src/theme.ts";
import { traceView } from "../src/trace.ts";

const course = parseCourse(readFileSync(new URL("fixtures/examples.inspect.json", import.meta.url), "utf8"));
const shape = anatomy(course);
const report = buildReport(
	course.course, { schema: course.schema, studioVersion: course.studioVersion }, courseHash(course), shape,
	traceView(course, shape.lessons, {}), languageView(course), emphasisView(course),
);
const html = renderHtml(report);

test("every report table has its own nonempty caption", async () => {
	const { parse } = await import("parse5");
	type Node = import("parse5").DefaultTreeAdapterMap["node"];
	const text = (node: Node): string => "value" in node ? node.value : "childNodes" in node ? node.childNodes.map(text).join("") : "";
	let tables = 0;
	function walk(node: Node) {
		if ("tagName" in node && node.tagName === "table") {
			tables++;
			const caption = node.childNodes.find(child => "tagName" in child && child.tagName === "caption");
			assert.ok(caption && text(caption).trim(), `Table ${tables} needs a caption`);
		}
		if ("childNodes" in node) node.childNodes.forEach(walk);
	}
	walk(parse(html));
	assert.ok(tables > 5, "Exercise the report's table views");
});

test("reflowed tables keep explicit roles and label each cell by its logical column", () => {
	const head = `<thead><tr><th scope="colgroup" colspan="2">Now</th><th scope="col" rowspan="2">Total<br>"s"</th></tr><tr><th scope="col">Lesson</th><th scope="col">Channel</th></tr></thead>`;
	const body = `<tbody><tr><th scope="rowgroup" rowspan="2">L1</th><th scope="row">On screen</th><td class="num">3</td></tr><tr><th scope="row">Narration</th><td>4</td></tr></tbody><tbody><tr><td colspan="2">Both</td><td>7</td></tr><tr><td colspan="3">A note across the row</td></tr></tbody>`;
	const chart = `<table aria-hidden="true"><tbody><tr><td>1</td></tr></tbody></table>`;
	assert.equal(
		reflowTables(`<p>Before</p><table class="t"><caption>Totals</caption>${head}${body}</table>${chart}`),
		`<p>Before</p><table class="t" role="table"><caption>Totals</caption>` +
			`<thead role="rowgroup"><tr role="row"><th scope="colgroup" colspan="2" role="columnheader">Now</th><th scope="col" rowspan="2" role="columnheader">Total<br>"s"</th></tr><tr role="row"><th scope="col" role="columnheader">Lesson</th><th scope="col" role="columnheader">Channel</th></tr></thead>` +
			`<tbody role="rowgroup"><tr role="row"><th scope="rowgroup" rowspan="2" role="rowheader" data-label="Now · Lesson">L1</th><th scope="row" role="rowheader" data-label="Now · Channel">On screen</th><td class="num" role="cell" data-label="Total &#34;s&#34;">3</td></tr>` +
			`<tr role="row"><th scope="row" role="rowheader" data-label="Now · Channel">Narration</th><td role="cell" data-label="Total &#34;s&#34;">4</td></tr></tbody>` +
			`<tbody role="rowgroup"><tr role="row"><td colspan="2" role="cell" data-label="Now">Both</td><td role="cell" data-label="Total &#34;s&#34;">7</td></tr><tr role="row"><td colspan="3" role="cell">A note across the row</td></tr></tbody></table>${chart}`,
	);
	assert.equal(reflowTables("<p>No tables</p>"), "<p>No tables</p>");
	assert.throws(() => reflowTables(`<table><tbody><tr><td data-label="Mine">1</td></tr></tbody></table>`), /reflowTables owns data-label/);
});

test("every Table-mode cell carries its column label and one shared rule stacks them", async () => {
	const { parse } = await import("parse5");
	type Node = import("parse5").DefaultTreeAdapterMap["node"];
	type Element = import("parse5").DefaultTreeAdapterMap["element"];
	const attr = (node: Element, name: string) => node.attrs.find((item) => item.name === name)?.value;
	const tables: Element[] = [];
	(function walk(node: Node, chart: boolean) {
		const element = "tagName" in node ? node : null;
		const inChart = chart || (element !== null && (attr(element, "class") === "mode-chart" || attr(element, "aria-hidden") === "true"));
		if (element?.tagName === "table" && !inChart) tables.push(element);
		if ("childNodes" in node) node.childNodes.forEach((child) => walk(child, inChart));
	})(parse(html), false);
	assert.ok(tables.length > 5, "Exercise the report's table views");
	for (const table of tables) {
		assert.equal(attr(table, "role"), "table");
		const cells = table.childNodes.filter((node): node is Element => "tagName" in node && node.tagName === "tbody")
			.flatMap((body) => body.childNodes.filter((node): node is Element => "tagName" in node))
			.flatMap((row) => row.childNodes.filter((node): node is Element => "tagName" in node && (node.tagName === "td" || node.tagName === "th")));
		for (const cell of cells) {
			assert.equal(attr(cell, "role"), cell.tagName === "th" ? "rowheader" : "cell");
			if (!attr(cell, "colspan")) assert.ok(attr(cell, "data-label"), `${attr(table, "class")} body cell needs a column label`);
		}
	}
	assert.equal(html.split(`content:attr(data-label) ": " / ""`).length - 1, 1);
	assert.doesNotMatch(html, /thead\{position:absolute/);
});

test("each inlined browser script parses", () => {
	for (const script of [FLOW_SCRIPT, MODES_SCRIPT, SCROLL_HINT_SCRIPT, THEME_SCRIPT]) {
		assert.doesNotThrow(() => new Function(script));
	}
	const pageScripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1] ?? "");
	for (const script of pageScripts) assert.doesNotThrow(() => new Function(script));
});

test("page previews use lesson.page keys and include the page's text and activity counts", () => {
	const json = html.match(/<script type="application\/json" id="page-previews">([^<]*)<\/script>/)?.[1];
	assert.ok(json);
	const previews = JSON.parse(json);
	assert.equal(previews["1.1"].title, course.lessons[0]?.pages[0]?.title);
	const lines = shape.lessons[0]?.pace[0]?.preview?.lines.map((line) => line.text).join(" ") ?? "";
	assert.equal(lines.includes("This short course introduces"), true);
	assert.equal(shape.lessons[2]?.pace[0]?.preview?.checks, 3);
	assert.equal((shape.lessons[1]?.pace[0]?.preview?.activities ?? 0) > 0, true);
	assert.ok(lines.length <= 320);
	assert.equal(previewText("one two three", 8), "one two…");
	assert.equal(previewText("verylongword", 6), "…");
});

test("where labels link to the page's row in Pages, with a pointer preview and source", () => {
	const label = where({ ref: { lesson: 3, lessonTitle: "Lesson", page: 9, file: "lesson.prax", line: 14, position: 0 } }, "ref");
	assert.match(label, /data-page="3\.9"/);
	assert.doesNotMatch(label, /tabindex/);
	assert.match(label, /title="Lesson, page 9 · lesson\.prax:14"/);
	assert.match(label, /^<a href="#pages-3\.9" [^>]*>3\.9<\/a>$/);
});

test("contents rail lists every section and view drawn, each linking to one element in page order", async () => {
	const { presentViews } = await import("../src/sections.ts");
	const nav = html.match(/<nav class="views"[^>]*>([\s\S]*?)<\/nav>/)?.[1] ?? "";
	const links = [...nav.matchAll(/href="#([^"]+)"/g)].map((match) => match[1] ?? "");
	for (const link of links) assert.equal(html.split(`id="${link}"`).length - 1, 1, link);
	const positions = links.map((link) => html.indexOf(`id="${link}"`));
	assert.deepEqual(positions, [...positions].sort((a, b) => a - b), "the rail follows page order");
	const viewAnchors = presentViews(report).filter((id) => id !== "page-review").map((id) => html.match(new RegExp(`id="view-${id}"[^>]*>\\s*<div class="view-head"><h[23](?: id="([^"]+)")?`))?.[1] ?? `view-${id}`);
	assert.deepEqual(links.filter((link) => viewAnchors.includes(link)), viewAnchors);
	assert.equal(links[0], "trace");
	assert.doesNotMatch(nav, /Comments|Comment|comments-title/);
	assert.match(html, /<nav class="views" aria-label="Contents">/);
	assert.match(nav, /<a class="sub"/);
	assert.match(nav, /aria-label="Anatomy"/);
});

test("pace has one course-wide cumulative chart and running totals in its table", () => {
	const first = shape.lessons[0]?.pace[0];
	const second = shape.lessons[0]?.pace[1];
	assert.ok(first && second);
	const totalReading = Math.round(first.readingSeconds + second.readingSeconds);
	const totalNarration = Math.round(first.narrationSeconds + second.narrationSeconds);
	assert.match(html, /data-mode="page"/);
	assert.match(html, /name="pace-view" value="cumulative"/);
	const cumulative = html.split('data-mode="cumulative"')[1]?.split('<div class="mode-table">')[0] ?? "";
	const wholeCourse = cumulative.split('data-lesson="all">')[1]?.split('<div class="lesson-variant"')[0] ?? "";
	assert.equal((wholeCourse.match(/<svg /g) ?? []).length, 1);
	assert.match(cumulative, /class="lesson-variant" data-lesson="2" hidden/);
	assert.match(cumulative, /class="axis-label"[^>]*>minutes so far<\/text>/);
	assert.match(cumulative, /L2<\/text>/);
	const narrated = renderHtml({ ...report, anatomy: report.anatomy.map((lesson, lessonIndex) => ({ ...lesson, pace: lesson.pace.map((page, pageIndex) => ({
		...page,
		narrationSeconds: lessonIndex === 0 && pageIndex === 0 ? 60 : lessonIndex === 0 && pageIndex === 1 ? 30 : 0,
		estimatedNarrationSeconds: lessonIndex === 0 && pageIndex === 1 ? 30 : 0,
	})) })) });
	const narratedCumulative = narrated.split('data-mode="cumulative"')[1]?.split('<div class="mode-table">')[0] ?? "";
	assert.match(narratedCumulative, /class="cumulative-narration estimated"/);
	assert.match(narratedCumulative, /class="cumulative-narration"/);
	assert.match(cumulative, /Narration, dashed where estimated from a script/);
	assert.doesNotMatch(cumulative, /Narration audio/);
	const perPage = html.split('data-mode="page"')[1]?.split('data-mode="cumulative"')[0] ?? "";
	assert.match(perPage, /<text class="page-label"[^>]*>L2<\/text>/);
	assert.match(html, /data-view="pace"/);
	assert.match(html, /data-view="anatomy"/);
	const paceHead = html.split('aria-label="Reading and narration time by page"')[1]?.split("</thead>")[0] ?? "";
	assert.deepEqual([...paceHead.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/g)].map((match) => match[1]!.replace(/<[^>]*>/g, "")), ["Page", "Where", "Words", "Reading (s)", "Narration total (s)", "Part of narration estimated from script (s)", "Reading so far (s)", "Narration so far (s)"]);
	assert.match(html, new RegExp(`<td class="num" role="cell" data-label="Reading so far \\(s\\)">${totalReading}</td><td class="num" role="cell" data-label="Narration so far \\(s\\)">${totalNarration}</td></tr>`));
	const nextLesson = shape.lessons[1];
	assert.ok(nextLesson?.pace[0]);
	const paceTable = html.split('aria-label="Reading and narration time by page"')[1] ?? "";
	const nextRow = paceTable.split(`data-page="2.${nextLesson.pace[0].number}"`)[1]?.split("</tr>")[0] ?? "";
	const courseReading = Math.round(shape.lessons[0]!.pace.reduce((sum, page) => sum + page.readingSeconds, nextLesson.pace[0].readingSeconds));
	const courseNarration = Math.round(shape.lessons[0]!.pace.reduce((sum, page) => sum + page.narrationSeconds, nextLesson.pace[0].narrationSeconds));
	assert.match(nextRow, new RegExp(`<td class="num" role="cell" data-label="Reading so far \\(s\\)">${courseReading}</td><td class="num" role="cell" data-label="Narration so far \\(s\\)">${courseNarration}</td>`));
});

test("anatomy summary stays in both modes and explore blocks are not activities", () => {
	const anatomyStart = html.indexOf('<div class="view" id="view-anatomy"');
	const summary = html.indexOf('aria-label="Lesson totals, with blocks by what learners do"', anatomyStart);
	const chartAt = html.indexOf('<div class="mode-chart">', anatomyStart);
	assert.ok(summary > anatomyStart && summary < chartAt);
	assert.match(html.slice(anatomyStart, chartAt), /Lesson totals/);
	assert.match(html.slice(anatomyStart, chartAt), /<th scope="col" class="num" role="columnheader"><abbr class="defined" tabindex="0" title="Content the learner opens[^"]*">Explore<\/abbr><\/th>/);
	assert.match(html.slice(chartAt), /<text class="lane"[^>]*>Explore<title>/);
	const sample = parseCourse(JSON.stringify({
		ok: true, schema: "praxity-inspect/0", studioVersion: "0.2.0", course: { title: "Roles", locale: "en" },
		lessons: [{ file: "roles.prax", title: "Roles", sha256: "x", pages: [{ id: "p1", number: 1, title: "Roles", blocks: [
			{ id: "a", type: "accordion", line: 1, data: { items: [{ title: "Open", content: "Read" }] } },
			{ id: "b", type: "assessment", line: 2, data: { question: "What do you think?" } },
			{ id: "c", type: "assessment", line: 3, data: { question: "Choose", options: [{ text: "Yes", correct: true }] } },
		] }] }],
	}));
	const page = anatomy(sample).lessons[0];
	assert.deepEqual(page?.marks.map((mark) => [mark.role, mark.knowledgeCheck]), [["explore", undefined], ["response", false], ["response", true]]);
	assert.deepEqual([page?.pace[0]?.preview?.activities, page?.pace[0]?.preview?.checks], [1, 1]);
});

test("lesson headings remove a repeated lesson prefix", () => {
	assert.equal(lessonHeading(1, "Lesson 1: Reading the Gauge"), "L1 · Reading the Gauge");
	assert.equal(lessonHeading(2, "Reading the Gauge"), "L2 · Reading the Gauge");
});

test("anatomy draws one course-wide grid with activity and knowledge-check rows", () => {
	const chart = html.split('data-view="anatomy"')[1]?.split('<div class="mode-table">')[0] ?? "";
	assert.match(chart, /class="bg activity l\d"/);
	assert.match(chart, /class="bg check l\d"/);
	const wholeCourse = chart.split('data-lesson="all">')[1]?.split('<div class="lesson-variant"')[0] ?? "";
	assert.equal((wholeCourse.match(/<svg [^>]*role="img"/g) ?? []).length, 1);
	assert.doesNotMatch(chart, /<rect class="bg [^>]*tabindex=/);
});

test("a view renders its heading row, an icon switch and both representations", async () => {
	const { viewBlock } = await import("../src/modes.ts");
	const html = viewBlock({ id: "pace", level: 2, headingId: "pace", title: "Pace", question: "How long?", chart: "<svg></svg>", table: "<table></table>" });
	assert.match(html, /<h2 id="pace">Pace<\/h2><p class="view-question">How long\?<\/p>/);
	assert.match(html, /name="mode-pace" value="chart" aria-label="Chart" checked/);
	assert.match(html, /<div class="mode-chart"><svg><\/svg><\/div>/);
	assert.match(html, /<div class="mode-table"><table role="table"><\/table><\/div>/);
	assert.doesNotMatch(viewBlock({ id: "t", level: 3, title: "T", table: "<table></table>" }), /seg-mode/);
});

test("heading rows keep title, question and controls as direct siblings, with the disclosures after the data", async () => {
	const { parseFragment } = await import("parse5");
	const { method, viewBlock } = await import("../src/modes.ts");
	const markup = viewBlock({ id: "anatomy", level: 3, title: "A title long enough to wrap", question: "What is here?", lead: `<p class="rule">One finding.</p>${method("<p>The counting rule.</p>")}`, chart: "<svg></svg>", table: "<table></table>", after: '<div class="rhythm"></div>' });
	const root = parseFragment(markup).childNodes[0]!;
	assert.ok("childNodes" in root);
	const head = root.childNodes.find((node) => "tagName" in node && node.tagName === "div");
	assert.ok(head && "childNodes" in head);
	const children = head.childNodes.filter((node) => "tagName" in node);
	assert.deepEqual(children.map((node) => node.tagName), ["h3", "p", "div"]);
	assert.equal(children[2]?.attrs.find(({ name }) => name === "class")?.value, "view-controls");
	assert.doesNotMatch(markup, /view-title/);
	assert.ok(markup.indexOf("One finding.") < markup.indexOf('class="mode-chart"'), "the lead stays above the data");
	assert.match(markup, /<div class="rhythm"><\/div><div class="view-notes"><details class="method"><summary>How this is counted<\/summary><p>The counting rule\.<\/p><\/details><details class="method guide"><summary>What to look for<\/summary>/, "both disclosures follow the data, in one row");
	const only = viewBlock({ id: "readability", level: 3, title: "Table only", lead: method("<p>Rule.</p>"), table: "<table></table>" });
	assert.ok(only.indexOf('class="mode-table only"') < only.indexOf('class="view-notes"'), "a table-only view's disclosures follow its table");
});

test("legend items keep symbol and label together", async () => {
	const { legend } = await import("../src/modes.ts");
	assert.equal(legend([["t-check", "Knowledge check"]]), '<p class="legend"><span class="legend-item"><span class="key t-check"></span><span>Knowledge check</span></span></p>');
});

test("an open question counts as an activity, not a knowledge check", async () => {
	const { isKnowledgeCheck } = await import("../src/anatomy.ts");
	const block = (data: Record<string, unknown>) => ({ id: "q", type: "assessment", line: 1, data });
	assert.equal(isKnowledgeCheck(block({ options: [{ text: "A", correct: true }, { text: "B" }] })), true);
	assert.equal(isKnowledgeCheck(block({ options: [{ text: "Agree" }, { text: "Disagree" }] })), false);
	assert.equal(isKnowledgeCheck(block({ placeholder: "Your reflection" })), false);
});

test("dark styles apply for a dark choice, or a dark system before any choice, never for a light choice", async () => {
	const { THEME_STYLE, themeable } = await import("../src/theme.ts");
	assert.match(html, /<button type="button" id="theme-toggle" class="icon-button" aria-label="Switch to dark mode" title="Switch to dark mode"><svg class="icon theme-moon"[^]*?<svg class="icon theme-sun"/);
	assert.doesNotMatch(html, /name="theme"/);
	assert.match(THEME_STYLE, /:root\[data-theme=dark\]\{color-scheme:dark\}/);
	const css = themeable(".a{color:black}@media (prefers-color-scheme:dark){.a,.b svg{color:white}.c{fill:red}}.d{x:1}");
	assert.equal(css, ".a{color:black}@media (prefers-color-scheme:dark){:root:not([data-theme=light]) .a,:root:not([data-theme=light]) .b svg{color:white}:root:not([data-theme=light]) .c{fill:red}}:root[data-theme=dark] .a,:root[data-theme=dark] .b svg{color:white}:root[data-theme=dark] .c{fill:red}.d{x:1}");
});

test("recommendations are tied to the report they were written from and link to its views", async () => {
	const { parseRecommendations, reportHash, PROMPT_VERSION } = await import("../src/recommendations.ts");
	assert.equal(PROMPT_VERSION, "recommendations/5");
	assert.equal(reportHash(JSON.parse(JSON.stringify(report))), reportHash(report));
	assert.equal(reportHash({ ...report, guides: { ...report.guides, pace: [] } }), reportHash(report), "editing a guide keeps answers valid");
	assert.notEqual(reportHash({ ...report, speakingWpm: report.speakingWpm + 1 }), reportHash(report));
	const item = (views: string[]) => ({ focus: "Look at pace", why: "Some pages run long.", views, refs: ["1.1.1"] });
	const answer = (hash: string, views = ["pace"]) => JSON.stringify({
		view: "recommendations", promptVersion: PROMPT_VERSION, courseHash: courseHash(course), reportHash: hash, model: "test",
		recommendations: [item(views), item(["anatomy"]), item(["trace"])],
	});
	assert.throws(() => parseRecommendations(answer("stale"), course, report), /different report/);
	assert.throws(() => parseRecommendations(answer(reportHash(report), ["evidence"]), course, report), /not a view in this report/);
	assert.throws(() => parseRecommendations(answer(reportHash(report), ["objectives"]), course, report), /not a view in this report/);
	for (const id of ["review", "longest"]) assert.throws(() => parseRecommendations(answer(reportHash(report), [id]), course, report), /not a view in this report/);
	const without = (change: (item: Record<string, unknown>) => void) => { const raw = JSON.parse(answer(reportHash(report))); change(raw.recommendations[1]); return JSON.stringify(raw); };
	assert.throws(() => parseRecommendations(without(item => { item.refs = []; }), course, report), /recommendations\[1\]\.refs must contain 1 to 6 refs/);
	assert.throws(() => parseRecommendations(without(item => { delete item.refs; }), course, report), /recommendations\[1\]\.refs must be an array/);
	assert.throws(() => parseRecommendations(without(item => { item.refs = ["9.9.9"]; }), course, report), /not a ref in this course/);
	assert.equal(parseRecommendations(without(item => { item.refs = ["1.1.1", "1.1.1", "1.1.1", "1.1.1", "1.1.1", "1.1.1"]; }), course, report).items[1]!.refs.length, 6);
	assert.throws(() => parseRecommendations(without(item => { item.refs = Array(7).fill("1.1.1"); }), course, report), /1 to 6 refs/);
	const recommendations = parseRecommendations(answer(reportHash(report)), course, report);
	const page = renderHtml({ ...report, recommendations });
	assert.match(page, /<h2 id="recommendations">Recommendations<\/h2>/);
	assert.match(page, /<a href="#view-pace">Pace<\/a>/);
	assert.match(page, /href="#recommendations"/);
});

test("the section list names every view once, and the report draws exactly the views it says are present", async () => {
	const { SECTIONS, presentViews } = await import("../src/sections.ts");
	const { VIEW_IDS } = await import("../src/guides.ts");
	const listed = SECTIONS.flatMap((section) => section.views.map((view) => view.id));
	assert.deepEqual([...listed].sort(), [...VIEW_IDS].sort());
	assert.equal(new Set(listed).size, listed.length);
	const drawn = [...html.matchAll(/<div class="view" id="view-([a-z-]+)"/g)].map((match) => match[1]);
	assert.deepEqual(drawn, presentViews(report).filter((id) => id !== "page-review"));
	assert.equal(html.split('id="view-page-review"').length - 1, presentViews(report).includes("page-review") ? 1 : 0, "Pages keeps the anchor that recommendations link to as page-review");
});

test("Pages rows name their lessons, so the lesson filter can hide them", () => {
	const trace = html.match(/<table class="blocks trace-table pages-table" role="table">[\s\S]*?<\/table>/)?.[0] ?? "";
	const traceRows = [...trace.matchAll(/<tr( [^>]*)?><th scope="row"[^>]*>/g)].map((match) => match[1] ?? "");
	assert.ok(traceRows.length > 3);
	for (const attributes of traceRows) assert.match(attributes, /data-lesson="[1-9]\d*"/);
});

test("every chart responds to the lesson filter: a per-lesson version or marks tagged with their lessons", () => {
	const emphasised = structuredClone(course);
	emphasised.lessons[0]!.pages[0]!.blocks.push({ id: "emphasis-chart", type: "text", line: 1, data: { content: "<strong>Bold</strong> text" } });
	const views = (html + renderEmphasis(emphasisView(emphasised))).split('<div class="view" id="view-').slice(1);
	let charts = 0;
	for (const view of views) {
		const id = view.slice(0, view.indexOf('"'));
		const chart = view.split('<div class="mode-chart">')[1]?.split('<div class="mode-table">')[0];
		if (!chart) continue;
		charts += 1;
		assert.match(chart, /class="lesson-variant"|data-page="\d+\.\d+"|data-lessons?="\d/, id);
	}
	assert.ok(charts >= 5);
});

test("emphasis colours do not share the segmented-control class", () => {
	const synthetic = structuredClone(course);
	synthetic.lessons[0]!.pages[0]!.blocks.push({ id: "emphasis-test", type: "text", line: 1, data: { content: '<strong>Bold</strong> <em>Italic</em> <mark>Highlight</mark> <span class="praxity-doodle">Doodle</span>' } });
	const bars = renderEmphasis(emphasisView(synthetic)).match(/<table class="emphasis-bars"[\s\S]*?<\/table>/)?.[0] ?? "";
	assert.match(bars, /class="emphasis-segment k-/);
	assert.doesNotMatch(bars, /class="seg\b/);
});

test("emphasis tables add an All phrases column only when more than one kind of emphasis is used", () => {
	const withBlock = (content: string) => {
		const synthetic = structuredClone(course);
		synthetic.lessons[0]!.pages[0]!.blocks.push({ id: "emphasis-kinds", type: "text", line: 1, data: { content } });
		return renderEmphasis(emphasisView(synthetic)).match(/<table class="blocks"[\s\S]*?<\/thead>/)?.[0] ?? "";
	};
	const bold = withBlock("<strong>Bold</strong> text");
	assert.match(bold, />Bold phrases<\/th>/);
	assert.doesNotMatch(bold, /All phrases/);
	assert.match(bold, />Emphasised words<\/th>/);
	assert.match(withBlock("<strong>Bold</strong> <em>Italic</em>"), />Bold phrases<\/th><th[^>]*>Italic phrases<\/th><th[^>]*>All phrases<\/th>/);
});

test("without model reviews, views say what is empty and why, and questions promise only what the report holds", async () => {
	const { alignmentView } = await import("../src/alignment-view.ts");
	const { conceptsView } = await import("../src/concepts-view.ts");
	const { visualsView } = await import("../src/visuals.ts");
	const { locateBlocks } = await import("../src/places.ts");
	assert.match(html, /<p class="rule">This report has no concepts review and no objective groups from an alignment review, so Pages shows no new concepts or objectives\. Your AI assistant can run these reviews with Trace\.<\/p>/);
	assert.match(html, /<p class="view-question">What is on each page\?<\/p>/);
	const traceGuideTerms = (page: string) => [...page.slice(page.indexOf('id="trace"'), page.indexOf("</section>", page.indexOf('id="trace"'))).matchAll(/<dt>([^<]*)<\/dt>/g)].map((match) => match[1]);
	const wording = ["A page with several wording counts at once", "Wording counts that come from a question", "Wording counts rising in later lessons"];
	assert.deepEqual(traceGuideTerms(html), ["Long runs of pages with no Practice or Review and summary mark", ...wording]);
	assert.match(html, /<p class="view-question">What does the course emphasise\?<\/p>/);
	assert.match(html, /data-label="Glossary tooltip">No<\/td>/);
	const refs = [1, 2, 3].map((lesson) => locateBlocks(course).find((block) => block.lessonNumber === lesson)!.ref);
	const alignment = alignmentView(course, {
		model: "synthetic", objectives: refs.map((ref, i) => ({ id: `O${i}`, text: `Explain idea ${i}`, ref, parent: null, fink: [] })),
		checks: [{ ref: refs[2]!, purpose: "knowledge", pre: false, objectives: ["O0"], support: [] }],
		overlaps: [], interpretation: [],
	});
	const concepts = conceptsView(course, { model: "synthetic", concepts: refs.map((ref, i) => ({ id: `C${i}`, name: `Idea ${i}`, prerequisites: [], occurrences: [{ ref, role: "defined" }] })), interpretation: [] });
	const visuals = visualsView(course, { model: "synthetic", opportunities: [{ ref: refs[0]!, channel: "screen", span: "Step one then step two", structure: "sequence", elements: ["One", "Two"], form: "Diagram", note: "Keep the order" }], interpretation: [] }, shape.lessons);
	const conceptsOnly = renderHtml(buildReport(course.course, { schema: course.schema, studioVersion: course.studioVersion }, courseHash(course), shape, traceView(course, shape.lessons, { concepts }), languageView(course), emphasisView(course)));
	assert.match(conceptsOnly, /<p class="rule">This report has no objective groups from an alignment review, so Pages shows no objectives\. Your AI assistant can run this review with Trace\.<\/p>/);
	assert.deepEqual(traceGuideTerms(conceptsOnly), ["New concepts bunched on a few pages", ...wording]);
	const reviewed = renderHtml({ ...buildReport(course.course, { schema: course.schema, studioVersion: course.studioVersion }, courseHash(course), shape, traceView(course, shape.lessons, { alignment, concepts }), languageView(course), emphasisView(course, concepts, alignment)), alignment, concepts, visuals });
	assert.doesNotMatch(reviewed, /This report has no|columns? (are|is) empty in Table mode/);
	assert.match(reviewed, /<p class="meta reviews"><strong>Reviews in this report\.<\/strong> Ran: Alignment, Concepts and Diagram opportunities\. Not run: Learner tasks, Terms and Confusable concepts\. Your AI assistant can run these with Trace\./);
	assert.deepEqual(traceGuideTerms(reviewed), ["Objectives stated but never practised or checked", "Long stretches of instruction with no activity or check", "New concepts bunched on a few pages", ...wording]);
	assert.match(reviewed, /<p class="view-question">What is on each page, and where is each objective stated, taught, practised and checked\?<\/p>/);
	assert.match(reviewed, /<p class="view-question">What does the course emphasise, and where could a diagram carry the text\?<\/p>/);
});

test("every view's data rows and list items carry explicit lesson information", async () => {
	const { parse } = await import("parse5");
	const { alignmentView } = await import("../src/alignment-view.ts");
	const { conceptsView } = await import("../src/concepts-view.ts");
	const { termsView } = await import("../src/terms.ts");
	const { visualsView } = await import("../src/visuals.ts");
	const { spacingView } = await import("../src/spacing.ts");
	const { availabilityView } = await import("../src/availability.ts");
	const { locateBlocks } = await import("../src/places.ts");
	const { presentViews } = await import("../src/sections.ts");
	const refs = [1, 2, 3].map((lesson) => locateBlocks(course).find((block) => block.lessonNumber === lesson)!.ref);
	const alignment = alignmentView(course, {
		model: "synthetic", objectives: refs.map((ref, i) => ({ id: `O${i}`, text: `Explain idea ${i}`, ref, parent: null, fink: [] })),
		checks: [{ ref: refs[2]!, purpose: "knowledge", pre: false, objectives: ["O0"], support: [] }],
		overlaps: [{ objectives: ["O0", "O1"], note: "Same idea" }], interpretation: [],
	});
	const concepts = conceptsView(course, { model: "synthetic", concepts: refs.map((ref, i) => ({ id: `C${i}`, name: `Idea ${i}`, prerequisites: i ? ["C0"] : [], occurrences: [{ ref, role: "defined" }] })), interpretation: [] });
	const terms = termsView(course, { model: "synthetic", flags: refs.map((ref) => ({ ref, channel: "screen", kind: "term", span: "Idea", note: "Needs a definition", explainedAt: null })), interpretation: [] });
	const visuals = visualsView(course, { model: "synthetic", opportunities: [{ ref: refs[0]!, channel: "screen", span: "Step one then step two", structure: "sequence", elements: ["One", "Two"], form: "Diagram", note: "Keep the order" }], interpretation: [] }, shape.lessons);
	const emphasised = structuredClone(course);
	emphasised.lessons[0]!.pages[0]!.blocks.push({ id: "emphasis-rows", type: "text", line: 1, data: { content: "<strong>Bold</strong> text" } });
	const allViews = { ...report, emphasis: emphasisView(emphasised), alignment, concepts, terms, visuals, spacing: spacingView(concepts, shape.lessons), availability: availabilityView(course, alignment, shape.lessons), distinctions: { model: "synthetic", pairs: [{ a: "One", b: "Two", why: "Similar words", stated: [refs[0]!], contrasted: [refs[2]!], checked: [] }], places: terms.places, interpretation: [] } };
	const seen = new Set<string>();
	let rows = 0;
	type Node = import("parse5").DefaultTreeAdapterMap["node"];
	function walk(node: Node, view = "", method = false, body = false) {
		const attrs = "attrs" in node ? Object.fromEntries(node.attrs.map(({ name, value }) => [name, value])) : {};
		const tag = "tagName" in node ? node.tagName : "";
		view = attrs["data-view"] ?? view;
		method ||= (attrs.class ?? "").split(" ").includes("method");
		body ||= tag === "tbody";
		if (view && !method && ((tag === "tr" && body) || tag === "li")) {
			rows++;
			seen.add(view);
			const lessons = attrs["data-lesson"] ?? attrs["data-lessons"];
			if (!(view === "terms" && lessons === "")) assert.match(lessons ?? "", /^[1-9]\d*(?: [1-9]\d*)*$/, `${view}: ${tag} lacks lessons`);
		}
		if ("childNodes" in node) for (const child of node.childNodes) walk(child, view, method, body);
	}
	walk(parse(renderHtml(allViews)));
	assert.ok(rows > 100);
	for (const id of presentViews(allViews).filter((id) => id !== "page-review")) assert.ok(seen.has(id), `${id} was not exercised`);
});

test("course and model text cannot add markup or script to report.html", async () => {
	const { alignmentView } = await import("../src/alignment-view.ts");
	const { conceptsView } = await import("../src/concepts-view.ts");
	const { termsView } = await import("../src/terms.ts");
	const { locateBlocks } = await import("../src/places.ts");
	const payload = `"'><img src=x onerror=alert(1)></script><script>alert(2)</script>`;
	const hostile = (value: unknown, key = ""): unknown => typeof value === "string"
		? (["title", "content", "text", "question", "label", "locale", "file", "narration"].includes(key) ? `${value}${payload}` : value)
		: Array.isArray(value) ? value.map((item) => hostile(item, key))
		: value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([name, item]) => [name, hostile(item, name)])) : value;
	const unsafe = parseCourse(JSON.stringify(hostile(JSON.parse(readFileSync(new URL("fixtures/examples.inspect.json", import.meta.url), "utf8")))));
	const unsafeShape = anatomy(unsafe);
	const refs = [1, 2, 3].map((lesson) => locateBlocks(unsafe).find((block) => block.lessonNumber === lesson)!.ref);
	const interpretation = [{ text: payload, refs: [refs[0]!] }];
	const alignment = alignmentView(unsafe, {
		model: payload, objectives: refs.map((ref, i) => ({ id: `O${i}`, text: `Explain ${payload}`, ref, parent: null, fink: [] })),
		checks: [{ ref: refs[2]!, purpose: "knowledge", pre: false, objectives: ["O0"], support: [] }],
		overlaps: [{ objectives: ["O0", "O1"], note: payload }], interpretation,
	});
	const concepts = conceptsView(unsafe, { model: payload, concepts: refs.map((ref, i) => ({ id: `C${i}`, name: `Idea ${payload}`, prerequisites: i ? ["C0"] : [], occurrences: [{ ref, role: "defined" }] })), interpretation });
	const terms = termsView(unsafe, { model: payload, flags: [{ ref: refs[0]!, channel: "screen", kind: "term", span: "Idea", note: payload, explainedAt: null }], interpretation });
	const page = renderHtml({
		...buildReport(unsafe.course, { schema: unsafe.schema, studioVersion: payload }, courseHash(unsafe), unsafeShape, traceView(unsafe, unsafeShape.lessons, { alignment, concepts }), languageView(unsafe), emphasisView(unsafe, concepts, alignment)),
		alignment, concepts, terms,
	});
	assert.ok(page.includes("&#60;img src=x"), "the payload reaches the page as text");
	assert.doesNotMatch(page, /<img src=x|<script>alert/);
});

test("the head keeps one meta line and the reviews in this report, and About this report holds the rest", (context) => {
	const directory = mkdtempSync(join(tmpdir(), "trace-head-"));
	context.after(() => rmSync(directory, { recursive: true, force: true }));
	const run = spawnSync(process.execPath, ["src/cli.ts", "report", "test/fixtures/lantern-marsh/inspect.json", "--out", directory], { encoding: "utf8" });
	assert.equal(run.status, 0, run.stderr);
	const page = readFileSync(join(directory, "report.html"), "utf8");
	const head = page.slice(page.indexOf('<div class="report-head">'), page.indexOf("</div>", page.indexOf('<div class="report-head">')));
	assert.equal([...head.matchAll(/<p class="meta">/g)].length, 2);
	assert.match(head, /<p class="meta">9 lessons, 37 pages\. Page numbers read lesson\.page: 3\.9 is lesson 3, page 9\.<\/p>\n<p class="meta">Word counts, block counts and times can be low, for the reasons in the <a href="#coverage">coverage note<\/a>\.<\/p>/);
	assert.match(head, /<p class="meta reviews"><strong>Reviews in this report\.<\/strong> Ran: none\. Not run: Alignment, Learner tasks, Concepts, Terms, Diagram opportunities and Confusable concepts\. Your AI assistant can run these with Trace\. Masked probe unavailable on all 8 banks \(English not confirmed\)\. See <a href="#item-cues">Item cues<\/a>\.<\/p>/);
	assert.doesNotMatch(head, /Coverage note|Read from Studio|source-evidence/);
	const about = page.slice(page.indexOf('<section class="about" aria-labelledby="about">'));
	assert.equal(page.lastIndexOf("<section"), page.indexOf('<section class="about" aria-labelledby="about">'), "About this report is the last section");
	assert.match(about, /<h2 id="about">About this report<\/h2>/);
	assert.match(about, /<div id="coverage"><p class="rule"><strong>Coverage note\.<\/strong>/);
	assert.match(about, /<summary>Media files, assessment groups and narration recordings<\/summary>[\s\S]*<h3 id="assessment-groups">Assessment groups<\/h3>/);
	assert.match(about, /<p class="meta">Read from Studio 0\.3\.0, course revision <code>0d6938468559<\/code>\.<\/p>/);
	assert.match(page, /<li><a class="" href="#about" aria-label="About this report"><span class="toc-label">About this report<\/span><\/a><\/li><\/ul><\/nav>/);
	assert.match(page, /A bank is an <a href="#assessment-groups">assessment group<\/a>/);
	assert.match(page, /Studio's recorded narration times, listed in <a href="#about">About this report<\/a> under Media files, assessment groups and narration recordings, are not used/);
	assert.doesNotMatch(page, /top of the report/);
	const exported = join(directory, "html");
	assert.equal(spawnSync(process.execPath, ["src/cli.ts", "report", "test/fixtures/html/studio", "--out", exported], { encoding: "utf8" }).status, 0);
	const fromHtml = readFileSync(join(exported, "report.html"), "utf8");
	assert.match(fromHtml, / Item-cue probes can&#39;t run on HTML exports\. Scripted checks and other model views still work\. For Studio courses, inspect with --schema 1\.<\/p>/);
	assert.match(fromHtml, /<p class="meta">Read from an HTML export, course revision <code>/);
});
