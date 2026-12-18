import assert from "node:assert/strict";
import { test } from "node:test";
import { anatomy } from "../src/anatomy.ts";
import { emphasisView } from "../src/emphasis.ts";
import { courseHash, parseCourse } from "../src/inspect.ts";
import { itemCuesView } from "../src/item-cues.ts";
import { languageView } from "../src/language.ts";
import { buildReport, renderHtml } from "../src/report.ts";
import { traceView } from "../src/trace.ts";

const at = (line: number) => ({ file: "a.prax", startLine: line, endLine: line });
const text = (ref: string, html: string, line: number) => ({ ref, parentRef: null, id: null, type: "text", location: at(line), coverage: "text", texts: [{ ref: `${ref}/text/content`, role: "body", value: html, format: "html", location: at(line) }] });
const choice = (ref: string, stem: string, options: string[], line: number, selectionMode = "single") => ({
	ref, parentRef: null, id: null, type: "assessment", coverage: "text", location: at(line),
	texts: [{ ref: `${ref}/stem`, role: "prompt", format: "plain", value: stem, location: null }, ...options.map((value, j) => ({ ref: `${ref}/option/${j}`, role: "option", format: "plain", value, location: null }))],
	assessment: { responseType: "choice", correctness: "keyed", selectionMode, options: options.map((label, j) => ({ ref: `${ref}/response/${j}`, label, correct: selectionMode === "single" ? j === 0 : j < 2 })), scoring: { gradingMode: "none", scored: false, points: null, required: false, attempts: 0, feedbackMode: null } },
});
const page = (number: number, title: string, blocks: unknown[]) => ({ ref: `a/page/${number}`, id: null, number, title, blocks });

function report(locale: string, stem = "Which colour marks the drain?") {
	const course = parseCourse(JSON.stringify({
		ok: true, schema: "praxity-inspect/1", projectionVersion: 2, studioVersion: "synthetic", revision: "a".repeat(64), course: { title: "Pumps", locale },
		lessons: [{ file: "a.prax", title: "Pumps", sha256: "synthetic", narration: [], unlinkedNarration: [], unlinkedNarrationCount: 0, pages: [
			page(1, "Welcome", [text("a/1", "<p>Close the valve. Open the drain. Check the gauge. Read the label. Wear the gloves. Lock the panel. Test the alarm. Clear the floor. Note the time. Sign the sheet.</p>", 3)]),
			page(2, "Pump checks", [text("a/2", "<p>The pump is checked by the operator every morning before the first shift starts and before any valve on the main line is opened for the day by the crew on duty at the plant.</p><p>Each frobnicate needs a tag.</p>", 8)]),
			page(3, "Check", [choice("a/3", stem, ["Red", "Blue", " blue! ", "Violet"], 12)]),
			page(4, "Colours", [choice("a/4", "Which colours mark a drain?", ["Red", "Blue", "Green", "Violet"], 16, "multiple")]),
			page(5, "Sources", [text("a/5", "<p>Photo by a frobnicate archive.</p>", 20)]),
		] }],
	}));
	const shape = anatomy(course);
	return buildReport(course.course, { schema: course.schema, studioVersion: course.studioVersion }, courseHash(course), shape, traceView(course, shape.lessons, {}), languageView(course), emphasisView(course), { itemCues: itemCuesView(course) });
}

const pick = (records: ReturnType<typeof report>["pages"], keys: string[]) => records.map((record) => Object.fromEntries(keys.map((key) => [key, (record as unknown as Record<string, unknown>)[key]])));

test("Pages records hold each page's counts, separate measured zeros from counts that don't apply, and give the reason a count wasn't checked", () => {
	const { pages } = report("en");
	assert.deepEqual(pick(pages, ["page", "introduction", "practice", "line", "long", "passive", "rare", "itemsChecked", "cueToKey", "optionWording", "limits"]), [
		{ page: 1, introduction: true, practice: false, line: 3, long: 0, passive: 0, rare: 0, itemsChecked: null, cueToKey: null, optionWording: null, limits: undefined },
		{ page: 2, introduction: false, practice: false, line: 8, long: 1, passive: 1, rare: 1, itemsChecked: null, cueToKey: null, optionWording: null, limits: undefined },
		{ page: 3, introduction: false, practice: true, line: 12, long: 0, passive: 0, rare: 0, itemsChecked: 1, cueToKey: 1, optionWording: 0, limits: undefined },
		{ page: 4, introduction: false, practice: true, line: 16, long: 0, passive: 0, rare: 0, itemsChecked: 0, cueToKey: null, optionWording: null, limits: { cueToKey: "Item cues left out every choice question on this page", optionWording: "Item cues left out every choice question on this page" } },
		{ page: 5, introduction: false, practice: false, line: 20, long: null, passive: null, rare: null, itemsChecked: null, cueToKey: null, optionWording: null, limits: { long: "source page", passive: "source page", rare: "source page" } },
	]);
	assert.deepEqual(pages[1]?.blocks, { text: 1, media: 0, explore: 0, activity: 0, check: 0 });
	assert.deepEqual(pages[2]?.blocks, { text: 0, media: 0, explore: 0, activity: 0, check: 1 });
	assert.equal(pages[1]?.file, "a.prax");
	assert.ok((pages[1]?.words ?? 0) > 30 && (pages[1]?.seconds ?? 0) > 0);
});

test("Pages shows every count in Table mode and a scaled lane per count in Chart mode, without totals", () => {
	const html = renderHtml(report("en"));
	const view = html.slice(html.indexOf('id="view-trace"'), html.indexOf("</section>", html.indexOf('id="view-trace"')));
	assert.match(view, /<h2[^>]*id="trace"[^>]*>Pages<\/h2>/);
	const table = view.match(/<table class="blocks trace-table pages-table"[\s\S]*?<\/table>/)?.[0] ?? "";
	const row = (number: number) => table.match(new RegExp(`<tr id="pages-1\\.${number}" data-lesson="1"[^>]*><th[^>]*><span data-page="1\\.${number}">[\\s\\S]*?</tr>`))?.[0] ?? "";
	const cell = (number: number, label: string) => row(number).match(new RegExp(`data-label="${label}">([^<]*)</td>`))?.[1];
	assert.match(row(2), /data-sort="1"[^>]* data-label="Long sentences"><details class="wording"><summary>1</);
	assert.equal(cell(3, "Items with a cue to the key"), "1");
	assert.equal(cell(4, "Items checked"), "0");
	assert.equal(cell(4, "Items with a cue to the key"), "Not checked: Item cues left out every choice question on this page");
	assert.equal(cell(1, "Items with a cue to the key"), "");
	assert.equal(cell(5, "Long sentences"), "Not checked: source page");
	assert.match(row(2), /<span class="channel">a\.prax:8<\/span>/);
	assert.doesNotMatch(table, /Total|New concepts|Objectives stated/);
	assert.match(view, /Words, up to \d+/);
	assert.match(view, /Long sentences, up to 1/);
	assert.match(view, /<rect class="t-bar" data-page="1\.2"/);
	const chart = view.match(/<div class="mode-chart">[\s\S]*?<\/svg>/)?.[0] ?? "";
	assert.match(chart, /<rect class="t-unchecked" data-page="1\.5"[^>]*><title>Long sentences\nNot checked: source page<\/title>/);
	assert.match(chart, /<rect class="t-unchecked" data-page="1\.4"[^>]*><title>Items with a cue to the key\nNot checked: Item cues left out/);
	assert.match(chart, /<circle class="t-zero" data-page="1\.3"[^>]*><title>Items with option wording to review\nItems with option wording to review: 0<\/title>/);
	assert.doesNotMatch(chart, /<circle class="t-zero" data-page="1\.1"/);
	assert.match(chart, /class="key t-zero"[^>]*><\/span><span>Checked, none found<\/span><\/span>/);
	assert.match(chart, /class="key t-unchecked"[^>]*><\/span><span>Not checked<\/span><\/span>/);
});

test("in a course not in English, Pages says which wording counts it couldn't check and that only duplicate options were checked", () => {
	const built = report("fr");
	assert.ok(built.pages.every((record) => record.long === null && record.limits?.long === "English-only rule"));
	assert.deepEqual(pick(built.pages.slice(2, 3), ["itemsChecked", "cueToKey", "limits"]), [{ itemsChecked: 1, cueToKey: 1, limits: { long: "English-only rule", passive: "English-only rule", rare: "English-only rule", cueToKey: "only duplicate options checked; the other four patterns are English-only rules" } }]);
	const html = renderHtml(built);
	assert.match(html, /data-label="Long sentences">Not checked: English-only rule<\/td>/);
	assert.match(html, /<th scope="col" class="num"[^>]*>Items with a cue to the key \(duplicate options only\)/);
	assert.match(html, /<text class="lane-note"[^>]*>Not checked: English-only rule<\/text>/);
});

test("a course with no prose sentences has no length reference, so Pages leaves long sentences unchecked instead of reporting zero", () => {
	const course = parseCourse(JSON.stringify({
		ok: true, schema: "praxity-inspect/1", projectionVersion: 2, studioVersion: "synthetic", revision: "b".repeat(64), course: { title: "Quiz", locale: "en" },
		lessons: [{ file: "a.prax", title: "Quiz", sha256: "synthetic", narration: [], unlinkedNarration: [], unlinkedNarrationCount: 0, pages: [
			page(1, "Check", [choice("a/1", "Which of these colours does the team use to mark the drain valve on every pump in the plant before the first shift of the day begins?", ["Red", "Blue", "Green", "Violet"], 3)]),
		] }],
	}));
	const shape = anatomy(course);
	const built = buildReport(course.course, { schema: course.schema, studioVersion: course.studioVersion }, courseHash(course), shape, traceView(course, shape.lessons, {}), languageView(course), emphasisView(course), { itemCues: itemCuesView(course) });
	assert.equal(built.pages[0]?.long, null);
	assert.equal(built.pages[0]?.limits?.long, "the course has no prose sentences to set the length reference");
	assert.equal(built.pages[0]?.passive, 0);
});

test("page numbers link to their row in Pages, and each Pages row links to the same page in Anatomy and Pace", () => {
	const html = renderHtml(report("en"));
	const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]!);
	assert.deepEqual(ids.filter((id, index) => ids.indexOf(id) !== index), []);
	const targets = [...new Set([...html.matchAll(/href="#([^"]+)"/g)].map((match) => match[1]!))];
	assert.deepEqual(targets.filter((target) => !ids.includes(target)), []);
	const row = (id: string) => html.match(new RegExp(`<tr id="${id.replace(".", "\\.")}"[\\s\\S]*?</tr>`))?.[0] ?? "";
	assert.match(row("pages-1.2"), /<span class="see-also"><a href="#anatomy-1\.2">Anatomy<\/a> · <a href="#pace-1\.2">Pace<\/a><\/span>/);
	assert.match(row("pages-1.5"), /<span class="see-also"><a href="#anatomy-1\.5">Anatomy<\/a> · <a href="#pace-1\.5">Pace<\/a><\/span>/);
	assert.match(row("pace-1.2"), /<a href="#pages-1\.2" data-page="1\.2"/);
	assert.match(html, /<tr id="anatomy-1\.3" [^>]*><th scope="row"[^>]*>assessment<\/th>/);
	assert.match(html, /<th scope="row"[^>]*><span class="file"><a href="#pages-1\.3" data-page="1\.3">[^<]+<\/a> · a\.prax:12<\/span><\/th>/);
});

test("Pages opens each wording count above zero to list its sentences or words, in place of a separate Sentences to review by page view", () => {
	const built = report("en", "Which valve is opened by the crew?");
	const html = renderHtml({ ...built, recommendations: { model: "synthetic", items: [{ focus: "Shorten the pump check", why: "Page 1.2 has a long sentence.", views: ["page-review"], refs: [] }], places: {} } });
	const visible = html.replace(/<script>[\s\S]*?<\/script>/g, "");
	assert.doesNotMatch(visible, /Sentences to review by page|data-view="page-review"|href="#page-review-|Sentences and rare words by page/);
	const view = html.slice(html.indexOf('id="view-trace"'), html.indexOf("</section>", html.indexOf('id="view-trace"')));
	const cell = (key: string, label: string) => view.match(new RegExp(`<tr id="pages-${key.replace(".", "\\.")}"[\\s\\S]*?<td([^>]*) data-label="${label}">([\\s\\S]*?)</td>`))?.slice(1) ?? [];
	const [longAttributes, long] = cell("1.2", "Long sentences");
	assert.match(longAttributes ?? "", /data-sort="1"/);
	assert.match(long ?? "", /^<details class="wording"><summary>1<span class="sr"> long sentence<\/span><\/summary><ol class="review"><li data-lesson="1" data-sentence="1\.2\.s1"><q>The pump is checked by the operator every morning[^<]*<\/q> <span class="file"><code>1\.2\.s1<\/code> · \d+ words · on screen · <span data-ref="[^"]+"><a href="#pages-1\.2" data-page="1\.2"/);
	const [passiveAttributes, passive] = cell("1.3", "Possible passive patterns");
	assert.match(passiveAttributes ?? "", /data-sort="1"/);
	assert.match(passive ?? "", /^<details class="wording"><summary>1<span class="sr"> possible passive pattern<\/span><span class="wording-note">1 from a question<\/span><\/summary><ol class="review"><li data-lesson="1" data-sentence="1\.3\.q1"><q>Which valve is opened by the crew\?<\/q> <span class="file"><code>1\.3\.q1<\/code> · question or option · /);
	assert.match(cell("1.2", "Rare words without a tooltip")[1] ?? "", /^<details class="wording"><summary>1<span class="sr"> rare word without a tooltip<\/span><\/summary><ul class="review"><li data-lesson="1">frobnicate <span class="file"><code>1\.2\.s2<\/code> · <span data-ref="[^"]+">/);
	assert.equal(cell("1.1", "Long sentences")[1], "0");
	assert.equal(cell("1.5", "Long sentences")[1], "Not checked: source page");
	assert.equal(cell("1.3", "Long sentences")[1], "0");
	assert.match(view, /<p class="rule">In Table mode, open a count of long sentences, possible passive patterns or rare words to see the sentences or words behind it\.<\/p>/);
	assert.match(view, /3\.9\.q1 is the first question sentence on page 3\.9/);
	assert.match(view, /OneStop eye-movements corpus/);
	assert.match(view, /<dt>A page with several wording counts at once<\/dt>/);
	assert.match(html, /<a href="#view-trace">Wording counts in Pages<\/a>/);
	assert.doesNotMatch(html, /id="view-page-review"/);
	assert.doesNotMatch(visible.slice(visible.indexOf('aria-labelledby="sentences"')), /Sentences to review/);
	assert.match(html, /The wording counts in Pages are the exception: they also count question and option text\./);
});
