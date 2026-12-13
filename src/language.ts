import { readFileSync } from "node:fs";
import { blockTexts, narrations, narrationText, STOP_WORDS, stripTags, TAG, tooltips, transcriptStrings, transcripts, visibleStrings } from "./text.ts";
import { gunzipSync } from "node:zlib";

import type { Course } from "./inspect.ts";
import { buildPlaces, esc, isCreditPage, locateBlocks, pageKey, pageLink, type Places, where } from "./places.ts";
import { legend, method, sectionHead, viewBlock } from "./modes.ts";
import { renderTerms, type TermsView } from "./terms.ts";

export type Channel = "screen" | "narration" | "transcript" | "question";

export type Channels<T> = Record<"screen" | "narration", T> & { transcript?: T };

const present = <T>(channels: Channels<T>) =>
	(["screen", "narration", "transcript"] as const).flatMap((channel) => {
		const data = channels[channel];
		return data ? [[channel, data] as const] : [];
	});

export interface Sentence {
	id: string;
	lesson: number;
	page: number;
	ref: string;
	channel: Channel;
	text: string;
	words: number;
	syllables: number;
	structure: SentenceStructure | null;
}

export interface SentenceStructure {
	subordinateClauses: number;
	passive: boolean;
	nominalisations: number;
	frontLoaded: boolean;
	triggers: Array<{ start: number; end: number }>;
}

export interface StructureSummary {
	clauseCuesPer100Sentences: number;
	twoOrMoreClauseCues: number;
	passive: number;
	nominalisationsPer100Words: number;
	frontLoaded: number;
}

export type Construction = "passive" | "clauses" | "frontLoaded" | "nominal";

export interface Cohesion {
	adjacentPairs: number;
	overlapping: number;
	causal: number;
	contrastive: number;
}

const CAUSAL = /\b(?:because|therefore|thus|hence|consequently|as a result|due to|so that|in order to|that's why|that is why|which means)\b|(?:^|[,;:]\s*)so\b/gi;
const CONTRASTIVE = /\b(?:but|however|although|though|whereas|yet|instead|nevertheless|nonetheless|despite|in contrast|on the other hand|unlike|rather than)\b/gi;

const contentWords = (sentence: string) =>
	new Set((sentence.toLowerCase().match(WORD) ?? []).filter((word) => word.length >= 4 && !STOP_WORDS.has(word)).map((word) => (word.length > 4 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word)));

export function cohesionOf(sentences: string[]): Cohesion {
	let overlapping = 0;
	for (let i = 1; i < sentences.length; i += 1) {
		const before = contentWords(sentences[i - 1] ?? "");
		if ([...contentWords(sentences[i] ?? "")].some((word) => before.has(word))) overlapping += 1;
	}
	const count = (pattern: RegExp) => sentences.reduce((sum, sentence) => sum + (sentence.match(pattern)?.length ?? 0), 0);
	return { adjacentPairs: Math.max(0, sentences.length - 1), overlapping, causal: count(CAUSAL), contrastive: count(CONTRASTIVE) };
}

export type Flagged = Record<Construction, Sentence[]>;

export interface LessonLanguage {
	file: string;
	title: string;
	channels: Channels<ChannelLanguage>;
}

export interface ChannelLanguage {
	sentences: number;
	words: number;
	medianLength: number | null;
	p90Length: number | null;
	longWordShare: number | null;
	grade: number | null;
	lengths: number[];
	structure: StructureSummary | null;
	cohesion: Cohesion | null;
}

export interface LanguageView {
	locale: string;
	lessons: LessonLanguage[];
	longest: Sentence[];
	flagged: Flagged;
	acronyms: Acronym[];
	vocabulary: Vocabulary | null;
	pages: PageReview[] | null;
	places: Places;
}

export interface PageReview {
	lesson: number;
	page: number;
	title: string;
	ref: string | null;
	words: number;
	long: Sentence[];
	passive: Sentence[];
	rare: Array<{ word: string; sentence: string; ref: string }>;
}

export interface Vocabulary {
	lessons: Array<Channels<{ words: number; lessCommon: number; rare: number }>>;
	rare: RareWord[];
}

export interface RareWord {
	word: string;
	forms?: string[];
	zipf: number | null;
	uses: number;
	firstUse: string;
	ref: string;
	lessons: number[];
	glossed: boolean;
}

export interface Acronym {
	acronym: string;
	uses: number;
	firstUse: string;
	expandedAt: string | null;
	usedBeforeExpansion: boolean;
}

const ACRONYM = /\b([A-Z][A-Z0-9]{1,5})s?\b/g;

const CONNECTOR = new Set(["and", "of", "the", "for", "on", "to", "in", "at", "de", "du", "des", "la", "le", "et"]);

export function spelledOut(acronym: string, text: string): boolean {
	if (new RegExp(`\\b\\p{Lu}[\\p{L}'’-]*\\s+\\(\\s*${acronym}\\s*\\)`, "u").test(text)) return true;
	const list = new RegExp(`\\b${acronym}\\b[^:.]{0,30}:\\s*([^.]+)`, "u").exec(text)?.[1];
	if (list) {
		const initials = list
			.split(/,\s*/)
			.map((item) => item.replace(/^and\s+/i, "").trim()[0] ?? "")
			.join("")
			.toUpperCase();
		if (initials.startsWith(acronym)) return true;
	}
	const words = text.split(/[^\p{L}'’-]+/u).filter(Boolean);
	for (let start = 0; start < words.length; start += 1) {
		let initials = "";
		for (let index = start; index < words.length; index += 1) {
			const word = words[index] as string;
			if (/^\p{Lu}/u.test(word)) initials += word[0];
			else if (!CONNECTOR.has(word) || initials === "") break;
			if (initials === acronym && initials.length >= 2) return true;
			if (!acronym.startsWith(initials)) break;
		}
	}
	return false;
}

const strings = (value: unknown): string[] =>
	typeof value === "string" ? [value] : Array.isArray(value) ? value.flatMap(strings) : typeof value === "object" && value !== null ? Object.values(value).flatMap(strings) : [];

function codeWords(course: Course): Set<string> {
	const code = locateBlocks(course)
		.flatMap((item) => [...strings(item.block.data), ...transcriptStrings(item.block).map((transcript) => transcript.text)])
		.flatMap((text) => [...text.matchAll(/<code[^>]*>([\s\S]*?)<\/code>|`([^`]+)`/g)].map((match) => match[1] ?? match[2] ?? ""));
	return new Set(code.flatMap((text) => text.match(/[\p{L}\p{N}_]+/gu) ?? []));
}

function acronyms(course: Course): Acronym[] {
	const code = codeWords(course);
	const lowercase = new Set(locateBlocks(course).flatMap((item) => {
		const texts = blockTexts(item.block);
		return [texts.screen, ...texts.narration, ...texts.transcript].join(" ").replace(/\S*[/.@]\S*/g, " ").match(/\b\p{Ll}+\b/gu) ?? [];
	}));
	const found = new Map<string, { uses: number; firstUse: string; expandedAt: string | null; firstPosition: number; expandedPosition: number }>();
	locateBlocks(course).forEach((item, position) => {
		if (item.credit) return;
		const texts = blockTexts(item.block);
		const all = [texts.screen, ...texts.tooltips.map((tip) => tip.text), ...texts.narration, ...texts.transcript].join(" ");
		for (const match of all.matchAll(ACRONYM)) {
			const acronym = match[1] as string;
			if (code.has(acronym) || lowercase.has(acronym.toLowerCase())) continue;
			const entry = found.get(acronym) ?? { uses: 0, firstUse: item.ref, expandedAt: null, firstPosition: position, expandedPosition: Infinity };
			entry.uses += 1;
			const expanded =
				spelledOut(acronym, all) || texts.tooltips.some((tip) => tip.term === acronym || tip.term.startsWith(`${acronym} `));
			if (expanded && entry.expandedAt === null) {
				entry.expandedAt = item.ref;
				entry.expandedPosition = position;
			}
			found.set(acronym, entry);
		}
	});
	for (const [acronym, entry] of [...found]) {
		const singular = found.get(acronym.slice(0, -1));
		if (!acronym.endsWith("S") || !singular) continue;
		singular.uses += entry.uses;
		if (entry.firstPosition < singular.firstPosition) Object.assign(singular, { firstUse: entry.firstUse, firstPosition: entry.firstPosition });
		if (entry.expandedPosition < singular.expandedPosition) Object.assign(singular, { expandedAt: entry.expandedAt, expandedPosition: entry.expandedPosition });
		found.delete(acronym);
	}
	return [...found]
		.map(([acronym, entry]) => ({
			acronym,
			uses: entry.uses,
			firstUse: entry.firstUse,
			expandedAt: entry.expandedAt,
			usedBeforeExpansion: entry.firstPosition < entry.expandedPosition,
		}))
		.sort((a, b) => a.acronym.localeCompare(b.acronym));
}

const SKIPPED_TYPES = new Set([
	"heading",
	"assessment",
	"assessmentGroup",
	"button",
	"chart",
	"stats",
	"table",
	"code",
	"equation",
	"divider",
	"blockBreak",
	"pageBreak",
	"variable",
	"logic",
]);
const ABBREVIATION = /\b(?:v|vs|e\.g|i\.e|etc|Dr|Mr|Mrs|Ms|St|No|Inc|Ltd|[A-Z])\.(?=\s)/g;
const MIN_GRADE_WORDS = 100;

const WORD = /[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu;
const SUBORDINATOR = new Set(["because", "although", "though", "while", "whereas", "if", "unless", "since", "when", "whenever", "where", "which", "who", "whom", "whose"]);
const PREPOSITION = new Set(["after", "before", "during", "in", "on", "at", "by", "with", "without", "for", "from", "under", "over", "between", "among", "through", "across", "beyond", "despite", "until", "into", "upon"]);
const BE = new Set(["am", "is", "are", "was", "were", "be", "been", "being"]);
const IRREGULAR_PARTICIPLE = new Set(["known", "given", "made", "seen", "done", "taken", "written", "built", "shown", "found", "told", "sent", "held", "read", "taught", "bought", "brought", "chosen"]);
const NOMINALISATION = /(?:tion|sion|ment|ness|ity|ance|ence)$/;

export function sentenceStructure(text: string): SentenceStructure {
	const tokens = [...text.matchAll(WORD)].map((match) => ({ word: match[0].toLowerCase(), start: match.index, end: match.index + match[0].length }));
	let subordinateClauses = 0;
	let passive = false;
	let nominalisations = 0;
	const triggers: SentenceStructure["triggers"] = [];
	for (let i = 0; i < tokens.length; i += 1) {
		const token = tokens[i] as (typeof tokens)[number];
		const next = tokens[i + 1];
		if (SUBORDINATOR.has(token.word) && next && !/[\p{P}–—]/u.test(text.slice(token.end, next.start)) && !(token.word === "because" && next.word === "of") && !(token.word === "since" && /^\d/.test(next.word))) {
			subordinateClauses += 1;
			triggers.push({ start: token.start, end: token.end });
		}
		if (/^\p{L}{7,}$/u.test(token.word) && NOMINALISATION.test(token.word)) nominalisations += 1;
		if (!BE.has(token.word)) continue;
		for (const next of tokens.slice(i + 1, i + 3)) {
			if (/[\p{P}–—]/u.test(text.slice(token.end, next.start))) break;
			if (/^\p{L}+(?:ed|en)$/u.test(next.word) || IRREGULAR_PARTICIPLE.has(next.word)) {
				passive = true;
				triggers.push({ start: token.start, end: token.end }, { start: next.start, end: next.end });
				break;
			}
		}
	}
	const comma = text.indexOf(",");
	const firstClauseWords = comma < 0 ? 0 : tokens.filter((token) => token.start < comma).length;
	return {
		subordinateClauses,
		passive,
		nominalisations,
		frontLoaded: firstClauseWords >= 8 && (SUBORDINATOR.has(tokens[0]?.word ?? "") || PREPOSITION.has(tokens[0]?.word ?? "")),
		triggers,
	};
}

export function syllables(word: string): number {
	const w = word.toLowerCase().replace(/[^a-z]/g, "");
	if (!w) return 0;
	if (w.length <= 3) return 1;
	const trimmed = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, "").replace(/^y/, "");
	return Math.max(1, trimmed.match(/[aeiouy]{1,2}/g)?.length ?? 1);
}

export function sentences(text: string): string[] {
	const html = Boolean(text.match(TAG));
	return text
		.replace(/\r\n?/g, "\n")
		.split(/<\/(?:p|li|h\d|dd|dt|td|th)>|<br\s*\/?>/i)
		.flatMap(segment => html ? [segment] : segment.split(/\n[ \t]*\n/))
		.map((segment) => stripTags(segment.replace(/<\/?(?:a|abbr|b|code|em|i|kbd|mark|q|s|small|span|strong|sub|sup|u)\b[^>]*>/gi, "")).replace(/\s+/g, " ").trim())
		.filter(Boolean)
		.flatMap((segment) =>
			segment
				.replace(ABBREVIATION, (match) => match.replaceAll(".", "\u0000"))
				.split(/(?<=[.!?][”"’)]?|[):;])\s+(?=[\p{Lu}\p{N}“"‘(`])|(?<=\p{Ll}{3}[.!?])\s+(?=\p{Ll}+[/_(.]|\p{Ll}+\s)|\s+-\s+(?=[\p{Lu}`])/u),
		)
		.map((sentence) => sentence.replaceAll("\u0000", ".").trim())
		.filter((sentence) => (sentence.match(WORD)?.length ?? 0) > 0);
}


function measure(id: string, lesson: number, page: number, ref: string, channel: Channel, text: string, english: boolean): Sentence {
	const words = text.match(WORD) ?? [];
	return { id, lesson, page, ref, channel, text, words: words.length, syllables: words.reduce((sum, word) => sum + syllables(word), 0), structure: english ? sentenceStructure(text) : null };
}

const NOMINAL_HEAVY = 3;

function quantile(sorted: number[], q: number): number | null {
	if (!sorted.length) return null;
	return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? null;
}

export function languageView(course: Course): LanguageView {
	const english = course.course.locale.toLowerCase().startsWith("en");
	const all: Sentence[] = [];
	const reading: Sentence[] = [];
	const counters = new Map<string, number>();
	const next = (key: string) => {
		const value = (counters.get(key) ?? 0) + 1;
		counters.set(key, value);
		return value;
	};
	let hasTranscripts = false;
	for (const item of locateBlocks(course)) {
		if (item.credit) continue;
		const lesson = item.lessonNumber;
		const at = pageKey(lesson, item.page);
		for (const text of SKIPPED_TYPES.has(item.block.type) ? [] : visibleStrings(item.block.data)) {
			for (const sentence of sentences(text)) {
				const measured = measure(`${at}.s${next(`${at}.s`)}`, lesson, item.page, item.ref, "screen", sentence, english);
				all.push(measured);
				reading.push(measured);
			}
		}
		for (const text of item.block.type === "assessment" ? visibleStrings(withoutFeedback(item.block.data)) : []) {
			for (const sentence of sentences(text)) reading.push(measure(`${at}.q${next(`${at}.q`)}`, lesson, item.page, item.ref, "question", sentence, english));
		}
		for (const script of narrations(item.block.data).map((item) => narrationText(item))) {
			for (const sentence of sentences(script)) all.push(measure(`${at}.n${next(`${at}.n`)}`, lesson, item.page, item.ref, "narration", sentence, english));
		}
		if (transcripts(item.block).length) hasTranscripts = true;
		for (const transcript of transcriptStrings(item.block)) {
			for (const sentence of sentences(transcript.text)) all.push(measure(`${at}.t${next(`${at}.t`)}`, lesson, item.page, item.ref, "transcript", sentence, english));
		}
	}
	const refLesson = new Map(locateBlocks(course).map((item) => [item.ref, item.lesson]));
	const lessons = course.lessons.map((lesson) => {
		const summarize = (channel: Channel): ChannelLanguage => {
			const mine = all.filter((sentence) => sentence.channel === channel && refLesson.get(sentence.ref) === lesson.file);
			const lengths = mine.map((sentence) => sentence.words).sort((a, b) => a - b);
			const words = lengths.reduce((sum, n) => sum + n, 0);
			const syllableCount = mine.reduce((sum, sentence) => sum + sentence.syllables, 0);
			const long = mine.reduce(
				(sum, sentence) => sum + (sentence.text.match(WORD) ?? []).filter((word) => syllables(word) >= 3).length,
				0,
			);
			const structures = mine.flatMap((sentence) => sentence.structure ? [sentence.structure] : []);
			return {
				sentences: mine.length,
				words,
				medianLength: quantile(lengths, 0.5),
				p90Length: quantile(lengths, 0.9),
				longWordShare: words ? long / words : null,
				grade:
					english && words >= MIN_GRADE_WORDS
						? 0.39 * (words / mine.length) + 11.8 * (syllableCount / words) - 15.59
						: null,
				lengths,
				cohesion: english
					? [...Map.groupBy(mine, (sentence) => sentence.page).values()]
							.map((page) => cohesionOf(page.map((sentence) => sentence.text)))
							.reduce((sum, part) => ({ adjacentPairs: sum.adjacentPairs + part.adjacentPairs, overlapping: sum.overlapping + part.overlapping, causal: sum.causal + part.causal, contrastive: sum.contrastive + part.contrastive }), { adjacentPairs: 0, overlapping: 0, causal: 0, contrastive: 0 })
					: null,
				structure: structures.length
					? {
							clauseCuesPer100Sentences: Math.round((100 * structures.reduce((sum, item) => sum + item.subordinateClauses, 0)) / structures.length),
							twoOrMoreClauseCues: structures.filter((item) => item.subordinateClauses >= 2).length,
							passive: structures.filter((item) => item.passive).length,
							nominalisationsPer100Words: Math.round((100 * structures.reduce((sum, item) => sum + item.nominalisations, 0)) / Math.max(words, 1)),
							frontLoaded: structures.filter((item) => item.frontLoaded).length,
						}
					: null,
			};
		};
		return { file: lesson.file, title: lesson.title, channels: { screen: summarize("screen"), narration: summarize("narration"), ...(hasTranscripts ? { transcript: summarize("transcript") } : {}) } };
	});
	const longest = [...all]
		.sort((a, b) => b.words - a.words)
		.filter((sentence, index, sorted) => sorted.findIndex((other) => other.ref.split(".").slice(0, 2).join(".") === sentence.ref.split(".").slice(0, 2).join(".") && other.lesson === sentence.lesson && other.text.replace(/`/g, "") === sentence.text.replace(/`/g, "")) === index)
		.slice(0, 12);
	const flagged: Flagged = {
		passive: all.filter((sentence) => sentence.structure?.passive),
		clauses: all.filter((sentence) => (sentence.structure?.subordinateClauses ?? 0) >= 2),
		frontLoaded: all.filter((sentence) => sentence.structure?.frontLoaded),
		nominal: all.filter((sentence) => (sentence.structure?.nominalisations ?? 0) >= NOMINAL_HEAVY),
	};
	const found = acronyms(course);
	const vocabulary = english ? vocabularyOf(course, all, hasTranscripts) : null;
	const pages = english ? pageReviews(course, reading, lengthReference({ lessons }), vocabulary) : null;
	return {
		locale: course.course.locale,
		lessons,
		longest,
		flagged,
		acronyms: found,
		vocabulary,
		pages,
		places: buildPlaces(course, [
			...(pages ?? []).flatMap((page) => [...(page.ref ? [page.ref] : []), ...[...page.long, ...page.passive, ...page.rare].map((item) => item.ref)]),
			...(vocabulary?.rare.map((word) => word.ref) ?? []),
			...longest.map((sentence) => sentence.ref),
			...Object.values(flagged).flatMap((list) => list.map((sentence) => sentence.ref)),
			...found.flatMap((item) => [item.firstUse, ...(item.expandedAt ? [item.expandedAt] : [])]),
		]),
	};
}

const LESS_COMMON = 4;
const RARE = 3;
const ADVERB_EXCEPTIONS = new Set(["accidently", "cally", "dally", "lively", "publically", "summarily"]);
let lexicon: Map<string, number> | undefined;
export const zipfOf = (word: string) => {
	lexicon ??= new Map(
		gunzipSync(readFileSync(new URL("../data/tubelex-en.tsv.gz", import.meta.url)))
			.toString("utf8")
			.trim()
			.split("\n")
			.map((line) => {
				const [entry, zipf] = line.split("\t");
				return [entry as string, Number(zipf)];
			}),
	);
	const forms = [word, ...baseForms(word)];
	if (!ADVERB_EXCEPTIONS.has(word)) {
		let adjective = /(?:fully|lessly|ously|ively|ishly|ally|ently|antly)$/.test(word) ? word.slice(0, -2)
			: /arily$/.test(word) ? `${word.slice(0, -3)}y`
				: /[ai]bly$/.test(word) ? `${word.slice(0, -1)}e` : "";
		if (word.endsWith("ically") && !lexicon.has(adjective)) adjective = word.slice(0, -4);
		if (lexicon.has(adjective)) forms.push(adjective);
	}
	const found = forms.flatMap((form) => lexicon?.get(form) ?? []);
	return found.length ? Math.max(...found) : null;
};

export function baseForms(word: string): string[] {
	if (word.length < 4) return [];
	const forms: string[] = [];
	const add = (stem: string) => {
		if (stem.length < 2) return;
		forms.push(stem, `${stem}e`);
		if (/([b-df-hj-np-tv-z])\1$/.test(stem)) forms.push(stem.slice(0, -1));
	};
	for (const suffix of ["ies", "ied"]) if (word.endsWith(suffix)) forms.push(`${word.slice(0, -3)}y`);
	for (const suffix of ["ing", "ed", "es"]) if (word.endsWith(suffix)) add(word.slice(0, -suffix.length));
	if (word.endsWith("s") && !word.endsWith("ss")) forms.push(word.slice(0, -1));
	return forms;
}

function tokens(text: string): Array<{ word: string; capital: boolean; index: number }> {
	const found = text
		.normalize("NFKC")
		.replace(/\bcannot\b/gi, "can not")
		.replace(/n['’]t\b/gi, " not")
		.replace(/['’](?:s|re|ve|ll|d|m)\b/gi, "")
		.matchAll(/[\p{L}\p{N}]+/gu);
	return [...found]
		.filter((match) => !/\p{N}/u.test(match[0]) && !/^\p{Lu}{2,}$/u.test(match[0]))
		.map((match, index) => ({ word: match[0].toLowerCase(), capital: /^\p{Lu}/u.test(match[0]), index }));
}

function vocabularyOf(course: Course, all: Sentence[], hasTranscripts: boolean): Vocabulary {
	const code = new Set([...codeWords(course)].map((word) => word.toLowerCase()));
	const glossary = new Set(
		locateBlocks(course).flatMap((item) => tooltips(item.block.data).flatMap((tip) => tokens(tip.term).map((token) => token.word))),
	);
	const seen = new Map<string, { uses: number; first: Sentence; lessons: Set<number>; lowercase: boolean; midSentenceCapital: boolean }>();
	const perSentence = all.map((sentence) => {
		const words = tokens(sentence.text);
		for (const token of words) {
			const entry = seen.get(token.word) ?? { uses: 0, first: sentence, lessons: new Set<number>(), lowercase: false, midSentenceCapital: false };
			entry.uses += 1;
			entry.lessons.add(sentence.lesson);
			if (!token.capital) entry.lowercase = true;
			else if (token.index > 0) entry.midSentenceCapital = true;
			seen.set(token.word, entry);
		}
		return words;
	});
	const isName = (word: string) => {
		const entry = seen.get(word);
		return (!!entry && !entry.lowercase && entry.midSentenceCapital) || code.has(word);
	};
	const lessons = course.lessons.map((_, index) => {
		const tally = (channel: Channel) => {
			const counts = { words: 0, lessCommon: 0, rare: 0 };
			all.forEach((sentence, i) => {
				if (sentence.lesson !== index + 1 || sentence.channel !== channel) return;
				for (const { word } of perSentence[i] ?? []) {
					if (isName(word)) continue;
					const zipf = zipfOf(word) ?? 0;
					counts.words += 1;
					if (zipf < RARE) counts.rare += 1;
					else if (zipf < LESS_COMMON) counts.lessCommon += 1;
				}
			});
			return counts;
		};
		return { screen: tally("screen"), narration: tally("narration"), ...(hasTranscripts ? { transcript: tally("transcript") } : {}) };
	});
	const rareWords = new Map([...seen].filter(([word]) => !isName(word) && (zipfOf(word) ?? 0) < RARE));
	const singular = (word: string) => {
		const base = word.endsWith("ies") ? `${word.slice(0, -3)}y` : /(s|x|z|ch|sh)es$/.test(word) ? word.slice(0, -2) : /[^s]s$/.test(word) ? word.slice(0, -1) : "";
		return base && rareWords.has(base) ? base : word;
	};
	const groups = new Map<string, string[]>();
	for (const word of rareWords.keys()) groups.set(singular(word), [...(groups.get(singular(word)) ?? []), word]);
	const rare = [...groups].map(([word, forms]) => {
		const entries = forms.map((form) => rareWords.get(form)!);
		const first = entries.reduce((a, b) => (all.indexOf(b.first) < all.indexOf(a.first) ? b : a)).first;
		return {
			word,
			...(forms.length > 1 ? { forms: forms.sort() } : {}),
			zipf: zipfOf(word),
			uses: entries.reduce((sum, entry) => sum + entry.uses, 0),
			firstUse: first.id,
			ref: first.ref,
			lessons: [...new Set(entries.flatMap((entry) => [...entry.lessons]))].sort((a, b) => a - b),
			glossed: forms.some((form) => glossary.has(form)),
		};
	});
	return { lessons, rare };
}

export const CHANNEL_LABEL: Record<Channel | "tooltip", string> = { screen: "On screen", narration: "Narration", transcript: "Transcript", question: "Question", tooltip: "Glossary tooltip" };
const transcribed = (view: LanguageView) => view.lessons.some((lesson) => lesson.channels.transcript);
const undetermined = (locale: string) => !locale.trim() || /^und(?:-|$)/i.test(locale.trim());
const UNDETERMINED_LEAD = `<p class="rule">Course language is undetermined (not stated in this input), so English-list measures are skipped.</p>`;
const englishMeasures = (view: LanguageView) => `<p class="rule">English-only measures use the course locale only (Studio defaults an omitted locale to en). Totals, scores and flags on any non-English on-screen text, narration${transcribed(view) ? ", transcripts" : ""} or unmarked passages are not reliable.</p>`;
const LABEL = 260;
const PLOT = 560;
const lengthCap = (view: LanguageView) => Math.max(30, (Math.floor((lengthReference(view) ?? 0) / 5) + 1) * 5);

const FEEDBACK_KEYS = new Set(["feedback", "correct", "incorrect", "correctFeedback", "incorrectFeedback"]);

function withoutFeedback(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(withoutFeedback);
	if (typeof value !== "object" || value === null) return value;
	return Object.fromEntries(Object.entries(value).filter(([key, child]) => !(FEEDBACK_KEYS.has(key) && typeof child !== "boolean")).map(([key, child]) => [key, withoutFeedback(child)]));
}

function pageReviews(course: Course, reading: Sentence[], reference: number | null, vocabulary: Vocabulary | null): PageReview[] {
	const located = locateBlocks(course);
	const pages = new Map<string, PageReview>();
	course.lessons.forEach((lesson, index) => {
		for (const page of lesson.pages) {
			if (isCreditPage(page.title)) continue;
			const first = located.find((item) => item.lessonNumber === index + 1 && item.page === page.number);
			pages.set(pageKey(index + 1, page.number), { lesson: index + 1, page: page.number, title: page.title, ref: first?.ref ?? null, words: 0, long: [], passive: [], rare: [] });
		}
	});
	for (const sentence of reading) {
		const page = pages.get(pageKey(sentence.lesson, sentence.page));
		if (!page) continue;
		page.words += sentence.words;
		if (reference !== null && sentence.words > reference) page.long.push(sentence);
		if (sentence.structure?.passive) page.passive.push(sentence);
	}
	const unexplained = new Map((vocabulary?.rare ?? []).filter((word) => !word.glossed).flatMap((word) => (word.forms ?? [word.word]).map((form) => [form, word.forms ? word.forms.join(", ") : word.word] as const)));
	const counted = new Set<string>();
	for (const sentence of reading) {
		if (sentence.channel !== "screen") continue;
		for (const { word } of tokens(sentence.text)) {
			const entry = unexplained.get(word);
			if (!entry || counted.has(entry)) continue;
			counted.add(entry);
			pages.get(pageKey(sentence.lesson, sentence.page))?.rare.push({ word: entry, sentence: sentence.id, ref: sentence.ref });
		}
	}
	return [...pages.values()];
}

export function lengthReference(view: Pick<LanguageView, "lessons">): number | null {
	const all = view.lessons.flatMap((lesson) => present(lesson.channels).flatMap(([, data]) => data.lengths));
	if (!all.length) return null;
	const mean = all.reduce((sum, n) => sum + n, 0) / all.length;
	const sd = Math.sqrt(all.reduce((sum, n) => sum + (n - mean) ** 2, 0) / all.length);
	return Math.round(mean + 2 * sd);
}
const ROW = 20;
const radius = (count: number) => Math.min(9, 2.2 * Math.sqrt(count));
const side = (count: number) => Math.sqrt(Math.PI) * radius(count);

function strip(view: LanguageView): string {
	const cap = lengthCap(view);
	const x = (words: number) => LABEL + (Math.min(words, cap) / cap) * PLOT;
	const reference = lengthReference(view);
	const rows = view.lessons.flatMap((lesson) => present(lesson.channels).map(([channel, data]) => ({ lesson, channel, data })));
	const top = 20;
	const height = top + rows.length * ROW + 8;
	let axis = "";
	for (let tick = 0; tick <= cap; tick += 5) {
		axis += `<line class="grid" x1="${x(tick)}" x2="${x(tick)}" y1="${top - 4}" y2="${height - 6}"/><text class="page-label" x="${x(tick)}" y="12" text-anchor="middle">${tick === cap ? `${cap}+` : tick}</text>`;
	}
	if (reference !== null) {
		const at = x(reference);
		axis += `<line class="reference" x1="${at}" x2="${at}" y1="${top - 4}" y2="${height - 6}"/><text class="page-label" x="${at - 3}" y="${height - 2}" text-anchor="end">${reference} words</text>`;
	}
	const body = rows
		.map((row, index) => {
			const y = top + index * ROW + ROW / 2;
			const label =
				row.channel === "screen"
					? `<text class="lane" x="0" y="${y + 4}">${esc(`L${view.lessons.indexOf(row.lesson) + 1} · ${row.lesson.title.length > 26 ? `${row.lesson.title.slice(0, 25)}…` : row.lesson.title}`)}<title>${esc(row.lesson.title)}</title></text>`
					: "";
			const counts = new Map<number, number>();
			for (const length of row.data.lengths) counts.set(Math.min(length, cap), (counts.get(Math.min(length, cap)) ?? 0) + 1);
			const dots = [...counts]
				.map(([length, count]) => {
					const title = `<title>${count} ${count === 1 ? "sentence" : "sentences"} of ${length === cap ? `${cap} or more` : length} words</title>`;
					if (row.channel !== "transcript") return `<circle class="sentence ${row.channel}" cx="${x(length)}" cy="${y}" r="${radius(count).toFixed(1)}">${title}</circle>`;
					const size = side(count);
					return `<rect class="sentence transcript" x="${(x(length) - size / 2).toFixed(1)}" y="${(y - size / 2).toFixed(1)}" width="${size.toFixed(1)}" height="${size.toFixed(1)}">${title}</rect>`;
				})
				.join("");
			const median =
				row.data.medianLength === null
					? ""
					: `<line class="median-halo" x1="${x(row.data.medianLength)}" x2="${x(row.data.medianLength)}" y1="${y - 10}" y2="${y + 10}"/><line class="median" x1="${x(row.data.medianLength)}" x2="${x(row.data.medianLength)}" y1="${y - 10}" y2="${y + 10}"><title>Median ${row.data.medianLength} words</title></line>`;
			const marks = row.channel === "transcript" ? `${median}${dots}` : `${dots}${median}`;
			return `<g data-lesson="${view.lessons.indexOf(row.lesson) + 1}">${label}<text class="page-label" x="${LABEL - 8}" y="${y + 4}" text-anchor="end">${CHANNEL_LABEL[row.channel]}</text>${marks}</g>`;
		})
		.join("");
	return `<div class="scroll" tabindex="0" role="region" aria-label="Sentence lengths by lesson">
<svg width="${LABEL + PLOT + 20}" height="${height}" role="img" aria-label="Sentence lengths in words for each lesson, ${transcribed(view) ? "on screen, in narration and in transcripts" : "on screen and in narration"}.">${axis}${body}</svg></div>`;
}

const BANDS: Array<[number, number, string]> = [[1, 10, "1–10"], [11, 20, "11–20"], [21, 30, "21–30"], [31, Infinity, "31+"]];

function lengthTable(view: LanguageView): string {
	const rows = view.lessons
		.flatMap((lesson, index) =>
			present(lesson.channels).map(([channel, data], _, channels) => {
				const bands = BANDS.map(([low, high]) => data.lengths.filter((n) => n >= low && n <= high).length);
				return `<tr data-lesson="${index + 1}">${channel === "screen" ? lessonCell(index, lesson.title, channels.length) : ""}<th scope="row">${CHANNEL_LABEL[channel]}</th><td class="num">${data.sentences}</td>${bands.map((count) => `<td class="num">${count}</td>`).join("")}<td class="num">${fixed(data.medianLength, 0)}</td><td class="num">${data.lengths.length ? Math.max(...data.lengths) : "–"}</td></tr>`;
			}),
		)
		.join("");
	return `<div class="table-wrap" tabindex="0" role="region" aria-label="Sentences by length"><table class="blocks"><caption class="sr">Sentences by length</caption><thead><tr><th scope="col">Lesson</th><th scope="col">Channel</th><th scope="col" class="num">Sentences</th>${BANDS.map(([, , label]) => `<th scope="col" class="num">${label} words</th>`).join("")}<th scope="col" class="num">Median (words)</th><th scope="col" class="num">Longest (words)</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

const fixed = (value: number | null, digits: number) => (value === null ? "–" : value.toFixed(digits));

const perThousand = (count: number, words: number) => (words >= 100 ? String(Math.round((1000 * count) / words)) : "–");

function profileTable(view: LanguageView): string {
	const rows = view.lessons
		.flatMap((lesson, index) =>
			present(lesson.channels).map(([channel, data], _, channels) => {
				const cohesion = data.cohesion;
				const rare = view.vocabulary?.lessons[index]?.[channel]?.rare;
				return `<tr data-lesson="${index + 1}">${channel === "screen" ? lessonCell(index, lesson.title, channels.length) : ""}<td>${CHANNEL_LABEL[channel]}</td><td class="num">${data.words}</td><td class="num">${fixed(data.medianLength, 0)}</td><td class="num">${data.structure ? data.structure.clauseCuesPer100Sentences : "–"}</td><td class="num">${rare === undefined ? "–" : perThousand(rare, data.words)}</td><td class="num">${cohesion && cohesion.adjacentPairs >= 5 ? `${Math.round((100 * cohesion.overlapping) / cohesion.adjacentPairs)}%` : "–"}</td><td class="num">${cohesion ? perThousand(cohesion.causal, data.words) : "–"}</td><td class="num">${cohesion ? perThousand(cohesion.contrastive, data.words) : "–"}</td><td class="num">${fixed(data.grade, 1)}</td></tr>`;
			}),
		)
		.join("");
	const head = (label: string, help: string) => `<th scope="col" class="num"><abbr class="defined" tabindex="0" title="${esc(help)}">${label}</abbr></th>`;
	return `<div class="table-wrap" tabindex="0" role="region" aria-label="Text profile by lesson"><table class="blocks"><caption class="sr">Text profile by lesson</caption><thead><tr><th scope="col">Lesson</th><th scope="col">Channel</th><th scope="col" class="num">Words</th>${[
		head("Median sentence<br>(words)", "Median words per sentence."),
		head("Clause cues<br>per 100 sentences", "Subordinating words such as because, although, which and who, per 100 sentences."),
		head("Rare words<br>per 1,000 words", "Words rare in English video subtitles, as counted in Word frequency."),
		head("Shared words<br>(% of sentence pairs)", "Share of adjacent sentence pairs on a page where the second repeats a content word from the first, a sign that each sentence picks up the one before."),
		head("Causal connectives<br>per 1,000 words", "Connectives that state a cause or result, such as because, therefore, so and as a result."),
		head("Contrast connectives<br>per 1,000 words", "Connectives that state a contrast, such as but, however, although and instead."),
		head("Flesch–Kincaid<br>(US grade)", "A US school grade level from words per sentence and syllables per word: 8 means text for about the eighth year of US school."),
	].join("")}</tr></thead><tbody>${rows}</tbody></table></div>`;
}

function longestList(view: LanguageView): string {
	return `<ol class="longest">${view.longest
		.map(
			(sentence) =>
				`<li data-lesson="${sentence.lesson}"><q>${esc(sentence.text)}</q> <span class="file">${sentence.words} words · ${CHANNEL_LABEL[sentence.channel].toLowerCase()} · ${where(view.places, sentence.ref)}</span></li>`,
		)
		.join("")}</ol>`;
}

const lessonCell = (index: number, title: string, rows = 2) =>
	`<th scope="rowgroup" rowspan="${rows}"><span title="${esc(title)}">L${index + 1}</span></th>`;

const count = (value: number, of: number) => (value && of ? `${value}<span class="share"> · ${Math.round((100 * value) / of)}%</span>` : `${value}`);

const STRUCTURE_COLUMNS = [
	["Clause cues per 100 sentences", "Words that start a subordinate clause, such as because, although, which and who. Each clause is one more idea the reader holds before the sentence ends."],
	["Sentences with 2+ clause cues", "Sentences with two or more clause cues, which can make the reader hold several ideas at once."],
	["Sentences with a possible passive", "Sentences with a form of be followed by a possible past participle, such as \"is given\", which can hide who acts. The pattern can also match adjectives."],
	["Nominalisations per 100 words", "Actions turned into nouns, such as \"implementation\" for \"implement\", which make sentences abstract: words of seven or more letters ending in -tion, -sion, -ment, -ness, -ity, -ance or -ence."],
	["Front-loaded sentences", "Sentences with eight or more words, starting with a clause cue or preposition, before the first comma, which make the reader wait for the main point."],
] as const;

function structureTable(view: LanguageView): string {
	const rows = view.lessons.map((lesson, index) => {
		const examples = view.locale.toLowerCase().startsWith("en") ? reviewLists(view, index + 1) : "";
		const channels = present(lesson.channels);
		const counts = channels.map(([channel, { structure: data, sentences: total }]) => {
			const values = data
				? [data.clauseCuesPer100Sentences, count(data.twoOrMoreClauseCues, total), count(data.passive, total), data.nominalisationsPer100Words, count(data.frontLoaded, total)]
					.map((value) => `<td class="num">${value}</td>`).join("")
				: `<td colspan="5">${view.locale.toLowerCase().startsWith("en") ? "No sentences" : undetermined(view.locale) ? "Not measured (language undetermined)" : "Not measured for this language"}</td>`;
			return `<tr data-lesson="${index + 1}">${channel === "screen" ? lessonCell(index, lesson.title, channels.length + (examples ? 1 : 0)) : ""}<th scope="row">${CHANNEL_LABEL[channel]}</th><td class="num">${total}</td>${values}</tr>`;
		}).join("");
		return `<tbody>${counts}${examples ? `<tr data-lesson="${index + 1}"><td colspan="7">${examples}</td></tr>` : ""}</tbody>`;
	}).join("");
	return `<div class="table-wrap" tabindex="0" role="region" aria-label="Sentence structure by lesson"><table class="blocks sentence-structure"><caption class="sr">Sentence structure by lesson</caption><thead><tr><th scope="col">Lesson</th><th scope="col">Channel</th><th scope="col" class="num">Sentences</th>${STRUCTURE_COLUMNS.map(([label, help]) => `<th scope="col" class="num"><abbr class="defined" tabindex="0" title="${esc(help)}">${label}</abbr></th>`).join("")}</tr></thead>${rows}</table></div>`;
}

function markedSentence(sentence: Sentence): string {
	let from = 0;
	let html = "";
	for (const span of [...(sentence.structure?.triggers ?? [])].sort((a, b) => a.start - b.start)) {
		if (span.start < from) continue;
		html += esc(sentence.text.slice(from, span.start)) + `<mark>${esc(sentence.text.slice(span.start, span.end))}</mark>`;
		from = span.end;
	}
	return html + esc(sentence.text.slice(from));
}

const CONSTRUCTION_LABEL: Record<Construction, string> = {
	passive: "Possible passive patterns",
	clauses: "Sentences with two or more clause cues",
	frontLoaded: "Front-loaded sentences",
	nominal: `Sentences with ${NOMINAL_HEAVY} or more nominalisations`,
};

function reviewLists(view: LanguageView, lesson: number): string {
	return (Object.keys(CONSTRUCTION_LABEL) as Construction[])
		.map((construction) => {
			const list = view.flagged[construction].filter((sentence) => sentence.lesson === lesson);
			if (!list.length) return "";
			return `<details class="review-group"><summary>${CONSTRUCTION_LABEL[construction]} (${list.length})</summary><ol class="review">${list
				.map((sentence) => `<li id="${esc(sentence.id)}" data-lesson="${sentence.lesson}"><q>${markedSentence(sentence)}</q> <span class="file"><code>${esc(sentence.id)}</code> · ${CHANNEL_LABEL[sentence.channel].toLowerCase()} · ${where(view.places, sentence.ref)}</span></li>`)
				.join("")}</ol></details>`;
		})
		.join("");
}

const per1000 = (value: number, of: number) => (of ? (1000 * value) / of : 0);

function vocabularyTable(view: LanguageView, vocabulary: Vocabulary): string {
	const max = Math.max(1, ...vocabulary.lessons.flatMap((lesson) => present(lesson).map(([, data]) => per1000(data.rare, data.words))));
	const rows = vocabulary.lessons
		.flatMap((lesson, index) =>
			present(lesson).map(([channel, data], _, channels) => {
				const rare = per1000(data.rare, data.words);
				const distinct = vocabulary.rare.filter((word) => word.lessons.includes(index + 1)).length;
				return `<tr data-lesson="${index + 1}">${channel === "screen" ? lessonCell(index, view.lessons[index]?.title ?? "", channels.length) : ""}<th scope="row">${CHANNEL_LABEL[channel]}</th><td class="num">${data.words}</td><td class="num">${Math.round(per1000(data.lessCommon, data.words))}</td><td class="bar-cell"><span class="rare-bar" style="width:${((160 * rare) / max).toFixed(1)}px"></span><span class="bar-total">${Math.round(rare)}</span></td>${channel === "screen" ? `<td class="num" rowspan="${channels.length}">${distinct}</td>` : ""}</tr>`;
			}),
		)
		.join("");
	return `<div class="table-wrap" tabindex="0" role="region" aria-label="Word familiarity by lesson"><table class="blocks vocabulary"><caption class="sr">Word familiarity by lesson</caption><thead><tr><th scope="col">Lesson</th><th scope="col">Channel</th><th scope="col" class="num">Words</th><th scope="col" class="num"><abbr class="defined" tabindex="0" title="Words uncommon in English video subtitles, as defined under How this is counted">Uncommon per 1,000 words</abbr></th><th scope="col"><abbr class="defined" tabindex="0" title="Words rare in English video subtitles, as defined under How this is counted">Rare per 1,000 words</abbr></th><th scope="col" class="num">Distinct rare words</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function rareLists(view: LanguageView, vocabulary: Vocabulary): string {
	const rows = [...vocabulary.rare]
		.sort((a, b) => (view.places[a.ref]?.position ?? 0) - (view.places[b.ref]?.position ?? 0))
		.map((word) => `<tr data-lessons="${word.lessons.join(" ")}"><th scope="row">${esc(word.forms ? word.forms.join(", ") : word.word)}</th><td class="num">${word.uses}</td><td>${where(view.places, word.ref)} <code>${esc(word.firstUse)}</code></td><td>${word.glossed ? "Yes" : "No"}</td></tr>`)
		.join("");
	return `<details class="review-group"><summary>Rare words (${vocabulary.rare.length})</summary><div class="table-wrap" tabindex="0" role="region" aria-label="Rare words"><table class="blocks"><caption class="sr">Rare words</caption><thead><tr><th scope="col">Word</th><th scope="col" class="num">Uses</th><th scope="col">First used</th><th scope="col">Glossary tooltip</th></tr></thead><tbody>${rows}</tbody></table></div></details>`;
}

function acronymTable(view: LanguageView): string {
	const rows = view.acronyms
		.map(
			(item) =>
				`<tr data-lessons="${[...new Set([item.firstUse, item.expandedAt].flatMap((ref) => ref && view.places[ref] ? [view.places[ref]!.lesson] : []))].join(" ")}"><th scope="row">${esc(item.acronym)}</th><td class="num">${item.uses}</td><td>${where(view.places, item.firstUse)}</td><td>${item.expandedAt ? where(view.places, item.expandedAt) : "Not found"}</td><td>${item.expandedAt && item.usedBeforeExpansion ? "Used before it is spelled out" : ""}</td></tr>`,
		)
		.join("");
	return `<div class="table-wrap" tabindex="0" role="region" aria-label="Acronyms"><table class="blocks"><caption class="sr">Acronyms</caption><thead><tr><th scope="col">Acronym</th><th scope="col" class="num">Uses</th><th scope="col">First used</th><th scope="col">Where spelled out</th><th scope="col">Note</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

const REVIEW_KINDS = [
	["long", "Long sentences", "long sentence"],
	["passive", "Possible passive patterns", "possible passive pattern"],
	["rare", "Rare words without a tooltip", "rare word without a tooltip"],
] as const;

const reviewCount = (page: PageReview, kind: (typeof REVIEW_KINDS)[number][0]) => page[kind].length;

const flaggedSentences = (page: PageReview) => [...new Map([...page.long, ...page.passive].map((sentence) => [sentence.id, sentence])).values()];

const pointer = (view: LanguageView, ref: string | null) => (ref ? `<span data-ref="${esc(ref)}">${where(view.places, ref)}</span>` : "");

function pageReviewChart(view: LanguageView, pages: PageReview[]): string {
	const step = Math.max(6, Math.min(16, 640 / Math.max(1, pages.length)));
	const left = 190, band = 44, top = 8;
	const width = left + pages.length * step + 12;
	const peak = pages.flatMap((page) => REVIEW_KINDS.map(([kind, label, one]) => ({ page, value: reviewCount(page, kind), label: reviewCount(page, kind) === 1 ? one : label.toLowerCase() }))).reduce<{ page: PageReview; value: number; label: string } | null>((best, item) => (item.value > (best?.value ?? 0) ? item : best), null);
	const most = peak?.value ?? 0;
	const max = Math.max(1, most);
	const height = top + REVIEW_KINDS.length * band + 24;
	let marks = "";
	REVIEW_KINDS.forEach(([kind, label, one], row) => {
		const base = top + (row + 1) * band - 6;
		marks += `<text class="lane" x="0" y="${base - 4}">${label}</text><line class="grid" x1="${left}" x2="${width - 8}" y1="${base}" y2="${base}"/>`;
		pages.forEach((page, index) => {
			const value = reviewCount(page, kind);
			if (!value) return;
			const h = ((band - 12) * value) / max;
			const ref = page[kind][0]?.ref ?? page.ref;
			marks += `<rect class="page-review-bar" data-page="${page.lesson}.${page.page}"${ref ? ` data-ref="${esc(ref)}"` : ""} x="${(left + index * step + 1).toFixed(1)}" y="${(base - h).toFixed(1)}" width="${(step - 2).toFixed(1)}" height="${h.toFixed(1)}"><title>${esc(`${page.title}: ${value} ${value === 1 ? one : label.toLowerCase()}`)}</title></rect>`;
		});
	});
	let lastLesson = 0;
	pages.forEach((page, index) => {
		if (page.lesson === lastLesson) return;
		lastLesson = page.lesson;
		const x = left + index * step;
		marks += `<line class="grid" x1="${x}" x2="${x}" y1="${top}" y2="${height - 16}"/><text class="page-label" x="${x + 2}" y="${height - 4}">L${page.lesson}</text>`;
	});
	return `<div class="scroll" tabindex="0" role="region" aria-label="Review counts by page"><svg width="${width}" height="${height}" role="img" aria-label="Counts of long sentences, possible passive patterns and rare words without a tooltip on each page, in course order. ${peak ? `The highest is ${peak.value} ${peak.label} on ${esc(peak.page.title)}.` : "No page has any."} Table mode has the counts for each page.">${marks}</svg></div>`;
}

function pageReviewTable(view: LanguageView, pages: PageReview[]): string {
	const rows = pages
		.map((page, index) => `<tr id="page-review-${page.lesson}.${page.page}" data-lesson="${page.lesson}"><th scope="row">${esc(page.title)}</th><td class="where" data-sort="${index + 1}">${page.ref ? pointer(view, page.ref) : pageLink(`${page.lesson}.${page.page}`)}</td><td class="num">${page.words}</td>${REVIEW_KINDS.map(([kind]) => `<td class="num">${reviewCount(page, kind)}</td>`).join("")}<td class="num">${flaggedSentences(page).filter((sentence) => sentence.channel === "question").length}</td></tr>`)
		.join("");
	return `<div class="table-wrap" tabindex="0" role="region" aria-label="Sentences to review by page"><table class="blocks"><caption class="sr">Sentences to review by page</caption><thead><tr><th scope="col">Page</th><th scope="col">Where</th><th scope="col" class="num">Words</th>${REVIEW_KINDS.map(([, label]) => `<th scope="col" class="num">${label}</th>`).join("")}<th scope="col" class="num">Question sentences that are long or possibly passive</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function pageReviewLists(view: LanguageView, pages: PageReview[]): string {
	const items = pages
		.filter((page) => page.long.length || page.passive.length || page.rare.length)
		.map((page) => {
			const isLong = new Set(page.long.map((sentence) => sentence.id)), isPassive = new Set(page.passive.map((sentence) => sentence.id));
			const notes = (sentence: Sentence) => [isLong.has(sentence.id) ? `${sentence.words} words` : "", isPassive.has(sentence.id) ? "possible passive" : "", CHANNEL_LABEL[sentence.channel].toLowerCase()].filter(Boolean).join(" · ");
			const sentences = flaggedSentences(page);
			return `<li data-lesson="${page.lesson}"><strong>${esc(page.title)}</strong> ${pointer(view, page.ref)}${sentences.length ? `<ol class="review">${sentences.map((sentence) => `<li data-lesson="${page.lesson}" data-sentence="${esc(sentence.id)}"><q>${esc(sentence.text)}</q> <span class="file"><code>${esc(sentence.id)}</code> · ${notes(sentence)} · ${pointer(view, sentence.ref)}</span></li>`).join("")}</ol>` : ""}${page.rare.length ? `<p class="file">Rare words first used here without a tooltip: ${page.rare.map((item) => `${esc(item.word)} (<code>${esc(item.sentence)}</code> · ${pointer(view, item.ref)})`).join("; ")}</p>` : ""}</li>`;
		})
		.join("");
	return items ? `<details class="review-group"><summary>Sentences and rare words by page</summary><ol class="review page-review">${items}</ol></details>` : "";
}

function pageReviewLead(pages: PageReview[]): string {
	const peaks = REVIEW_KINDS.flatMap(([kind, label, one]) => {
		const top = [...pages].sort((a, b) => reviewCount(b, kind) - reviewCount(a, kind))[0];
		const value = top ? reviewCount(top, kind) : 0;
		return top && value ? [`${value} ${value === 1 ? one : label.toLowerCase()} on ${esc(top.title)}`] : [];
	});
	return peaks.length ? `<p class="rule">Highest on one page: ${peaks.length > 1 ? `${peaks.slice(0, -1).join(", ")} and ${peaks.at(-1)}` : peaks[0]}.</p>` : `<p class="rule">No page has long sentences, possible passive patterns or rare words without a tooltip.</p>`;
}

export function renderSentences(view: LanguageView): string {
	const english = view.locale.toLowerCase().startsWith("en");
	const withTranscripts = transcribed(view);
	const reference = lengthReference(view), cap = lengthCap(view);
	const medians = view.lessons.flatMap((lesson, index) => lesson.channels.screen.medianLength === null ? [] : [{ lesson: index + 1, words: lesson.channels.screen.medianLength }]).sort((a, b) => a.words - b.words);
	const first = medians[0], last = medians.at(-1);
	const profileLead = first && last && first.words !== last.words ? `<p class="rule">Median on-screen sentence length ranges from ${first.words} words in L${first.lesson} to ${last.words} in L${last.lesson}.</p>` : "";
	return `<section aria-labelledby="sentences">
${sectionHead("sentences", "Sentences", "How demanding are the sentences to read, and to follow when spoken?", `<p class="rule">${withTranscripts ? "Trace measures on-screen text, narration and transcripts separately." : "Trace measures on-screen text and narration separately."}</p>${method(`<p class="rule">Trace measures prose only. It leaves out on-screen headings, checks, buttons and data displays, but counts narration attached to them. It leaves out source pages entirely. Sentences to review by page is the exception: it also counts question and option text.</p><p class="rule">Wherever Trace counts text, one sentence stops and the next starts at:</p><ul class="rule"><li>a full stop, question mark or exclamation mark</li><li>the end of a paragraph: a blank line in plain text, or a paragraph break in HTML</li><li>the end of a list item, heading, option label, table cell or card title</li><li>a closing bracket, colon or semicolon followed by a capital letter, as when list items are read aloud</li><li>a forced line break inside a paragraph</li></ul><p class="rule">An ordinary line break inside wrapped prose does not end a sentence.</p>${withTranscripts ? `<p class="rule">Transcripts are the transcripts written for the course's audio and video and, in an exported HTML course, the text of its caption files. Trace counts them by the same rules as narration but reports them separately. A caption cue boundary or line wrap does not end a sentence, because one sentence can span several cues. Trace does not time transcripts, because it does not know how long the media plays. When Trace reads the course from Studio rather than from an HTML export, it does not receive caption files, so their text is not counted.</p>` : ""}`, "What counts as a sentence")}`)}
${viewBlock({ id: "sentence-length", level: 3, title: "Sentence length", question: `How long are the sentences, ${withTranscripts ? "on screen, in narration and in transcripts" : "on screen and in narration"}?`, lead: `<p class="rule">${reference === null ? "There are no sentences to plot." : `Each dot stands for the sentences of one length; a bigger dot means more sentences. Sentences past the dashed line at ${reference} words are much longer than most in this course. Read those first. Sentences of ${cap} words or more are drawn at ${cap}+.`}</p>${method(`<p class="rule">The dashed line marks sentences much longer than this course's usual length, not a fixed limit. It is the mean sentence length plus two standard deviations, rounded to the nearest word, across all ${withTranscripts ? "on-screen, narration and transcript sentences" : "on-screen and narration sentences"}.</p><p class="rule">Longest sentences lists up to 12 of the longest sentences in the course. ${withTranscripts ? "When two channels on the same page have identical text, the sentence appears once." : "When on-screen text and narration on the same page are identical, the sentence appears once."} Filtering by lesson shows only that lesson's sentences from this list, not that lesson's own longest sentences.</p>`)}`, chart: `${legend([["sentence-screen", "On screen"], ["sentence-narration", "Narration"], ...(withTranscripts ? [["sentence-transcript", "Transcript"] as [string, string]] : []), ["median-key", "Median length of the row"]], ` <span class="legend-item">Sentences of one length: <svg width="132" height="20" aria-hidden="true">${[1, 5, 10]
		.map((count, index) => `<circle class="sentence screen" cx="${10 + index * 40}" cy="10" r="${radius(count).toFixed(1)}"/><text class="page-label" x="${22 + index * 40}" y="14">${count}</text>`)
		.join("")}</svg> by ${withTranscripts ? "mark" : "dot"} area</span>`)}${strip(view)}`, table: lengthTable(view), after: `<h4>Longest sentences</h4>${longestList(view)}` })}
${viewBlock({ id: "readability", level: 3, title: "Text profile by lesson", question: "What makes each lesson's text easier or harder to read?", lead: english
		? `${profileLead}${englishMeasures(view)}${method(`<p class="rule">Use these columns to compare lessons within this course. They follow Coh-Metrix, a research tool for analysing text, in separating three sources of reading difficulty:</p><ul class="rule"><li>sentence structure: median sentence length and clause cues, as defined in Sentence structure</li><li>vocabulary: rare words, as defined in Word frequency</li><li>how sentences connect: shared words and causal and contrast connectives</li></ul><p class="rule">Flesch–Kincaid, by contrast, uses only sentence length and word length.</p><p class="rule">How the connection columns are counted:</p><ul class="rule"><li>Shared words: the share of pairs of adjacent sentences on the same page, both ${withTranscripts ? "on screen, both in narration or both in a transcript" : "on screen or both in narration"}, where the second repeats a content word from the first. A content word has four or more letters and is not on a short list of common words. A final plural s is ignored. A row shows the share only when it has at least five pairs.</li><li>Causal connectives: because, therefore, thus, hence, consequently, as a result, due to, so that, in order to, that's why, that is why, which means, and so at the start of a sentence or after a comma, semicolon or colon.</li><li>Contrast connectives: but, however, although, though, whereas, yet, instead, nevertheless, nonetheless, despite, in contrast, on the other hand, unlike, rather than. Since and while are not counted, because they also mark time.</li></ul><p class="rule">Rare words and connectives are counted per 1,000 words, and shown only for rows with at least 100 words.</p><p class="rule">Flesch–Kincaid gives a US school grade level: a lesson at 8 reads like text for about the eighth year of US school, ages 13 to 14. It was calibrated on school texts, and academic-style prose raises it. Grade = 0.39 × words per sentence + 11.8 × syllables per word − 15.59, with syllables estimated from English spelling.</p>`)}`
		: undetermined(view.locale) ? UNDETERMINED_LEAD : `<p class="rule">These measures need English word lists, so for this course's language the table shows only word counts and median sentence length.</p>`, table: profileTable(view) })}
${viewBlock({ id: "structure", level: 3, title: "Sentence structure", question: "Which sentence patterns occur in each lesson?", lead: `${!english && undetermined(view.locale) ? UNDETERMINED_LEAD : `<p class="rule">${english ? "Sentence counts show the number of matching sentences and their share of the row's sentences: 2 · 5% is two sentences, 5% of that row. The sentence lists under each lesson underline the matching words." : "The patterns need English word lists, so for this course's language the table shows only sentence counts."}</p>${english ? englishMeasures(view) : ""}`}
${english ? method(`<p class="rule">Trace matches English word patterns without analysing grammar. It misses constructions not listed here, and it can match words used another way, such as "is interested" counted as a possible passive pattern.</p><ul class="rule"><li>Clause cue, which starts a subordinate clause, one more idea the reader holds before the sentence ends: because, although, though, while, whereas, if, unless, since, when, whenever, where, which, who, whom or whose, followed by another word before any punctuation. "Because of" and "since" before a number do not count, and neither does "that".</li><li>Possible passive pattern, which can hide who acts: am, is, are, was, were, be, been or being, followed within two words by a word ending in -ed or -en or by one of: ${[...IRREGULAR_PARTICIPLE].join(", ")}.</li><li>Nominalisation, an action turned into a noun that makes a sentence abstract: a word of seven or more letters ending in -tion, -sion, -ment, -ness, -ity, -ance or -ence. The lists show sentences with ${NOMINAL_HEAVY} or more.</li><li>Front-loaded sentence, which makes the reader wait for the main point: starts with a clause cue or with one of after, before, during, in, on, at, by, with, without, for, from, under, over, between, among, through, across, beyond, despite, until, into or upon, and has eight or more words before its first comma.</li></ul><p class="rule">${withTranscripts ? "Each listed sentence has an id that tells you where to find it: 3.9.s2 is the second on-screen sentence on page 3.9, 3.9.n2 the second narration sentence and 3.9.t2 the second transcript sentence. Each list holds the lesson's on-screen, narration and transcript sentences together, so its count is the total of the lesson's rows." : "Each listed sentence has an id that tells you where to find it: 3.9.s2 is the second on-screen sentence on page 3.9, and 3.9.n2 the second narration sentence. Each list holds the lesson's on-screen and narration sentences together, so its count is the total of both rows."}</p>`) : ""}`, table: structureTable(view) })}
${view.pages ? viewBlock({ id: "page-review", level: 3, title: "Sentences to review by page", question: "Which pages have long sentences, possible passive patterns or rare words without a tooltip?", lead: `${pageReviewLead(view.pages)}<p class="rule">Possible passive patterns and rare words without a tooltip use the course locale only (Studio defaults an omitted locale to en). Totals and flags on any non-English on-screen text, questions, options or unmarked passages are not reliable.</p>${method(`<p class="rule">Trace counts three things on each page and keeps the counts separate:</p><ul class="rule"><li>Long sentences: more than ${lengthReference(view) ?? "the reference"} words, the dashed line in Sentence length.</li><li>Possible passive patterns, matched by the rule in Sentence structure.</li><li>Rare words without a glossary tooltip, counted on the page where the word first appears in on-screen text. Rare words that appear only in questions or answer options are not counted.</li></ul><p class="rule">Long sentences and possible passive patterns cover the page's on-screen sentences and the text of its questions and answer options, but not answer feedback${withTranscripts ? ", narration or transcripts" : " or narration"}. Question text counts only in this view: the other sentence and word views leave it out. A question sentence's id starts with q, so 3.9.q1 is the first question sentence on page 3.9. The table's last column counts question sentences that are long, possibly passive or both; a sentence that is both counts once.</p><p class="rule">Why these three: in the OneStop eye-movements corpus (Scientific Data, 2025), about 30 adults read each of 1,885 sentences of news text. Sentences over 25 words, possible passive patterns and rare words each made reading slower per word. Clause cues, front-loaded openings and nominalisations did not, so Sentence structure describes them but this view does not count them. Those readers read news, not a course, and reading time measures effort, not learning.</p>`)}`, chart: pageReviewChart(view, view.pages), table: pageReviewTable(view, view.pages), after: pageReviewLists(view, view.pages) }) : ""}
</section>`;
}

export function renderWords(view: LanguageView, terms?: TermsView): string {
	const rates = (view.vocabulary?.lessons ?? []).flatMap((lesson, index) => lesson.screen.words ? [{ lesson: index + 1, rate: Math.round(per1000(lesson.screen.rare, lesson.screen.words)) }] : []).sort((a, b) => a.rate - b.rate);
	const first = rates[0], last = rates.at(-1);
	const vocabularyLead = first && last && first.rate !== last.rate ? `<p class="rule">On screen, rare words range from ${first.rate} per 1,000 words in L${first.lesson} to ${last.rate} per 1,000 in L${last.lesson}.</p>` : "";
	return `<section aria-labelledby="words">
${sectionHead("words", "Words and terms", "Which words and terms might learners not know?")}
${view.vocabulary ? `${viewBlock({ id: "vocabulary", level: 3, title: "Word frequency", question: "Which words are rare in general English use, and how often does each lesson use them?", lead: `${vocabularyLead}${englishMeasures(view)}
${method(`<p class="rule">How often a word appears in English video subtitles stands in for how familiar it is to a general audience. It says nothing about your learners: a word the course teaches can be rare and still well supported.</p><p class="rule">Frequencies come from TUBELEX, 172 million words of English YouTube subtitles:</p><ul class="rule"><li>Uncommon: one to fewer than ten uses per million words (Zipf ${RARE} to below ${LESS_COMMON}).</li><li>Rare: fewer than one use per million words (below Zipf ${RARE}).</li></ul><p class="rule">Zipf is log10 of uses per billion words. The table counts each use of a word per 1,000 words of the lesson; Distinct rare words counts each different rare word once.</p><p class="rule">Trace leaves out:</p><ul class="rule"><li>names: words the course never writes in lower case and capitalises mid-sentence</li><li>acronyms</li><li>words that appear in code anywhere in the course</li></ul><p class="rule">Trace matches each remaining word to TUBELEX as follows:</p><ul class="rule"><li>Words are lowercased and split at hyphens and apostrophes, as TUBELEX counts them.</li><li>An inflected word takes the frequency of its base form when that is higher: "spillways" counts as "spillway", whose TUBELEX frequency already includes every inflection. Plurals and -ed, -ing and -s forms are matched by spelling.</li><li>An adverb takes its adjective's frequency when that is higher and the adjective is in TUBELEX: -fully to -ful, -lessly to -less, -ously to -ous, -ively to -ive, -ishly to -ish, -ally to -al, -arily to -ary, -ably to -able, -ibly to -ible, -ently to -ent and -antly to -ant. For -ically, Trace uses -ical when it is in TUBELEX, and otherwise -ic if that is. "Summarily", "lively", the spelling collisions "cally" and "dally", and the misspellings "accidently" and "publically" keep their own frequency.</li><li>All other words keep their own frequency, because some words, such as "recourse" and "gingerly", mean something other than their parts. This covers other -ly words, comparatives, superlatives, compounds and derived nouns such as "planter". Trace does not strip prefixes.</li></ul><p class="rule">A glossary tooltip explains a word when the tooltip's term matches it.</p>`)}`, table: `${vocabularyTable(view, view.vocabulary!)}${rareLists(view, view.vocabulary!)}` })}` : ""}
${viewBlock({ id: "acronyms", level: 3, title: "Acronyms", question: "Which acronyms are used, and are they spelled out?", lead: `<p class="rule">Spelled out means Trace found the acronym's full name in one of the forms listed under How this is counted.</p>${method(`<p class="rule">Trace looks for runs of two to six capital letters ${transcribed(view) ? "on screen, in tooltips, in narration and in transcripts" : "on screen, in tooltips and in narration"}. It skips capitals in code, and words the course also writes in lower case, such as a shouted "BYE".</p><p class="rule">An acronym counts as spelled out where:</p><ul class="rule"><li>the text reads "Full Name (ACR)"</li><li>a capitalised name has the acronym's letters as its initials</li><li>the acronym introduces a list whose items spell it</li><li>a glossary tooltip explains it</li></ul><p class="rule">Trace does not detect other ways of spelling an acronym out.</p>`)}`, table: acronymTable(view) })}
${terms ? renderTerms(terms) : ""}
</section>`;
}

export const LANGUAGE_STYLE = `
svg .sentence{stroke:var(--surface);stroke-width:1}svg .sentence.screen{fill:var(--ink-2)}svg .sentence.narration{fill:var(--accent)}svg .sentence.transcript{fill:var(--ink)}
svg .median{stroke:var(--ink);stroke-width:2}svg .median-halo{stroke:var(--surface);stroke-width:6}
svg .reference{stroke:var(--muted);stroke-width:1;stroke-dasharray:3 3}
.key.sentence-screen{border-radius:50%;background:var(--ink-2);width:8px;height:8px}
.key.sentence-narration{border-radius:50%;background:var(--accent);width:8px;height:8px}
.key.sentence-transcript{background:var(--ink);width:7px;height:7px}
.key.median-key{width:2px;height:12px;background:var(--ink)}
.longest{max-width:48rem;padding-left:1.4rem}.longest li{margin-bottom:.6rem}
.longest q{display:block;margin:.1rem 0}
section[aria-labelledby=language] td:nth-child(2),section[aria-labelledby=language] th[scope=row]{white-space:nowrap}
.sentence-structure thead th.num{max-width:none}
.share{color:var(--ink-2)}
.review-group>summary{font-weight:600}
.review-lesson{margin:.75rem 0 .25rem;font-size:.9rem}.review{max-width:48rem;padding-left:1.4rem}.review li{margin-bottom:.5rem}
.review code{font-size:.8rem;color:var(--ink-2)}.review q{display:block}
.num-inline{color:var(--ink-2);font-size:.85rem;font-variant-numeric:tabular-nums}
.vocabulary td.bar-cell{min-width:12rem;white-space:nowrap}.vocabulary .bar-total{margin-left:.5rem;font-variant-numeric:tabular-nums}
.vocabulary .rare-bar{display:inline-block;height:12px;background:var(--accent);vertical-align:middle;border-radius:0 2px 2px 0}
svg .page-review-bar{fill:var(--ink-2)}
.page-review>li{margin-bottom:.75rem}
.review mark{background:none;color:inherit;font-weight:700;text-decoration:underline;text-decoration-thickness:2px;text-underline-offset:2px}
`;
