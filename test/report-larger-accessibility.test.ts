import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test } from "node:test";
import { chromium } from "playwright";
import { parseComments } from "../src/comments.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

test("larger report keeps visual tables decorative and disclosures reachable", { timeout: 60_000 }, async context => {
	if (!existsSync(chromium.executablePath())) {
		if (process.env.TRACE_SKIP_BROWSER === "1") { context.skip("Chromium executable missing; explicit TRACE_SKIP_BROWSER=1"); return; }
		assert.fail("Playwright Chromium is missing. Run pnpm exec playwright install chromium.");
	}
	const directory = await mkdtemp(join(tmpdir(), "trace-larger-accessibility-"));
	context.after(() => rm(directory, { recursive: true, force: true }));
	const fixture = JSON.parse(await readFile(join(root, "test/fixtures/lantern-marsh/inspect.json"), "utf8"));
	const text = fixture.lessons[0].pages[0].blocks[1].texts[0];
	text.value = text.value.replace("station", "<strong>station</strong>");
	const input = join(directory, "inspect.json");
	await writeFile(input, JSON.stringify(fixture));
	const result = spawnSync(process.execPath, [join(root, "src/cli.ts"), "report", input, "--out", directory], { cwd: root, encoding: "utf8", timeout: 30_000 });
	assert.equal(result.status, 0, `Report CLI failed: ${result.error ?? ""}\n${result.stdout}\n${result.stderr}`);
	const browser = await chromium.launch({ headless: true });
	try {
		const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
		const errors: string[] = [];
		page.on("pageerror", error => errors.push(error.message));
		await page.goto(pathToFileURL(join(directory, "report.html")).href);
		assert.deepEqual(errors, [], "Report client must initialise without errors");
		await context.test("hidden visual tables have no keyboard controls", async () => {
			const visual = page.locator(".emphasis-bars");
			assert.equal(await visual.count(), 1);
			assert.ok(await visual.locator("tbody tr").count() > 6, "Fixture must exercise the sort enhancement's row threshold");
			const hiddenTables = page.locator('table[aria-hidden="true"], [aria-hidden="true"] table');
			assert.ok(await hiddenTables.count(), "Fixture must contain a decorative table");
			assert.deepEqual(await hiddenTables.evaluateAll(tables => tables.flatMap(table => [...table.querySelectorAll("*")]
				.filter(element => element instanceof HTMLElement && element.tabIndex >= 0)
				.map(element => element.outerHTML))), [], "Assistive-hidden chart tables must not gain focusable descendants");
		});
		await context.test("accessible Emphasis table still sorts with the keyboard", async () => {
			await page.locator('input[name="mode-all"][value="table"]').check();
			const table = page.locator('#view-emphasis .mode-table table:has(> caption:text-is("Emphasised phrases by lesson"))');
			const head = table.locator("thead th").filter({ has: page.getByRole("button", { name: "Sort by Lesson", exact: true }) });
			const button = head.getByRole("button", { name: "Sort by Lesson", exact: true });
			const original = await table.locator("tbody tr").evaluateAll(rows => rows.map(row => ({
				text: row.textContent,
				lesson: Number((row as HTMLTableRowElement).cells[0]?.textContent?.trim().slice(1)),
			})));
			assert.ok(original.length > 6 && original.every(row => Number.isFinite(row.lesson)) && new Set(original.map(row => row.lesson)).size > 1);
			await button.focus();
			for (const [key, state, expected] of [
				["Enter", "ascending", [...original].sort((a, b) => a.lesson - b.lesson)],
				["Space", "descending", [...original].sort((a, b) => b.lesson - a.lesson)],
				["Enter", null, original],
			] as const) {
				await page.keyboard.press(key);
				assert.equal(await head.getAttribute("aria-sort"), state);
				assert.deepEqual(await table.locator("tbody tr").allTextContents(), expected.map(row => row.text));
				assert.equal(await button.evaluate(element => element === document.activeElement), true, "Sorting must retain keyboard focus");
			}
		});
		await context.test("disclosure targets meet 24 CSS px and reflow at 320 CSS px", async () => {
			const adjacent = page.locator('.sentence-structure tr[data-lesson="3"] td[colspan="7"] > .review-group > summary');
			assert.ok(await adjacent.count() >= 2, "Fixture must exercise adjacent construction disclosures");
			for (const width of [1440, 320]) {
				await page.setViewportSize({ width, height: 900 });
				for (const value of ["chart", "table"]) {
					await page.locator(`input[name="mode-all"][value="${value}"]`).check();
					const targets = await page.locator(".report-content summary").evaluateAll(elements => elements
						.filter(element => element.getClientRects().length)
						.map(element => ({ text: element.textContent, width: element.getBoundingClientRect().width, height: element.getBoundingClientRect().height })));
					assert.ok(targets.length, "Fixture must show disclosure controls");
					assert.deepEqual(targets.filter(target => target.width < 24 || target.height < 24), [], `${value} at ${width} CSS px: disclosure targets must be at least 24 by 24 CSS px`);
				}
				if (width === 320) assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, "Disclosure sizing must preserve narrow report reflow");
			}
		});
		await context.test("disclosures follow the data at every width", async () => {
			await page.locator('input[name="mode-all"][value="table"]').check();
			for (const width of [1440, 600, 320]) {
				await page.setViewportSize({ width, height: 900 });
				const order = await page.locator(".view").evaluateAll(views => views.flatMap(view => {
					const notes = view.querySelector(":scope > .view-notes"), table = view.querySelector(":scope > .mode-table");
					if (!notes || !table?.getClientRects().length) return [];
					return [{ view: view.id, below: notes.getBoundingClientRect().top >= table.getBoundingClientRect().bottom }];
				}));
				assert.ok(order.length > 5, "Fixture must have views with disclosures and tables");
				assert.deepEqual(order.filter(item => !item.below), [], `${width} CSS px: disclosures below the table`);
			}
			await page.setViewportSize({ width: 1440, height: 900 });
			await page.locator('input[name="mode-all"][value="chart"]').check();
		});
		await context.test("table headers show their whole label", async () => {
			await page.setViewportSize({ width: 1440, height: 900 });
			for (const mode of ["table", "chart"]) {
				await page.locator(`input[name="mode-all"][value="${mode}"]`).check();
				const clipped = await page.locator(".report-content thead th").evaluateAll(heads => heads
					.filter(head => head.getClientRects().length && head.scrollWidth > head.clientWidth + 1)
					.map(head => head.textContent?.trim()));
				assert.deepEqual(clipped, [], `${mode} mode: no table header may be cut off`);
			}
			assert.ok(await page.locator(".cue-matrix thead th").first().isVisible(), "Chart mode must show the Item cues matrix headers");
		});
		await context.test("a link to the assessment groups opens their closed disclosure", async () => {
			await page.setViewportSize({ width: 1440, height: 900 });
			const evidence = page.locator("details.source-evidence");
			assert.equal(await evidence.evaluate(details => (details as HTMLDetailsElement).open), false, "Fixture must start with the disclosure closed");
			await page.locator("#view-item-cues > .view-notes > details.method:not(.guide) > summary").click();
			const link = page.locator('#view-item-cues a[href="#assessment-groups"]');
			await link.click();
			assert.equal(await evidence.evaluate(details => (details as HTMLDetailsElement).open), true);
			assert.ok(await page.locator("#assessment-groups").isVisible());
			await evidence.evaluate(details => { (details as HTMLDetailsElement).open = false; });
			await link.evaluate(element => element.addEventListener("click", event => event.preventDefault(), { once: true }));
			await link.click();
			assert.equal(await evidence.evaluate(details => (details as HTMLDetailsElement).open), true, "Trace opens the disclosure itself, without the browser's fragment navigation");
			await evidence.evaluate(details => { (details as HTMLDetailsElement).open = false; });
			await page.locator("#view-item-cues > .view-notes > details.method:not(.guide)").evaluate(details => { (details as HTMLDetailsElement).open = false; });
		});
		await context.test("the lesson filter hides rows and items from other lessons, then resets", async () => {
			await page.setViewportSize({ width: 1440, height: 900 });
			const menu = page.locator('.lesson-filter[data-filter-view="all"] > details');
			const pick = async (value: string) => {
				await menu.locator("summary").click();
				await menu.locator(`input[value="${value}"]`).check();
			};
			const rows = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".view :is(tbody tr, li)[data-lesson], .view :is(tbody tr, li)[data-lessons]")]
				.map(element => ({ lessons: (element.dataset.lessons ?? element.dataset.lesson ?? "").split(" ").filter(Boolean).map(Number), hidden: element.hidden }))
				.filter(row => row.lessons.length));
			await pick("3");
			const filtered = await rows();
			assert.ok(filtered.some(row => row.lessons.length > 1 && row.lessons.includes(3)), "Fixture must tag a row with several lessons");
			assert.ok(filtered.some(row => !row.lessons.includes(3)), "Fixture must have rows from other lessons");
			assert.deepEqual(filtered.filter(row => row.hidden === row.lessons.includes(3)), [], "Lesson 3 shows exactly the rows tagged with lesson 3");
			await pick("all");
			assert.deepEqual((await rows()).filter(row => row.hidden), [], "All lessons shows every row again");
		});
		await context.test("a sentence comment in a table row keeps its own page and source, and stored comments are validated on load", async () => {
			await page.setViewportSize({ width: 1440, height: 900 });
			await page.locator('input[name="mode-all"][value="table"]').check();
			const target = await page.evaluate(() => {
				for (const row of document.querySelectorAll("tr")) {
					const first = row.querySelector<HTMLElement>("[data-page]")?.dataset.page;
					for (const item of row.querySelectorAll<HTMLElement>("li[id]")) {
						const pointer = item.querySelector<HTMLElement>("[data-page]");
						if (!pointer || pointer.dataset.page === first) continue;
						for (let parent = item.parentElement; parent; parent = parent.parentElement) if (parent instanceof HTMLDetailsElement) parent.open = true;
						if (!item.getClientRects().length) continue;
						item.scrollIntoView();
						return { id: item.id, title: pointer.getAttribute("title") ?? pointer.dataset.tip ?? "" };
					}
				}
				return null;
			});
			assert.ok(target, "Fixture must have a table row with sentences from more than one page");
			const quote = page.locator(`li[id="${target.id}"] q`);
			await quote.evaluate(element => {
				const range = document.createRange();
				range.selectNodeContents(element);
				getSelection()!.removeAllRanges();
				getSelection()!.addRange(range);
			});
			await quote.dispatchEvent("mouseup");
			await page.locator("#comments-selection").click();
			await page.locator("#comments-note").fill("Split this sentence.");
			await page.locator("#comments-save").click();
			const stored = await page.evaluate(() => Object.entries(localStorage).filter(([key]) => key.startsWith("praxity-trace-comments:")));
			assert.equal(stored.length, 1);
			const [comment] = parseComments(stored[0]![1]).comments;
			const [lesson, number] = target.id.split(".").map(Number);
			const source = /· (.+):(\d+)$/.exec(target.title);
			assert.ok(source, `Sentence pointer needs a file and line: ${target.title}`);
			assert.equal(comment?.target.sentence, target.id);
			assert.deepEqual(comment?.target.page, { lesson, page: number });
			assert.deepEqual(comment?.source, { file: source[1], line: Number(source[2]) });
			assert.ok(comment?.quote?.exact.trim(), "The selected words are the quote");
			await page.reload();
			assert.equal(await page.locator("#comments-open").getAttribute("aria-label"), "Comments, 1", "A saved comment reloads from storage");
			await page.evaluate(([key, value]) => {
				const file = JSON.parse(value!);
				file.comments[0].target.sentence = "3.9.t0";
				localStorage.setItem(key!, JSON.stringify(file));
			}, stored[0]!);
			await page.reload();
			assert.equal(await page.locator("#comments-status").textContent(), "Stored comments could not be read. They are still saved in this browser.");
			assert.equal(await page.locator("#comments-open").getAttribute("aria-label"), "Comments, 0");
			await page.evaluate(() => localStorage.clear());
		});
		await context.test("a comment on a view's notes takes the view's own heading", async () => {
			await page.reload();
			await page.setViewportSize({ width: 1440, height: 900 });
			await page.locator('input[name="mode-all"][value="table"]').check();
			const notes = page.locator("#view-item-cues > .view-notes > details.method:not(.guide)");
			await notes.evaluate(details => { (details as HTMLDetailsElement).open = true; });
			const quote = notes.locator(":scope > p").first();
			await quote.scrollIntoViewIfNeeded();
			await quote.evaluate(element => {
				const range = document.createRange();
				range.selectNodeContents(element);
				getSelection()!.removeAllRanges();
				getSelection()!.addRange(range);
			});
			await quote.dispatchEvent("mouseup");
			await page.locator("#comments-selection").click();
			await page.locator("#comments-note").fill("Shorten this.");
			await page.locator("#comments-save").click();
			const stored = await page.evaluate(() => Object.entries(localStorage).filter(([key]) => key.startsWith("praxity-trace-comments:")));
			const [comment] = parseComments(stored[0]![1]).comments;
			assert.equal(comment?.view, "item-cues");
			assert.equal(comment?.heading, "Item cues");
			await page.evaluate(() => localStorage.clear());
			await notes.evaluate(details => { (details as HTMLDetailsElement).open = false; });
		});
		await context.test("a page link opens Pages in Table mode at that page's row, from a click, Back or a fresh load, and the row links back", async () => {
			const inView = (selector: string) => page.locator(selector).evaluate(element => { const rect = element.getBoundingClientRect(); return rect.height > 0 && rect.top >= 0 && rect.bottom <= window.innerHeight; });
			await page.locator('#view-trace .seg-mode input[value="chart"]').check();
			await page.locator("#view-trace .lesson-filter summary").click();
			await page.locator('#view-trace .lesson-filter input[value="2"]').check();
			const link = page.locator('#view-pace .mode-table tr[data-lesson="1"] a[href^="#pages-"]').first();
			const key = (await link.getAttribute("href"))!.slice("#pages-".length);
			const row = `[id="pages-${key}"]`;
			assert.equal(await page.locator(row).isVisible(), false);
			await link.click();
			await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
			assert.equal(await page.locator('#view-trace .seg-mode input[value="table"]').isChecked(), true);
			assert.equal(await page.locator('#view-trace .lesson-filter input[value="1"]').isChecked(), true);
			assert.equal(await inView(row), true, "The link must scroll its row into view");
			assert.equal(await page.evaluate(() => location.hash), `#pages-${key}`);
			await page.locator('#view-pace .seg-mode input[value="chart"]').check();
			await page.locator(row).locator("a", { hasText: "Pace" }).click();
			await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
			assert.equal(await page.locator('#view-pace .seg-mode input[value="table"]').isChecked(), true);
			assert.equal(await inView(`[id="pace-${key}"]`), true);
			await page.locator("#view-trace .lesson-filter summary").click();
			await page.locator('#view-trace .lesson-filter input[value="2"]').check();
			await page.goBack();
			await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
			assert.equal(await page.evaluate(() => location.hash), `#pages-${key}`);
			assert.equal(await inView(row), true, "Back must show the row again");
			const url = page.url();
			await page.evaluate(() => localStorage.clear());
			await page.goto("about:blank");
			await page.goto(url);
			await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
			assert.equal(await page.locator('#view-trace .seg-mode input[value="table"]').isChecked(), true);
			assert.equal(await inView(row), true, "Opening the report at a page link must show the row");
		});
		await context.test("old Sentences to review by page links and comments lead to the page's wording counts in Pages, which open from the keyboard", async () => {
			const inView = (selector: string) => page.locator(selector).evaluate(element => { const rect = element.getBoundingClientRect(); return rect.height > 0 && rect.top >= 0 && rect.bottom <= window.innerHeight; });
			const settle = () => page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
			const base = page.url().split("#")[0]!;
			const wording = page.locator("#view-trace .mode-table details.wording").first();
			const key = await wording.evaluate(element => element.closest("tr")!.id.slice("pages-".length));
			const sentence = await wording.locator("li[data-sentence]").first().getAttribute("data-sentence");
			assert.ok(sentence, "Fixture must have a wording count that lists sentences");
			await page.evaluate(() => localStorage.clear());
			await page.goto("about:blank");
			await page.goto(`${base}#page-review-${key}`);
			await settle();
			assert.equal(await page.evaluate(() => location.hash), `#pages-${key}`);
			assert.equal(await page.locator('#view-trace .seg-mode input[value="table"]').isChecked(), true);
			assert.equal(await inView(`[id="pages-${key}"]`), true, "An old page link must show the page's row in Pages");
			await page.goto("about:blank");
			await page.goto(`${base}#view-page-review`);
			await settle();
			assert.equal(await page.evaluate(() => location.hash), "#view-trace");
			assert.equal(await inView("#trace"), true, "An old view link must show the Pages heading");
			assert.equal(await inView('#view-trace .seg-mode'), true, "An old view link must show the Chart and Table control in Pages");
			const [lesson, number] = key.split(".").map(Number);
			const meta = JSON.parse(await page.locator("#report-meta").textContent() ?? "{}");
			const at = "2026-12-01T00:00:00Z";
			await page.evaluate(([storage, file]) => localStorage.setItem(storage!, file!), [`praxity-trace-comments:${meta.courseHash}`, JSON.stringify({ schema: "praxity-trace-comments/0", course: meta.course, courseHash: meta.courseHash, comments: [{ id: "legacy", created: at, updated: at, view: "sentences", heading: "Sentences to review by page", target: { label: null, page: { lesson, page: number }, objectives: null, sentence, row: null }, source: null, quote: null, note: "Shorten this." }] })]);
			await page.goto("about:blank");
			await page.goto(base);
			await page.locator("#comments-open").click();
			await page.getByRole("button", { name: "Go to the comment on Sentences › Sentences to review by page" }).click();
			await settle();
			assert.equal(await page.evaluate(key => (() => { const active = document.activeElement; return Boolean(active?.closest("#view-trace") && (active.closest(`[id="pages-${key}"]`) || active.closest<HTMLElement | SVGElement>("[data-page]")?.dataset.page === key)); })(), key), true, "An old comment must lead to its page in Pages");
			await page.evaluate(() => localStorage.clear());
			await page.reload();
			await page.locator('#view-trace .seg-mode input[value="table"]').check();
			const summary = page.locator(`[id="pages-${key}"] details.wording > summary`).first();
			await summary.focus();
			for (const key of ["Enter", "Space"]) {
				await page.keyboard.press(key);
				assert.equal(await summary.evaluate(element => (element.parentElement as HTMLDetailsElement).open), true, `${key} opens a wording count`);
				assert.equal(await summary.locator("xpath=..").locator(".review").isVisible(), true, `${key} shows the sentences or words`);
				await page.keyboard.press(key);
				assert.equal(await summary.evaluate(element => (element.parentElement as HTMLDetailsElement).open), false, `${key} closes a wording count`);
			}
		});
		await context.test("a wording count opened near the table's right edge scrolls sideways into view beside the pinned page column, without moving the page or focus", async () => {
			const settle = () => page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
			const summary = page.locator('#view-trace tr[id="pages-3.2"] details.wording > summary').first();
			const open = async (width: number, how: "mouse" | "keyboard") => {
				await page.setViewportSize({ width, height: 810 });
				await page.evaluate(() => localStorage.clear());
				await page.reload();
				if (width > 600) await page.locator('#view-trace .seg-mode input[value="table"]').check();
				await summary.scrollIntoViewIfNeeded();
				await page.evaluate(() => window.addEventListener("toggle", () => { document.body.dataset.toggledAt = String(scrollY); }, { capture: true, once: true }));
				if (how === "mouse") await summary.click();
				else { await summary.focus(); await page.keyboard.press("Enter"); }
				await settle();
				return summary.evaluate(element => {
					const wrap = element.closest(".table-wrap")!;
					const box = wrap.getBoundingClientRect();
					const pinned = element.closest("tr")!.querySelector("th[scope=row]")!.getBoundingClientRect().right;
					const fade = parseFloat(getComputedStyle(wrap.parentElement!, "::after").width) || 0;
					const shown = [element, element.parentElement!.querySelector(".review")!].map(part => part.getBoundingClientRect());
					return {
						open: (element.parentElement as HTMLDetailsElement).open,
						inView: shown.every(rect => rect.width > 0 && rect.left >= pinned - 0.5 && rect.right <= box.left + wrap.clientWidth - fade + 0.5),
						scrolled: wrap.scrollWidth > wrap.clientWidth,
						pageMoved: scrollY - Number(document.body.dataset.toggledAt),
						focused: document.activeElement === element,
						pageWidth: document.documentElement.scrollWidth,
					};
				});
			};
			for (const width of [1440, 1024, 620]) for (const how of ["mouse", "keyboard"] as const) {
				const result = await open(width, how);
				assert.equal(result.scrolled, true, `At ${width}px the Pages table must scroll sideways for this check`);
				assert.deepEqual({ open: result.open, inView: result.inView, pageMoved: result.pageMoved, focused: result.focused }, { open: true, inView: true, pageMoved: 0, focused: true }, `At ${width}px, opening by ${how} must show the count and its sentences between the page column and the right fade`);
			}
			const narrow = await open(320, "mouse");
			assert.deepEqual({ open: narrow.open, scrolled: narrow.scrolled, pageWidth: narrow.pageWidth }, { open: true, scrolled: false, pageWidth: 320 }, "At 320px the stacked table opens a count without sideways scrolling");
		});
	} finally { await browser.close(); }
});
