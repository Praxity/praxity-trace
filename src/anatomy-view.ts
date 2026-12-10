import { type LessonAnatomy, READING_WPM, type Rhythm, type Stretch } from "./anatomy.ts";
import { absence, generated, legend, lessonVariants, method, segmented, viewBlock } from "./modes.ts";
import { esc, lessonHeading, pageKey } from "./places.ts";

type Shape = { anatomy: LessonAnatomy[]; rhythm: Rhythm; speakingWpm: number };

const LANES = ["text", "media", "explore", "activity", "check", "unknown"] as const;
const lanesFor = (lessons: LessonAnatomy[]) => LANES.filter(lane => lane !== "unknown" || lessons.some(lesson => lesson.marks.some(mark => mark.knowledgeCheck === null)));
const LANE_LABEL: Record<(typeof LANES)[number], string> = {
	unknown: "Activity or check",
	text: "Text",
	media: "Media",
	explore: "Explore",
	activity: "Activity",
	check: "Knowledge check",
};
const LANE_HELP: Record<(typeof LANES)[number], string> = {
	unknown: "Trace could not find whether this has a right answer, so it may be an activity or a knowledge check.",
	text: "Text read on screen: paragraphs, lists, tables, notes, quotes, code, visible cards and sequences.",
	media: "Images, video, audio, charts and embedded documents.",
	explore: "Content the learner opens or steps through: accordions, tabs, flip cards, card carousels, scrollable horizontal sequences and labelled graphics. Interactive, but nothing to answer.",
	activity: "A response without a right answer, such as a reflection or a checklist.",
	check: "A question with a right answer.",
};
const partialInput = (lessons: LessonAnatomy[]) => lessons.some(lesson => lesson.pace.some(page => page.measurementStatus === "partial"));
const laneHelp = (role: (typeof LANES)[number], partial: boolean) => role === "unknown" && partial ? `May be an activity or a knowledge check. ${absence(true, "", "A right answer was", "text")}.` : LANE_HELP[role];
const laneHeading = (role: (typeof LANES)[number], partial: boolean) => `<abbr class="defined" tabindex="0" title="${esc(laneHelp(role, partial))}">${LANE_LABEL[role]}</abbr>${role === "unknown" && partial ? ` <span class="file">(Trace can't tell which; see <a href="#coverage">coverage note</a>)</span>` : ""}`;
function lane(mark: LessonAnatomy["marks"][number]): (typeof LANES)[number] {
	return mark.knowledgeCheck === null ? "unknown" : mark.knowledgeCheck ? "check" : mark.role === "response" ? "activity" : mark.role;
}

function rhythmNote({ withoutAction, textOnly, generatedBy }: Rhythm, partial: boolean): string {
	const page = (lesson: number, number: number) => `<span data-page="${pageKey(lesson, number)}">${pageKey(lesson, number)}</span>`;
	const group = (title: (found: boolean) => string, runs: Stretch[], none: string) =>
		`<div><p class="rhythm-title">${title(runs.length > 0)}</p>${
			runs.length
				? `<ul>${runs.map((run) => `<li>${page(run.lesson, run.from)}–${page(run.lesson, run.to)} <span class="file">${run.pages} pages, ${Math.max(1, Math.round(run.seconds / 60))} min</span></li>`).join("")}</ul>`
				: `<p class="rule">${none}</p>`
		}</div>`;
	const action = (found: boolean) => `${found ? "Longest stretches" : "Stretches"} of four or more pages without ${partial ? "a known" : "an"} activity or knowledge check${generatedBy ? `, including activities ${generated(generatedBy, "interpreted")} from instructions in the text` : ""}${partial ? ` (see <a href="#coverage">coverage note</a>)` : ""}`;
	return `<div class="rhythm">${group(action, withoutAction, "None in any lesson.")}${group((found) => `${found ? "Longest runs" : "Runs"} of four or more text-only pages`, textOnly, "None in any lesson.")}</div>`;
}

function barCell(value: number, max: number): string {
	const width = max === 0 ? 0 : (value / max) * 100;
	return `<td class="num"><span class="bar" style="width:${((4 * width) / 100).toFixed(2)}rem" aria-hidden="true"></span>${value}</td>`;
}

const minutes = (seconds: number) => Math.round(seconds / 6) / 10;
export function duration(seconds: number): string {
	const total = Math.round(seconds);
	if (total < 60) return `${total} s`;
	if (total >= 600) return `${Math.round(total / 60)} min`;
	const rest = total % 60;
	return `${Math.floor(total / 60)} min${rest ? ` ${rest} s` : ""}`;
}

function compositionTable(lessons: LessonAnatomy[]): string {
	const columns: Array<[string, (lesson: LessonAnatomy) => number]> = [
		["Pages", (lesson) => lesson.pages],
		["Words", (lesson) => lesson.words],
		["Reading (min)", (lesson) => minutes(lesson.pace.reduce((sum, page) => sum + page.readingSeconds, 0))],
		["Narration (min)", (lesson) => minutes(lesson.pace.reduce((sum, page) => sum + page.narrationSeconds, 0))],
		...lanesFor(lessons).map((role): [string, (lesson: LessonAnatomy) => number] => [
			laneHeading(role, partialInput(lessons)),
			(lesson) => lesson.marks.filter((mark) => lane(mark) === role).length,
		]),
	];
	const maxima = columns.map(([, get]) => Math.max(...lessons.map(get)));
	const rows = lessons
		.map(
			(lesson, index) =>
				`<tr data-lesson="${index + 1}"><th scope="row"><span title="${esc(lesson.file)}">${esc(lessonHeading(index + 1, lesson.title))}</span></th>${columns
					.map(([, get], index) => barCell(get(lesson), maxima[index] ?? 0))
					.join("")}</tr>`,
		)
		.join("");
	return `<table class="composition"><caption>Lesson totals, with blocks by what learners do</caption><thead><tr><th scope="col">Lesson</th>${columns
		.map(([label]) => `<th scope="col" class="num">${label}</th>`)
		.join("")}</tr></thead><tbody>${rows}</tbody></table>`;
}

const courseCell = (pages: number, max = 14) => Math.max(4, Math.min(max, 1000 / Math.max(1, pages)));
const GRID_LABEL = 120;
const GRID_TOP = 20;

function blockGrid(lessons: LessonAnatomy[], firstLesson = 1): string {
	const pages = lessons.flatMap((lesson, index) => lesson.pace.map((page, pageIndex) => ({ lesson: index + firstLesson, number: page.number, title: page.title, start: pageIndex === 0, marks: lesson.marks.filter((mark) => mark.page === page.number) })));
	const cell = courseCell(pages.length);
	const pitch = Math.max(cell + 2, 15);
	const width = GRID_LABEL + pages.length * cell + 4;
	const height = GRID_TOP + lanesFor(lessons).length * pitch + 4;
	const level = (n: number) => (n === 0 ? 0 : n === 1 ? 1 : n <= 3 ? 2 : n <= 6 ? 3 : 4);
	const rows = lanesFor(lessons).map((role, row) => {
		const y = GRID_TOP + row * pitch;
		const cells = pages.map((page, index) => {
			const matching = page.marks.filter((mark) => lane(mark) === role);
			const n = matching.length;
			if (!n) return "";
			const scored = matching.filter(mark => mark.scoring?.scored).length;
			return `<rect class="bg ${role} l${level(n)}" data-page="${pageKey(page.lesson, page.number)}" x="${GRID_LABEL + index * cell + 0.5}" y="${y + (pitch - cell + 1) / 2}" width="${cell - 1}" height="${cell - 1}"><title>${esc(LANE_LABEL[role])}: ${n} ${n === 1 ? "block" : "blocks"}${scored ? `; ${scored} scored` : ""}</title></rect>`;
		}).join("");
		return `<text class="lane" x="0" y="${y + pitch / 2 + 4}">${LANE_LABEL[role]}<title>${esc(laneHelp(role, partialInput(lessons)))}</title></text><line class="grid" x1="${GRID_LABEL}" x2="${width}" y1="${y + pitch - 0.5}" y2="${y + pitch - 0.5}"/>${cells}`;
	}).join("");
	const lessonMarks = pages.map((page, index) => (page.start ? `<line class="page" x1="${GRID_LABEL + index * cell}" x2="${GRID_LABEL + index * cell}" y1="4" y2="${height}"/><text class="page-label" x="${GRID_LABEL + index * cell + 3}" y="12">L${page.lesson}</text>` : "")).join("");
	const total = lessons.reduce((sum, lesson) => sum + lesson.marks.length, 0);
	return `${legend([["bg-key-1", "1 block"], ["bg-key-2", "2–3"], ["bg-key-3", "4–6"], ["bg-key-4", "7 or more"]])}
<div class="scroll" tabindex="0" role="region" aria-label="Blocks by what learners do, by page"><svg width="${width}" height="${height}" role="img" aria-label="${total} blocks across ${pages.length} pages, by what learners do with them. Table mode lists every block.">${lessonMarks}${rows}</svg></div>`;
}

const AXIS_WIDTH = 40;

function paceAxis(max: number): { step: number; ceiling: number; unit: "seconds" | "minutes" } {
	const unit = max <= 120 ? "seconds" : "minutes";
	const steps = unit === "seconds" ? [10, 20, 30, 60] : [1, 2, 5, 10, 20, 50, 100, 200, 500];
	const value = unit === "seconds" ? max : max / 60;
	const step = steps.find((candidate) => candidate >= value / 5) ?? 1000;
	return { step, ceiling: Math.ceil(value / step) * step, unit };
}

function cumulativePace(lessons: LessonAnatomy[]): LessonAnatomy[] {
	let reading = 0;
	let narration = 0;
	let estimated = 0;
	return lessons.map((lesson) => ({
		...lesson,
		pace: lesson.pace.map((page) => ({
			...page,
			readingSeconds: (reading += page.readingSeconds),
			narrationSeconds: (narration += page.narrationSeconds),
			estimatedNarrationSeconds: (estimated += page.estimatedNarrationSeconds),
		})),
	}));
}

function cumulativeChart(pages: Array<{ page: LessonAnatomy["pace"][number]; lesson: number; start: boolean }>, maxSeconds: number): string {
	const W = 1100;
	const H = 220;
	const axis = paceAxis(maxSeconds);
	const scale = axis.unit === "seconds" ? 1 : 60;
	const step = (W - AXIS_WIDTH - 8) / Math.max(1, pages.length);
	const x = (index: number) => AXIS_WIDTH + (index + 0.5) * step;
	const y = (seconds: number) => 16 + H - (seconds / (axis.ceiling * scale)) * H;
	let grid = "";
	for (let tick = 0; tick <= axis.ceiling; tick += axis.step) {
		grid += `<line class="${tick === 0 ? "page" : "grid"}" x1="${AXIS_WIDTH}" x2="${W}" y1="${y(tick * scale) + 0.5}" y2="${y(tick * scale) + 0.5}"/><text class="page-label" x="${AXIS_WIDTH - 4}" y="${y(tick * scale) + 4}" text-anchor="end">${tick}</text>`;
	}
	const line = (value: (page: LessonAnatomy["pace"][number]) => number) => pages.map(({ page }, index) => `${x(index).toFixed(1)},${y(value(page)).toFixed(1)}`).join(" ");
	const narration = pages.map(({ page }, index) => {
		const previous = pages[index - 1]?.page;
		const before = previous?.narrationSeconds ?? 0;
		const estimated = page.estimatedNarrationSeconds - (previous?.estimatedNarrationSeconds ?? 0);
		const measured = Math.max(0, page.narrationSeconds - before - estimated);
		const x1 = index ? x(index - 1) : x(0) - step / 2;
		const x2 = x(index);
		const middle = page.narrationSeconds === before ? x2 : x1 + (x2 - x1) * measured / (page.narrationSeconds - before);
		return measured <= 0 && estimated <= 0
			? `<line class="cumulative-narration" x1="${x1}" y1="${y(before)}" x2="${x2}" y2="${y(before)}"/>`
			: `${measured > 0 ? `<line class="cumulative-narration" x1="${x1}" y1="${y(before)}" x2="${middle}" y2="${y(before + measured)}"/>` : ""}${estimated > 0 ? `<line class="cumulative-narration estimated" x1="${middle}" y1="${y(before + measured)}" x2="${x2}" y2="${y(page.narrationSeconds)}"/>` : ""}`;
	}).join("");
	const lessonsMarks = pages.map(({ lesson, start }, index) => (start ? `<line class="page" x1="${x(index) - step / 2}" x2="${x(index) - step / 2}" y1="12" y2="${16 + H}"/><text class="page-label" x="${x(index) - step / 2 + 3}" y="10">L${lesson}</text>` : "")).join("");
	const hits = pages.map(({ page, lesson }, index) => `<g data-page="${pageKey(lesson, page.number)}"><title>Reading so far\t${duration(page.readingSeconds)}\nNarration so far\t${duration(page.narrationSeconds)}</title><rect class="hit" x="${x(index) - step / 2}" y="16" width="${step}" height="${H}"/><line class="crosshair" x1="${x(index)}" x2="${x(index)}" y1="16" y2="${16 + H}"/><circle class="crosshair-dot narration" cx="${x(index)}" cy="${y(page.narrationSeconds)}" r="3.5"/><circle class="crosshair-dot reading" cx="${x(index)}" cy="${y(page.readingSeconds)}" r="3.5"/></g>`).join("");
	return `<svg width="${W}" height="${H + 24}" viewBox="0 0 ${W} ${H + 24}" style="max-width:100%;height:auto" role="img" aria-label="Running total of reading and narration time in ${axis.unit} across ${pages.length} pages. Dashed narration is estimated from scripts. Table mode has the numbers."><text class="axis-label" x="8" y="${16 + H / 2}" transform="rotate(-90 8 ${16 + H / 2})" text-anchor="middle">${axis.unit} so far</text>${grid}${lessonsMarks}${narration}<polyline class="cumulative-reading" points="${line((page) => page.readingSeconds)}"/>${hits}</svg>`;
}

function paceChart(lessons: LessonAnatomy[], maxSeconds: number, cumulative = false, firstLesson = 1): string {
	const pages = lessons.flatMap((lesson, index) => lesson.pace.map((page, pageIndex) => ({ page, lesson: index + firstLesson, start: pageIndex === 0 })));
	if (cumulative) return cumulativeChart(pages, maxSeconds);
	const W = 1100;
	const H = 150;
	const axis = paceAxis(maxSeconds);
	const scale = axis.unit === "seconds" ? 1 : 60;
	const step = (W - AXIS_WIDTH - 8) / Math.max(1, pages.length);
	const bar = Math.max(2, step * 0.7);
	const x = (index: number) => AXIS_WIDTH + index * step + (step - bar) / 2;
	const y = (seconds: number) => 16 + H - (Math.min(seconds, axis.ceiling * scale) / (axis.ceiling * scale)) * H;
	let grid = "";
	for (let tick = 0; tick <= axis.ceiling; tick += axis.step) {
		grid += `<line class="${tick === 0 ? "page" : "grid"}" x1="${AXIS_WIDTH}" x2="${W}" y1="${y(tick * scale) + 0.5}" y2="${y(tick * scale) + 0.5}"/><text class="page-label" x="${AXIS_WIDTH - 4}" y="${y(tick * scale) + 4}" text-anchor="end">${tick}</text>`;
	}
	const lessonMarks = pages.map(({ lesson, start }, index) => (start ? `<line class="page" x1="${AXIS_WIDTH + index * step}" x2="${AXIS_WIDTH + index * step}" y1="12" y2="${16 + H}"/><text class="page-label" x="${AXIS_WIDTH + index * step + 3}" y="10">L${lesson}</text>` : "")).join("");
	const bands = pages.map(({ page, lesson }, index) => {
		const measured = page.narrationSeconds - page.estimatedNarrationSeconds;
		const title = `Reading\t${duration(page.readingSeconds)}\nNarration\t${duration(page.narrationSeconds)}${page.estimatedNarrationSeconds > 0 ? `, ${page.estimatedNarrationSeconds === page.narrationSeconds ? "all" : duration(page.estimatedNarrationSeconds)} estimated from script` : ""}`;
		return `<g data-page="${pageKey(lesson, page.number)}"><title>${title}</title><rect class="hit" x="${AXIS_WIDTH + index * step}" y="16" width="${step}" height="${H}"/>${
			measured > 0 ? `<rect class="narration" x="${x(index)}" y="${y(measured)}" width="${bar}" height="${16 + H - y(measured)}"/>` : ""
		}${page.estimatedNarrationSeconds > 0 ? `<rect class="narration-estimated" x="${x(index) + 0.5}" y="${y(page.narrationSeconds) + 0.5}" width="${bar - 1}" height="${Math.max(y(measured) - y(page.narrationSeconds) - 1, 0)}"/>` : ""}<line class="reading" x1="${x(index) - 1}" x2="${x(index) + bar + 1}" y1="${y(page.readingSeconds)}" y2="${y(page.readingSeconds)}"/></g>`;
	}).join("");
	return `<svg width="${W}" height="${H + 24}" viewBox="0 0 ${W} ${H + 24}" style="max-width:100%;height:auto" role="img" aria-label="Reading and narration time per page in ${axis.unit} across ${pages.length} pages. Table mode has the numbers."><text class="axis-label" x="8" y="${16 + H / 2}" transform="rotate(-90 8 ${16 + H / 2})" text-anchor="middle">${axis.unit} per page</text>${grid}${lessonMarks}${bands}</svg>`;
}

function lessonRunningTotal(lesson: LessonAnatomy, number: number): string {
	const running = cumulativePace([lesson]);
	const max = Math.max(30, ...(running[0]?.pace ?? []).flatMap((page) => [page.readingSeconds, page.narrationSeconds]));
	return paceChart(running, max, true, number);
}

function paceTable(lessons: LessonAnatomy[]): string {
	const cumulative = cumulativePace(lessons);
	const rows = lessons
		.flatMap((lesson, lessonIndex) =>
			lesson.pace.map(
				(page, pageIndex) => {
					const total = cumulative[lessonIndex]?.pace[pageIndex];
					return `<tr data-lesson="${lessonIndex + 1}"><th scope="row">${esc(page.title)}</th><td class="where"><span data-page="${pageKey(lessonIndex + 1, page.number)}" title="${esc(lesson.file)}">${pageKey(lessonIndex + 1, page.number)}</span></td><td class="num">${page.words}</td><td class="num">${Math.round(page.readingSeconds)}</td><td class="num">${Math.round(page.narrationSeconds)}</td><td class="num">${Math.round(page.estimatedNarrationSeconds)}</td><td class="num">${Math.round(total?.readingSeconds ?? 0)}</td><td class="num">${Math.round(total?.narrationSeconds ?? 0)}</td></tr>`;
				},
			),
		)
		.join("");
	return `<div class="table-wrap" tabindex="0" role="region" aria-label="Reading and narration time by page"><table class="blocks"><caption class="sr">Reading and narration time by page</caption><thead><tr><th scope="col">Page</th><th scope="col">Where</th><th scope="col" class="num">Words</th><th scope="col" class="num">Reading (s)</th><th scope="col" class="num">Narration total (s)</th><th scope="col" class="num">Part of narration estimated from script (s)</th><th scope="col" class="num">Reading so far (s)</th><th scope="col" class="num">Narration so far (s)</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

const GRADING: Record<string, string> = { none: "not graded", partial: "partial credit", exact: "all or nothing" };

function blockTable(lessons: LessonAnatomy[]): string {
	const expanded = lessons.some(lesson => lesson.marks.some(mark => mark.scoring));
	const rows = lessons
		.flatMap((lesson, lessonIndex) =>
			lesson.marks.map(
				(mark) =>
					`<tr data-lesson="${lessonIndex + 1}"><th scope="row">${esc(mark.type)}</th><td>${LANE_LABEL[lane(mark)]}</td>${expanded ? `<td>${mark.scoring ? `${mark.scoring.scored ? "Scored" : "Completion only"}, ${GRADING[mark.scoring.gradingMode] ?? `grading: ${esc(mark.scoring.gradingMode)}`}, ${mark.scoring.points === null ? mark.scoring.scored ? "100 points by default" : "no points set" : `${mark.scoring.points} points`}` : "Nothing to score"}</td>` : ""}<td class="num">${mark.words}</td><td class="where"><span data-page="${pageKey(lessonIndex + 1, mark.page)}">${pageKey(lessonIndex + 1, mark.page)}</span> <span class="channel">${esc(lesson.file)}:${mark.line ?? "?"}</span></td></tr>`,
			),
		)
		.join("");
	return `<h4 class="chart-title">Every block, in course order</h4><div class="table-wrap" tabindex="0" role="region" aria-label="Every block"><table class="blocks"><caption class="sr">Every block</caption><thead><tr><th scope="col">Block type</th><th scope="col">Role</th>${expanded ? `<th scope="col">Scoring</th>` : ""}<th scope="col" class="num">Words</th><th scope="col">Where</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

export function renderAnatomy(report: Shape): string {
	return `${viewBlock({
	id: "anatomy",
	level: 3,
	title: "Anatomy",
	question: "How much of each lesson is text, media, explore, activities and knowledge checks?",
	lead: `<div class="table-wrap" tabindex="0" role="region" aria-label="Lesson totals, with blocks by what learners do">${compositionTable(report.anatomy)}</div>${method(`<ul class="rule"><li>Blocks are grouped by what learners do with them. Blocks inside columns count one by one. Headings, dividers, buttons and logic blocks are left out.</li><li>A sequence counts as explore only when it is horizontal and scrolls.${partialInput(report.anatomy) ? " The course data Studio gave Trace for this report leaves out these settings, so every sequence counts as text." : ""}</li><li>Words are on-screen text, including headings. Narration, transcripts and alt text are left out.</li><li>The bar beside each number compares lessons within that column.</li></ul>`)}`,
	chart: `<h4 class="chart-title">Blocks by what learners do, by page</h4>${lessonVariants(report.anatomy.map((_, index) => index + 1), (lesson) => (lesson === null ? blockGrid(report.anatomy) : blockGrid([report.anatomy[lesson - 1] as LessonAnatomy], lesson)))}`,
	table: blockTable(report.anatomy),
	after: rhythmNote(report.rhythm, partialInput(report.anatomy)),
})}`;
}

export function renderPace(report: Shape): string {
	const cumulative = cumulativePace(report.anatomy);
	const expanded = report.anatomy.some(lesson => lesson.pace.some(page => page.recordedNarration !== undefined));
	const perPageMax = Math.max(30, ...report.anatomy.flatMap((lesson) => lesson.pace.flatMap((page) => [page.readingSeconds, page.narrationSeconds])));
	const cumulativeMax = Math.max(30, ...cumulative.flatMap((lesson) => lesson.pace.flatMap((page) => [page.readingSeconds, page.narrationSeconds])));
	return `${viewBlock({
	id: "pace",
	level: 3,
	title: "Pace",
	question: "How long does each page take to read and to listen to?",
	controls: segmented("pace-view", "Time shown", [
		{ value: "page", label: "Time per page", icon: "chart-histogram", checked: true },
		{ value: "cumulative", label: "Running total across the course", icon: "chart-line" },
	]),
	lead: method(`<ul class="rule"><li>Reading time: on-screen words read once at ${READING_WPM} words per minute (Brysbaert, 2019).</li><li>Narration time: ${expanded ? `the words of each enabled script linked to the page, spoken at ${Math.round(report.speakingWpm)} words per minute. Studio's recorded narration times, listed in <a href="#about">About this report</a> under Media files, assessment groups and narration recordings, are not used: they mark where Studio matched the audio to its script, not how long the audio plays.` : `the measured audio length where Trace has it. Otherwise it is estimated from the page's narration script at ${Math.round(report.speakingWpm)} words per minute.`}</li><li>Transcripts add no reading or narration time. Audio and video playback time is unknown and not included.</li></ul>`, "How time is estimated"),
	chart: `<div class="pace-mode" data-mode="page">${legend(expanded ? [["narration-estimated", "Narration, estimated from script"], ["reading", "Reading on-screen text"]] : [["narration", "Narration audio"], ["narration-estimated", "Narration, estimated from script"], ["reading", "Reading on-screen text"]])}${lessonVariants(report.anatomy.map((_, index) => index + 1), (lesson) => (lesson === null ? paceChart(report.anatomy, perPageMax) : paceChart([report.anatomy[lesson - 1] as LessonAnatomy], perPageMax, false, lesson)))}</div>
<div class="pace-mode" data-mode="cumulative">${legend([["cumulative-narration", expanded ? "Narration, estimated from scripts" : "Narration, dashed where estimated from a script"], ["cumulative-reading", "Reading on-screen text"]])}${lessonVariants(cumulative.map((_, index) => index + 1), (lesson) => (lesson === null ? paceChart(cumulative, cumulativeMax, true) : lessonRunningTotal(report.anatomy[lesson - 1] as LessonAnatomy, lesson)))}</div>`,
	table: paceTable(report.anatomy),
})}`;
}
