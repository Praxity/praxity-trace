import type { AlignmentView } from "./alignment-view.ts";
import { type Lane, lane, lanesFor, type LessonAnatomy, READING_WPM } from "./anatomy.ts";
import { duration, LANE_LABEL } from "./anatomy-view.ts";
import type { ConceptsView } from "./concepts-view.ts";
import type { Course } from "./inspect.ts";
import { itemsByPage, type ItemCuesView } from "./item-cues.ts";
import { lengthReference, type LanguageView, wordingDetails } from "./language.ts";
import { esc, pageKey, short, where, type Place } from "./places.ts";
import { GUIDES, traceGuides } from "./guides.ts";
import { legend, lessonVariants, method, viewBlock } from "./modes.ts";

export type Phase = "set" | "hold" | "land";

export type Symbol = "fill" | "concept" | "stated" | "taught" | "activity" | "check" | "bar" | "unchecked" | "zero";

export interface TraceColumn {
	lesson: number;
	page: number;
	title: string;
	phase: Phase;
	seconds: number;
}

export interface TraceRow {
	label: string;
	group: "Course" | "Length" | "Blocks" | "Wording" | "Choice questions" | "Concepts" | "Objectives";
	depth: 0 | 1;
	scale?: "count" | "seconds";
	empty?: string;
	members?: Array<{ id: string; text: string; ref: string; place?: Place; parent?: { id: string; text: string } }>;
	shared?: string[];
	marks: Array<{ column: number; symbol: Symbol; size?: number; note: string }>;
}

export interface TraceView {
	columns: TraceColumn[];
	lessons: Array<{ title: string; start: number; end: number }>;
	rows: TraceRow[];
	pageObjectives?: Array<{ stated: string[]; instructed: string[]; activities: string[]; checks: string[] }>;
}

const LAND = /\b(review\w*|reflect\w*|recap|wrap-?up|takeaways?)\b|\b(summar|conclu)/i;
const SET = /\b(welcome|introduc|overview|orientation|getting started|navigation|how to use|acknowledg|learning outcomes|objectives)/i;
const OUTCOMES = /by the end of|you will be able to|learning outcomes/i;

function phaseOf(page: Course["lessons"][number]["pages"][number], first: boolean): Phase {
	if (first) return "set";
	if (LAND.test(page.title)) return "land";
	if (SET.test(page.title) || OUTCOMES.test(JSON.stringify(page.blocks.map((block) => block.data)))) return "set";
	return "hold";
}

const STRENGTH: Record<Symbol, number> = { stated: 0, taught: 1, activity: 2, check: 3, fill: 0, concept: 0, bar: 0, unchecked: 0, zero: 0 };

export function traceView(
	course: Course,
	anatomy: LessonAnatomy[],
	models: { alignment?: AlignmentView; concepts?: ConceptsView },
): TraceView {
	const columns: TraceColumn[] = [];
	const lessons: TraceView["lessons"] = [];
	const columnOf = new Map<string, number>();
	course.lessons.forEach((lesson, l) => {
		const start = columns.length;
		for (const page of lesson.pages) {
			const pace = anatomy[l]?.pace.find((item) => item.number === page.number);
			columnOf.set(pageKey(l + 1, page.number), columns.length);
			columns.push({
				lesson: l + 1,
				page: page.number,
				title: page.title,
				phase: phaseOf(page, columns.length === start),
				seconds: Math.max(pace?.readingSeconds ?? 0, pace?.narrationSeconds ?? 0),
			});
		}
		lessons.push({ title: lesson.title, start, end: columns.length });
	});
	const at = (lesson: number, page: number) => columnOf.get(pageKey(lesson, page));

	const course_rows: TraceRow[] = [
		{ label: "Introduction", group: "Course", depth: 0, marks: [] },
		{ label: "Review and summary", group: "Course", depth: 0, marks: [] },
		{ label: "Practice", group: "Course", depth: 0, marks: [] },
	];
	columns.forEach((column, index) => {
		if (column.phase === "set") course_rows[0]?.marks.push({ column: index, symbol: "fill", note: column.title });
		if (column.phase === "land") course_rows[1]?.marks.push({ column: index, symbol: "fill", note: column.title });
		const marks = anatomy[column.lesson - 1]?.marks.filter((mark) => mark.page === column.page) ?? [];
		if (marks.some((mark) => mark.role === "response")) {
			course_rows[2]?.marks.push({ column: index, symbol: "fill", note: column.title });
		}
	});

	const rows: TraceRow[] = [...course_rows];

	if (models.concepts) {
		const firsts = new Map<number, string[]>();
		for (const concept of models.concepts.concepts) {
			const place = concept.firstDefined ? models.concepts.places[concept.firstDefined] : undefined;
			const column = place ? at(place.lesson, place.page) : undefined;
			if (column === undefined) continue;
			firsts.set(column, [...(firsts.get(column) ?? []), concept.name]);
		}
		rows.push({
			label: "New concepts (dot size shows how many)",
			group: "Concepts",
			depth: 0,
			marks: [...firsts].map(([column, names]) => ({ column, symbol: "concept", size: names.length, note: names.join(", ") })),
		});
	}

	const pageObjectives = columns.map(() => ({ stated: [] as string[], instructed: [] as string[], activities: [] as string[], checks: [] as string[] }));
	if (models.alignment) {
		const view = models.alignment;
		const columnOfRef = (ref: string) => {
			const place = view.places[ref];
			return place ? at(place.lesson, place.page) : undefined;
		};
		const groups = view.objectiveGroups;
		const holder = new Map(groups.flatMap((group, index) => group.members.map((objective) => [objective.id, index] as const)));
		const parentOf = (group: (typeof groups)[number]) => {
			const parent = group.members.find((objective) => objective.parent && !group.members.some((member) => member.id === objective.parent))?.parent;
			return parent ? holder.get(parent) : undefined;
		};
		const tops = groups.filter((group) => parentOf(group) === undefined);
		const ordered = tops.flatMap((top) => [top, ...groups.filter((group) => group !== top && parentOf(group) === groups.indexOf(top))]);
		for (const group of [...ordered, ...groups.filter((group) => !ordered.includes(group))]) {
			const cells = new Map<number, { symbol: Symbol; note: string }>();
			const put = (ref: string, symbol: Symbol, note: string, ids: string[]) => {
				const column = columnOfRef(ref);
				if (column === undefined) return;
				const key: keyof (typeof pageObjectives)[number] | undefined = symbol === "stated" ? "stated" : symbol === "taught" ? "instructed" : symbol === "activity" ? "activities" : symbol === "check" ? "checks" : undefined;
				if (key) pageObjectives[column]![key].push(...ids);
				const current = cells.get(column);
				if (!current || STRENGTH[symbol] > STRENGTH[current.symbol]) cells.set(column, { symbol, note });
			};
			for (const objective of group.members) put(objective.ref, "stated", `${objective.id} stated here`, [objective.id]);
			for (const check of view.checks.filter((item) => group.members.some((objective) => item.objectives.includes(objective.id)))) {
				for (const support of check.support) put(support.ref, "taught", `Teaches what the check on ${short(view.places, check.ref)} needs`, group.members.filter((objective) => check.objectives.includes(objective.id)).map((objective) => objective.id));
			}
			for (const activity of view.activities.filter((item) => group.members.some((objective) => item.objectives.includes(objective.id)))) {
				put(activity.ref, activity.purpose === "knowledge" ? "check" : "activity", activity.label, group.members.filter((objective) => activity.objectives.includes(objective.id)).map((objective) => objective.id));
			}
			rows.push({
				label: `${group.members.map((objective) => objective.id).join(", ")} · ${group.members[0]?.text ?? ""}`,
				group: "Objectives",
				depth: tops.includes(group) ? 0 : 1,
				members: group.members.map((objective) => {
					const parent = view.objectives.find((member) => member.id === objective.parent);
					return { id: objective.id, text: objective.text, ref: objective.ref, place: view.places[objective.ref], ...(parent ? { parent: { id: parent.id, text: parent.text } } : {}) };
				}),
				shared: view.overlaps.filter((overlap) => overlap.objectives.some((id) => group.members.some((member) => member.id === id))).map((overlap) => overlap.note),
				marks: [...cells].map(([column, cell]) => ({ column, ...cell })),
			});
		}
	}
	return { columns, lessons, rows, pageObjectives };
}

type Limited = "long" | "passive" | "rare" | "cueToKey" | "optionWording";

export interface PageRecord {
	lesson: number;
	page: number;
	title: string;
	file: string;
	line: number | null;
	introduction: boolean;
	review: boolean;
	practice: boolean;
	words: number;
	seconds: number;
	blocks: Partial<Record<Lane, number>>;
	long: number | null;
	passive: number | null;
	rare: number | null;
	itemsChecked: number | null;
	cueToKey: number | null;
	optionWording: number | null;
	limits?: Partial<Record<Limited, string>>;
}

export const PAGE_LIMITS = { englishOnly: "English-only rule", source: "source page", noReference: "the course has no prose sentences to set the length reference", excluded: "Item cues left out every choice question on this page", duplicatesOnly: "only duplicate options checked; the other four patterns are English-only rules" } as const;

export function pageRecords(view: TraceView, anatomy: LessonAnatomy[], language: Pick<LanguageView, "pages" | "lessons">, itemCues?: ItemCuesView): PageRecord[] {
	const reference = lengthReference(language);
	const lanes = lanesFor(anatomy);
	const reviews = new Map((language.pages ?? []).map((page) => [pageKey(page.lesson, page.page), page]));
	const items = itemCues ? itemsByPage(itemCues) : new Map<string, never>();
	const duplicatesOnly = itemCues?.course.applicability["stem-echo"] !== "Checked";
	const role = (label: string, index: number) => view.rows.some((row) => row.group === "Course" && row.label === label && row.marks.some((mark) => mark.column === index));
	return view.columns.map((column, index) => {
		const key = pageKey(column.lesson, column.page);
		const lesson = anatomy[column.lesson - 1];
		const marks = lesson?.marks.filter((mark) => mark.page === column.page) ?? [];
		const review = reviews.get(key);
		const found = items.get(key);
		const unread = review ? undefined : language.pages ? PAGE_LIMITS.source : PAGE_LIMITS.englishOnly;
		const limits: PageRecord["limits"] = {
			...(unread ? { long: unread, passive: unread, rare: unread } : reference === null ? { long: PAGE_LIMITS.noReference } : {}),
			...(found?.checked && duplicatesOnly ? { cueToKey: PAGE_LIMITS.duplicatesOnly } : {}),
			...(found && !found.checked ? { cueToKey: PAGE_LIMITS.excluded, optionWording: PAGE_LIMITS.excluded } : {}),
		};
		return {
			lesson: column.lesson,
			page: column.page,
			title: column.title,
			file: lesson?.file ?? "",
			line: marks.find((mark) => mark.line !== null)?.line ?? null,
			introduction: role("Introduction", index),
			review: role("Review and summary", index),
			practice: role("Practice", index),
			words: lesson?.pace.find((page) => page.number === column.page)?.words ?? 0,
			seconds: Math.round(column.seconds),
			blocks: Object.fromEntries(lanes.map((name) => [name, marks.filter((mark) => lane(mark) === name).length])),
			long: review && reference !== null ? review.long.length : null,
			passive: review ? review.passive.length : null,
			rare: review ? review.rare.length : null,
			itemsChecked: found ? found.checked : null,
			cueToKey: found ? found.cueToKey : null,
			optionWording: found ? found.optionWording : null,
			...(Object.keys(limits).length ? { limits } : {}),
		};
	});
}

const LABEL = 260;
const ROW = 17;
const GROUP_GAP = 22;

function symbol(mark: TraceRow["marks"][number], x: number, y: number, cell: number, title: string, page: string): string {
	const tip = `<title>${title}</title>`;
	const at = ` data-page="${page}"`;
	const side = Math.max(5, Math.min(cell - 1, 8));
	switch (mark.symbol) {
		case "fill":
			return `<rect class="t-fill"${at} x="${x - cell / 2}" y="${y - 6}" width="${cell + 0.3}" height="12">${tip}</rect>`;
		case "check":
			return `<rect class="t-check"${at} x="${x - side / 2}" y="${y - side / 2}" width="${side}" height="${side}">${tip}</rect>`;
		case "activity":
			return `<rect class="t-activity"${at} x="${x - side / 2}" y="${y - side / 2}" width="${side}" height="${side}">${tip}</rect>`;
		case "taught":
			return `<circle class="t-taught"${at} cx="${x}" cy="${y}" r="${side / 2}">${tip}</circle>`;
		case "stated":
			return `<path class="t-stated"${at} d="M${x} ${y - side / 2} L${x + side / 2} ${y} L${x} ${y + side / 2} L${x - side / 2} ${y} Z">${tip}</path>`;
		case "bar":
			return "";
		case "unchecked":
			return `<rect class="t-unchecked"${at} x="${x - cell / 2 + 0.5}" y="${y - 6}" width="${Math.max(1, cell - 1)}" height="12">${tip}</rect>`;
		case "zero":
			return `<circle class="t-zero"${at} cx="${x}" cy="${y + 4.5}" r="1.5">${tip}</circle>`;
		case "concept":
			return `<circle class="t-concept"${at} cx="${x}" cy="${y}" r="${Math.min(8, 1.6 + 2 * Math.sqrt(mark.size ?? 1)).toFixed(1)}">${tip}</circle>`;
	}
}

function lessonTrace(view: TraceView, lesson: number): TraceView {
	const keep = view.columns.map((column, index) => (column.lesson === lesson ? index : -1)).filter((index) => index >= 0);
	const remap = new Map(keep.map((old, index) => [old, index]));
	return {
		columns: keep.map((index) => view.columns[index] as TraceColumn),
		lessons: [{ title: view.lessons[lesson - 1]?.title ?? "", start: 0, end: keep.length }],
		rows: view.rows
			.map((row) => ({ ...row, marks: row.marks.filter((mark) => remap.has(mark.column)).map((mark) => ({ ...mark, column: remap.get(mark.column) as number })) }))
			.filter((row) => row.group !== "Objectives" || row.marks.length > 0),
		pageObjectives: view.pageObjectives && keep.map((index) => view.pageObjectives?.[index] ?? { stated: [], instructed: [], activities: [], checks: [] }),
	};
}

function traceSvg(view: TraceView, maxCell = 12): string {
	const cell = Math.min(maxCell, 860 / Math.max(1, view.columns.length));
	const x = (column: number) => LABEL + column * cell + cell / 2;
	const top = 26;
	let y = top;
	let body = "";
	let previousGroup = "";
	for (const row of view.rows) {
		if (row.group !== previousGroup) {
			if (previousGroup) y += GROUP_GAP;
			body += `<text class="group-label" x="0" y="${y + 10}">${row.group}</text>`;
			y += ROW;
			previousGroup = row.group;
		}
		const cy = y + ROW / 2;
		const peak = Math.max(0, ...row.marks.map((mark) => mark.size ?? 0));
		const amount = (value: number) => (row.scale === "seconds" ? duration(value) : String(value));
		const full = row.scale && peak ? `${row.label}, up to ${amount(peak)}` : row.label;
		const label = full.length > 40 - row.depth * 3 ? `${full.slice(0, 39 - row.depth * 3)}…` : full;
		const title = row.members ? [...row.members.map((member) => `${member.id} · ${member.text}`), ...(row.shared?.map((note) => `What the group shares: ${note}`) ?? [])].join("\n") : full;
		const track = row.group === "Course" ? `<rect class="t-track" x="${LABEL}" y="${cy - 6}" width="${view.columns.length * cell}" height="12"/>` : `<line class="t-baseline" x1="${LABEL}" x2="${LABEL + view.columns.length * cell}" y1="${(row.scale ? cy + 6 : cy) + 0.5}" y2="${(row.scale ? cy + 6 : cy) + 0.5}"/>`;
		const note = row.empty ? `<text class="lane-note" x="${LABEL + 4}" y="${cy + 4}">${esc(row.empty)}</text>` : "";
		body += `<g><text class="lane" x="${row.depth ? 14 : 4}" y="${cy + 4}">${esc(label)}<title>${esc(title)}</title></text>${row.empty ? note : track}${row.marks
			.map((mark) => {
				const column = view.columns[mark.column];
				if (mark.symbol === "bar") {
					const height = Math.max(1.5, ((mark.size ?? 0) / Math.max(1, peak)) * 12);
					return `<rect class="t-bar" data-page="${column?.lesson}.${column?.page}" x="${x(mark.column) - cell / 2 + 0.5}" y="${cy + 6 - height}" width="${Math.max(1, cell - 1)}" height="${height}"><title>${esc(`${row.label}: ${amount(mark.size ?? 0)}`)}\n${esc(column?.title ?? "")}</title></rect>`;
				}
				const note = mark.note && mark.note !== column?.title ? `\n${esc(mark.note)}` : "";
				const what = mark.symbol === "concept" ? (mark.size === 1 ? "New concept" : `${mark.size} new concepts`) : row.label;
				const title = `${esc(what)}${note}`;
				return symbol(mark, x(mark.column), cy, cell, title, `${column?.lesson}.${column?.page}`);
			})
			.join("")}</g>`;
		y += ROW;
	}
	const height = y + 6;
	const noteWidth = Math.max(0, ...view.rows.map((row) => (row.empty ? row.empty.length * 6.5 + 8 : 0)));
	const lessons = view.lessons
		.filter((lesson) => lesson.end > lesson.start)
		.map((lesson) => {
			const x0 = LABEL + lesson.start * cell;
			return `<line class="page" x1="${x0}" x2="${x0}" y1="${top - 8}" y2="${height}"/><text class="page-label" x="${x0 + 3}" y="14">L${view.columns[lesson.start]?.lesson ?? ""}<title>${esc(lesson.title)}</title></text>`;
		})
		.join("");
	return `<div class="scroll" tabindex="0" role="region" aria-label="Pages chart"><svg width="${LABEL + Math.max(view.columns.length * cell, noteWidth) + 12}" height="${height}" role="img" aria-label="Pages chart across ${view.columns.length} pages and ${view.rows.length} lanes. Table mode has every value.">${lessons}${body}</svg></div>`;
}

export const traceReviews = (view: TraceView) => ({ groups: view.rows.some((row) => Boolean(row.members?.length)), concepts: view.rows.some((row) => row.group === "Concepts") });

type PageColumn = { head: string; cell: (page: PageRecord, index: number) => string; num?: true; sort?: (page: PageRecord) => string };

const count = (value: number | null, reason?: string) => (value === null ? (reason ? `Not checked: ${esc(reason)}` : "") : String(value));

function pageLanes(view: TraceView, pages: PageRecord[]): TraceView {
	const lanes = Object.keys(pages[0]?.blocks ?? {}) as Lane[];
	const englishOnly = pages.length > 0 && pages.every((page) => page.limits?.long === PAGE_LIMITS.englishOnly);
	const hasItems = pages.some((page) => page.itemsChecked !== null);
	const bars = (label: string, group: TraceRow["group"], value: (page: PageRecord) => number | null, { scale = "count", empty, field, zeros = false }: { scale?: TraceRow["scale"]; empty?: string; field?: Limited; zeros?: boolean } = {}): TraceRow => ({
		label, group, depth: 0, scale, ...(empty ? { empty } : {}),
		marks: empty ? [] : pages.flatMap((page, column): TraceRow["marks"] => {
			const size = value(page), reason = field && page.limits?.[field];
			if (size === null) return reason ? [{ column, symbol: "unchecked" as const, note: `Not checked: ${reason}` }] : [];
			if (size === 0) return zeros ? [{ column, symbol: "zero" as const, note: `${label}: 0` }] : [];
			return [{ column, symbol: "bar" as const, size, note: "" }];
		}),
	});
	const wording = englishOnly ? `Not checked: ${PAGE_LIMITS.englishOnly}` : undefined;
	const added: TraceRow[] = [
		bars("Words", "Length", (page) => page.words),
		bars("Time, estimated", "Length", (page) => page.seconds, { scale: "seconds" }),
		...lanes.map((name) => bars(LANE_LABEL[name], "Blocks", (page) => page.blocks[name] ?? 0)),
		bars("Long sentences", "Wording", (page) => page.long, { empty: wording, field: "long" }),
		bars("Possible passive patterns", "Wording", (page) => page.passive, { empty: wording, field: "passive" }),
		bars("Rare words without a tooltip", "Wording", (page) => page.rare, { empty: wording, field: "rare" }),
		...(hasItems ? [
			bars("Items checked", "Choice questions", (page) => page.itemsChecked, { zeros: true }),
			bars(cueHead(pages), "Choice questions", (page) => page.cueToKey, { field: "cueToKey", zeros: true }),
			bars("Items with option wording to review", "Choice questions", (page) => page.optionWording, { field: "optionWording", zeros: true }),
		] : []),
	];
	const course = view.rows.filter((row) => row.group === "Course");
	return { ...view, rows: [...course, ...added, ...view.rows.filter((row) => row.group !== "Course")] };
}

const cueHead = (pages: PageRecord[]) => (pages.some((page) => page.limits?.cueToKey === PAGE_LIMITS.duplicatesOnly) ? "Items with a cue to the key (duplicate options only)" : "Items with a cue to the key");

function pagesTable(view: TraceView, pages: PageRecord[], language?: LanguageView): string {
	const ids = (items: string[] | undefined) => esc([...new Set(items ?? [])].join(", "));
	const reviews = traceReviews(view);
	const lanes = Object.keys(pages[0]?.blocks ?? {}) as Lane[];
	const has = (key: "introduction" | "review" | "practice") => (page: PageRecord) => (page[key] ? "Yes" : "");
	const columns: PageColumn[] = [
		{ head: "Introduction", cell: has("introduction") },
		{ head: "Review and summary", cell: has("review") },
		{ head: "Practice", cell: has("practice") },
		{ head: "Words", cell: (page) => String(page.words), num: true },
		{ head: "Time, estimated (s)", cell: (page) => String(page.seconds), num: true },
		...lanes.map((name): PageColumn => ({ head: LANE_LABEL[name], cell: (page) => String(page.blocks[name] ?? 0), num: true })),
		...(([["long", "Long sentences"], ["passive", "Possible passive patterns"], ["rare", "Rare words without a tooltip"]] as const).map(([kind, head]): PageColumn => ({
			head,
			cell: (page) => (language && wordingDetails(language, page.lesson, page.page, kind)) || count(page[kind], page.limits?.[kind]),
			sort: (page) => String(page[kind] ?? ""),
			num: true,
		}))),
		...(pages.some((page) => page.itemsChecked !== null) ? [
			{ head: "Items checked", cell: (page: PageRecord) => count(page.itemsChecked), num: true as const },
			{ head: esc(cueHead(pages)), cell: (page: PageRecord) => count(page.cueToKey, page.limits?.cueToKey), num: true as const },
			{ head: "Items with option wording to review", cell: (page: PageRecord) => count(page.optionWording, page.limits?.optionWording), num: true as const },
		] : []),
		...(reviews.concepts ? [{ head: "New concepts", cell: (_: PageRecord, index: number) => esc(view.rows.find((row) => row.group === "Concepts")?.marks.find((mark) => mark.column === index)?.note ?? "") }] : []),
		...(reviews.groups ? [
			{ head: "Objectives stated", cell: (_: PageRecord, index: number) => ids(view.pageObjectives?.[index]?.stated) },
			{ head: "Objectives taught", cell: (_: PageRecord, index: number) => ids(view.pageObjectives?.[index]?.instructed) },
			{ head: "Objectives practised", cell: (_: PageRecord, index: number) => ids(view.pageObjectives?.[index]?.activities) },
			{ head: "Objectives checked", cell: (_: PageRecord, index: number) => ids(view.pageObjectives?.[index]?.checks) },
		] : []),
	];
	const seeAlso = (page: PageRecord, key: string) => [
		...(Object.values(page.blocks).some((count) => count > 0) ? [`<a href="#anatomy-${key}">Anatomy</a>`] : []),
		`<a href="#pace-${key}">Pace</a>`,
	].join(" · ");
	const rows = pages.map((page, index) => {
		const key = pageKey(page.lesson, page.page);
		return `<tr id="pages-${key}" data-lesson="${page.lesson}"><th scope="row" data-sort="${index + 1}"><span data-page="${key}">${key}</span> ${esc(page.title)}<span class="channel">${esc(page.line === null ? page.file : `${page.file}:${page.line}`)}</span><span class="see-also">${seeAlso(page, key)}</span></th>${columns.map((column) => `<td${column.num ? ` class="num"` : ""}${column.sort ? ` data-sort="${column.sort(page)}"` : ""}>${column.cell(page, index)}</td>`).join("")}</tr>`;
	}).join("");
	return `<div class="table-wrap" tabindex="0" role="region" aria-label="Every page"><table class="blocks trace-table pages-table"><caption class="sr">Every page</caption><thead><tr><th scope="col">Page</th>${columns.map((column) => `<th scope="col"${column.num ? ` class="num"` : ""}>${column.head}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></div>`;
}

export function renderTrace(view: TraceView, pages: PageRecord[], partial = false, language?: LanguageView): string {
	const cell = (text: string) => `<td>${esc(text)}</td>`;
	const groups = view.rows.filter((row) => row.members?.length);
	const objectiveTable = groups.length ? `<p class="chart-title">Objective groups</p><div class="table-wrap" tabindex="0" role="region" aria-label="Objective groups"><table class="blocks trace-table objective-groups"><caption class="sr">Objective groups</caption><thead><tr><th scope="col">Objective</th><th scope="col">Group</th><th scope="col">Stated at</th><th scope="col">Builds toward</th><th scope="col">What the group shares</th></tr></thead><tbody>${groups.flatMap((row) => row.members!.map((member, index) => `<tr data-lesson="${member.place?.lesson ?? ""}"${index === 0 ? ' class="group-start"' : ""}><th scope="row"><span class="group-member"><span class="oid">${esc(member.id)}</span><span>${esc(member.text)}</span></span></th>${cell(row.members!.map((item) => item.id).join(", "))}<td>${where(member.place ? { [member.ref]: member.place } : {}, member.ref)}</td>${cell(member.parent ? `${member.parent.id} · ${member.parent.text}` : "")}${cell(row.shared?.join(" ") ?? "")}</tr>`)).join("")}</tbody></table></div>` : "";
	const keys: Array<[Symbol, string]> = [["stated", "Objective stated"], ["taught", "Instruction"], ["activity", "Activity"], ["check", "Knowledge check"]];
	const charted = pageLanes(view, pages);
	const keyed: Array<[Symbol, string]> = [...keys, ["zero", "Checked, none found"], ["unchecked", "Not checked"]];
	const items = keyed.filter(([symbol]) => charted.rows.some((row) => row.marks.some((mark) => mark.symbol === symbol))).map(([symbol, label]): [string, string] => [`t-${symbol}`, label]);
	const lessonNumbers = [...new Set(view.columns.map((column) => column.lesson))];
	const chart = `${items.length ? legend(items) : ""}${lessonVariants(lessonNumbers, (lesson) => (lesson === null ? traceSvg(charted) : traceSvg(lessonTrace(charted, lesson), 24)))}`;
	const reviews = traceReviews(view), hasConcepts = reviews.concepts;
	const missing = [...(hasConcepts ? [] : ["no concepts review"]), ...(groups.length ? [] : ["no objective groups from an alignment review"])];
	const absent = [...(hasConcepts ? [] : ["new concepts"]), ...(groups.length ? [] : ["objectives"])];
	const emptyNote = missing.length ? `<p class="rule">This report has ${missing.join(" and ")}, so Pages shows no ${absent.join(" or ")}. Your AI assistant can run ${missing.length > 1 ? "these reviews" : "this review"} with Trace.</p>` : "";
	const unknown = pages.some((page) => "unknown" in page.blocks);
	const coverage = partial ? `<p class="rule">Words, blocks and times count only the text Trace could read (see <a href="#coverage">coverage note</a>).${unknown ? " Activity or check counts responses whose right answer Trace couldn't find." : ""}</p>` : "";
	const wordingRoute = language?.pages ? `<p class="rule" id="view-page-review">In Table mode, open a count of long sentences, possible passive patterns or rare words to see the sentences or words behind it.</p>` : "";
	const transcribed = language?.lessons.some((lesson) => lesson.channels.transcript);
	const english = pages.some((page) => page.limits?.passive !== PAGE_LIMITS.englishOnly || (page.itemsChecked && !page.limits?.cueToKey)) ? `<p class="rule">Possible passive patterns, rare words without a tooltip, and English item-cue counts use the course locale only (Studio defaults an omitted locale to en). Totals and flags on any non-English lessons, questions, options or unmarked passages are not reliable.</p>` : "";
	return `<section aria-labelledby="trace">
${viewBlock({ readings: [...traceGuides(reviews), ...(language?.pages ? GUIDES["page-review"] : [])], id: "trace", level: 2, headingId: "trace", title: "Pages", question: groups.length ? "What is on each page, and where is each objective stated, taught, practised and checked?" : "What is on each page?", lead: `${coverage}${english}${wordingRoute}${emptyNote}${method(`<p class="rule">Each column in Chart mode, and each row in Table mode, is one page. The lanes are:</p><ul class="rule"><li>Course: each page's role. Introduction marks each lesson's first page and pages that state objectives or orient learners. Review and summary marks review, reflection and summary pages. Practice marks pages with a knowledge check or activity.</li><li>Length: on-screen words, and the estimated time, the longer of reading time at ${READING_WPM} words a minute and narration time, as in <a href="#view-pace">Pace</a>.</li><li>Blocks: blocks by what learners do, as in <a href="#view-anatomy">Anatomy</a>.</li><li>Wording: three counts of wording that slows reading, described below.</li><li>Choice questions: the items Item cues checked, the items with at least one of the five patterns that can point to the key, and the items with either option-wording pattern.</li></ul><p class="rule">Each bar is scaled to the highest page in its lane, which the lane label gives. A dashed box marks a page where the rule couldn't run, and a small dot marks a page whose choice questions were checked with none found. An empty cell or blank column means the count doesn't apply, such as item counts on a page with no choice question.</p><p class="rule">Objective rows come from the alignment review. A model groups the objectives and links each group to the instruction, activities and checks that serve it, so groups and links are interpretations.</p><ul class="rule"><li>Each objective group has one row. An indented group builds toward the group above it.</li><li>A page shows one mark per objective group. When the page has several, the chart shows the first of: knowledge check, activity, instruction, objective stated.</li><li>The table lists every objective link, each group's members and where each objective is stated.</li></ul>${groups.length ? `<p class="rule">To ask for a group to be split, comment on it.</p>` : ""}<p class="rule">The three wording counts stay separate:</p><ul class="rule"><li>Long sentences: more than ${(language && lengthReference(language)) ?? "the reference"} words, the dashed line in Sentence length.</li><li>Possible passive patterns, matched by the rule in Sentence structure.</li><li>Rare words without a glossary tooltip, counted on the page where the word first appears in on-screen text, so later pages that use it again show no count for it. Rare words that appear only in questions or answer options are not counted.</li></ul><p class="rule">Long sentences and possible passive patterns cover the page's on-screen sentences and the text of its questions and answer options, but not answer feedback${transcribed ? ", narration or transcripts" : " or narration"}. Question text counts only here: the other sentence and word views leave it out. Source pages are not counted.</p><p class="rule">In Table mode, a count above zero opens to list its sentences or words, each with its id: 3.9.q1 is the first question sentence on page 3.9. A count that includes question or option text says how many of its sentences come from a question.</p><p class="rule">Why these three: in the OneStop eye-movements corpus (Scientific Data, 2025), about 30 adults read each of 1,885 sentences of news text. Sentences over 25 words, possible passive patterns and rare words each made reading slower per word. Clause cues, front-loaded openings and nominalisations did not, so Sentence structure describes them but Pages does not count them. Those readers read news, not a course, and reading time measures effort, not learning.</p>`)}`, chart, table: `${pagesTable(view, pages, language)}${objectiveTable}` })}
</section>`;
}

export const TRACE_STYLE = `
svg .group-label{font-weight:600;fill:var(--ink)}
svg .t-track{fill:var(--grid);opacity:.55}svg .t-baseline{stroke:var(--grid)}svg .t-bar{fill:var(--muted)}svg .t-zero{fill:var(--muted)}svg .t-unchecked{fill:none;stroke:var(--muted);stroke-dasharray:2 2}svg .lane-note{fill:var(--muted);font-size:11px}
svg .t-fill{fill:var(--accent);shape-rendering:crispEdges}svg .t-track{shape-rendering:crispEdges}svg .t-concept{fill:var(--ink-2);stroke:var(--surface);stroke-width:1}
svg .t-check{fill:var(--accent)}svg .t-activity{fill:none;stroke:var(--accent);stroke-width:1.5}
svg .t-taught{fill:none;stroke:var(--ink);stroke-width:1.5}svg .t-stated{fill:none;stroke:var(--muted);stroke-width:1.5}
.key.t-fill,.key.t-concept{background:var(--ink-2)}.key.t-concept{opacity:.7}
.key.t-check{background:var(--accent)}.key.t-zero{background:var(--muted);border-radius:50%;transform:scale(.45)}.key.t-unchecked{border:1px dashed var(--muted)}.key.t-activity{border:1.5px solid var(--accent)}
.key.t-taught{border:1.5px solid var(--ink);border-radius:50%}.key.t-stated{border:1.5px solid var(--muted);transform:rotate(45deg) scale(.8)}
.trace-table th,.trace-table td{vertical-align:top}.trace-table th[scope=row]{white-space:nowrap}.trace-table td{overflow-wrap:anywhere}.objective-groups th[scope=row]{white-space:normal}
.pages-table details.wording[open]{width:min(26rem,var(--fit,calc(100vw - 4rem)))}.pages-table .wording-note{display:block;font-size:.8rem;color:var(--ink-2)}.pages-table .wording .review{margin:.35rem 0 0;padding-left:1.2rem;text-align:left}
.pages-table th[scope=row]{position:sticky;left:0;z-index:1;background:var(--surface);white-space:normal;min-width:11rem;max-width:16rem}.table-wrap:has(>.pages-table){scroll-padding-inline-start:16rem}.pages-table thead th{vertical-align:bottom;min-width:5.5rem}.pages-table thead th:first-child{position:sticky;left:0;z-index:2;background:var(--surface)}
`;
