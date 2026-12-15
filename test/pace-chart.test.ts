import assert from "node:assert/strict";
import { test } from "node:test";
import { parseFragment } from "parse5";
import type { LessonAnatomy, PagePace } from "../src/anatomy.ts";
import { renderPace } from "../src/anatomy-view.ts";

type Node = { nodeName: string; attrs?: Array<{ name: string; value: string }>; childNodes?: Node[] };
const attr = (node: Node, name: string) => node.attrs?.find((a) => a.name === name)?.value;
const classes = (node: Node) => (attr(node, "class") ?? "").split(" ");
function all(node: Node, match: (node: Node) => boolean, found: Node[] = []): Node[] {
	if (match(node)) found.push(node);
	for (const child of node.childNodes ?? []) all(child, match, found);
	return found;
}

const page = (number: number, reading: number, narration: number, estimated: number): PagePace => ({ number, title: `Page ${number}`, words: 0, readingSeconds: reading, narrationSeconds: narration, estimatedNarrationSeconds: estimated });
const lesson = (title: string, pace: PagePace[]): LessonAnatomy => ({ file: `${title}.prax`, title, pages: pace.length, words: 0, marks: [], pace } as unknown as LessonAnatomy);

function perPageChart(lessons: LessonAnatomy[]) {
	const html = renderPace({ anatomy: lessons, rhythm: { withoutAction: [], textOnly: [] } as never, speakingWpm: 150 });
	const root = parseFragment(html) as unknown as Node;
	const mode = all(root, (node) => attr(node, "class") === "pace-mode" && attr(node, "data-mode") === "page")[0]!;
	const all_ = all(mode, (node) => attr(node, "class") === "lesson-variant" && attr(node, "data-lesson") === "all")[0]!;
	const svg = all(all_, (node) => node.nodeName === "svg")[0]!;
	const baseline = Number(attr(all(svg, (node) => node.nodeName === "line" && classes(node).includes("page") && attr(node, "y1") === attr(node, "y2"))[0]!, "y1")) - 0.5;
	const pages = all(svg, (node) => node.nodeName === "g" && attr(node, "data-page") !== undefined).map((g) => {
		const rects = (name: string) => all(g, (node) => node.nodeName === "rect" && classes(node).includes(name)).map((node) => ({ x: Number(attr(node, "x")), y: Number(attr(node, "y")), width: Number(attr(node, "width")), height: Number(attr(node, "height")) }));
		return { page: attr(g, "data-page"), reading: rects("reading"), narration: [...rects("narration"), ...rects("narration-estimated")], estimated: rects("narration-estimated"), lines: all(g, (node) => node.nodeName === "line" && classes(node).includes("reading")).length };
	});
	const legend = all(mode, (node) => attr(node, "class") === "legend")[0]!;
	const keys = all(legend, (node) => classes(node).includes("key")).map((node) => classes(node).filter((name) => name !== "key").join(" "));
	return { pages, baseline, keys };
}

test("Pace per page draws reading and narration as adjacent bars from zero, reading on the left", () => {
	const { pages, baseline, keys } = perPageChart([lesson("A", [page(1, 20, 40, 10), page(2, 30, 0, 0)]), lesson("B", [page(1, 10, 25, 25)])]);
	assert.deepEqual(pages.map((p) => p.page), ["1.1", "1.2", "2.1"]);
	for (const { page: key, reading, narration, lines } of pages) {
		assert.equal(lines, 0, `${key}: reading is a bar, not a tick over narration`);
		assert.equal(reading.length, 1, `${key}: one reading bar`);
		const [bar] = reading;
		assert.ok(Math.abs(bar!.y + bar!.height - baseline) < 0.01, `${key}: reading bar starts at zero`);
		for (const part of narration) {
			assert.ok(part.x >= bar!.x + bar!.width - 0.01, `${key}: narration sits right of reading`);
			assert.ok(part.x - (bar!.x + bar!.width) <= 2, `${key}: narration is adjacent to reading`);
		}
	}
	const [first, second, third] = pages;
	assert.equal(first!.estimated.length, 1, "Estimated narration stays a separate mark");
	const measured = first!.narration.find((part) => !first!.estimated.includes(part))!;
	assert.ok(Math.abs(measured.y + measured.height - baseline) < 0.01, "Measured narration starts at zero");
	assert.ok(Math.abs(first!.estimated[0]!.y + first!.estimated[0]!.height - measured.y) < 1.01, "Estimated narration stacks on the measured part");
	assert.ok(Math.abs(first!.reading[0]!.height * 2 - (measured.height + first!.estimated[0]!.height)) < 1.5, "Both bars share one scale");
	assert.equal(second!.narration.length, 0, "A page with no narration has no narration bar");
	assert.equal(third!.estimated.length, 1);
	assert.ok(Math.abs(third!.estimated[0]!.y + third!.estimated[0]!.height - baseline) < 0.01, "All-estimated narration starts at zero");
	assert.deepEqual(keys, ["reading", "narration", "narration-estimated"], "The legend lists reading first, as the bars read left to right");
});

test("Pace per page keeps bars apart at high page counts", () => {
	const many = Array.from({ length: 400 }, (_, index) => page(index + 1, 30 + (index % 7), 45, 45));
	const { pages } = perPageChart([lesson("A", many)]);
	assert.equal(pages.length, 400);
	let right = -Infinity;
	for (const { page: key, reading, narration } of pages) {
		assert.equal(reading.length, 1, `${key}: one reading bar`);
		assert.equal(narration.length, 1, `${key}: one narration bar`);
		const bars = [...reading, ...narration].sort((a, b) => a.x - b.x);
		assert.ok(bars[0]!.x >= right + 0.5, `${key}: its bars keep a gap from the previous page's`);
		for (const bar of bars) assert.ok(bar.width >= 1, `${key}: bars stay at least 1 px wide`);
		right = Math.max(...bars.map((bar) => bar.x + bar.width));
	}
});
