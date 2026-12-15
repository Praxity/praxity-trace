import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { chromium } from "playwright";
import type { AlignmentView } from "../src/alignment-view.ts";
import { FLOW_SCRIPT, FLOW_STYLE, flowView, renderFlow } from "../src/flow.ts";

const OPENING = "By the end of this lesson, you can";
const texts = {
	O1: `${OPENING} identify a station on the route sketch and distinguish a station name from a signal instruction.`,
	O2: `${OPENING} interpret the clear and hold shutter states and explain when to leave a shutter covered.`,
	O3: `${OPENING} write a station entry that separates an observation from a keeper's interpretation.`,
	O4: `${OPENING} name the three lantern colours.`,
};

function view(partial: boolean): AlignmentView {
	const place = (lesson: number) => ({ lesson, lessonTitle: `Lesson ${lesson}`, page: 1, file: `${lesson}.prax`, line: 1, position: 0 });
	const objectives = Object.entries(texts).map(([id, text], index) => ({ id, text, ref: `o${index}`, fink: [], parent: null, verb: "explain", bloom: "Understand" }));
	return {
		model: "test", ...(partial ? { partial: true } : {}), objectives, objectiveGroups: objectives.map((objective) => ({ id: objective.id, members: [objective] })),
		activities: [
			{ ref: "k1", lesson: "1.prax", page: 1, purpose: "knowledge", label: "Check", objectives: ["O1"] },
			{ ref: "k2", lesson: "2.prax", page: 1, purpose: "knowledge", label: "Check", objectives: ["O2"] },
			{ ref: "a2", lesson: "2.prax", page: 1, purpose: "reflection", label: "Activity", objectives: ["O2"] },
			{ ref: "k3", lesson: "3.prax", page: 1, purpose: "knowledge", label: "Check", objectives: ["O3"] },
			{ ref: "a3", lesson: "3.prax", page: 1, purpose: "reflection", label: "Activity", objectives: ["O3"] },
		],
		checks: ["k1", "k2", "k3"].map((ref, index) => ({ ref, lesson: `${index + 1}.prax`, page: 1, position: 0, question: "Check", pre: false, objectives: [`O${index + 1}`], support: index === 2 ? [] : [{ ref: `s${index}`, channel: "screen", after: false }] })),
		surveys: 0, blocks: 5, lessons: [], overlaps: [], interpretation: [],
		places: Object.fromEntries([...objectives.map((objective, index) => [objective.ref, place(index + 1)]), ["k1", place(1)], ["s0", place(1)], ["k2", place(2)], ["s1", place(2)], ["a2", place(2)], ["k3", place(3)], ["a3", place(3)]]),
	} as unknown as AlignmentView;
}

for (const partial of [false, true]) test(`alignment flow keeps labels clear of bands${partial ? " with partial input" : ""}`, { timeout: 60_000 }, async (context) => {
	if (!existsSync(chromium.executablePath())) {
		if (process.env.TRACE_SKIP_BROWSER === "1") { context.skip("Chromium executable missing; explicit TRACE_SKIP_BROWSER=1"); return; }
		assert.fail("Playwright Chromium is missing. Run pnpm exec playwright install chromium.");
	}
	const html = renderFlow(flowView(view(partial)));
	const browser = await chromium.launch({ headless: true });
	try {
		const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
		await page.setContent(`<!DOCTYPE html><html lang="en"><head><style>svg text{font:12px system-ui,sans-serif}${FLOW_STYLE}</style></head><body><div class="viz-root">${html}</div><script>${FLOW_SCRIPT}</script></body></html>`);
		const chart = page.locator("svg.flow-chart");
		assert.equal(await chart.locator(".flow-label-bg, .flow-stated, .flow-check, .flow-activity, .flow-instruction").count(), 0, "No text masks or decorative symbols");
		const geometry = await chart.evaluate((svg) => {
			const box = (element: Element) => { const { x, y, width, height } = (element as SVGGraphicsElement).getBBox(); return { x, y, right: x + width, bottom: y + height }; };
			const nodes = (column: string) => [...svg.querySelectorAll(`.flow-node[data-node="${column}"]`)].map((node) => ({
				bars: [...node.querySelectorAll("rect.node")].map(box),
				label: box(node.querySelector("text")!),
				text: node.querySelector("text")!.firstChild!.textContent,
				title: node.querySelector("text > title")?.textContent,
				concern: node.querySelector("rect.node")!.classList.contains("concern"),
			}));
			return {
				bands: [...svg.querySelectorAll("path.flow")].map((path) => ({ ...box(path), concern: path.classList.contains("concern") })),
				labels: [...svg.querySelectorAll("text")].map((text) => ({ ...box(text), text: text.firstChild!.textContent })),
				o: nodes("o"), e: nodes("e"), s: nodes("s"),
			};
		});
		for (const label of geometry.labels) for (const band of geometry.bands) {
			const overlaps = label.x < band.right && band.x < label.right && label.y < band.bottom && band.y < label.bottom;
			assert.equal(overlaps, false, `Label "${label.text}" must not sit over a band`);
		}
		const inEdge = Math.max(...geometry.e.map((node) => node.bars[0]!.right));
		const outEdge = Math.min(...geometry.e.filter((node) => node.bars.length === 2).map((node) => node.bars[1]!.x));
		assert.deepEqual(geometry.e.map((node) => node.bars.length), [2, 2, 1, 2, 1, 1], "Only evidence that continues to instruction has an outgoing edge");
		const firstStage = geometry.bands.filter((band) => band.right <= inEdge + 0.5);
		const secondStage = geometry.bands.filter((band) => band.x >= outEdge - 0.5);
		assert.equal(firstStage.length + secondStage.length, geometry.bands.length, "Every band ends at the evidence column's edge");
		assert.ok(Math.abs(Math.max(...firstStage.map((band) => band.right)) - geometry.e[0]!.bars[0]!.x) < 0.5, "Bands into evidence end at its left edge");
		assert.ok(Math.abs(Math.min(...secondStage.map((band) => band.x)) - outEdge - 10) < 0.5, "Bands out of evidence start at its right edge");
		const labelsRight = Math.max(...geometry.e.map((node) => node.label.right));
		for (const node of geometry.e) assert.ok(node.label.x >= inEdge && node.label.right <= outEdge, `Evidence label "${node.text}" sits in its own column`);
		const longest = Math.max(...geometry.e.map((node) => node.label.right - node.label.x));
		assert.ok(outEdge - labelsRight <= 16 + longest * 0.2, `The evidence column is about as wide as its longest label: ${outEdge - labelsRight} px spare`);
		assert.equal(secondStage.length, 3, "Activities end at evidence; each knowledge check continues to instruction");
		const none = geometry.e.find((node) => /No check or activity|A check or activity was not found/.test(node.text ?? ""));
		assert.ok(none?.concern, "The no-evidence node keeps the concern colour");
		assert.ok(geometry.bands.some((band) => band.concern && band.right <= inEdge + 0.5), "The band to no evidence keeps the concern colour");
		assert.equal(geometry.s.length, 2);
		assert.ok(geometry.s.some((node) => node.concern), "Checks with no instruction keep the concern colour");
		for (const [index, node] of geometry.o.entries()) {
			const id = `O${index + 1}` as keyof typeof texts;
			assert.ok(node.text?.startsWith(`${id} · `), `${id} label starts with its id`);
			assert.ok(!node.text?.includes(OPENING), `${id} label leaves out the opening every objective shares`);
			assert.ok(texts[id].includes((node.text ?? "").slice(`${id} · `.length).replace(/^…|…$/g, "")), `${id} label quotes its own objective text`);
			assert.ok(node.label.right <= node.bars[0]!.x, `${id} label ends before its node`);
			assert.equal(node.title, `${id} · ${texts[id]}`, `${id} keeps its exact text on hover`);
		}
		assert.match(geometry.o[0]!.text ?? "", /identify a station/);
		assert.match(html, new RegExp(`<span class="objective-id">O1</span> O1 · ${texts.O1}`), "Table mode keeps the exact text");
		await page.locator('.flow-node[data-node="o"]').first().locator("rect.node").first().click();
		const lit = () => page.locator("path.flow.lit").count();
		assert.equal(await lit(), 2, "Selecting O1 highlights its path to instruction");
		await page.keyboard.press("Escape");
		assert.equal(await lit(), 0, "Escape clears the highlight");
	} finally { await browser.close(); }
});

test("alignment flow without checks draws no instruction column", { timeout: 60_000 }, async (context) => {
	if (!existsSync(chromium.executablePath())) {
		if (process.env.TRACE_SKIP_BROWSER === "1") { context.skip("Chromium executable missing; explicit TRACE_SKIP_BROWSER=1"); return; }
		assert.fail("Playwright Chromium is missing. Run pnpm exec playwright install chromium.");
	}
	const input = view(true);
	const html = renderFlow(flowView({ ...input, activities: input.activities.filter((activity) => activity.purpose !== "knowledge"), checks: [] }));
	const browser = await chromium.launch({ headless: true });
	try {
		const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
		await page.setContent(`<!DOCTYPE html><html lang="en"><head><style>svg text{font:12px system-ui,sans-serif}${FLOW_STYLE}</style></head><body>${html}</body></html>`);
		const { width, texts } = await page.locator("svg.flow-chart").evaluate((svg) => ({ width: (svg as SVGSVGElement).viewBox.baseVal.width, texts: [...svg.querySelectorAll("text")].map((text) => ({ text: text.firstChild!.textContent, right: text.getBBox().x + text.getBBox().width })) }));
		assert.ok(!texts.some((text) => text.text === "Instruction"), "No Instruction heading without checks");
		for (const text of texts) assert.ok(text.right <= width, `"${text.text}" fits inside the chart`);
	} finally { await browser.close(); }
});
