# Page links

## Status

Accepted.

## Context

Pages (ADR 0012) holds every per-page count, but the other views showed page numbers as plain text. A designer who saw a page in Pace, a sentence list or Item cues had to find that page in Pages by scrolling, and from a Pages row had to find the same page in Anatomy, Pace or Sentences to review by page the same way.

## Decision

- A page number in a table or list links to that page's row in Pages (`#pages-3.9`). `pageLink` in `src/places.ts` writes every such link, and `where` and `wheres` use it. The link keeps `data-page`, so hovering or focusing it still shows the page preview.
- Each Pages row links to the same page in Anatomy (the page's first row in "Every block"), Pace and Sentences to review by page. A link is left out when its target row doesn't exist: Anatomy when the page has no blocks, and Sentences to review when the page isn't counted there, such as a source page or a course not in English.
- A link into a table switches its view to Table mode, and when the view's lesson filter hides the row, sets the filter to the row's lesson. The same happens when the report opens at such an address or the reader goes Back to one. A contents link already switched modes this way; both now go through one handler in the report client. The row is centred in view unless it is taller than a third of the window, as stacked rows are at high zoom; then its top is shown, so the page number and title stay in sight.
- A page preview shown on keyboard focus never covers the focused link: it shrinks to the larger space above or below the link, and doesn't open when neither has room.
- Chart marks stay out of focus order (ADR 0006) and keep only their hover preview. Rows of "Every block" are not links: on a long course that table would add hundreds of tab stops.
- Source pointers such as `01-route.prax:8` stay text.
- Page links and a Pages row's links are underlined, unlike the report's other links, because they sit among plain numbers and labels in tables, where an undecorated link can't be told from text.

## Consequences

Every page number in a table or list is now a tab stop. Item cues' item labels link to the page rather than carrying a separate page number. In the Tasks table the page preview moves from the whole row to the page link.
