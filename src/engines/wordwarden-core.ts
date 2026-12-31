import { browser } from 'wxt/browser';
import loadCoreModule, { Checker, Dialect, resetCore } from '../../core/dist/wordwarden_core.js';
import type { EnglishDialect, IssueCategory, WritingIssue } from '#/core/types';
import { issueHash } from '#/core/hash';
import { excludeIssuesOverlappingSpelling, resolveOverlappingIssues } from '#/core/issue-ranges';
import { isPopularVocabularyWord, mergePopularVocabulary } from '#/core/popular-vocabulary';
import { EXTRA_CHECK_RULES, type TypeCheckSettings } from '#/core/settings';
import { isObjectYou } from '#/engines/confused-words';
import { supplementGrammarIssues } from '#/engines/grammar-rules';
import { findLongSentences } from '#/engines/long-sentences';
import { createAnalysisSections, rebaseSectionRange, startsInSection, type AnalysisSection } from '#/engines/text-sections';
import {
  areNeighbourKeys,
  createSpellingRanker,
  editDistance,
  rankIssueReplacements,
  type SpellingRanker,
  type WordContext,
} from '#/engines/spelling-ranker';

export type WordwardenCore = Readonly<{
  setup(dialect: EnglishDialect, dictionary: readonly string[]): Promise<void>;
  /** Adds personal words to the engine already set up, as if they had been in the dictionary given to `setup`. */
  addWords(words: readonly string[]): Promise<void>;
  lint(text: string, options?: LintOptions): Promise<readonly WritingIssue[]>;
  dispose(): Promise<void>;
}>;

/** What the writer chose to have checked. */
export type WritingChoices = Pick<TypeCheckSettings, 'checks' | 'extraChecks' | 'disabledRules'>;

/**
 * `wordsOnly`: the text is a word looked up on its own (LibreOffice's spelling check), not a sentence, so a fix keeps
 * the word's own case instead of taking a capital at the start of a sentence.
 * `choices`: left out, every kind of mistake is checked and no extra check is.
 */
export type LintOptions = Readonly<{ wordsOnly?: boolean; choices?: WritingChoices }>;

/**
 * Allows automated checks to provide the same packaged runtime assets from a
 * non-extension environment. The browser extension uses the default URLs.
 */
export type WordwardenCoreRuntime = Readonly<{
  wasmUrl?: string;
  createSpellingRanker?: (
    dialect: EnglishDialect,
    dictionary: readonly string[],
  ) => Promise<SpellingRanker>;
  loadExtraWords?: (dialect: EnglishDialect) => Promise<readonly string[]>;
}>;

const EXTRA_WORD_STEMS: Readonly<Record<EnglishDialect, string>> = Object.freeze({
  american: 'en', australian: 'en-au', canadian: 'en-ca', british: 'en-gb',
});

/** The bundled list of less common words (SCOWL size 70) that the dialect's dictionary leaves out. */
export function extraWordsPath(dialect: EnglishDialect): string {
  return `spelling/extra-${EXTRA_WORD_STEMS[dialect]}.txt`;
}

export function parseExtraWords(text: string): readonly string[] {
  return Object.freeze(text.split(/\r?\n/u).filter((word) => word.length > 0));
}

async function fetchExtraWords(dialect: EnglishDialect): Promise<readonly string[]> {
  const path = extraWordsPath(dialect);
  const response = await fetch((browser.runtime.getURL as (assetPath: string) => string)(path));
  if (!response.ok) {
    throw new Error(
      `Could not load bundled spelling asset ${path}: HTTP ${response.status} ${response.statusText}`,
    );
  }
  return parseExtraWords(await response.text());
}

/** One finding of the core's rules, as `Checker.check` returns it, with UTF-16 positions in the checked text. */
type CoreFinding = Readonly<{
  rule: string;
  start: number;
  end: number;
  kind: string;
  message: string;
  suggestions: readonly string[];
}>;

// The core's code is loaded once per page or worker, and every checker shares it. A failed load is tried again.
let coreModule: Promise<unknown> | null = null;
// Raised each time the core is started again after aborting; checkers made before it belong to the dead one.
let coreRun = 0;
const liveCheckers = new Set<Checker>();
// Sections whose check aborted the core are skipped from then on, so one text cannot abort it on every keystroke.
const abortingSections = new Set<string>();
const ABORTING_SECTIONS_LIMIT = 100;

/**
 * A panic aborts the core and leaves it unusable. Every checker made with it is let go without calling into it (the
 * old ones must never reach the new core, and freeing them would call into the dead one), and the next setup loads
 * a new core.
 */
function restartCore(abortingSection?: string): void {
  if (abortingSection !== undefined) {
    if (abortingSections.size >= ABORTING_SECTIONS_LIMIT) abortingSections.clear();
    abortingSections.add(abortingSection);
  }
  for (const checker of liveCheckers) (checker as unknown as { __destroy_into_raw(): number }).__destroy_into_raw();
  liveCheckers.clear();
  resetCore();
  coreModule = null;
  coreRun += 1;
}

function loadCore(wasmUrl: string): Promise<unknown> {
  coreModule ??= loadCoreModule({ module_or_path: wasmUrl }).catch((error: unknown) => {
    coreModule = null;
    throw error;
  });
  return coreModule;
}

function coreDialect(dialect: EnglishDialect): Dialect {
  if (dialect === 'british') return Dialect.British;
  if (dialect === 'australian') return Dialect.Australian;
  if (dialect === 'canadian') return Dialect.Canadian;
  return Dialect.American;
}

function issueCategory(kind: string): IssueCategory {
  const normalized = kind.toLowerCase();
  if (normalized === 'spelling' || normalized === 'typo') return 'spelling';
  if (normalized === 'punctuation' || normalized === 'formatting') return 'punctuation';
  if (normalized === 'capitalization') return 'capitalization';
  if (normalized === 'style' || normalized === 'readability') return 'style';
  return 'grammar';
}

// Fixes that only change punctuation and spacing: "Hello , world" → "Hello, world", "..." → "…", "5-10" → "5–10",
// "said\"hello" → "said \"hello".
const SUPPORTED_PUNCTUATION = /[\s',.?!;:"“”‘’…–—-]/gu;
const UNSUPPORTED_PUNCTUATION = /[^\p{L}\p{N}\s',.?!;:"“”‘’…–—-]/u;

function isSupportedPunctuationReplacement(original: string, replacement: string): boolean {
  if (UNSUPPORTED_PUNCTUATION.test(original) || UNSUPPORTED_PUNCTUATION.test(replacement)) {
    return false;
  }
  const originalWithoutSupportedPunctuation = original.replace(SUPPORTED_PUNCTUATION, '');
  const replacementWithoutSupportedPunctuation = replacement.replace(SUPPORTED_PUNCTUATION, '');
  return originalWithoutSupportedPunctuation === replacementWithoutSupportedPunctuation && (
    original !== originalWithoutSupportedPunctuation || replacement !== replacementWithoutSupportedPunctuation
  );
}

// Local rules that replace an overlapping core suggestion, e.g. "to loose weight" → "lose", not "too loose".
const SUPERSEDING_RULES = new Set(['LoseNotLoose']);

// Core rules turned off: on the JFLEG tune set their fixes almost never matched a human correction and
// they mostly fired on corrected text (style preferences like the Oxford comma, "very good" → "excellent",
// "non-stop" → "nonstop", "petrol" → "gas", or guesses like "most urban" → "urbanest").
const MUTED_CORE_RULES: Readonly<Record<string, boolean>> = Object.freeze({
  AvoidAndAlso: false,
  // Taken from Harper with others, but "bellow" is a verb too ("heard him bellow the order") and it flagged most uses,
  // and "responsible about" is good English.
  BellowBelow: false,
  ResponsibleFor: false,
  CompoundNouns: false,
  // Its fixes used to be lost with the other insertions; once kept, most were a comma after "Therefore" in correct text.
  // Wordwarden's own IntroductoryComma rule covers the cases that matter.
  DiscourseMarkers: false,
  // Typography, not mistakes: "..." → "…" and "5-10" → "5–10" fired on correct text once their fixes were kept.
  Dashes: false,
  NumericRangeEnDash: false,
  UseEllipsisCharacter: false,
  DisjointPrefixes: false,
  Excellent: false,
  // Opinions, not mistakes: "not unusual" → "common" changes what was said (its only dev-set flag was on corrected
  // text), and "Turkey", "Bombay" or "Canton" (Ohio) are not wrong in English.
  LitotesDirectPositive: false,
  UpdatePlaceNames: false,
  // Sections used to cut long sentences, so it never fired; it only says a sentence is long.
  LongSentences: false,
  MissingPreposition: false,
  MissingTo: false,
  ModalBeAdjective: false,
  MoreAdjective: false,
  OxfordComma: false,
  Regionalisms: false,
  WouldNeverHave: false,
});

// Whether an issue counts, or only stands in the way of a fix: a misspelling is kept for now even when spelling is off,
// since a grammar fix built on a word that is not one is a guess (see `isWantedKind`).
function isWantedRule(issue: WritingIssue, choices: WritingChoices | undefined): boolean {
  if (choices === undefined) return true;
  if (choices.disabledRules.includes(issue.ruleId)) return false;
  return issue.category === 'spelling' || isWantedKind(issue, choices);
}

// An extra check was asked for by name, so it shows even when style suggestions are off.
function isWantedKind(issue: WritingIssue, choices: WritingChoices | undefined): boolean {
  return choices === undefined || choices.checks[issue.category] || EXTRA_CHECK_RULES.has(issue.ruleId);
}

// The core can return "AN" for "A apple"; a single capital means sentence case, not shouting.
function matchShoutedCase(original: string, replacement: string): string {
  const shouted = replacement.length > 1 &&
    replacement === replacement.toLocaleUpperCase('en') &&
    replacement !== replacement.toLocaleLowerCase('en');
  const originalShouted = original.length > 1 && original === original.toLocaleUpperCase('en');
  if (!shouted || originalShouted) return replacement;
  // An acronym put right ("ceo" → "CEO") or kept ("PIN number" → "PIN") is meant in capitals.
  if (replacement.toLocaleLowerCase('en') === original.toLocaleLowerCase('en') || original.includes(replacement)) {
    return replacement;
  }
  const lower = replacement.toLocaleLowerCase('en');
  const first = original[0];
  return first !== undefined && first !== first.toLocaleLowerCase('en')
    ? `${lower.slice(0, 1).toLocaleUpperCase('en')}${lower.slice(1)}`
    : lower;
}

// The core's OrthographicConsistency rule flags a capital at the start of a sentence ("Who's there?").
function isSentenceCaseOnlyChange(issue: WritingIssue, text: string): boolean {
  if (issue.ruleId !== 'OrthographicConsistency') return false;
  const [replacement] = issue.replacements;
  if (replacement === undefined) return false;
  if (replacement.toLocaleLowerCase('en') !== issue.originalText.toLocaleLowerCase('en')) return false;
  // After a full stop, a line break, an opening quote or bracket, or an ellipsis.
  return /(?:^|[.!?…]\s+|\n\s*)["'“‘(\[]?$/u.test(text.slice(0, issue.range.start));
}

// An unknown word with a capital in mid-sentence ("Jeju", "Smallerden") is almost always a name. It is flagged only
// when it is a slip away from a common word: at most two edits, starting with the same letter or one next to it on
// the keyboard, to a word used in news text or one of the writer's own ("Wensday", "Amercia", "Wuropean"). A rare word
// that close is no reason to doubt a name: "Krall" is not a slip for "krill". A long word is hardly ever that close to
// a name in the dictionary by chance, so there the name need not be common: "Stonehnege", "Liechtenstien".
const LONG_NAME_LENGTH = 8;
const SHORT_NAME_LENGTH = 5;

// A distant key substitution in a short name ("Minh" → "Mine") is weak
// evidence. Keep missing letters, swaps and adjacent key slips in titles.
function isDistantSubstitution(word: string, suggestion: string): boolean {
  if (word.length > SHORT_NAME_LENGTH || word.length !== suggestion.length) return false;
  let index = 0;
  while (index < word.length && word[index] === suggestion[index]) index += 1;
  return index < word.length && word.slice(index + 1) === suggestion.slice(index + 1) &&
    !areNeighbourKeys(word.charAt(index), suggestion.charAt(index));
}

function isLikelyName(
  issue: WritingIssue,
  text: string,
  isCommonWord: (word: string) => boolean,
  isKnownWord: (word: string) => boolean,
): boolean {
  if (issue.category !== 'spelling' || !/^\p{Lu}\p{Ll}+$/u.test(issue.originalText)) return false;
  const before = text.slice(0, issue.range.start);
  const afterTitle = /\b(?:Mr|Mrs|Ms|Dr|Prof)\.[\t\p{Zs}]+$/u.test(before);
  if (!afterTitle && /(?:^\s*|[.!?…]["'”’)\]]*\s+|\n\s*)$/u.test(before)) return false;
  const [best] = issue.replacements;
  if (best === undefined) return true;
  const word = issue.originalText.toLocaleLowerCase('en');
  const suggestion = best.toLocaleLowerCase('en');
  if (isDistantSubstitution(word, suggestion) && (isKnownWord(suggestion) || !isKnownWord(best))) {
    const afterName = /\b\p{Lu}\p{Ll}+[\t\p{Zs}]+$/u.test(before);
    const beforeName = /^[\t\p{Zs}]+\p{Lu}\p{Ll}+/u.test(text.slice(issue.range.end));
    if (afterTitle || afterName || beforeName) return true;
  }
  const first = word[0] ?? '';
  const suggestedFirst = suggestion[0] ?? '';
  return (suggestedFirst !== first && !areNeighbourKeys(suggestedFirst, first)) || editDistance(word, suggestion) > 2 ||
    !(isCommonWord(suggestion) || (word.length >= LONG_NAME_LENGTH && isKnownWord(best) && !isKnownWord(suggestion)));
}

// Where a sentence starts: the start of the text or a line, or after a full stop and space, with an opening quote or
// bracket allowed before the word.
const SENTENCE_START = /(?:^\s*|[.!?…]["'”’)\]]*\s+|\n\s*)["'“‘(\[]?$/u;

// "becuse I left." → "Because": a lowercase misspelling that starts a sentence gets fixes with a capital, as the
// writer would have typed the word spelt right.
function capitalizeSentenceStart(issue: WritingIssue, text: string): WritingIssue {
  if (issue.category !== 'spelling' || !/^\p{Ll}/u.test(issue.originalText)) return issue;
  if (!SENTENCE_START.test(text.slice(0, issue.range.start))) return issue;
  const replacements = issue.replacements.map((replacement) => (
    /^\p{Ll}/u.test(replacement) ? `${replacement.slice(0, 1).toLocaleUpperCase('en')}${replacement.slice(1)}` : replacement
  ));
  return Object.freeze({ ...issue, replacements: Object.freeze(replacements) });
}

// Removing " uh" from "slow, uh, like" would leave "slow,, like", so take the comma after it too.
function fillerSpan(ruleId: string, source: string, start: number, end: number): Readonly<{ start: number; end: number }> {
  const takesComma = ruleId === 'FillerWords' && source[end] === ',' && source.slice(0, start).trimEnd().endsWith(',');
  return Object.freeze({ start, end: takesComma ? end + 1 : end });
}

// Only neighbours on the same line contribute to spelling suggestions.
function wordContext(source: string, start: number, end: number): WordContext {
  const before = /(?<=([\p{L}'’]+)[\t\p{Zs}]+)/uy;
  before.lastIndex = start;
  const previous = before.exec(source)?.[1];
  const next = /^[\t\p{Zs}]+([\p{L}'’]+)/u.exec(source.slice(end))?.[1];
  const normalize = (word: string): string => word.toLocaleLowerCase('en').replaceAll('’', "'");
  return Object.freeze({
    ...(previous === undefined ? {} : { previous: normalize(previous) }),
    ...(next === undefined ? {} : { next: normalize(next) }),
  });
}

// The core's SpellCheck says this of a word it knows in another dialect only (`colour` in American English).
const OTHER_DIALECT_MESSAGE = /is spelled this way in another variety of English\.$/u;

type ComposedText = Readonly<{
  text: string;
  /** For each offset in `text`, where a range starting or ending there starts or ends in the original: an offset
   * inside a letter and its accents maps to the start or the end of the whole group. */
  originalStart: readonly number[];
  originalEnd: readonly number[];
}>;

// Composes each letter with the accents after it, or returns null when the text has nothing to compose.
function composeAccents(text: string): ComposedText | null {
  if (!/\p{M}/u.test(text) || text === text.normalize('NFC')) return null;
  const parts: string[] = [];
  const originalStart: number[] = [];
  const originalEnd: number[] = [0];
  for (const match of text.matchAll(/\P{M}\p{M}*|\p{M}+/gsu)) {
    const from = match.index;
    const to = from + match[0].length;
    const part = match[0].normalize('NFC');
    parts.push(part);
    for (let index = 0; index < part.length; index += 1) {
      originalStart.push(from);
      originalEnd.push(to);
    }
  }
  originalStart.push(text.length);
  return Object.freeze({ text: parts.join(''), originalStart, originalEnd });
}

// Moves a finding on the composed text onto the text as written.
function toOriginalText(issue: WritingIssue, composed: ComposedText, text: string): WritingIssue {
  const range = Object.freeze({
    start: composed.originalStart[issue.range.start] ?? text.length,
    end: composed.originalEnd[issue.range.end] ?? text.length,
  });
  return Object.freeze({ ...issue, range, originalText: text.slice(range.start, range.end) });
}

// Identical sections share cached findings. Their IDs need the document offsets, known only after rebasing.
type SectionIssue = Omit<WritingIssue, 'id'>;

// Only findings that start in the section's own part are kept: the text around it is there for context, and findings
// starting in it belong to the neighbouring sections. Those are skipped before their suggestions are ranked.
function normalizeFinding(
  finding: CoreFinding,
  section: AnalysisSection,
  spellingRanker: SpellingRanker,
): SectionIssue | null {
  const source = section.text;
  const ruleId = finding.rule;
  const span = fillerSpan(ruleId, source, finding.start, finding.end);
  if (!startsInSection(section, span)) return null;
  if (ruleId === 'PossessiveYour' && isObjectYou(source, span.end, wordContext(source, span.start, span.end).previous)) {
    return null;
  }
  const contextStart = Math.max(0, span.start - 32);
  const contextEnd = Math.min(source.length, span.end + 32);
  const original = source.slice(span.start, span.end);
  // The flagged text is part of the hash, so ignoring one finding never hides another of the same rule nearby.
  const hash = issueHash(ruleId, `${original}\u0000${source.slice(contextStart, contextEnd)}`);
  const category = issueCategory(finding.kind);
  // Only SpellCheck's guesses are ranked again. Other rules of kind "typo" know the word they mean ("were" → "where").
  const rankedReplacements = ruleId === 'SpellCheck'
    ? rankIssueReplacements(
      category, original, finding.suggestions, spellingRanker,
      wordContext(source, span.start, span.end), OTHER_DIALECT_MESSAGE.test(finding.message),
    )
    : finding.suggestions;
  const fitted = category === 'punctuation'
    ? rankedReplacements.filter((replacement) => isSupportedPunctuationReplacement(original, replacement))
    : rankedReplacements.map((replacement) => matchShoutedCase(original, replacement));
  // Some rules repeat a fix or offer the text as it is ("welcomed with open arms").
  const replacements = Object.freeze([...new Set(fitted)].filter((replacement) => replacement !== original));
  return Object.freeze({
    source: 'core',
    ruleId,
    range: Object.freeze({ start: span.start, end: span.end }),
    category,
    message: finding.message,
    replacements,
    originalText: original,
    issueHash: hash,
  });
}

// Findings per section of text, so text that did not change since the last check is not checked again. The cache holds
// at least twice the sections of the last text: one smaller than the text would drop each section just before its reuse.
const SECTION_CACHE_SIZE = 256;

export function createWordwardenCore(runtime: WordwardenCoreRuntime = Object.freeze({})): WordwardenCore {
  let checker: Checker | null = null;
  // The core run the checker was made in.
  let checkerRun = coreRun;
  let spellingRanker: SpellingRanker | null = null;
  // The writer's own words and the bundled vocabulary, lower-cased.
  let ownWords = new Set<string>();
  // Most recently used last.
  const sectionCache = new Map<string, readonly SectionIssue[]>();
  let oxfordComma = false;
  // Changes whenever the words or the engine change, so findings from before are not cached after.
  let generation = 0;

  function forgetFindings(): void {
    generation += 1;
    sectionCache.clear();
  }

  // A checker of a core that has since been restarted was already let go by restartCore.
  function freeChecker(): void {
    if (checker !== null && checkerRun === coreRun) {
      liveCheckers.delete(checker);
      checker.free();
    }
    checker = null;
  }

  function readyChecker(): Readonly<{ checker: Checker; spellingRanker: SpellingRanker }> {
    if (checker !== null && checkerRun !== coreRun) {
      freeChecker();
      throw new Error('The checking engine stopped and was restarted. Check again.');
    }
    if (checker === null || spellingRanker === null) {
      throw new Error('Writing correction engine is not initialized.');
    }
    return Object.freeze({ checker, spellingRanker });
  }

  // Runs a call into the core. If the core aborts, it is restarted and this engine must be set up again.
  function guarded<T>(call: () => T, abortingSection?: string): T {
    try {
      return call();
    } catch (error) {
      checker = null;
      spellingRanker = null;
      forgetFindings();
      restartCore(abortingSection);
      throw error;
    }
  }

  async function setup(dialect: EnglishDialect, dictionary: readonly string[]): Promise<void> {
    forgetFindings();
    freeChecker();
    spellingRanker = null;
    const wasmUrl = runtime.wasmUrl ?? (browser.runtime.getURL as (path: string) => string)(
      'wordwarden_core_bg.wasm',
    );
    const recognitionVocabulary = mergePopularVocabulary(dictionary);
    const [nextRanker, extraWords] = await Promise.all([
      (runtime.createSpellingRanker ?? createSpellingRanker)(dialect, recognitionVocabulary),
      (runtime.loadExtraWords ?? fetchExtraWords)(dialect),
      loadCore(wasmUrl),
    ]);
    const nextChecker = new Checker(coreDialect(dialect));
    const nextRun = coreRun;
    liveCheckers.add(nextChecker);
    try {
      // The first check sets up what the core builds on first use, so the user's first check is not slower.
      nextChecker.check('');
      // The extra words only stop false alarms; they are too rare to be worth offering as corrections.
      nextChecker.add_words([...recognitionVocabulary, ...extraWords]);
      nextChecker.set_rules(MUTED_CORE_RULES);
    } catch (error) {
      // These calls fail only when the core aborts, and then the checker cannot be freed.
      restartCore();
      throw error;
    }
    ownWords = new Set(recognitionVocabulary.map((word) => word.toLocaleLowerCase('en')));
    checker = nextChecker;
    checkerRun = nextRun;
    spellingRanker = nextRanker;
    oxfordComma = false;
  }

  // The core is told only when the choice changes: what it found before no longer holds then.
  function setOxfordComma(activeChecker: Checker, wanted: boolean): void {
    if (wanted === oxfordComma) return;
    forgetFindings();
    guarded(() => activeChecker.set_rules({ ...MUTED_CORE_RULES, OxfordComma: wanted }));
    oxfordComma = wanted;
  }

  // Popular vocabulary is already known, and a word is added only once, as `mergePopularVocabulary` does in `setup`.
  async function addWords(words: readonly string[]): Promise<void> {
    const ready = readyChecker();
    const added = words.filter((word) => !isPopularVocabularyWord(word));
    if (added.length === 0) return;
    forgetFindings();
    ready.spellingRanker.addWords(added);
    for (const word of added) ownWords.add(word.toLocaleLowerCase('en'));
    guarded(() => ready.checker.add_words([...added]));
  }

  function sectionIssues(
    activeChecker: Checker,
    activeSpellingRanker: SpellingRanker,
    section: AnalysisSection,
  ): readonly SectionIssue[] {
    const key = `${section.localRange.start}:${section.localRange.end}:${section.text}`;
    const cached = sectionCache.get(key);
    if (cached !== undefined) {
      sectionCache.delete(key);
      sectionCache.set(key, cached);
      return cached;
    }
    if (abortingSections.has(section.text)) return Object.freeze([]);
    const startedGeneration = generation;
    const findings = guarded(() => activeChecker.check(section.text) as readonly CoreFinding[], section.text);
    const issues = Object.freeze(findings.flatMap((finding) => {
      const issue = normalizeFinding(finding, section, activeSpellingRanker);
      return issue === null ? [] : [issue];
    }));
    if (startedGeneration === generation) sectionCache.set(key, issues);
    return issues;
  }

  function dropOldestFindings(limit: number): void {
    for (const key of sectionCache.keys()) {
      if (sectionCache.size <= limit) return;
      sectionCache.delete(key);
    }
  }

  // Text pasted from macOS often writes "é" as "e" and a combining accent, which the core splits into two words. It is
  // checked composed, and each finding's range is mapped back to the text as written.
  async function lint(text: string, options: LintOptions = Object.freeze({})): Promise<readonly WritingIssue[]> {
    const composed = composeAccents(text);
    if (composed === null) return lintComposed(text, options);
    const issues = await lintComposed(composed.text, options);
    return Object.freeze(issues.map((issue) => toOriginalText(issue, composed, text)));
  }

  async function lintComposed(text: string, options: LintOptions): Promise<readonly WritingIssue[]> {
    const { checker: activeChecker, spellingRanker: activeSpellingRanker } = readyChecker();
    const { choices } = options;
    setOxfordComma(activeChecker, choices?.extraChecks.oxfordComma === true);
    const sections = createAnalysisSections(text);
    const coreIssues = sections.flatMap((section) => (
      sectionIssues(activeChecker, activeSpellingRanker, section).flatMap((localIssue) => {
        const range = rebaseSectionRange(section, localIssue.range);
        if (range === null) return [];
        const id = `${localIssue.issueHash}-${range.start}-${range.end}`;
        return [Object.freeze({ ...localIssue, id, range, originalText: text.slice(range.start, range.end) })];
      })
    ));
    dropOldestFindings(Math.max(SECTION_CACHE_SIZE, sections.length * 2));
    const supportedIssues = coreIssues.filter((issue) => (
      (issue.category !== 'punctuation' || issue.replacements.length > 0) &&
      (issue.category !== 'spelling' || !isPopularVocabularyWord(issue.originalText)) &&
      // The core's word list misses some spellings the dialect's own dictionary has (British "dreamed", Australian
      // "larrikin"); those are not mistakes for this writer.
      (issue.ruleId !== 'SpellCheck' || !activeSpellingRanker.accepts(issue.originalText)) &&
      !isSentenceCaseOnlyChange(issue, text) &&
      !isLikelyName(
        issue, text,
        (word) => ownWords.has(word) || activeSpellingRanker.wordPairs.wordCount(word) > 0,
        activeSpellingRanker.accepts,
      )
    )).filter((issue, _index, issues) => (
      // MassNouns flags correct text too, but on a plural that is not a word at all ("advices", "informations") its fix
      // is the right one; there it takes the spelling guess's place.
      issue.ruleId !== 'MassNouns' || issues.some((other) => (
        other.ruleId === 'SpellCheck' && other.range.start === issue.range.start && other.range.end === issue.range.end
      ))
    )).filter((issue) => isWantedRule(issue, choices));
    const supplemented = supplementGrammarIssues(
      options.wordsOnly === true ? supportedIssues : supportedIssues.map((issue) => capitalizeSentenceStart(issue, text)),
      text,
      activeSpellingRanker.hasPrefixCompletion,
      activeSpellingRanker.wordPairs,
    ).filter((issue) => isWantedRule(issue, choices));
    const superseding = supplemented.filter((issue) => SUPERSEDING_RULES.has(issue.ruleId));
    const longSentences = choices?.extraChecks.longSentences === true ? findLongSentences(text) : [];
    return resolveOverlappingIssues(
      excludeIssuesOverlappingSpelling([
        ...supplemented.filter((issue) => issue.source !== 'core' || !superseding.some((rule) => (
          issue.range.start < rule.range.end && rule.range.start < issue.range.end
        ))),
        ...longSentences,
      ]).filter((issue) => isWantedKind(issue, choices)),
    );
  }

  async function dispose(): Promise<void> {
    forgetFindings();
    // The core's memory never shrinks, but what the checker held is reused by the next one.
    freeChecker();
    spellingRanker = null;
  }

  return Object.freeze({ setup, addWords, lint, dispose });
}
