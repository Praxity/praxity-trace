import { inlineClient } from "./client.ts";
import { icon } from "./icons.ts";
export function themeable(css: string): string {
	const marker = "@media (prefers-color-scheme:dark){";
	let out = "";
	let from = 0;
	for (let start = css.indexOf(marker); start !== -1; start = css.indexOf(marker, from)) {
		let depth = 1;
		let end = start + marker.length;
		for (; end < css.length && depth > 0; end += 1) {
			if (css[end] === "{") depth += 1;
			else if (css[end] === "}") depth -= 1;
		}
		const inner = css.slice(start + marker.length, end - 1);
		const scope = (prefix: string) =>
			inner.replace(/([^{}]+)\{([^{}]*)\}/g, (_, selectors: string, body: string) =>
				`${selectors.split(",").map((selector) => `${prefix} ${selector.trim()}`).join(",")}{${body}}`,
			);
		out += `${css.slice(from, start)}${marker}${scope(":root:not([data-theme=light])")}}${scope(":root[data-theme=dark]")}`;
		from = end;
	}
	return out + css.slice(from);
}

export const THEME_HEAD_SCRIPT = `try{const t=localStorage.getItem('trace-theme');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t;}catch{}`;

export const THEME_BUTTON = `<button type="button" id="theme-toggle" class="icon-button" aria-label="Switch to dark mode" title="Switch to dark mode">${icon("moon", 18).replace('class="icon"', 'class="icon theme-moon"')}${icon("sun", 18).replace('class="icon"', 'class="icon theme-sun"')}</button>`;

export function themeClient() {
  const root = document.documentElement;
  const button = document.getElementById('theme-toggle');
  if (!button) return;
  const system = matchMedia('(prefers-color-scheme: dark)');
  const dark = () => root.dataset.theme ? root.dataset.theme === 'dark' : system.matches;
  const name = () => {
    const label = dark() ? 'Switch to light mode' : 'Switch to dark mode';
    button.setAttribute('aria-label', label);
    button.dataset.tip = label;
    if (button.hasAttribute('aria-describedby')) button.dispatchEvent(new Event('pointerenter'));
  };
  name();
  system.addEventListener('change', name);
  button.addEventListener('click', () => {
    const theme = dark() ? 'light' : 'dark';
    root.dataset.theme = theme;
    try { localStorage.setItem('trace-theme', theme); } catch {}
    name();
  });
}
export const THEME_SCRIPT = inlineClient(themeClient);

export const THEME_STYLE = themeable(`
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
.theme-sun{display:none}@media (prefers-color-scheme:dark){.theme-moon{display:none}.theme-sun{display:block}}
`);
