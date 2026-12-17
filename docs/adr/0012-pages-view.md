# Pages view

## Status

Accepted.

## Context

Designers reviewing a report had no place that showed everything about one page. Course trace, Anatomy, Pace and Sentences to review by page each plotted pages on their own axis, so a designer comparing a page's length, blocks, wording and questions read four views and matched page numbers by hand.

## Decision

- Course trace becomes Pages. Its view id stays `trace`, so comments and view links keep working. `report.json` keeps `trace` and gains `pages[]`, one record per page, built by `src/trace.ts` (`pageRecords`) from the measures each owning module already computes: page roles from `traceView`, words and time from `anatomy`, blocks by `lane` in `src/anatomy.ts`, the three wording counts from `pageReviews`, and item counts from `itemsByPage` in `src/item-cues.ts`.
- A cell has four states, so a measured zero is never confused with a count that wasn't taken: a number when measured; empty when the count doesn't apply to the page; "Not checked" with a reason when the rule couldn't run; no column when the review that supplies it hasn't run. In `report.json` the second and third are `null`, and `limits` names the reason for the third.
- Items with a cue to the key counts the five single-item patterns that can point to the key; items with option wording to review counts the two option-wording patterns. In a course not in English only duplicate options are checked, and the column header and `limits.cueToKey` say so.
- Following ADR 0004, the table has no totals, no colour scale and no default ranking, and the counts stay separate. In Chart mode each count is a lane of grey bars scaled to its highest page, which the lane label states.
- The Page column holds the page number, title and source pointer, and stays pinned while the other columns scroll sideways. Block columns use Anatomy's labels without its focusable definitions, which stay in Anatomy.
- On narrow screens Pages shows its table only, as every view does. The report is not designed for phone reading (maintainer decision, 2026-12-09), so Pages has no narrow chart.

## Consequences

Pages repeats counts that Anatomy and Pace also show. Those views stay whole, because each carries detail Pages does not: running time totals and block lists. Pages now holds the sentences behind its wording counts itself (ADR 0011), so the separate Sentences to review by page view was removed (owner decision, 2026-12-17).
