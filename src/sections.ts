import { renderAlignment } from "./alignment-view.ts";
import { renderAnatomy, renderPace } from "./anatomy-view.ts";
import { renderAvailability } from "./availability.ts";
import { renderConcepts } from "./concepts-view.ts";
import { renderDistinctions } from "./distinctions.ts";
import { renderEmphasis } from "./emphasis.ts";
import type { ViewId } from "./guides.ts";
import { renderSentences, renderWords } from "./language.ts";
import { sectionHead } from "./modes.ts";
import type { Report } from "./report.ts";
import { renderSpacing } from "./spacing.ts";
import { renderTrace } from "./trace.ts";
import { renderVisuals } from "./visuals.ts";
import { renderTasks } from "./tasks.ts";
import { diagnosticStatus, maskedStatus, renderItemCues } from "./item-cues-view.ts";
import { probeInputLimit } from "./item-cues.ts";

export interface Section {
	views: Array<{ id: ViewId; present: (report: Report) => boolean }>;
	render: (report: Report) => string;
}

const always = () => true;

const section = (id: string, title: string, question: string, body: () => string) => {
	const head = sectionHead(id, title, question);
	return `<section aria-labelledby="${id}">\n${head}\n${body()}\n</section>`;
};

export const SECTIONS: Section[] = [
	{ views: [{ id: "trace", present: always }, { id: "page-review", present: (report) => Boolean(report.language.pages) }], render: (report) => renderTrace(report.trace, report.pages, Boolean(report.coverage), report.language) },
	{
		views: [{ id: "anatomy", present: always }, { id: "pace", present: always }],
		render: (report) =>
			section("course-structure", "Structure", "What is the course made of, and how long does it take?", () => `${renderAnatomy(report)}\n${renderPace(report)}`),
	},
	{
		views: [
			...(["outcomes", "flow", "evidence"] as const).map((id) => ({ id, present: (report: Report) => Boolean(report.alignment) })),
			{ id: "availability", present: (report) => Boolean(report.alignment && report.availability) },
		],
		render: (report) =>
				report.alignment ? renderAlignment(report.alignment, (positions) => (report.availability ? renderAvailability(report.availability, positions) : "")) : "",
	},
	{ views: [{ id: "tasks", present: (report) => Boolean(report.tasks) }], render: (report) => report.tasks ? `<section aria-labelledby="tasks">${renderTasks(report.tasks)}</section>` : "" },
	{ views: [{ id: "item-cues", present: (report) => Boolean(report.itemCues && (report.itemCues.course.count || report.itemCues.excluded.length)) }], render: (report) => report.itemCues ? renderItemCues(report.itemCues, report.source.projectionVersion === 2, probeInputLimit(report.source)) : "" },
	{
		views: [
			{ id: "concepts", present: (report) => Boolean(report.concepts) },
			{ id: "prerequisites", present: (report) => Boolean(report.concepts) },
			{ id: "spacing", present: (report) => Boolean(report.concepts && report.spacing) },
			{ id: "distinctions", present: (report) => Boolean(report.concepts && report.distinctions) },
		],
		render: (report) =>
			report.concepts
				? renderConcepts(report.concepts, () => report.spacing ? renderSpacing(report.spacing) : "", () => report.distinctions ? renderDistinctions(report.distinctions) : "")
				: "",
	},
	{
		views: [
			{ id: "sentence-length", present: always },
			{ id: "readability", present: always },
			{ id: "structure", present: always },
		],
		render: (report) => renderSentences(report.language),
	},
	{
		views: [
			{ id: "vocabulary", present: (report) => Boolean(report.language.vocabulary) },
			{ id: "acronyms", present: always },
			{ id: "terms", present: (report) => Boolean(report.terms) },
		],
		render: (report) => renderWords(report.language, report.terms, Boolean(report.coverage), report.pages),
	},
	{
		views: [{ id: "emphasis", present: always }, { id: "visuals", present: (report) => Boolean(report.visuals) }],
		render: (report) =>
			section("presentation", "Presentation", report.visuals ? "What does the course emphasise, and where could a diagram carry the text?" : "What does the course emphasise?", () => `${renderEmphasis(report.emphasis, Boolean(report.coverage))}\n${report.visuals ? renderVisuals(report.visuals) : ""}`),
	},
];

export const presentViews = (report: Report): ViewId[] =>
	SECTIONS.flatMap((section) => section.views.filter((view) => view.present(report)).map((view) => view.id));

export interface ReviewStatus { ran: string[]; notRun: string[]; itemCues: { lines: string[]; seeCues: boolean } }

const MODEL_REVIEWS: Array<[string, (report: Report) => unknown]> = [
	["Alignment", (report) => report.alignment],
	["Learner tasks", (report) => report.tasks],
	["Concepts", (report) => report.concepts],
	["Terms", (report) => report.terms],
	["Diagram opportunities", (report) => report.visuals],
	["Confusable concepts", (report) => report.distinctions],
];

export function reviewStatus(report: Report): ReviewStatus {
	const status: ReviewStatus = { ran: [], notRun: [], itemCues: { lines: [], seeCues: false } };
	for (const [review, present] of MODEL_REVIEWS) (present(report) ? status.ran : status.notRun).push(review);
	const cues = report.itemCues, limit = probeInputLimit(report.source), excluded = cues?.excluded.length ?? 0;
	if (limit) status.itemCues.lines = [limit, ...(cues?.course.count ? [] : [excluded ? `None of the ${excluded} found choice questions could be checked (see Excluded items).` : "No checkable choice questions were found in this input (HTML and older inspect files can omit question data)."])];
	else if (!cues?.course.count) status.itemCues.lines = [excluded ? `None of the ${excluded} choice questions could be checked (see Excluded items).` : "Item-cue probes don't apply (no choice questions in this course)."];
	else {
		const masked = maskedStatus(cues);
		status.itemCues = { lines: [...(masked ? [masked.text] : []), ...diagnosticStatus(cues)], seeCues: Boolean(masked?.blocked) };
	}
	return status;
}
