# Praxity Trace

Trace is a course review tool for learning designers. It reads a course and
writes one report that shows how the course is built:

- what each lesson is made of
- where objectives are stated, taught and checked
- where the instruction for each knowledge check sits
- what learners are asked to do
- where concepts appear and return
- where the reading gets hard
- whether the options of a knowledge check give away its key

Use it when you inherit a course, before a design review, or before you rewrite
a lesson. Trace shows the course; you decide what to change.

Status: experimental. Views and the report format may change between versions.

## Install

The `@praxity/trace` package is not published to npm yet; install the supplied tarball first.

Trace requires Node 24 or 26 LTS (`>=24.22.1 <27`). Replace `<version>` with the supplied
tarball's version and install it with:

```sh
npm install "./praxity-trace-<version>.tgz"
npx --no-install praxity-trace --help
```

To work from source, use Node 24.22.1, install pnpm and run:

```sh
git clone https://github.com/Praxity/praxity-trace.git
cd praxity-trace
pnpm install
```

Run source with `node src/cli.ts`. To link the compiled `praxity-trace` command,
run `pnpm prepack` followed by `pnpm link --global`.

## Read a course

Trace reads three kinds of input:

- A Praxity Studio course. Export its structure with
  `praxity inspect <course-dir> --schema 1 > course.json`. Schema 0 still works.
- A folder of static HTML pages.
- An unzipped SCORM package.

```sh
praxity-trace report course.json --out report/
```

Open `report/report.html` in a browser. `report/report.json` holds the same data
for an LLM or a script. Every view has a Chart mode and a Table mode, and
every mark points to its lesson file and line.

## Views that need an LLM

Some views need judgment, such as which knowledge check covers which objective.
Trace never calls an LLM itself. It prepares a bundle with the course text, a
prompt and the answer format. You run the bundle through an LLM you already use,
such as Claude or ChatGPT, and save its answer. Trace checks the answer against
this revision of the course and draws the view.

```sh
praxity-trace prepare alignment course.json --out bundle/
# run bundle/prompt.md and bundle/course.md through your LLM; save its output as bundle/answer.json
praxity-trace report course.json --out report/ --alignment bundle/answer.json
```

The report labels these readings as interpretations. The item-cue probes work
the same way, with separate solvers that never see the answer keys.
[skill/SKILL.md](skill/SKILL.md) documents every command and bundle for agents.

## Limits

- Studio's inspect output gives Trace the text of supported blocks only, and
  the report says what is missing. Inspect output from older Studio versions
  also lacks answer keys, scoring and media details. Trace does not measure
  audio or video playback length.
- HTML exports other than Studio's are read as far as their markup allows.
  Players that build their pages with JavaScript are not supported.
- Rare words, sentence-structure patterns, cohesion measures and most scripted
  item-cue checks use English word lists. They switch on the course locale only
  (Studio defaults an omitted locale to en), so they do not skip non-English
  lessons inside an English course. Totals and flags on any non-English lessons
  or unmarked passages are not reliable. The masked item-cue probe is stricter.
  It checks each lesson's authored language provenance (lesson lang or course
  locale, never Studio's default) plus a listed-word screen.
- Trace gives no scores, grades or pass marks.

## Licence

Praxity Trace by Ariel Harlap. Praxity-authored code is licensed under the
[MIT licence](LICENSE). Third-party components and data keep their own licences;
see [NOTICE.md](NOTICE.md).

Earlier versions of this repository published under PolyForm Perimeter 1.0.1
or earlier Praxity terms are also available under the MIT licence from 2026-11-21.

See [LICENSING.md](LICENSING.md) for details.
