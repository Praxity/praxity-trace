import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { chromium, type Browser, type Page } from "playwright";

const WHY = "Page 2.1 asks learners to explain when to leave a shutter covered. The back of the Covered lantern card on page 2.2 teaches the response to a lantern that's already covered, and page 2.3 checks that response before lesson 3 moves on.";

function cli(args: string[]): void {
	const run = spawnSync(process.execPath, ["src/cli.ts", ...args], { encoding: "utf8" });
	assert.equal(run.status, 0, run.stderr);
}

async function build(directory: string): Promise<string> {
	const input = "test/fixtures/lantern-marsh/inspect.json";
	const out = join(directory, "report");
	cli(["report", input, "--out", out]);
	const bundle = join(directory, "recommendations");
	cli(["prepare", "recommendations", input, "--report", join(out, "report.json"), "--out", bundle]);
	const manifest = JSON.parse(await readFile(join(bundle, "manifest.json"), "utf8"));
	const answer = join(bundle, "answer.json");
	await writeFile(answer, JSON.stringify({ ...manifest, model: "synthetic-typography-fixture", recommendations: [
		{ focus: "Compare the shutter objective with the decision learners practise", why: WHY, views: ["anatomy", "pace", "trace"], refs: ["2.1.2", "2.2.3", "2.3.3", "3.1.2", "1.2.4"] },
		{ focus: "Look at the pace of lesson 9", why: "Lesson 9 runs four text-only pages.", views: ["pace"], refs: ["1.1.2"] },
		{ focus: "Check the first lesson", why: "Page 1.3 has the first knowledge check.", views: ["anatomy"], refs: ["1.3.3"] },
	] }));
	cli(["report", input, "--out", out, "--recommendations", answer]);
	return join(out, "report.html");
}

async function open(browser: Browser, html: string, width: number, defaultSize: number): Promise<Page> {
	const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: "light", reducedMotion: "reduce" });
	const page = await context.newPage();
	const session = await context.newCDPSession(page);
	await session.send("Page.enable");
	await session.send("Page.setFontSizes", { fontSizes: { standard: defaultSize, fixed: 13 } });
	await page.goto(pathToFileURL(html).href);
	await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
	return page;
}

const px = (page: Page, selector: string) => page.locator(selector).first().evaluate(element => parseFloat(getComputedStyle(element).fontSize));

test("report text scales from the browser's default size", { timeout: 120_000 }, async context => {
	if (!existsSync(chromium.executablePath())) {
		if (process.env.TRACE_SKIP_BROWSER === "1") { context.skip("Chromium executable missing; explicit TRACE_SKIP_BROWSER=1"); return; }
		assert.fail("Playwright Chromium is missing. Run pnpm exec playwright install chromium.");
	}
	const directory = await mkdtemp(join(tmpdir(), "trace-typography-"));
	context.after(() => rm(directory, { recursive: true, force: true }));
	const html = await build(directory);
	const browser = await chromium.launch({ headless: true });
	context.after(() => browser.close());

	await context.test("body, supporting and caption sizes follow a 16 px and a 20 px default", async () => {
		for (const [root, body, supporting, caption] of [[16, 15, 14, 13], [20, 18.75, 17.5, 16.25]]) {
			const page = await open(browser, html, 1440, root!);
			assert.equal(await px(page, ".viz-root"), body, `body text at a ${root} px default`);
			assert.equal(await px(page, ".report-head .meta"), supporting, `supporting text at a ${root} px default`);
			assert.equal(await px(page, ".recommendation-list .refs"), supporting, `recommendation references at a ${root} px default`);
			assert.equal(await px(page, ".legend"), caption, `legends at a ${root} px default`);
			assert.equal(await px(page, "footer"), caption, `footer at a ${root} px default`);
			await page.context().close();
		}
	});

	await context.test("secondary text uses 14 px and 13 px instead of the sizes between them", async () => {
		const page = await open(browser, html, 1440, 16);
		await page.locator('input[name="mode-all"][value="table"]').check();
		await page.evaluate(() => document.querySelectorAll("details").forEach(details => { details.open = true; }));
		const stray = await page.evaluate(() => {
			const found = new Set<string>();
			for (const element of document.querySelectorAll<HTMLElement>(".viz-root *")) {
				if (element.closest("svg, code") || !element.checkVisibility()) continue;
				if (![...element.childNodes].some(node => node.nodeType === Node.TEXT_NODE && node.textContent!.trim())) continue;
				const size = parseFloat(getComputedStyle(element).fontSize);
				if ([14.4, 13.6, 13.2, 12.8].includes(size)) found.add(`${size}px ${element.tagName.toLowerCase()}.${element.className}`);
			}
			return [...found];
		});
		assert.deepEqual(stray, []);
		await page.context().close();
	});

	await context.test("every link in report text is underlined at rest and more strongly on hover and focus", async () => {
		const page = await open(browser, html, 1440, 16);
		const plain = await page.evaluate(() => [...document.querySelectorAll<HTMLAnchorElement>(".report-content a[href], footer a[href]")]
			.filter(link => !link.closest(".views") && link.checkVisibility())
			.filter(link => { const style = getComputedStyle(link); return !style.textDecorationLine.includes("underline") || style.textDecorationStyle !== "solid"; })
			.map(link => `${link.getAttribute("href")} ${link.textContent}`));
		assert.deepEqual(plain, []);
		const rail = await page.evaluate(() => [...document.querySelectorAll(".views a")].filter(link => getComputedStyle(link).textDecorationLine !== "none").length);
		assert.equal(rail, 0, "the contents rail is navigation, not text, and stays without underlines");
		assert.equal(await page.locator("abbr.defined").first().evaluate(element => getComputedStyle(element).textDecorationStyle), "dotted");
		const link = page.locator('.report-head a[href="#coverage"]');
		const thickness = () => link.evaluate(element => parseFloat(getComputedStyle(element).textDecorationThickness));
		const rest = await thickness();
		await link.hover();
		assert.ok(await thickness() > rest, "hover thickens the underline");
		await page.mouse.move(0, 0);
		await page.keyboard.press("Tab");
		await link.focus();
		assert.equal(await link.evaluate(element => element.matches(":focus-visible")), true);
		assert.ok(await thickness() > rest, "focus thickens the underline");
		assert.equal(await link.evaluate(element => getComputedStyle(element).outlineStyle), "solid", "focus keeps its ring");
		await page.context().close();
	});

	await context.test("recommendations list sections and pages in two labelled rows below a measured explanation", async () => {
		const page = await open(browser, html, 1440, 16);
		const item = page.locator(".recommendation-list > li").first();
		assert.deepEqual(await item.locator("dl.refs > dt").allTextContents(), ["Sections", "Pages"]);
		assert.deepEqual(await item.locator("dl.refs > dd").first().locator("a").evaluateAll(links => links.map(link => [link.getAttribute("href"), link.textContent])), [["#view-anatomy", "Anatomy"], ["#view-pace", "Pace"], ["#view-trace", "Pages"]]);
		const groups = await item.locator("dl.refs > dd").nth(1).locator("li").evaluateAll(groups => groups.map(group => [(group as HTMLElement).dataset.tip, [...group.querySelectorAll("a")].map(link => `${link.getAttribute("href")} ${link.dataset.page}`)]));
		assert.equal(groups.length, 3, "one group per lesson");
		assert.deepEqual(groups[1]![1], ["#pages-2.1 2.1", "#pages-2.2 2.2", "#pages-2.3 2.3"]);
		assert.deepEqual(groups.map(([title]) => title), ["Read the marsh route", "Read the shutter signals", "Keep a useful ledger"], "each lesson group names its lesson in a tooltip");
		const lines = await item.locator("p").first().evaluate(paragraph => {
			const text = paragraph.firstChild!;
			const range = document.createRange();
			const rows = new Map<number, string>();
			for (let i = 0; i < text.textContent!.length; i++) {
				range.setStart(text, i); range.setEnd(text, i + 1);
				const top = Math.round(range.getBoundingClientRect().top);
				rows.set(top, (rows.get(top) ?? "") + text.textContent![i]);
			}
			return [...rows.values()].map(row => row.trim().length);
		});
		const longest = Math.max(...lines);
		assert.ok(longest >= 65 && longest <= 75, `explanation lines hold 65 to 75 characters, not ${lines.join(", ")}`);
		assert.equal(await item.locator("p").first().evaluate(element => getComputedStyle(element).textWrapStyle), "pretty", "explanations avoid a one-word last line");
		const gap = await item.evaluate(element => element.querySelector("dl.refs")!.getBoundingClientRect().top - element.querySelector("p")!.getBoundingClientRect().bottom);
		assert.ok(gap >= 8, `references sit apart from the explanation (${gap} px)`);
		await page.context().close();
	});

	await context.test("at 320 CSS px with a 20 px default, nothing overflows and section names wrap between titles", async () => {
		const page = await open(browser, html, 320, 20);
		const overflow = await page.evaluate(() => [document.documentElement, ...document.querySelectorAll<HTMLElement>(".rhythm, .recommendation-list")]
			.filter(element => element.scrollWidth > element.clientWidth + 1 || element.getBoundingClientRect().right > window.innerWidth + 1)
			.map(element => `${element.className || element.tagName} ${element.scrollWidth}/${element.clientWidth}`));
		assert.deepEqual(overflow, []);
		const split = await page.evaluate(() => [...document.querySelectorAll<HTMLAnchorElement>(".refs a")]
			.filter(link => link.getClientRects().length > 1 && link.getBoundingClientRect().width < link.closest("dd")!.clientWidth)
			.map(link => link.textContent));
		assert.deepEqual(split, []);
		await page.context().close();
	});
});
