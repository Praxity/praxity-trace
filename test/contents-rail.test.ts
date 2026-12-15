import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test, type TestContext } from "node:test";
import { chromium, type Browser, type Page } from "playwright";
import { parseCourse } from "../src/inspect.ts";
import { locateBlocks } from "../src/places.ts";
import { blockTexts } from "../src/text.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fixtures = join(root, "test/fixtures");

function cli(args: string[]): void {
	const result = spawnSync(process.execPath, [join(root, "src/cli.ts"), ...args], { cwd: root, encoding: "utf8", timeout: 30_000 });
	assert.equal(result.status, 0, `${args.join(" ")}\n${result.stdout}\n${result.stderr}`);
}

async function answered(directory: string, view: string, input: string, payload: Record<string, unknown>): Promise<string> {
	const bundle = join(directory, `bundle-${view}`);
	cli(["prepare", view, input, "--out", bundle]);
	const manifest = JSON.parse(await readFile(join(bundle, "manifest.json"), "utf8"));
	const answer = join(bundle, "answer.json");
	await writeFile(answer, JSON.stringify({ ...manifest, model: "synthetic-fixture", ...payload, promptVersion: manifest.promptVersion, courseHash: manifest.courseHash }));
	return answer;
}

async function withBrowser(context: TestContext, run: (browser: Browser, directory: string) => Promise<void>): Promise<void> {
	if (!existsSync(chromium.executablePath())) {
		if (process.env.TRACE_SKIP_BROWSER === "1") { context.skip("Chromium executable missing; explicit TRACE_SKIP_BROWSER=1"); return; }
		assert.fail("Playwright Chromium is missing. Run pnpm exec playwright install chromium.");
	}
	const directory = await mkdtemp(join(tmpdir(), "trace-rail-"));
	const browser = await chromium.launch({ headless: true });
	try { await run(browser, directory); } finally { await browser.close(); await rm(directory, { recursive: true, force: true }); }
}

async function modelReport(directory: string): Promise<string> {
	const input = join(fixtures, "examples.projection2.inspect.json");
	const blocks = locateBlocks(parseCourse(await readFile(input, "utf8")));
	const prose = blocks.filter((item) => (blockTexts(item.block).screen ?? "").trim().split(/\s+/).length >= 2);
	const check = blocks.find((item) => item.block.type === "assessment")!;
	const alignment = await answered(directory, "alignment", input, {
		objectives: prose.slice(0, 2).map((item, index) => ({ id: `O${index + 1}`, text: blockTexts(item.block).screen, ref: item.ref, parent: null, fink: [] })),
		checks: [{ ref: check.ref, purpose: "knowledge", pre: false, objectives: ["O1"], support: [{ ref: prose[0]!.ref, channel: "screen" }] }, ...blocks.filter((item) => item.block.type === "assessment" && item !== check).map((item) => ({ ref: item.ref, purpose: "survey", pre: false, objectives: [], support: [] }))],
		overlaps: [], interpretation: [{ text: "A synthetic reading.", refs: [prose[0]!.ref] }],
	});
	const concepts = await answered(directory, "concepts", input, { concepts: [
		{ id: "C1", name: "First concept", prerequisites: [], occurrences: [{ ref: prose[0]!.ref, role: "defined" }] },
		{ id: "C2", name: "Second concept", prerequisites: ["C1"], occurrences: [{ ref: prose[1]!.ref, role: "defined" }] },
	], interpretation: [{ text: "A synthetic reading.", refs: [prose[0]!.ref] }] });
	cli(["report", input, "--out", join(directory, "report"), "--alignment", alignment, "--concepts", concepts]);
	return pathToFileURL(join(directory, "report/report.html")).href;
}

type Box = { x: number; y: number; width: number; height: number };
const rails = (page: Page) => page.$$eval(".views a", (links) => links.map((link) => {
	const { x, y, width, height } = link.getBoundingClientRect();
	const label = link.querySelector(".toc-label")!;
	return { name: link.getAttribute("aria-label")!, href: link.getAttribute("href")!, visible: link.getClientRects().length > 0, box: { x, y, width, height }, font: getComputedStyle(label).fontSize, weight: getComputedStyle(label).fontWeight, labelHeight: label.getBoundingClientRect().height, background: getComputedStyle(link).backgroundColor, bar: getComputedStyle(link, "::after").width };
}));
const flyout = (page: Page) => page.$eval(".views ul", (list) => getComputedStyle(list).boxShadow !== "none");
const same = (a: Box, b: Box) => Math.abs(a.y - b.y) < 0.5 && Math.abs(a.height - b.height) < 0.5;

test("desktop contents rail opens without moving the row under the pointer", { timeout: 300_000 }, (context) => withBrowser(context, async (browser, directory) => {
	const url = await modelReport(directory);
	for (const [width, height] of [[1280, 900], [801, 900], [2560, 900]] as const) {
		const page = await browser.newPage({ viewport: { width, height } });
		await page.goto(url);
		const item = page.locator('.views a[aria-label="Item cues"]');
		const rect = (await item.boundingBox())!;
		await page.mouse.move(rect.x + rect.width - 16, rect.y + rect.height / 2);
		await page.mouse.click(rect.x + rect.width - 16, rect.y + rect.height / 2);
		assert.equal(await page.evaluate(() => location.hash), await item.getAttribute("href"), `${width}px: clicking where Item cues was opens Item cues`);
		await page.goto(url);
		const resting = await rails(page);
		assert.ok(resting.length > 15, "The fixture has a long contents list");
		const current = resting.find((link) => Math.abs(parseFloat(link.bar) - 25.6) < 0.5);
		assert.ok(current, `${width}px: the current section shows the long bar`);
		for (const [index, link] of resting.entries()) {
			await page.mouse.move(1, height - 1);
			await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
			const x = link.box.x + link.box.width - 16;
			const y = link.box.y + link.box.height / 2;
			await page.mouse.move(x, y);
			assert.ok(await flyout(page), `${width}px: hovering opens the contents panel`);
			const open = await rails(page);
			for (const [other, box] of open.entries()) assert.ok(same(resting[other]!.box, box.box), `${width}px: ${box.name} keeps its row when the panel opens over ${link.name}`);
			assert.ok(open.every((row) => row.labelHeight <= row.box.height + 0.5), `${width}px: every label fits on one row`);
			assert.equal(open[index]!.font, open[0]!.font, `${width}px: ${link.name} uses the panel's label size`);
			assert.notEqual(open[index]!.background, resting[index]!.background, `${width}px: ${link.name} shows the pointer is on it`);
			assert.equal(await page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.closest(".views a")?.getAttribute("aria-label"), [x, y]), link.name, `${width}px: the pointer stays on ${link.name}`);
			await page.mouse.click(x, y);
			assert.equal(await page.evaluate(() => location.hash), link.href, `${width}px: the click opens ${link.name}`);
		}
		await page.goto(url);
		await page.mouse.move(1, height - 1);
		const before = await rails(page);
		await page.locator(".views a").nth(10).focus();
		assert.ok(await flyout(page), `${width}px: focus opens the contents panel`);
		const focused = await rails(page);
		for (const [index, link] of focused.entries()) assert.ok(same(before[index]!.box, link.box), `${width}px: ${link.name} keeps its row on focus`);
		assert.ok(focused.every((link) => link.weight === focused[0]!.weight), `${width}px: no label changes weight`);
		await page.close();
	}
}));

test("narrow contents grid keeps labels and rows still on pointer, focus and touch", { timeout: 300_000 }, (context) => withBrowser(context, async (browser, directory) => {
	const url = await modelReport(directory);
	for (const width of [800, 600, 320]) {
		const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: true });
		await page.goto(url);
		await page.locator(".views").scrollIntoViewIfNeeded();
		const resting = (await rails(page)).filter((link) => link.visible);
		assert.ok(resting.length > 5);
		for (const link of resting) assert.equal(link.font, "15px", `${width}px: ${link.name} shows at the report's text size`);
		const still = async (what: string) => {
			assert.equal(await flyout(page), false, `${width}px: ${what} opens no flyout`);
			const now = (await rails(page)).filter((link) => link.visible);
			for (const [index, link] of now.entries()) {
				assert.equal(link.font, "15px", `${width}px: ${what} keeps ${link.name} at 15px`);
				const was = resting[index]!.box;
				assert.ok(Math.abs(link.box.x - was.x) < 0.5 && same(was, link.box) && Math.abs(link.box.width - was.width) < 0.5, `${width}px: ${what} keeps ${link.name} in place`);
			}
		};
		const first = (await page.locator(".views a").first().boundingBox())!;
		await page.mouse.move(first.x + 8, first.y + first.height / 2);
		await still("the pointer");
		await page.locator(".views a").nth(2).focus();
		await still("focus");
		await page.evaluate(() => { addEventListener("click", (event) => event.preventDefault(), { capture: true, once: true }); });
		await page.touchscreen.tap(first.x + 8, first.y + first.height / 2);
		await still("a tap");
		await page.close();
	}
}));

test("prerequisite legend wraps instead of widening narrow pages", { timeout: 120_000 }, (context) => withBrowser(context, async (browser, directory) => {
	const url = await modelReport(directory);
	for (const width of [620, 640, 700, 1280]) {
		const page = await browser.newPage({ viewport: { width, height: 900 } });
		await page.goto(url);
		assert.ok(await page.locator(".dep-key.late").first().isVisible(), "The prerequisite legend is on screen");
		assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}px: the page does not scroll sideways`);
		const key = await page.$eval(".dep-key.late", (key) => { const item = key.closest(".legend-item")!.getBoundingClientRect(); const box = key.getBoundingClientRect(); return box.top >= item.top - 0.5 && box.bottom <= item.bottom + 0.5 && box.left - item.left < 1; });
		assert.ok(key, `${width}px: the key stays at the start of its label`);
		const spaced = await page.$eval(".dep-key.late", (key) => {
			const link = key.closest(".legend-item")!.querySelector("a")!;
			const before = link.previousSibling!;
			const range = document.createRange();
			range.setStart(before, before.textContent!.trimEnd().length - 1);
			range.setEnd(before, before.textContent!.trimEnd().length);
			const word = [...range.getClientRects()].at(-1)!;
			const target = link.getClientRects()[0]!;
			const sameLine = word.top < target.bottom && target.top < word.bottom;
			return sameLine ? target.left - word.right >= 2 : target.top > word.top && target.left < word.left;
		});
		assert.ok(spaced, `${width}px: a space separates "see" from the coverage link`);
		await page.close();
	}
}));
