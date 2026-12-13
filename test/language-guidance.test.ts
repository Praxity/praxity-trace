import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseCourse } from "../src/inspect.ts";
import { languageView, renderSentences } from "../src/language.ts";
import type { Report } from "../src/report.ts";
import { reviewStatus } from "../src/sections.ts";

const HTML = "Item-cue probes can't run on HTML exports. Scripted checks and other model views still work. For Studio courses, inspect with --schema 1.";
const SCHEMA0 = "Item-cue probes can't run on schema 0 inspect files, even with raw keys. Scripted checks and other model views still work. Update Studio and inspect with --schema 1.";
const PROJECTION = "Item-cue probes can't run on schema 1 inspect files without projection 2 because question data may be incomplete. Scripted checks and other model views still work. Update Studio and inspect with --schema 1.";
const esc = (text: string) => text.replace(/'/g, "&#39;");
const visible = (html: string) => html.replace(/<details class="method"[^]*?<\/details>/g, "");

function report(context: { after: (cleanup: () => void) => void }, input: string, edit?: (raw: Record<string, any>) => void) {
	const directory = mkdtempSync(join(tmpdir(), "trace-language-"));
	context.after(() => rmSync(directory, { recursive: true, force: true }));
	let path = input;
	if (edit) {
		const raw = JSON.parse(readFileSync(input, "utf8")); edit(raw);
		path = join(directory, "course.json"); writeFileSync(path, JSON.stringify(raw));
	}
	const run = spawnSync(process.execPath, ["src/cli.ts", "report", path, "--out", join(directory, "out")], { encoding: "utf8" });
	assert.equal(run.status, 0, run.stderr);
	const html = readFileSync(join(directory, "out", "report.html"), "utf8");
	const head = html.slice(html.indexOf('<p class="meta reviews">'), html.indexOf("</p>", html.indexOf('<p class="meta reviews">')));
	const section = (id: string) => html.slice(html.indexOf(`<section aria-labelledby="${id}">`), html.indexOf("</section>", html.indexOf(`<section aria-labelledby="${id}">`)));
	return { html, head, section, json: JSON.parse(readFileSync(join(directory, "out", "report.json"), "utf8")) };
}

test("unsupported inputs give one input explanation and no probe or language advice", (context) => {
	const html = report(context, "test/fixtures/html/studio");
	assert.ok(html.head.endsWith(` ${esc(HTML)}`), html.head);
	const cues = html.section("item-cues");
	assert.ok(cues.includes(esc(HTML)), "Item cues states the input limit");
	assert.match(cues, /Items flagged by pattern/);
	for (const text of [html.html, JSON.stringify(html.json.guides["item-cues"])]) assert.doesNotMatch(text, /lang: en|locale: en|Ask your AI assistant to run|Probe results|When the masked probe runs|Masked probe unavailable|Probes not run|What each probe tests/);
	const schema0 = report(context, "test/fixtures/examples.inspect.json");
	assert.ok(schema0.head.includes(esc(SCHEMA0)));
	assert.doesNotMatch(schema0.head, /no choice questions in this course/);
	const projection = report(context, "test/fixtures/examples.schema1.inspect.json");
	const excluded = projection.json.itemCues.excludedCount;
	assert.ok(excluded > 0);
	assert.ok(projection.head.endsWith(`${esc(PROJECTION)} None of the ${excluded} found choice questions could be checked (see Excluded items).`), projection.head);
	assert.ok(projection.section("item-cues").includes(esc(PROJECTION)));
	assert.doesNotMatch(projection.html, /lang: en|locale: en|Ask your AI assistant to run/);
	const none = { course: { count: 0 }, excluded: [] } as unknown as Report["itemCues"];
	assert.deepEqual(reviewStatus({ source: { schema: "praxity-inspect/1", studioVersion: "synthetic" }, itemCues: none } as Report).itemCues.lines, [PROJECTION, "No checkable choice questions were found in this input (HTML and older inspect files can omit question data)."]);
	assert.deepEqual(reviewStatus({ source: { schema: "praxity-inspect/1", studioVersion: "synthetic", projectionVersion: 2 }, itemCues: none } as Report).itemCues.lines, ["Item-cue probes don't apply (no choice questions in this course)."]);
	const prepare = (input: string) => spawnSync(process.execPath, ["src/cli.ts", "prepare", "item-cues", input, "--out", join(tmpdir(), "trace-never-written")], { encoding: "utf8" }).stderr.trim();
	assert.equal(prepare("test/fixtures/html/studio"), HTML);
	assert.equal(prepare("test/fixtures/examples.inspect.json"), SCHEMA0);
	assert.equal(prepare("test/fixtures/examples.schema1.inspect.json"), PROJECTION);
});

test("a projection 2 course with unconfirmed English names the blocked banks and warns beside English measures", (context) => {
	const { head, section, json } = report(context, "test/fixtures/lantern-marsh/inspect.json");
	assert.match(head, /Masked probe unavailable on all 8 banks \(English not confirmed\)\. See <a href="#item-cues">Item cues<\/a>\.$/);
	assert.doesNotMatch(head, /Can't run|Item-cue probes/);
	assert.equal(json.guides["item-cues"][0].see, "Masked probe unavailable on a bank");
	const pages = visible(section("trace"));
	assert.ok(pages.includes("Possible passive patterns, rare words without a tooltip, and English item-cue counts use the course locale only (Studio defaults an omitted locale to en). Totals and flags on any non-English lessons, questions, options or unmarked passages are not reliable."));
	const sentences = visible(section("sentences")), words = visible(section("words"));
	const measures = /English-only measures use the course locale only \(Studio defaults an omitted locale to en\)\. Totals, scores and flags on any non-English on-screen text, narration(?:, transcripts)? or unmarked passages are not reliable\./g;
	assert.equal([...sentences.matchAll(measures)].length, 2, "Text profile by lesson and Sentence structure");
	assert.equal([...words.matchAll(measures)].length, 1, "Word frequency");
	assert.ok(sentences.includes("Possible passive patterns and rare words without a tooltip use the course locale only (Studio defaults an omitted locale to en). Totals and flags on any non-English on-screen text, questions, options or unmarked passages are not reliable."));
	const french = report(context, "test/fixtures/lantern-marsh/inspect.json", (raw) => { raw.course.locale = "fr"; });
	assert.doesNotMatch(french.html, /use the course locale only/);
});

test("an undetermined course language says so instead of naming a language", () => {
	const raw = JSON.parse(readFileSync("test/fixtures/examples.projection2.inspect.json", "utf8"));
	for (const locale of ["und", ""]) {
		raw.course.locale = locale;
		const html = renderSentences(languageView(parseCourse(JSON.stringify(raw))));
		assert.equal(html.split("Course language is undetermined (not stated in this input), so English-list measures are skipped.").length - 1, 2, locale);
		assert.match(html, /Not measured \(language undetermined\)/);
		assert.doesNotMatch(html, /for this course(?:&#39;|')s language|Not measured for this language/);
	}
	raw.course.locale = "fr";
	assert.match(renderSentences(languageView(parseCourse(JSON.stringify(raw)))), /Not measured for this language/);
});
