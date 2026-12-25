import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import type { TestContext } from "node:test";
import { chromium } from "playwright";

export const root = resolve(import.meta.dirname, "..");

export function cli(args: string[]): void {
	const result = spawnSync(process.execPath, [join(root, "src/cli.ts"), ...args], { cwd: root, encoding: "utf8", timeout: 30_000 });
	assert.equal(result.status, 0, `${args.join(" ")}\n${result.error ?? ""}\n${result.stdout}\n${result.stderr}`);
}

export function hasChromium(context: TestContext): boolean {
	if (existsSync(chromium.executablePath())) return true;
	if (process.env.TRACE_SKIP_BROWSER !== "1") assert.fail("Playwright Chromium is missing. Run pnpm exec playwright install chromium (CI: pnpm exec playwright install --with-deps chromium). Local opt-out only: TRACE_SKIP_BROWSER=1.");
	context.skip("Chromium executable missing; explicit TRACE_SKIP_BROWSER=1");
	return false;
}
