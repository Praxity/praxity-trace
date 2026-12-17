# Chart and table modes

Each view offers two representations of the same data, switched by a Chart / Table control: a table, which is the accessible and complete representation, and a chart, which is free to be more visual and less table-bound (an alluvial flow, a pixel grid, a matrix). The table meets WCAG 2.2 AA in full: keyboard reachable, screen-reader labelled, reflowing at 320 CSS px. The chart must meet contrast and must not trap focus, but its individual marks need not be focusable or reflow; it carries a text summary and points to the table. This keeps a keyboard or screen-reader user from tabbing through thousands of marks, and lets a chart earn its place by showing a pattern rather than by being accessible on its own. Agents read `report.json`, not either representation.

## Implementation constraints

Source: [implementation before comment removal](https://github.com/Praxity/praxity-trace/tree/43b707be616875eec49542460baecd77d95d0db8). The rules below govern the named files and symbols.

### `src/alignment-view.ts`: `matrix`

One line per group: the first objective in full, the rest as ids whose text shows on hover, so a large group does not stretch its row. The chart is aria-hidden, so the ids hover but take no focus; Table mode and the Course trace list every member in full.

### `src/alignment-view.ts`: `taxonomyByLesson`

A reviewer level that differs from the listed one gets its own band right of the lesson's other dots, wide enough for its direct label, so its connector and label cross no other mark. Lessons with no difference keep the plain column. The width per character is an estimate for 11 px system-ui. Each framework reads upward from its foundations, as Bloom does from Remember: Fink from foundational knowledge, Gagné from verbal information through cognitive strategies, then attitudes and motor skills.

### `src/alignment-view.ts`: `taxonomyByLesson`

Ordered taxonomies read upward from the lowest level; Fink's dimensions are not a hierarchy. The solid dot stays at the listed level, the verb-list measurement; the open grey circle at the reviewer's level is an interpretation, joined to it and labelled where it sits.

### `src/trace.ts`: `renderTrace` (wording counts)

Pages' wording counts open to their sentences only in Table mode, because chart marks take no focus. A note in the lead, shown in both modes, tells chart readers to open a count in Table mode to see the sentences or words behind it.

### `src/modes.ts`: `emptyView`

Acronyms with no acronyms, and Emphasis with no emphasised phrase in any lesson, show their heading and one sentence, with no question, chart, table, method or guidance, because an empty table or a chart of zeros gives the designer nothing to compare (owner decision, 2026-12-17). The sentence separates three cases: a measured zero ("No acronyms found."), a zero from partial input ("No acronyms found in the text Trace could read", linking to the coverage note) and no text to check. A view with any result keeps both modes, including lessons with none beside lessons with some.

### `src/modes.ts`: `absence`

Absence claims share one coverage qualifier in HTML, SVG labels and plain tooltips. Charts have role="img", so keep their labels noninteractive; the table supplies the coverage link.

### `src/modes.ts`: `reflowTables`

Narrow screens stack each table row into "column: value" lines (MODES_STYLE). Each data table carries explicit table roles to preserve its accessible structure when CSS changes its display, and each body cell names its column in data-label for the visible label. A label is the header cells over the cell's logical column, outermost first; a cell spanning columns takes only the headers those columns share, so a note across a whole row has none. The attributes go in at their parsed offsets and every other byte stays as the renderer wrote it. A table hidden from assistive technology is a chart drawn with table markup and keeps its layout.

The original comment reported that Chromium drops table semantics after block display is applied. Evidence: the code comment this replaced (commit 43b707be616875eec49542460baecd77d95d0db8); not independently verified. The existing tests establish Trace's guarded output, not a reproduction with the roles removed: `test/report-shell.test.ts`, "reflowed tables keep explicit roles and label each cell by its logical column", checks generated roles; `test/report-accessibility.test.ts`, "stacked Table accessibility semantics at 320 CSS px", compares accessibility snapshots before and after reflow.

### `src/modes.ts`: `viewBlock`

Every table outside the chart is data a reader may need at 320 CSS px, the lead's included.

The lead stays above the data. "How this is counted" and "What to look for" follow the data in one row, so a reader reaches the chart or table first. They follow the data at every width. Moving them above the table with CSS order on narrow screens would make the visual order differ from the DOM order, so keyboard focus and screen readers would reach them in a different place from where they appear (WCAG 2.2 SC 2.4.3 and 1.3.2). The report is not designed for phone reading.

### `src/modes.ts`: `modesClient`

Sets every view's mode from the top bar and remembers it; builds the lesson filters. A filter hides table rows from other lessons and dims chart marks from other lessons, so a course-wide chart keeps its shape while the chosen lessons stand out. The lessons a row belongs to: a pair of pages can span two. Explicit attributes first, then a page pointer, then a leading "L3" or "3.9" in the row's first cell. One lesson or all: a chart drawn per lesson swaps in its expanded version; other charts dim marks from other lessons; tables hide their rows.

### `src/modes.ts`: `apply`

Tagged rows, list items and lesson headings hide when none of their lessons match. Untagged chart rows keep their context while individual marks dim. Marks dim; row labels, which also carry pages, stay readable.

### `src/report.ts`: `show`

The comment composer sits where the tooltip would; hovering marks behind it must not cover it. Tall chart columns: open beside the pointer, not below the whole plot. No room below: open above the trigger rather than clamping over it, which would block its click.

### `src/report.ts`: `setup`

`reportClient.setup` only adds an `aria-label` when the element has an explicit role or is one of its listed native elements. Other elements, including SVG shapes without a role, retain `data-tip` for tooltip and comment text. [WAI-ARIA 1.2, generic role](https://www.w3.org/TR/wai-aria-1.2/#generic) prohibits accessible names on generic containers; the SVG exclusion is Trace's implementation rule, not a blanket ARIA prohibition on SVG names.

Keep focus listeners off SVG chart marks. Chromium's [`SVGGraphicsElement::SupportsFocus`](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/third_party/blink/renderer/core/svg/svg_graphics_element.h) makes a rendered graphics element focusable when `HasFocusEventListeners()` is true. [`SVGElement::HasFocusEventListeners`](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/third_party/blink/renderer/core/svg/svg_element.cc) checks focusin, focusout, focus and blur listeners. Marks retain pointer previews; Table mode supplies keyboard access to the same details, without adding chart marks to focus navigation. The existing "Chart Tab order and focus contrast" subtest in `test/report-accessibility.test.ts` checks Trace's resulting keyboard order. Focus moved by script after a click must not pop a tooltip.

### `src/report.ts`: `STYLE` (contents rail)

Above 800 px the contents rail opens into a panel on hover or focus. Each row keeps its height and right edge whether the panel is open or closed, and labels stay on one line, so opening the panel never moves the row under the pointer and a click lands on the row the pointer entered. At 800 px and narrower the contents are a grid at the report's text size that doesn't change on hover, focus or tap.

### `src/report.ts`: `sizeTables`

A table stacked for a narrow screen keeps its full height in the page; the cue claims a scroll region only where the region really scrolls.

### `src/report.ts`: `reportClient`

Sortable tables: a sort button beside each column label cycles ascending, descending and the original (course) order. Tables whose rows form groups (rowspans, grouped members) keep their order. Decorative chart tables are hidden from assistive technology and must not gain controls.

### `src/report.ts`: `renderHtml`

Recommendations open the report but link to views drawn after them, so they render last.

### `src/scrollhint.ts`: `update`

An arrow disappears at the edge. Keep keyboard focus in its scroll region when it does.

### `src/theme.ts`: `THEME_HEAD_SCRIPT`

Apply the saved theme in `<head>` before first paint, so loading does not flash the wrong theme.
