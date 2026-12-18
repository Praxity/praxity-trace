import { BRACKET_REMEDY, CUES, SOLVER_CUES, MASKED_SOLVER_CUES, SPREAD_FIXES, binomialTail, maskReasons, type Cue, type CueFlag, type ItemCueRow, type ItemCuesView, type ProbeScore } from "./item-cues.ts";
import { itemCueGuides } from "./guides.ts";
import { generated, method, reflowTables, viewBlock } from "./modes.ts";
import { esc, lessonTags, pageKey, pageLink } from "./places.ts";

const number = (value: number) => Number.isInteger(value) ? String(value) : value.toFixed(2);
const probability = (p: number) => esc(p < 0.001 ? "under 0.1%" : `${(p * 100).toFixed(1)}%`);
const counted = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;
const sentence = (text: string) => `${esc(text)}${/[.!?]$/.test(text) ? "" : "."}`;
function table(caption: string, headings: string[], rows: string): string {
	return `<div class="table-wrap" tabindex="0" role="region" aria-label="${esc(caption)}"><table><caption>${esc(caption)}</caption><thead><tr>${headings.map(heading => `<th scope="col">${esc(heading)}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></div>`;
}
const TOO_FEW_HIGH = "Too few items to show more right than guessing";
const TOO_FEW_LOW = "Too few items to show fewer right than guessing";
const chances = (high: string, low: string) => `Chance of this many or more right by guessing: ${high}. Chance of this few or fewer right by guessing: ${low}.`;
const tails = (score: ProbeScore) => chances(score.tooFewItems ? TOO_FEW_HIGH : probability(score.p), score.tooFewItemsLow ? TOO_FEW_LOW : probability(score.pLow));
const tooFewToTell = (row: ItemCueRow) => binomialTail(row.items.length, row.items.map(item => 1 / item.lengths.length)) >= 0.05;
const convergenceFix = (row: ItemCueRow) => Boolean(row.convergence && row.convergence.p < 0.05);
const advice = (count: number | null | undefined, fix: string) => count === null || count === undefined ? "Not checked" : count ? esc(fix) : "None needed";
const rowReasons = (row: ItemCueRow) => row.masked.applies ? "" : maskReasons(row.masked).join("; ");
function maskedCounts(view: ItemCuesView) {
	const banks = view.banks.filter(row => row.count);
	const scored = banks.filter(row => row.masked.applies && row.masked.status === "scored").length, blocked = banks.filter(row => !row.masked.applies).length;
	return { banks: banks.length, scored, pending: banks.length - scored - blocked, blocked, reasons: [...new Set(banks.flatMap(row => row.masked.applies ? [] : maskReasons(row.masked)))].join("; "), uniform: new Set(banks.map(rowReasons)).size === 1 };
}
export function maskedStatus(view: ItemCuesView): { text: string; blocked: boolean } | null {
	const { banks, scored, pending, blocked, reasons } = maskedCounts(view);
	if (!banks) return null;
	const all = (n: number) => n === 1 ? "1 bank" : `all ${n} banks`;
	const text = !blocked && !pending ? `Masked probe scored on ${all(banks)}.`
		: !blocked ? `Masked probe not run (optional). Ask your AI assistant to run it on ${pending} eligible ${pending === 1 ? "bank" : "banks"} for solver evidence.`
		: blocked === banks ? `Masked probe unavailable on ${all(banks)} (${reasons}).`
		: !pending ? `Masked probe scored on ${scored} of ${counted(banks, "bank")}. ${blocked} blocked (${reasons}). No combined course score.`
		: `Masked probe on ${counted(banks, "bank")}: ${pending} eligible not run (optional), ${blocked} blocked (${reasons}). No combined course score. Ask your AI assistant to run the ${pending} eligible ${pending === 1 ? "bank" : "banks"}.`;
	return { text, blocked: blocked > 0 };
}
export function diagnosticStatus(view: ItemCuesView): string[] {
	const { choicesOnly: plain, coverTheOptions: cover, count } = view.course;
	return [
		...(plain ? [`Choices-only diagnostic scored (${plain.total} of ${counted(count, "included item")}).`] : []),
		...(cover ? [cover.status === "not judged" ? `Cover-the-options not judged (0 of ${counted(cover.total, "item")} judged).` : cover.status === "partly judged" ? `Cover-the-options partly judged (${cover.judged} of ${counted(cover.total, "item")} judged, ${cover.pending} not judged).` : `Cover-the-options judged (${cover.total} of ${counted(cover.total, "item")} judged).`] : []),
	];
}
const listed = (values: Array<string | number>) => values.length > 1 ? `${values.slice(0, -1).join(", ")} and ${values.at(-1)}` : String(values[0]);
const flagOptions = (flag: CueFlag) => `${flag.options.length === 1 ? "Option" : "Options"} ${listed(flag.options)}${["distractor-absolutes", "shared-lead"].includes(flag.cue) ? ` (${esc(flag.detail)})` : ""}`;
const flagText = (cue: Cue, flags: CueFlag[]) => `${sentence(CUES[cue].label)} ${flags.map(flagOptions).join("; ")}. ${esc(CUES[cue].fix)}`;
function itemWhere(view: ItemCuesView, ref: string): string {
	const item = view.course.items.find(item => item.ref === ref) ?? view.excluded.find(item => item.ref === ref), place = view.places[ref];
	return `<span class="file">${place ? `${pageLink(pageKey(place.lesson, place.page), undefined, item?.label ?? ref)} · ${esc(place.file)}${place.line !== null ? `:${place.line}` : ""}` : esc(item?.label ?? ref)}</span>`;
}
const sources = (view: ItemCuesView, refs: string[]) => [...new Set(refs)].map(ref => itemWhere(view, ref)).join("; ") || "None";

function summary(row: ItemCueRow): string {
	const exclusions = row.excludedCount ? `<p>${counted(row.excludedCount, "item")} left out; see Excluded items.</p>` : "";
	const maskedExclusions = row.maskedExcludedCount && row.maskedExcludedCount < row.count ? `<p>${counted(row.maskedExcludedCount, "item")} left out of the masked probe.</p>` : "";
	const plain = row.choicesOnly;
	const masked = row.masked;
	return exclusions + maskedExclusions + (masked.applies && masked.status === "scored" ? `<p>Masked probe: ${masked.right} of ${masked.total} right. ${tails(masked)} Lowest chance possible with ${counted(masked.total, "item")}: ${probability(masked.pMin)} if every answer were right, ${probability(masked.pLowMin)} if every answer were wrong. Solver: ${generated(masked.model, esc(masked.model))}.</p>` : "")
		+ (plain ? `<p>Choices-only probe: ${plain.right} of ${plain.total} right. ${tails(plain)} Solver: ${generated(plain.model, esc(plain.model))}.</p>` : "");
}

function overview(view: ItemCuesView): string {
	const rows = [view.course, ...view.banks], plain = rows.some(row => row.choicesOnly), cover = rows.some(row => row.coverTheOptions);
	const headings = ["Course or bank", "Items checked", "Right answers expected from guessing", "Masked probe, items right / items", ...(plain ? ["Choices-only probe, items right / items", "Choices-only chance of this many or more right by guessing", "Choices-only chance of this few or fewer right by guessing"] : []), ...(cover ? ["Cover-the-options probe, judging"] : [])];
	const body = rows.map(row => {
		const score = row.choicesOnly, coverScore = row.coverTheOptions, absent = row.count ? "Not run" : "No items";
		const masked = row.id === "course" ? courseCell(view) : !row.count ? "All excluded" : row.masked.applies ? row.masked.status === "scored" ? `${row.masked.right} / ${row.masked.total}` : "Ready, not run" : `Unavailable (${rowReasons(row)})`;
		const plainCells = plain ? `<td>${score ? `${score.right} / ${score.total}` : absent}</td><td>${score ? score.tooFewItems ? TOO_FEW_HIGH : probability(score.p) : absent}</td><td>${score ? score.tooFewItemsLow ? TOO_FEW_LOW : probability(score.pLow) : absent}</td>` : "";
		const coverCell = cover ? `<td>${coverScore ? `${coverScore.status[0]!.toUpperCase()}${coverScore.status.slice(1)}` : absent}</td>` : "";
		return `<tr ${lessonTags(view.places, row.items.map(item => item.ref))}><th scope="row">${esc(row.label)}</th><td>${row.count}</td><td>${number(row.chanceExpected)}</td><td>${masked}</td>${plainCells}${coverCell}</tr>`;
	}).join("");
	return table("Probe results: course, then each bank", headings, body);
}

function courseCell(view: ItemCuesView): string {
	const { banks, scored, pending, blocked, reasons } = maskedCounts(view), masked = view.course.masked;
	if (masked.applies && masked.status === "scored") return `${masked.right} / ${masked.total}`;
	if (!blocked) return "Ready, not run";
	if (blocked === banks) return `Unavailable (${reasons})`;
	return scored ? `No combined score (${scored} of ${banks} banks scored)` : `No combined score (${pending} of ${banks} banks ready; ${blocked} blocked)`;
}

function probes(view: ItemCuesView, mode: "chart" | "table"): string {
	const counts = maskedCounts(view), status = maskedStatus(view);
	const remedies = [...new Set(view.banks.flatMap(row => row.masked.applies || !row.count ? [] : [row.masked.detail]))].map(detail => `<p>${esc(detail)}</p>`).join("");
	const lines = [...(status ? [status.text] : []), ...diagnosticStatus(view)].map(line => `<p>${esc(line)}</p>`).join("");
	const quiet = mode === "chart" && !counts.scored && !view.course.choicesOnly && !view.course.coverTheOptions && (!counts.blocked || (counts.blocked === counts.banks && counts.uniform));
	return (quiet ? "" : overview(view)) + lines + remedies;
}

const PATTERN_GROUPS = ([["cue", "Cues to the key in single items"], ["writing", "Option wording to review"]] as const).map(([kind, label]) => ({ kind, label, cues: (Object.keys(CUES) as Cue[]).filter(cue => CUES[cue].kind === kind) }));

function matrix(view: ItemCuesView): string {
	const head = `<thead><tr><th scope="col" rowspan="2">Course or bank</th><th scope="col" rowspan="2" class="num">Items checked</th>${PATTERN_GROUPS.map(group => `<th scope="colgroup" colspan="${group.cues.length}">${group.label}</th>`).join("")}</tr><tr>${PATTERN_GROUPS.flatMap(group => group.cues.map(cue => `<th scope="col" class="num">${esc(CUES[cue].label.replace(/: (.+)$/, " ($1)"))}</th>`)).join("")}</tr></thead>`;
	const body = [view.course, ...view.banks].map(row => `<tr ${lessonTags(view.places, row.items.map(item => item.ref))}><th scope="row">${esc(row.label)}</th><td class="num">${row.count}</td>${PATTERN_GROUPS.flatMap(group => group.cues.map(cue => {
		const count = (group.kind === "cue" ? row.cueCounts : row.writingCounts)[cue];
		if (count === null || count === undefined) return "<td>Not checked: English-only rule</td>";
		return count ? `<td class="num flagged" ${lessonTags(view.places, row.items.filter(item => item.flags.some(flag => flag.cue === cue)).map(item => item.ref))}>${count}</td>` : `<td class="num zero">0</td>`;
	})).join("")}</tr>`).join("");
	return `<div class="table-wrap" tabindex="0" role="region" aria-label="Items flagged by pattern"><table class="cue-matrix"><caption>Items flagged by pattern: course, then each bank</caption>${head}<tbody>${body}</tbody></table></div>`;
}

const hasDetail = (row: ItemCueRow) => [...Object.values(row.cueCounts), ...Object.values(row.writingCounts)].some(count => Boolean(count))
	|| convergenceFix(row) || row.items.some(item => item.flags.some(flag => flag.cue === "convergence"))
	|| Boolean(row.consultation?.count)
	|| row.spreads.some(group => group.rankBand?.some(band => band !== "within"))
	|| row.probeStatus === "Probes scored";

function cueTables(row: ItemCueRow, view: ItemCuesView): string {
	return (["cue", "writing"] as const).map(kind => {
		const counts = kind === "cue" ? row.cueCounts : row.writingCounts;
		return `<h4>${kind === "cue" ? "Cues to the key in single items" : "Option wording to review"}</h4>${table(`${row.label}: ${kind === "cue" ? "cues to the key in single items" : "option wording to review"}`, ["Pattern", "Items flagged / items", "What to change", "Where"], (Object.keys(CUES) as Cue[]).filter(cue => CUES[cue].kind === kind).map(cue => `<tr ${lessonTags(view.places, row.items.map(item => item.ref))}><th scope="row">${esc(CUES[cue].label)}</th><td>${counts[cue] === null ? "Not checked: English-only rule" : `${counts[cue]} / ${row.count}`}</td><td>${advice(counts[cue], CUES[cue].fix)}</td><td>${sources(view, row.items.filter(item => item.flags.some(flag => flag.cue === cue)).map(item => item.ref))}</td></tr>`).join(""))}`;
	}).join("");
}

function bankPatterns(row: ItemCueRow, view: ItemCuesView): string {
	const convergence = row.convergence;
	const refs = row.items.filter(item => item.flags.some(flag => flag.cue === "convergence")).map(item => item.ref);
	const split = row.id === "course" ? " Where options tie for the most shared words, each tied option gets an equal part of one right answer, so totals can have decimals." : "";
	const reading = convergenceFix(row) ? `That is more than guessing explains. ${esc(CUES.convergence.fix)}` : tooFewToTell(row) ? "Too few items for this comparison to show a pattern." : `This comparison found no pattern across the ${row.id === "course" ? "course" : "bank"}.`;
	return `<h4>Key wording across the ${row.id === "course" ? "course" : "bank"}</h4>${convergence ? `<p>Picking, in every item, the option that shares the most words with the other options would get ${number(convergence.expected)} right; guessing would get about ${number(convergence.chanceExpected)}.${split} ${chances(probability(convergence.p), probability(convergence.pLow))} ${reading}</p>${refs.length ? `<p>The key alone shares the most words in ${counted(refs.length, "item")}: ${sources(view, refs)}.</p>` : ""}` : "<p>Shared words between options: Not checked: English-only rule.</p>"}${row.consultation ? row.consultation.count ? `<p>In ${row.consultation.count} of ${counted(row.consultation.total, "item")}, the key is the only option that asks or consults someone. ${esc(SPREAD_FIXES.consultation)}</p>` : "" : "<p>Keys that ask or consult someone: Not checked: English-only rule.</p>"}`;
}

function spreads(row: ItemCueRow, view: ItemCuesView): string {
	const refs = row.items.map(item => item.ref);
	const fixes = [row.spreads.some(group => group.rankBand?.some(band => band !== "within")) ? SPREAD_FIXES.length : "", row.spreads.some(group => group.fixedCount) ? SPREAD_FIXES.position : ""].filter(Boolean);
	return `<h4>Key length and position</h4>${row.spreads.map(group => {
		const order = ([[group.shuffledCount, "shuffled for each learner"], [group.fixedCount, "in a fixed order"], [group.unknownCount, "with shuffle not stated"]] as Array<[number, string]>).filter(([count]) => count).map(([count, label]) => `${count} ${label}`);
		const note = `<p>${group.options}-option items (${group.count}): the key is the longest option, or tied for longest, in ${group.keyLongest}; guessing would make it the longest in about ${number(group.longestExpected)}. Option order: ${order.join(", ")}.</p>`;
		if (row.id !== "course" && group.count < 20) return `${note}<p>Fewer than 20 items, so their key positions and length ranks are counted in the course tables only.</p>`;
		return `${note}${table(`${row.label}: ${group.options}-option items (${group.count}), key position`, ["Key position, fixed-order items only", "Keys", "Keys expected from guessing"], group.keyPositions.map((count, i) => `<tr ${lessonTags(view.places, refs)}><th scope="row">Position ${i + 1}</th><td>${count}</td><td>${number(group.positionExpected)}</td></tr>`).join(""))}${table(`${row.label}: ${group.options}-option items (${group.count}), key length rank`, ["Key length rank", "Keys", "Keys expected from guessing", "Keys if spread evenly", "Share of keys against the 10–40% band"], group.keyLengthRanks.map((count, i) => `<tr ${lessonTags(view.places, refs)}><th scope="row">Rank ${i + 1}${i === 0 ? ", shortest" : ""}</th><td>${count}</td><td>${number(group.rankExpected[i]!)}</td><td>${number(group.evenRankReference)}</td><td>${group.rankBand ? { below: "Below", within: "Within", above: "Above" }[group.rankBand[i]!] : "Fewer than 20 items"}</td></tr>`).join(""))}`;
	}).join("")}${fixes.length ? `<p>${esc(fixes.join(" "))}</p>` : ""}`;
}

function solverResponses(row: ItemCueRow, view: ItemCuesView): string {
	const score = row.choicesOnly, cover = row.coverTheOptions;
	if (!(row.masked.applies && row.masked.status === "scored") && !score && !cover) return "";
	const refs = row.items.map(item => item.ref);
	const choiceTables = (score: ProbeScore, label: string, masked = false) => {
		const cueTotals = table(`${row.label}: ${label}, cues the solver used`, ["Cue used", "Items", "What to change", "Where"], Object.entries(SOLVER_CUES).filter(([code]) => !masked || MASKED_SOLVER_CUES.includes(code as keyof typeof SOLVER_CUES)).map(([code, cue]) => `<tr ${lessonTags(view.places, refs)}><th scope="row">${esc(cue.label)}</th><td>${score.cueCounts[code as keyof typeof SOLVER_CUES]}</td><td>${advice(score.cueCounts[code as keyof typeof SOLVER_CUES], cue.fix)}</td><td>${sources(view, score.items.filter(item => item.cue === code).map(item => item.ref))}</td></tr>`).join(""));
		const choices = table(`${row.label}: ${label}, answers`, ["Item", "Chosen option", "Key", "Right", "Cue used", "Solver note"], score.items.map(item => `<tr ${lessonTags(view.places, [item.ref])}><th scope="row">${itemWhere(view, item.ref)}</th><td>${item.stem ? `<p>${esc(item.stem)}</p>` : ""}${esc(item.response)}${item.masked ? `<details><summary>Masked question and chosen option</summary><p>${esc(item.masked.stem)}</p><p>${esc(item.masked.response)}</p></details>` : ""}</td><td>${esc(item.key)}${item.masked ? `<details><summary>Masked key</summary><p>${esc(item.masked.key)}</p></details>` : ""}</td><td>${item.right ? "Yes" : "No"}</td><td>${esc(SOLVER_CUES[item.cue].label)}</td><td>${esc(item.note)}</td></tr>`).join(""));
		return `<h4>${esc(label)} answers</h4>${cueTotals}${choices}`;
	};
	const judgement = { matches: "Matches key", differs: "Differs from key", cantTell: "Solver can't tell", alsoCorrect: "Another valid answer" };
	const order = { unjudged: 0, differs: 1, cantTell: 2, alsoCorrect: 3, matches: 4 };
	const coverTable = cover ? table(`${row.label}: question answers and judgements`, ["Item", "Question", "Solver answer", "Key", "Judgement"], [...cover.items].sort((a, b) => order[a.judgement ?? "unjudged"] - order[b.judgement ?? "unjudged"]).map(item => `<tr ${lessonTags(view.places, [item.ref])}><th scope="row">${itemWhere(view, item.ref)}</th><td>${esc(item.stem)}${item.stemDependsOnNonText ? "<p>The page also has an image, media or other content the solver couldn't see.</p>" : ""}</td><td>${esc(item.response)}</td><td>${esc(item.key)}</td><td>${item.judgement ? judgement[item.judgement] : "Not judged yet"}</td></tr>`).join("")) : "";
	return `${row.masked.applies && row.masked.status === "scored" ? choiceTables(row.masked, "Masked probe", true) : ""}${score ? choiceTables(score, "Choices-only probe") : ""}${cover ? `<h4>Can the question be answered without its options?</h4><p>Solver: ${generated(cover.model, esc(cover.model))}. ${cover.judged ? `${counted(cover.right!, "question")} answerable: ${cover.outcomes.matches} ${cover.outcomes.matches === 1 ? "matches" : "match"} the key, ${cover.outcomes.alsoCorrect} ${cover.outcomes.alsoCorrect === 1 ? "gives" : "give"} another valid answer; ${cover.outcomes.differs} ${cover.outcomes.differs === 1 ? "differs" : "differ"}, ${cover.outcomes.cantTell} can't tell, ${cover.pending} not judged.` : "Not judged yet, so these answers count as neither right nor wrong."}${cover.judgeModel ? ` Judged by ${generated(cover.judgeModel, "a separate judge that compares each solver answer with the question and the key")}.` : ""} Another valid answer means the question allows more than one answer. Tighten the question so only the key fits, or make the options settle which answer is best. Free answers have no guessing baseline, so this probe has no chance figures.</p>${coverTable}` : ""}`;
}

function itemTable(row: ItemCueRow, view: ItemCuesView): string {
	return table(`${row.label}: item measurements`, ["Item", "Key position", "Key length rank", "Key is longest, ties included", "Option lengths in characters", "Patterns found and what to change"], row.items.map(item => `<tr ${lessonTags(view.places, [item.ref])}><th scope="row">${itemWhere(view, item.ref)}</th><td>${item.shuffle === false ? `Position ${item.keyPosition}` : `${item.shuffle ? "Shuffled for each learner" : "Shuffle not stated"}; written as option ${item.keyPosition}`}</td><td>${item.keyLengthRank}</td><td>${item.keyLongest ? "Yes" : "No"}</td><td>${item.lengths.join(", ")}</td><td>${item.flags.length ? `<ul>${[...new Set(item.flags.map(flag => flag.cue))].map(cue => `<li ${lessonTags(view.places, [item.ref])}>${flagText(cue, item.flags.filter(flag => flag.cue === cue))}</li>`).join("")}</ul>` : "None found"}</td></tr>`).join(""));
}

function chart(row: ItemCueRow, view: ItemCuesView): string {
	const flagged = (Object.keys(CUES) as Cue[]).filter(cue => cue !== "convergence" || !convergenceFix(row)).map(cue => ({ cue, count: row.items.filter(item => item.flags.some(flag => flag.cue === cue)).length })).filter(({ count }) => count);
	return `${flagged.length ? `<ul>${flagged.map(({ cue, count }) => `<li ${lessonTags(view.places, row.items.map(item => item.ref))}>In ${counted(count, "item")}, ${sentence(CUES[cue].label.charAt(0).toLowerCase() + CUES[cue].label.slice(1))} ${esc(CUES[cue].fix)}</li>`).join("")}</ul>` : ""}${spreads(row, view)}`;
}

const HAND_CHECKS = "<ul><li>the key is the longest option</li><li>the key repeats words from the question</li><li>the key shares the most words with the other options</li><li>absolute words (always, never) or qualifiers (only, just, merely) appear only in distractors</li><li>only the key uses tentative wording (usually, may)</li><li>two options have the same text or mean the same thing</li></ul>";

function exclusions(view: ItemCuesView): string {
	if (!view.excluded.length) return "";
	const advice = view.excluded.some(item => item.reason.endsWith(BRACKET_REMEDY)) ? "<p>Trace leaves out items with square or curly brackets in their text, because the brackets can carry a glossary definition that would show the solvers the answer. Remove the brackets, or move a glossary term out of another term's label, then ask your AI assistant to run Trace again. Otherwise check the item by hand.</p><p>When you check an item by hand, look for the patterns Trace looks for:</p>" : "<p>Trace didn't check these items. Check each one by hand for the patterns Trace looks for:</p>";
	return `${advice}${HAND_CHECKS}${table(`Excluded items (${view.excludedCount})`, ["Item", "Reason"], view.excluded.map(item => `<tr ${lessonTags(view.places, [item.ref])}><th scope="row">${itemWhere(view, item.ref)}</th><td>${esc(item.reason)}</td></tr>`).join(""))}`;
}

const methodText = (groups: boolean, probeInput: boolean) => `${probeInput ? `<p>A bank can pass every scripted check and still give away its keys. The probes test for that directly. Their answers are interpretations, not learner observations.</p><p>What each probe tests. AI solvers answer every included item once, without the keys, the feedback or the rest of the course. The masked and choices-only probes show each item's options in an order that doesn't depend on which one is the key.</p><ul><li>Masked probe: Trace replaces each content word in the question and options with a made-up word of the right length. It keeps common function words, negations and the cue words listed below. The solver picks the likely key from what is left, such as length, grammar and absolute words. A score above guessing with a small chance of this many or more right by guessing, such as under 5%, means the form of the options points to the key.</li><li>Choices-only probe: the solver sees the options without the question. A score above guessing with a small chance, such as under 5%, means the question may not matter, often because the key is the only option true on its own. Subject knowledge can also produce this.</li><li>Cover-the-options probe: the solver sees the question without the options and answers in its own words. A separate judge, a model that is neither the solver nor the course writer, then compares each answer with the question and the key by meaning. It marks each answer as matching the key, another valid answer, different from the key, or can't tell, when the solver couldn't answer. Matches and other valid answers count as answerable. Answers not judged yet count as neither right nor wrong, and free answers get no chance figures.</li></ul>` : ""}`
	+ `<p>Which items are included. A bank is an ${groups ? `<a href="#assessment-groups">assessment group</a>` : "assessment group"}, or the choice questions in one lesson that belong to no group. The course row counts every included item once. Trace includes choice questions with a single selection, one key and at least two text options, scored or not. It leaves out an item whose question or options still contain square or curly brackets, even brackets meant as text.</p>`
	+ (probeInput ? `<p>When the masked probe runs. Masking works on English only. The probe doesn't run on a bank when:</p><ul><li>A lesson's language isn't confirmed as English. Confirm English only for lessons that are actually in English: set lang (such as en or en-CA) on each English lesson, or set locale in course.yaml only if the whole course is English. Never declare English on a non-English lesson to get a score. A missing, malformed or default language counts as not confirmed, and a language other than English stops the probe.</li><li>An item matches listed non-English or homograph words. Trace checks each item's question and options against a short list of French, German, Portuguese and Spanish words. One word used only in those languages, such as toujours or nicht, stops the probe. A word that could also be English, such as la or que, stops it only with a second, different listed word in the same item, or when the item has no words from Trace's English list. Trace's English list is separate from the words the masked probe leaves unmasked. An item with none of the listed words doesn't stop the probe, even when it has no words from the English list. Trace checks listed words only, so a lesson set to English but written in another language can still be masked and scored.</li><li>Trace can't mask a word, because the word has an accent stored as a separate character, or because Trace has no unused made-up word of the right length left.</li></ul><p>The probe scores a whole bank or none of it. Until every bank with included questions can run, the course row has no combined masked score, though eligible banks can still score on their own. A row that can't run shows no masked count, chances, lowest possible chance or too-few-items note.</p>` : "")
	+ `<p>How to read the chances. Each is a percentage chance, from 0% to 100%.</p><ul><li>Right answers expected from guessing: the number right if someone picked one option at random in every item.</li><li>Chance of this many or more right by guessing: how likely random guessing is to get at least this many right. A small value, such as under 5%, means the solver did better than guessing explains.</li><li>Chance of this few or fewer right by guessing: how likely guessing is to get this many or fewer right. A small value means the solver did worse than guessing explains.</li><li>Too few items to show more right than guessing: even every answer right couldn't bring the first chance under 5%. Too few items to show fewer right than guessing: even every answer wrong couldn't bring the second chance under 5%. Neither note is a pass.</li><li>Lowest chance possible: the masked probe's chance with every answer right, or every answer wrong. If you use a stricter threshold than 5%, compare it with these.</li></ul><p>Read the course row first, because one lesson rarely has enough items. Items are not fully independent, and a solver can answer differently on another run, so treat these chances as approximate.</p><p>Exact method: each chance is an exact tail, P(X &ge; right) or P(X &le; right), that includes the observed count. It assumes independent guesses with probability 1/options for each item, using the exact Poisson-binomial distribution when items have different numbers of options. The lowest chance possible is the upper tail with every answer right, or the lower tail with every answer wrong.</p>`
	+ `<p>Shared words between options. This compares how many words each option shares with the other options. For each pair of options, Trace divides the number of words both contain by the number of different words in the two together (Jaccard overlap), leaving out common words such as the, and, of and which. An option's score is the sum of those shares with every other option. Picking the top-scoring option counts as right when it is the key, and options tied for the top split one right answer equally. An item is flagged in the item table only when the key alone has the top score; a tie for the top doesn't flag it. The table of cues to the key in single items doesn't count this flag. Exact method: scores are rounded to nine decimals before they are compared, and the chances use each item's distribution of split credit with the key placed at random.</p>`
	+ `<p>Keys that ask or consult someone. Trace counts these per bank, not per item: the number of the bank's items in which only the key asks or consults someone.</p>`
	+ `<p>Duplicates and option wording. Duplicate options are compared ignoring case and decorative punctuation, but keeping signs, mathematical symbols, percentages, degrees, fractions and decimal separators. The two option wording checks below work in any language and compare all words, common ones included. They find wording to reread, not a cue to the key.</p><ul><li>Two options may mean the same thing: more than 60% of the different words in the two options appear in both (Jaccard overlap), so judge whether their meaning differs.</li><li>Options start with the same words: two or more options start with the same four words, or with the same label before a comma.</li></ul>`
	+ `<p>Key length and position. Trace groups items by their number of options and counts each group separately. Length counts visible characters, including spaces. Rank 1 is the shortest option. Options of equal length share a rank, the lower number: if the two shortest options are the same length, both are rank 1 and the next is rank 3. A key tied for longest counts as longest. Key positions count only items with a fixed option order; an item whose shuffle isn't stated is left out of that count, because its order is unknown. Positions and option numbers follow the order the options are written in, even when learners see them shuffled. Keys expected from guessing allows for each item's ties. Keys if spread evenly is the number of items divided by the number of options. With at least 20 items in a group, Trace marks each rank's share of keys as below, within or above 10–40%. A share outside that band means keys gather at, or avoid, that length rank. The 20-item minimum applies to each group, so a course with more than 20 items can still have no marks. A bank's smaller groups are counted in the course tables only. These counts describe patterns, not pass or fail.</p>`
	+ `<p>Word lists. The checks below run only when the course language is English, as do Shared words between options and Keys that ask or consult someone. Otherwise each shows Not checked: English-only rule.</p><ul><li>Repeated question words: the key shares at least two more of the question's content words than any distractor. It folds simple English endings (-s, -es, -ies, -ed and -ing), so it is a rough word match, not a check of meaning.</li><li>Absolute words: always, never, none, every, completely, absolutely, entirely, all, must, necessarily. The word all also matches where it isn't absolute, such as in at all.</li><li>Qualifiers: only, just, merely.</li><li>Tentative words: usually, often, generally, sometimes, typically, depends, can depend, and may or might followed by any word except not. May on its own, May capitalised inside an option, and could not are not tentative.</li><li>Consulting words: ask, consult, check with, discuss with, agree with.</li></ul>`;

const ENGLISH_CUES = "Most scripted cues use English word lists from the course locale only (Studio defaults an omitted locale to en). Totals and flags on any non-English lessons, items or unmarked passages are not reliable. Duplicate, near-duplicate and shared-opening checks work in any language.";

export function renderItemCues(view: ItemCuesView, groupsLink = false, inputLimit: string | null = null): string {
	const limit = inputLimit ? `<p class="rule">${esc(inputLimit)}</p>` : "";
	if (!view.course.count) {
		if (!view.excluded.length) return "";
		return `<section aria-labelledby="item-cues">${viewBlock({ id: "item-cues", headingId: "item-cues", level: 2, title: "Item cues", lead: `<p>Trace couldn't check any of the course's ${counted(view.excludedCount, "item")}. The reasons are below.</p>${limit}`, table: exclusions(view) })}</section>`;
	}
	const rows = [view.course, ...view.banks];
	const bank = (row: ItemCueRow, content: string) => `<details class="bank-detail" ${lessonTags(view.places, row.items.map(item => item.ref))}><summary><h3>${esc(row.label)}</h3></summary>${content}</details>`;
	const chartBody = `${matrix(view)}${rows.filter(hasDetail).map(row => bank(row, `${summary(row)}${bankPatterns(row, view)}${chart(row, view)}`)).join("")}${inputLimit ? "" : probes(view, "chart")}`;
	const tableBody = `${rows.map(row => bank(row, `${summary(row)}${bankPatterns(row, view)}${cueTables(row, view)}${spreads(row, view)}${itemTable(row, view)}${solverResponses(row, view)}`)).join("")}${inputLimit ? "" : probes(view, "table")}`;
	const english = view.course.applicability["stem-echo"] === "Checked" ? `<p class="rule">${ENGLISH_CUES}</p>` : "";
	return `<section aria-labelledby="item-cues">${viewBlock({
		readings: itemCueGuides(view, inputLimit),
		id: "item-cues", headingId: "item-cues", level: 2, title: "Item cues", question: "Can the options give away the key?",
		lead: `<p class="rule">${inputLimit ? "Trace counts the items whose wording may point to the key." : "Trace counts the items whose wording may point to the key, and its probes have AI solvers try to find each key with part of the item hidden."}</p>${limit}${english}${method(methodText(groupsLink, !inputLimit))}`,
		chart: reflowTables(chartBody), table: tableBody,
		after: exclusions(view),
	})}</section>`;
}
