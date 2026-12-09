# Sentences to review by page

## Status

Accepted.

## Context

Designers asked where in a course the wording itself slows reading, page by page, so that difficulty in a course comes from its tasks rather than its sentences. The language view described lessons, not pages, and left question text out entirely, although a learner who misreads a question fails on its wording rather than the skill it checks.

## Decision

- `src/language.ts` (`PageReview`, `pageReviews`) counts three things on each page: sentences longer than the course's length reference (mean plus two standard deviations), possible passive patterns, and rare words first used on that page without a glossary tooltip. The counts stay separate and are never summed, following ADR 0004.
- The three were kept because each added reading time per word in the OneStop eye-movements corpus (Scientific Data, 2025): in a regression over 1,885 sentences, each read by about 30 adults, holding sentence length, word length and text version constant, sentences over 25 words added about 12 ms per word, possible passive patterns about 10 ms, and rare words about 185 ms each. Two or more clause cues, front-loaded openings and three or more nominalisations showed no added time, so they stay in Sentence structure as descriptions and are not counted here. The data are news paragraphs read by native speakers; reading time measures effort, not learning, so the evidence motivates the choice without validating a threshold.
- Question text from assessment blocks, without answer feedback, forms a `question` channel used only by this view, with sentence ids such as `3.9.q1`. It stays out of lesson profiles, the length reference, construction lists and vocabulary, so ADR 0010's exclusion of checks from on-screen prose still holds for every other measure. Narration attached to a question remains narration.
- A rare word counts on the page where it first appears on screen, even when narration used it earlier. Rare words come from the vocabulary measure, so a word that appears only in questions is not counted.
- Pages come from the course's page list, so an empty page shows zero counts. Courses not in English get no page review and no view, because all three rules use English word lists or patterns.

## Consequences

Glossary tooltips are the only explanation the view recognises; a definition in running text still counts the word.
