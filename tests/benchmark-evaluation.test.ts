// Real-world accuracy benchmarks. Datasets live outside the repository; see docs/BENCHMARKS.md.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { binaryInlined } from 'harper.js/binaryInlined';
import { createBinaryModuleFromUrl, Dialect, LocalLinter } from 'harper.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { WritingIssue } from '#/core/types';
import type { CandidateEvidence, SpellingRanker } from '#/engines/spelling-ranker';
import type { WordwardenCore } from '#/engines/wordwarden-core';
import {
  SPLIT_VERSION, comparisonKey, overlapBetweenHalves, splitFor, splitMisspellingLists, type Split, type SplitRow,
} from '../scripts/benchmark-split.mjs';
import { BENCHMARK_FILES, missingFiles, requiredFolder, sha256 } from './helpers/benchmark-datasets';
import { createProductionEngine } from './helpers/production-engine';

const benchmarkDirectory = requiredFolder('WORDWARDEN_BENCHMARK_DIR');
const birkbeckDirectory = resolve(benchmarkDirectory, 'birkbeck');
const jflegDirectory = resolve(benchmarkDirectory, 'jfleg');
const lexnormDirectory = resolve(benchmarkDirectory, 'lexnorm');
const aaltoSample = resolve(benchmarkDirectory, 'aalto', 'sample.tsv');
const FAILURE_EXAMPLES = 20;
// WORDWARDEN_BENCHMARK_COMPARE=0 skips plain Harper and LanguageTool, for quicker runs while tuning.
const runComparisons = process.env.WORDWARDEN_BENCHMARK_COMPARE !== '0';
// WORDWARDEN_BENCHMARK_PARTIAL=1 runs with whatever datasets there are and marks the report as partial. Without it a
// missing dataset stops the run: a report with holes looks like a full one to the scripts that read it.
const allowPartial = process.env.WORDWARDEN_BENCHMARK_PARTIAL === '1';
// LanguageTool, for comparison: the folder holding languagetool-server.jar (or a LanguageTool-x.y folder with it).
const languageToolDirectory = process.env.WORDWARDEN_LANGUAGETOOL_DIR ?? resolve(benchmarkDirectory, 'languagetool');
const LANGUAGETOOL_PORT = 8081;
// Harper, for comparison: the unpacked harper-chrome-plugin.zip of its newest GitHub release, whose engine file
// harper.js runs. Harper's npm package can lag its releases, and an engine does not load with a much older harper.js
// (3.3.0's fails with 2.10.0, works with 3.2.0); without the folder, the engine bundled with harper.js is used.
const harperDirectory = process.env.WORDWARDEN_HARPER_DIR ?? resolve(benchmarkDirectory, 'harper');
const harperEngineFile = resolve(harperDirectory, 'wasm', 'harper_wasm_bg.wasm');
const harperRelease = existsSync(resolve(harperDirectory, 'manifest.json')) && existsSync(harperEngineFile);
const harperBinary = harperRelease
  ? createBinaryModuleFromUrl(`data:application/wasm;base64,${(await readFile(harperEngineFile)).toString('base64')}`, 'full')
  : binaryInlined;
const harperVersion = (JSON.parse(await readFile(
  harperRelease ? resolve(harperDirectory, 'manifest.json') : new URL('../node_modules/harper.js/package.json', import.meta.url),
  'utf8',
)) as { version: string }).version;

type Counts = { total: number; detected: number; topOne: number; topThree: number };
type Report = Record<string, unknown>;
type Checker = Readonly<{ lint(text: string): Promise<readonly WritingIssue[]> }>;
/** One rule's JFLEG tally: flags on learner text, how many of those fixes helped, flags on clean text. */
type RuleCounts = {
  kind: string; flags: number; helpful: number; cleanFlags: number;
  unhelpfulExamples: string[]; cleanExamples: string[];
};
const RULE_EXAMPLES = 5;
/**
 * One checker under test. Wordwarden's results go at the top of the report; LanguageTool's go under
 * `languagetool` and plain Harper's under `harper`, both using only the holdout halves, to keep their runs short.
 */
type Suite = Readonly<{ out: Report; american: Checker; british: Checker; holdoutOnly: boolean; pools?: CandidatePools }>;

/**
 * Every candidate Wordwarden's ranker chose its three suggestions from, by misspelling (lower-cased), so a miss can be
 * told apart: the right word was never a candidate, or it was one but ranked too low. Off while timing.
 */
type CandidatePools = { recording: boolean; byToken: Map<string, readonly CandidateEvidence[]> };
// WORDWARDEN_BENCHMARK_RANK_CASES names a file to write, one line per tune-half misspelling, with every candidate and
// what it was ranked by: the data the ranker's weights are fitted on. The holdout halves are never written.
const rankCasesPath = process.env.WORDWARDEN_BENCHMARK_RANK_CASES;
type RankCase = Readonly<{ set: string; misspelling: string; targets: readonly string[]; candidates: readonly CandidateEvidence[] }>;
const rankCases: RankCase[] = [];
// Every misspelling and right word scored in a holdout half, of any set, or in Holbrook, which is scored whole. A tune
// case that shares one is not written:
// the same word in a tweet's tune half and in a word list's holdout half would let the fit see a holdout word.
const holdoutWords = new Set<string>();

/** The tune cases that share no word with any holdout half, one JSON line each. */
function rankCaseLines(): string {
  const clean = rankCases.filter((item) => ![item.misspelling, ...item.targets].some((word) => holdoutWords.has(comparisonKey(word))));
  return `${clean.map((item) => JSON.stringify(item)).join('\n')}\n`;
}

function recordingRanker(pools: CandidatePools) {
  return (ranker: SpellingRanker): SpellingRanker => Object.freeze({
    ...ranker,
    rank(token: string, coreCandidates: readonly string[], context?: Parameters<SpellingRanker['rank']>[2]) {
      if (pools.recording) {
        pools.byToken.set(token.toLocaleLowerCase('en'), ranker.candidateEvidence(token, coreCandidates, context));
      }
      return ranker.rank(token, coreCandidates, context);
    },
  });
}

/** Where misses come from: by how far the misspelling is from the right word, and where that word was among the candidates. */
type Diagnosis = {
  byDistance: Record<string, Counts & { inPool: number }>;
  targetRank: Record<string, number>;
};

const DISTANCE_BUCKETS = Object.freeze(['1', '2', '3', '4+']);
const RANK_BUCKETS = Object.freeze(['1', '2', '3', '4-10', '11-32', '33+', 'not a candidate', 'other rule', 'not flagged']);

function emptyDiagnosis(): Diagnosis {
  return {
    byDistance: Object.fromEntries(DISTANCE_BUCKETS.map((bucket) => [bucket, { ...emptyCounts(), inPool: 0 }])),
    targetRank: Object.fromEntries(RANK_BUCKETS.map((bucket) => [bucket, 0])),
  };
}

function rankBucket(rank: number): string {
  if (rank <= 3) return String(rank);
  if (rank <= 10) return '4-10';
  return rank <= 32 ? '11-32' : '33+';
}

/** Scores one marked misspelling into `bucket`, and files it in `diagnosis` by distance and by the right word's rank. */
function scoreMistake(
  bucket: Counts, diagnosis: Diagnosis, pools: CandidatePools | undefined,
  misspelling: string, targets: readonly string[], issue: WritingIssue | undefined, caseOf?: string,
): boolean {
  const wanted = targets.map((target) => target.toLocaleLowerCase('en'));
  const suggestions = (issue?.replacements ?? []).map((value) => value.toLocaleLowerCase('en'));
  const topOne = suggestions[0] !== undefined && wanted.includes(suggestions[0]);
  const topThree = suggestions.slice(0, 3).some((suggestion) => wanted.includes(suggestion));
  const typed = misspelling.toLocaleLowerCase('en');
  const distance = Math.min(...wanted.map((target) => letterDistance(typed, target)));
  const byDistance = diagnosis.byDistance[distance >= 4 ? '4+' : String(distance)];
  const evidence = issue?.ruleId === 'SpellCheck' ? pools?.byToken.get(issue.originalText.toLocaleLowerCase('en')) : undefined;
  const pool = evidence?.map((candidate) => candidate.word.toLocaleLowerCase('en'));
  if (caseOf === undefined) for (const word of [misspelling, ...wanted]) holdoutWords.add(comparisonKey(word));
  if (rankCasesPath !== undefined && caseOf !== undefined && evidence !== undefined) {
    rankCases.push({ set: caseOf, misspelling, targets: wanted, candidates: evidence });
  }
  const rank = pool === undefined ? -1 : pool.findIndex((word) => wanted.includes(word)) + 1;
  for (const counts of [bucket, byDistance]) {
    if (counts === undefined) continue;
    counts.total += 1;
    if (issue !== undefined) counts.detected += 1;
    if (topOne) counts.topOne += 1;
    if (topThree) counts.topThree += 1;
  }
  if (byDistance !== undefined && (rank > 0 || topThree)) byDistance.inPool += 1;
  let rankKey = 'not flagged';
  if (issue !== undefined) rankKey = pool === undefined ? 'other rule' : rank > 0 ? rankBucket(rank) : 'not a candidate';
  diagnosis.targetRank[rankKey] = (diagnosis.targetRank[rankKey] ?? 0) + 1;
  return topThree;
}

function diagnosisReport(diagnosis: Diagnosis): Report {
  return {
    byDistance: Object.fromEntries(Object.entries(diagnosis.byDistance).map(([distance, counts]) => [distance, {
      ...rates(counts), inPool: counts.inPool, inPoolPct: percent(counts.inPool, counts.total),
    }])),
    targetRank: diagnosis.targetRank,
  };
}

/** A fixed pseudo-random sample, so the examples cover all kinds of misses rather than the first ones in the file. */
function sampleOf(items: readonly string[], size: number): readonly string[] {
  const hashOf = (item: string): number => {
    let hash = 2166136261;
    for (const character of item) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
    return hash >>> 0;
  };
  return [...items].sort((left, right) => hashOf(left) - hashOf(right)).slice(0, size);
}

const report: Report = {};
let american: WordwardenCore;
let british: WordwardenCore;
let languageTool: ChildProcess | null = null;

function emptyCounts(): Counts {
  return { total: 0, detected: 0, topOne: 0, topThree: 0 };
}

function percent(part: number, whole: number): number {
  return whole === 0 ? 0 : Math.round((part / whole) * 1000) / 10;
}

function rates(counts: Counts): Report {
  return {
    ...counts,
    detectedPct: percent(counts.detected, counts.total),
    topOnePct: percent(counts.topOne, counts.total),
    topThreePct: percent(counts.topThree, counts.total),
  };
}

function issueSummary(issue: WritingIssue): string {
  return `${issue.originalText}→${issue.replacements[0] ?? '∅'} (${issue.ruleId})`;
}

function ruleCounts(byRule: Map<string, RuleCounts>, issue: WritingIssue): RuleCounts {
  const counts = byRule.get(issue.ruleId) ?? {
    kind: issue.category, flags: 0, helpful: 0, cleanFlags: 0, unhelpfulExamples: [], cleanExamples: [],
  };
  byRule.set(issue.ruleId, counts);
  return counts;
}

/** Per-rule table, worst fix precision first, so the rules doing the damage are easy to spot. */
function ruleTable(label: string, byRule: Map<string, RuleCounts>): string {
  const rows = [...byRule]
    .sort((a, b) => percent(a[1].helpful, a[1].flags) - percent(b[1].helpful, b[1].flags) || b[1].flags - a[1].flags)
    .map(([rule, counts]) => [
      rule.padEnd(34), counts.kind.padEnd(14), String(counts.flags).padStart(6), String(counts.helpful).padStart(8),
      `${percent(counts.helpful, counts.flags)}%`.padStart(9), String(counts.cleanFlags).padStart(6),
    ].join(' '));
  const header = `${'rule'.padEnd(34)} ${'kind'.padEnd(14)}  flags  helpful  fixPrec%  clean`;
  return [`JFLEG ${label} by rule`, header, ...rows].join('\n');
}

type SpellingPair = SplitRow & Readonly<{ split: Split }>;

function isScored(row: SplitRow): row is SpellingPair {
  return row.split === 'tune' || row.split === 'holdout';
}

const WORD_LIST_FILES = Object.freeze({ birkbeck: 'missp.dat', wikipedia: 'wikipedia.dat' });
type WordListName = keyof typeof WORD_LIST_FILES;

/** The misspelling lists there are, split together so no word is in one half of one list and the other of another. */
async function loadWordLists(): Promise<Readonly<Record<string, readonly SplitRow[]>>> {
  const present = Object.entries(WORD_LIST_FILES).filter(([, file]) => existsSync(resolve(birkbeckDirectory, file)));
  return splitMisspellingLists(Object.fromEntries(await Promise.all(present.map(async ([name, file]) => (
    [name, await readFile(resolve(birkbeckDirectory, file), 'utf8')] as const
  )))));
}

/** What the scores depend on besides the engine's answers, so two reports can be told to be comparable. */
async function scoringReport(lists: Readonly<Record<string, readonly SplitRow[]>>, missing: readonly string[]): Promise<Report> {
  const present = BENCHMARK_FILES.filter((file) => !missing.includes(file));
  const countOf = (rows: readonly SplitRow[], split: SplitRow['split']): number => rows.filter((row) => row.split === split).length;
  return {
    splitVersion: SPLIT_VERSION,
    ...(missing.length === 0 ? {} : { partial: true, missing }),
    node: process.version,
    engineSha256: await sha256(coreFile),
    datasetSha256: Object.fromEntries(await Promise.all(present.map(async (file) => (
      [file, await sha256(resolve(benchmarkDirectory, file))] as const
    )))),
    wordLists: Object.fromEntries(Object.entries(lists).map(([name, rows]) => [name, {
      total: rows.length, tune: countOf(rows, 'tune'), holdout: countOf(rows, 'holdout'),
      mixedTargets: countOf(rows, 'mixed-targets'), conflictingInput: countOf(rows, 'conflicting-input'),
    }])),
  };
}

async function evaluateWordList(suite: Suite, name: WordListName, rows: readonly SplitRow[] | undefined, engine: Checker): Promise<void> {
  if (rows === undefined) {
    suite.out[name] = { skipped: `missing ${WORD_LIST_FILES[name]}` };
    return;
  }
  const pairs = rows.filter(isScored).filter((pair) => !suite.holdoutOnly || pair.split === 'holdout');
  const counts: Record<Split, Counts> = { tune: emptyCounts(), holdout: emptyCounts() };
  const diagnoses: Record<Split, Diagnosis> = { tune: emptyDiagnosis(), holdout: emptyDiagnosis() };
  const misses: string[] = [];
  for (const pair of pairs) {
    const issues = await engine.lint(pair.misspelling);
    const issue = issues.find((candidate) => candidate.range.start === 0);
    const found = scoreMistake(
      counts[pair.split], diagnoses[pair.split], suite.pools, pair.misspelling, pair.targets, issue,
      pair.split === 'tune' ? name : undefined,
    );
    if (!found && issue !== undefined && pair.split === 'holdout') {
      misses.push(`${pair.misspelling} → want ${pair.targets.join('/')}; got ${issue.replacements.slice(0, 3).join(', ') || '∅'}`);
    }
  }
  suite.out[name] = {
    tune: rates(counts.tune), holdout: rates(counts.holdout),
    diagnosis: { tune: diagnosisReport(diagnoses.tune), holdout: diagnosisReport(diagnoses.holdout) },
    holdoutMisses: sampleOf(misses, FAILURE_EXAMPLES),
  };
}

/** JFLEG text is tokenized ("siences ."); rejoin it the way people type. */
export function detokenize(line: string): string {
  return ` ${line.trim()} `
    .replace(/``\s*/gu, '"')
    .replace(/\s*''/gu, '"')
    .replace(/ ([.,!?;:%)\]}])/gu, '$1')
    .replace(/([([{$]) /gu, '$1')
    .replace(/ (n't|'s|'re|'ve|'ll|'d|'m)(?=[\s.,!?;:])/giu, '$1')
    .replace(/\s+/gu, ' ')
    .trim();
}

function words(text: string): readonly string[] {
  return text.match(/[\p{L}\p{N}]+(?:['’][\p{L}]+)*|[^\s\p{L}\p{N}]/gu) ?? [];
}

function tokenDistance(left: readonly string[], right: readonly string[]): number {
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let row = 1; row <= left.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= right.length; column += 1) {
      current[column] = Math.min(
        (current[column - 1] ?? 0) + 1,
        (previous[column] ?? 0) + 1,
        (previous[column - 1] ?? 0) + (left[row - 1] === right[column - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[right.length] ?? right.length;
}

async function readLines(path: string): Promise<readonly string[]> {
  return (await readFile(path, 'utf8')).split(/\r?\n/u).filter((line) => line.trim().length > 0);
}

async function evaluateJfleg(suite: Suite, split: 'dev' | 'test', label: Split): Promise<void> {
  if (suite.holdoutOnly && label === 'tune') return;
  const sourcePath = resolve(jflegDirectory, `${split}.src`);
  if (!existsSync(sourcePath)) {
    suite.out[`jfleg-${label}`] = { skipped: `missing ${sourcePath}` };
    return;
  }
  const sources = (await readLines(sourcePath)).map(detokenize);
  const references = await Promise.all([0, 1, 2, 3].map(async (index) => (
    (await readLines(resolve(jflegDirectory, `${split}.ref${index}`))).map(detokenize)
  )));

  // Clean text: human-corrected sentences should get (almost) no underlines.
  let cleanSentences = 0;
  let flaggedCleanSentences = 0;
  let cleanFlags = 0;
  const cleanByRule = new Map<string, number>();
  const byRule = new Map<string, RuleCounts>();
  const falseAlarms: string[] = [];
  for (const reference of references) {
    for (const sentence of reference) {
      cleanSentences += 1;
      const issues = await suite.american.lint(sentence);
      if (issues.length === 0) continue;
      flaggedCleanSentences += 1;
      cleanFlags += issues.length;
      for (const issue of issues) {
        cleanByRule.set(issue.ruleId, (cleanByRule.get(issue.ruleId) ?? 0) + 1);
        const counts = ruleCounts(byRule, issue);
        counts.cleanFlags += 1;
        if (counts.cleanExamples.length < RULE_EXAMPLES) counts.cleanExamples.push(`${sentence} [${issueSummary(issue)}]`);
      }
      if (falseAlarms.length < FAILURE_EXAMPLES) falseAlarms.push(`${sentence} [${issues.map(issueSummary).join(', ')}]`);
    }
  }

  // Learner text: a flag is useful when its first fix moves the sentence closer to a human correction.
  let flags = 0;
  let helpfulFixes = 0;
  let sentencesNeedingEdits = 0;
  let sentencesFlagged = 0;
  const unhelpful: string[] = [];
  for (const [index, source] of sources.entries()) {
    const refs = references.map((reference) => reference[index] ?? source);
    const sourceWords = words(source);
    const baseline = Math.min(...refs.map((ref) => tokenDistance(sourceWords, words(ref))));
    const needsEdits = refs.every((ref) => ref !== source);
    if (needsEdits) sentencesNeedingEdits += 1;
    const issues = await suite.american.lint(source);
    if (needsEdits && issues.length > 0) sentencesFlagged += 1;
    for (const issue of issues) {
      const fix = issue.replacements[0];
      if (fix === undefined) continue;
      flags += 1;
      const counts = ruleCounts(byRule, issue);
      counts.flags += 1;
      const edited = `${source.slice(0, issue.range.start)}${fix}${source.slice(issue.range.end)}`;
      const after = Math.min(...refs.map((ref) => tokenDistance(words(edited), words(ref))));
      if (after < baseline) {
        helpfulFixes += 1;
        counts.helpful += 1;
      } else {
        if (unhelpful.length < FAILURE_EXAMPLES) unhelpful.push(`${source} [${issueSummary(issue)}]`);
        if (counts.unhelpfulExamples.length < RULE_EXAMPLES) counts.unhelpfulExamples.push(`${source} [${issueSummary(issue)}]`);
      }
    }
  }

  console.log(ruleTable(label, byRule));
  suite.out[`jfleg-${label}`] = {
    rules: Object.fromEntries([...byRule].map(([rule, counts]) => [rule, { ...counts, fixPrecisionPct: percent(counts.helpful, counts.flags) }])),
    cleanText: {
      sentences: cleanSentences,
      flaggedSentences: flaggedCleanSentences,
      flaggedSentencesPct: percent(flaggedCleanSentences, cleanSentences),
      flagsPer100Sentences: Math.round((cleanFlags / cleanSentences) * 1000) / 10,
      topRules: Object.fromEntries([...cleanByRule].sort((a, b) => b[1] - a[1]).slice(0, 10)),
      examples: falseAlarms,
    },
    learnerText: {
      sentences: sources.length,
      sentencesNeedingEdits,
      sentencesFlagged,
      sentenceRecallPct: percent(sentencesFlagged, sentencesNeedingEdits),
      fixesSuggested: flags,
      helpfulFixes,
      fixPrecisionPct: percent(helpfulFixes, flags),
      unhelpfulExamples: unhelpful,
    },
  };
}

type TaggedLine = Readonly<{ text: string; errors: readonly Readonly<{ start: number; end: number; target: string }>[] }>;

/** Holbrook passages: `<ERR targ=sister> siter </ERR>` marks a misspelling in running text. */
function parseHolbrook(source: string): readonly TaggedLine[] {
  const lines: TaggedLine[] = [];
  for (const rawLine of source.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (line.length === 0 || /^\d+\.$/u.test(line) || /\bpage \d+\s*$/iu.test(line)) continue;
    let text = '';
    const errors: { start: number; end: number; target: string }[] = [];
    for (const match of line.matchAll(/<ERR targ=([^>]*)>\s*(.*?)\s*<\/ERR>|(\S+)/gu)) {
      const piece = match[3] ?? match[2] ?? '';
      if (piece.length === 0) continue;
      const attaches = /^(?:[.,!?;:)%]|n't|'s|'re|'ve|'ll|'d|'m)$/iu.test(piece);
      if (text.length > 0 && !attaches) text += ' ';
      const start = text.length;
      text += piece;
      if (match[1] !== undefined) errors.push({ start, end: text.length, target: match[1].trim() });
    }
    if (text.length > 0) lines.push(Object.freeze({ text, errors: Object.freeze(errors) }));
  }
  return Object.freeze(lines);
}

async function evaluateHolbrook(suite: Suite): Promise<void> {
  const path = resolve(birkbeckDirectory, 'holbrook-tagged.dat');
  if (!existsSync(path)) {
    suite.out.holbrook = { skipped: `missing ${path}` };
    return;
  }
  const counts = emptyCounts();
  let spellingFlags = 0;
  let spellingFlagsOnTaggedErrors = 0;
  const falseAlarms: string[] = [];
  for (const line of parseHolbrook(await readFile(path, 'utf8'))) {
    const issues = await suite.british.lint(line.text);
    for (const error of line.errors) {
      counts.total += 1;
      for (const word of [line.text.slice(error.start, error.end), error.target]) holdoutWords.add(comparisonKey(word));
      const issue = issues.find((candidate) => candidate.range.start < error.end && error.start < candidate.range.end);
      if (issue === undefined) continue;
      counts.detected += 1;
      const target = error.target.toLocaleLowerCase('en');
      const suggestions = issue.replacements.map((value) => value.toLocaleLowerCase('en'));
      if (suggestions[0] === target) counts.topOne += 1;
      if (suggestions.slice(0, 3).includes(target)) counts.topThree += 1;
    }
    for (const issue of issues.filter((candidate) => candidate.category === 'spelling')) {
      spellingFlags += 1;
      const onError = line.errors.some((error) => issue.range.start < error.end && error.start < issue.range.end);
      if (onError) spellingFlagsOnTaggedErrors += 1;
      else if (falseAlarms.length < FAILURE_EXAMPLES) falseAlarms.push(`${line.text} [${issueSummary(issue)}]`);
    }
  }
  suite.out.holbrook = {
    taggedErrors: rates(counts),
    spellingFlags,
    spellingPrecisionPct: percent(spellingFlagsOnTaggedErrors, spellingFlags),
    spellingFalseAlarmExamples: falseAlarms,
  };
}

type ContextItem = Readonly<{ text: string; errors: readonly Readonly<{ start: number; end: number; target: string }>[]; split: Split }>;

function letterDistance(left: string, right: string): number {
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let row = 1; row <= left.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= right.length; column += 1) {
      current[column] = Math.min(
        (current[column - 1] ?? 0) + 1,
        (previous[column] ?? 0) + 1,
        (previous[column - 1] ?? 0) + (left[row - 1] === right[column - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[right.length] ?? right.length;
}

/** Misspellings marked inside whole sentences: caught, and the right word first or in the top three. */
async function evaluateInContext(suite: Suite, name: string, items: readonly ContextItem[]): Promise<void> {
  const counts: Record<Split, Counts> = { tune: emptyCounts(), holdout: emptyCounts() };
  const diagnoses: Record<Split, Diagnosis> = { tune: emptyDiagnosis(), holdout: emptyDiagnosis() };
  const misses: string[] = [];
  for (const item of items) {
    if (suite.holdoutOnly && item.split === 'tune') continue;
    const issues = await suite.american.lint(item.text);
    for (const error of item.errors) {
      const issue = issues.find((candidate) => candidate.range.start < error.end && error.start < candidate.range.end);
      const typed = item.text.slice(error.start, error.end);
      const found = scoreMistake(
        counts[item.split], diagnoses[item.split], suite.pools, typed, [error.target], issue,
        item.split === 'tune' ? name : undefined,
      );
      if (!found && item.split === 'holdout') {
        const got = (issue?.replacements ?? []).slice(0, 3).join(', ') || (issue === undefined ? 'not flagged' : '∅');
        misses.push(`${typed} → want ${error.target}; got ${got} | ${item.text}`);
      }
    }
  }
  suite.out[name] = {
    tune: rates(counts.tune), holdout: rates(counts.holdout),
    diagnosis: { tune: diagnosisReport(diagnoses.tune), holdout: diagnosisReport(diagnoses.holdout) },
    holdoutMisses: sampleOf(misses, FAILURE_EXAMPLES),
  };
}

/**
 * LexNorm2015 tweets (MultiLexNorm copy): one "raw<TAB>normalised" token per line, a blank line between
 * tweets. Only real misspellings are scored: one word for one word, close in spelling. Slang written out
 * in full ("lol" → "laughing out loud") is left out, because Wordwarden should not change it.
 */
async function evaluateLexnorm(suite: Suite): Promise<void> {
  const files = Object.freeze([['train', 'tune'], ['dev', 'tune'], ['test', 'holdout']] as const);
  if (!existsSync(resolve(lexnormDirectory, 'test.norm'))) {
    suite.out.twitter = { skipped: `missing ${lexnormDirectory}` };
    return;
  }
  const items: ContextItem[] = [];
  for (const [file, split] of files) {
    const path = resolve(lexnormDirectory, `${file}.norm`);
    if (!existsSync(path)) continue;
    for (const tweet of (await readFile(path, 'utf8')).split(/\r?\n\s*\r?\n/u)) {
      let text = '';
      const errors: { start: number; end: number; target: string }[] = [];
      for (const line of tweet.split(/\r?\n/u)) {
        const [raw = '', normalised = ''] = line.split('\t');
        if (raw.length === 0) continue;
        if (text.length > 0) text += ' ';
        const start = text.length;
        text += raw;
        const word = /^[a-z']{3,}$/u;
        // The dataset rewrites one slang spelling into a slur; that is never a fix to score.
        const slurRewrite = raw.startsWith('nigg');
        if (raw !== normalised && !slurRewrite && word.test(raw) && word.test(normalised) &&
          letterDistance(raw, normalised) <= 2) {
          errors.push({ start, end: text.length, target: normalised });
        }
      }
      if (errors.length > 0) items.push(Object.freeze({ text, errors: Object.freeze(errors), split }));
    }
  }
  await evaluateInContext(suite, 'twitter', items);
}

/**
 * Aalto 136M Keystrokes: a fixed sample of typed sentences ("target<TAB>typed" per line), made by
 * scripts/aalto-sample.mjs. A word is a typing mistake when the typed word differs from the target word
 * at the same position. Sentences where words were run together or split are left out.
 */
async function evaluateAalto(suite: Suite): Promise<void> {
  if (!existsSync(aaltoSample)) {
    suite.out.aalto = { skipped: `missing ${aaltoSample}` };
    return;
  }
  const bare = (word: string): string => word.replace(/^[^\p{L}\p{N}']+|[^\p{L}\p{N}']+$/gu, '').toLocaleLowerCase('en');
  const items: ContextItem[] = [];
  for (const line of await readLines(aaltoSample)) {
    const [target = '', typed = ''] = line.split('\t');
    const targetWords = target.trim().split(/\s+/u);
    const typedWords = typed.trim().split(/\s+/u);
    if (targetWords.length !== typedWords.length) continue;
    let text = '';
    const errors: { start: number; end: number; target: string }[] = [];
    typedWords.forEach((word, index) => {
      if (text.length > 0) text += ' ';
      const start = text.length;
      text += word;
      const wanted = bare(targetWords[index] ?? '');
      const got = bare(word);
      if (wanted.length > 0 && got.length > 0 && wanted !== got && /^[\p{L}']+$/u.test(wanted)) {
        const offset = word.toLocaleLowerCase('en').indexOf(got);
        errors.push({ start: start + Math.max(0, offset), end: start + Math.max(0, offset) + got.length, target: wanted });
      }
    });
    // Split by the sentence people were asked to type: many typed the same one, and it must not be in both halves.
    if (errors.length > 0) items.push(Object.freeze({ text, errors: Object.freeze(errors), split: splitFor(target) }));
  }
  await evaluateInContext(suite, 'aalto', items);
}

// Each timed check is of text the checker has not seen: it keeps the findings of text that did not change.
async function evaluateSpeed(suite: Suite): Promise<void> {
  const path = resolve(jflegDirectory, 'dev.ref0');
  if (!existsSync(path)) return;
  const sentences = (await readLines(path)).map(detokenize);
  const texts: string[] = [];
  let text = '';
  for (const sentence of sentences) {
    text += `${sentence} `;
    if (text.split(/\s+/u).length < 500) continue;
    texts.push(text);
    text = '';
    if (texts.length === 8) break;
  }
  const [warmUp, ...timed] = texts;
  if (warmUp === undefined) return;
  if (suite.pools !== undefined) suite.pools.recording = false;
  await suite.american.lint(warmUp);
  const timings: number[] = [];
  for (const sample of timed) {
    const started = performance.now();
    await suite.american.lint(sample);
    timings.push(performance.now() - started);
  }
  timings.sort((a, b) => a - b);
  const words = Math.round(timed.reduce((sum, sample) => sum + sample.split(/\s+/u).length - 1, 0) / timed.length);
  suite.out.speed = { words, medianMs: Math.round(timings[Math.floor(timings.length / 2)] ?? 0) };
}

function findLanguageToolJar(): string | null {
  if (!existsSync(languageToolDirectory)) return null;
  const folders = [languageToolDirectory, ...readdirSync(languageToolDirectory)
    .filter((name) => name.startsWith('LanguageTool-'))
    .map((name) => resolve(languageToolDirectory, name))];
  return folders.map((folder) => resolve(folder, 'languagetool-server.jar')).find((jar) => existsSync(jar)) ?? null;
}

// On Windows, `java` on the PATH is often a launcher that starts the real java.exe as a separate process, so
// the server is started with the real one, and stopping it also ends anything it started.
function javaExecutable(): string {
  const settings = spawnSync('java', ['-XshowSettings:properties', '-version'], { encoding: 'utf8' });
  const home = /java\.home = (.+)/u.exec(`${settings.stderr}${settings.stdout}`)?.[1]?.trim();
  const java = home === undefined ? null : resolve(home, 'bin', process.platform === 'win32' ? 'java.exe' : 'java');
  return java !== null && existsSync(java) ? java : 'java';
}

function stopLanguageTool(): void {
  const server = languageTool;
  languageTool = null;
  if (server?.pid === undefined || server.exitCode !== null) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(server.pid), '/T', '/F'], { stdio: 'ignore' });
  else server.kill();
}

/**
 * Starts a LanguageTool server on this computer only (it does not accept outside connections) for the
 * length of the run. It is stopped when the run ends, fails or is interrupted.
 */
async function startLanguageTool(jar: string): Promise<void> {
  languageTool = spawn(javaExecutable(), ['-Xmx1g', '-cp', jar, 'org.languagetool.server.HTTPServer', '--port', String(LANGUAGETOOL_PORT)], {
    stdio: 'ignore',
  });
  process.once('exit', stopLanguageTool);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      stopLanguageTool();
      process.exit(1);
    });
  }
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${LANGUAGETOOL_PORT}/v2/languages`);
      if (response.ok) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((done) => setTimeout(done, 500));
  }
  stopLanguageTool();
  throw new Error('LanguageTool did not start within two minutes.');
}

type LanguageToolMatch = Readonly<{
  offset: number;
  length: number;
  replacements: readonly Readonly<{ value: string }>[];
  rule: Readonly<{ id: string; issueType?: string }>;
}>;

function languageToolChecker(language: 'en-US' | 'en-GB'): Checker {
  return Object.freeze({
    async lint(text: string): Promise<readonly WritingIssue[]> {
      const response = await fetch(`http://127.0.0.1:${LANGUAGETOOL_PORT}/v2/check`, {
        method: 'POST',
        body: new URLSearchParams({ text, language }),
      });
      if (!response.ok) throw new Error(`LanguageTool returned ${response.status}.`);
      const { matches } = await response.json() as { matches: readonly LanguageToolMatch[] };
      // Only the fields the benchmarks read are filled in.
      return matches.map((match) => ({
        id: `${match.rule.id}:${match.offset}`,
        ruleId: match.rule.id,
        category: match.rule.issueType === 'misspelling' ? 'spelling' : 'grammar',
        range: { start: match.offset, end: match.offset + match.length },
        originalText: text.slice(match.offset, match.offset + match.length),
        replacements: match.replacements.map((replacement) => replacement.value),
      }) as unknown as WritingIssue);
    },
  });
}

/**
 * Harper on its own, as it ships: its own engine file, dictionary and default rules,
 * without Wordwarden's spelling ranker, word lists and extra rules. Shows what Wordwarden adds on top.
 */
function plainHarperChecker(dialect: Dialect): Checker & Readonly<{ dispose(): Promise<void> }> {
  const linter = new LocalLinter({ binary: harperBinary, dialect });
  return Object.freeze({
    async lint(text: string): Promise<readonly WritingIssue[]> {
      const groups = await linter.organizedLints(text, { language: 'plaintext' });
      // Only the fields the benchmarks read are filled in.
      return Object.entries(groups).flatMap(([ruleId, lints]) => lints.map((lint) => {
        const span = lint.span();
        const kind = lint.lint_kind().toLowerCase();
        return {
          id: `${ruleId}:${span.start}`,
          ruleId,
          category: kind === 'spelling' || kind === 'typo' ? 'spelling' : 'grammar',
          range: { start: span.start, end: span.end },
          originalText: text.slice(span.start, span.end),
          replacements: lint.suggestions().map((suggestion) => suggestion.get_replacement_text()),
        } as unknown as WritingIssue;
      }));
    },
    dispose: () => linter.dispose(),
  });
}

async function evaluateAll(suite: Suite): Promise<void> {
  await evaluateWordList(suite, 'birkbeck', wordLists.birkbeck, suite.british);
  await evaluateWordList(suite, 'wikipedia', wordLists.wikipedia, suite.american);
  await evaluateAalto(suite);
  await evaluateLexnorm(suite);
  await evaluateHolbrook(suite);
  await evaluateJfleg(suite, 'dev', 'tune');
  await evaluateJfleg(suite, 'test', 'holdout');
  await evaluateSpeed(suite);
}

const coreFile = new URL('../core/dist/wordwarden_core_bg.wasm', import.meta.url);
const missing = await missingFiles(benchmarkDirectory, BENCHMARK_FILES);
const missingComparison = runComparisons && findLanguageToolJar() === null
  ? [`languagetool-server.jar in ${languageToolDirectory} (or set WORDWARDEN_BENCHMARK_COMPARE=0)`] : [];
const wordLists = await loadWordLists();

const pools: CandidatePools = { recording: true, byToken: new Map() };

beforeAll(async () => {
  [american, british] = await Promise.all([
    createProductionEngine('american', recordingRanker(pools)),
    createProductionEngine('british', recordingRanker(pools)),
  ]);
}, 120_000);

afterAll(async () => {
  stopLanguageTool();
  await Promise.all([american?.dispose(), british?.dispose()]);
});

describe('real-world benchmarks', () => {
  it('has every dataset', () => {
    if (!allowPartial) expect([...missing, ...missingComparison], `Missing from ${benchmarkDirectory}`).toEqual([]);
  });

  it('shares no word between the half used for tuning and the half that is reported', () => {
    expect(overlapBetweenHalves(Object.values(wordLists).flat())).toEqual({ targets: [], misspellings: [] });
  });

  it('reports spelling, grammar, false-alarm, and speed results', async ({ skip }) => {
    if (!allowPartial && missing.length + missingComparison.length > 0) skip('datasets are missing');
    report.scoring = await scoringReport(wordLists, missing);
    await evaluateAll(Object.freeze({ out: report, american, british, holdoutOnly: false, pools }));
    if (rankCasesPath !== undefined) await writeFile(rankCasesPath, rankCaseLines());
    if (runComparisons) await evaluateComparisons();
    console.log(`WORDWARDEN_BENCHMARK_REPORT=${JSON.stringify(report, null, 2)}`);
    // The accuracy chart is drawn from this file (scripts/accuracy-chart.mjs).
    const reportPath = process.env.WORDWARDEN_BENCHMARK_REPORT;
    if (reportPath !== undefined) await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
    if (!allowPartial) expect(setsWithNothingScored()).toEqual([]);
  });
});

/** The sets in the report that scored nothing: a file that is there but could not be read as its format. */
function setsWithNothingScored(): readonly string[] {
  const scored = (value: unknown): boolean => {
    const set = value as { holdout?: Counts; taggedErrors?: Counts; learnerText?: { sentences: number }; medianMs?: number } | undefined;
    return (set?.holdout?.total ?? set?.taggedErrors?.total ?? set?.learnerText?.sentences ?? set?.medianMs ?? 0) > 0;
  };
  return ['birkbeck', 'wikipedia', 'aalto', 'twitter', 'holbrook', 'jfleg-tune', 'jfleg-holdout', 'speed']
    .filter((name) => !scored(report[name]));
}

/** Plain Harper and LanguageTool on the holdout halves, for comparison. */
async function evaluateComparisons(): Promise<void> {
  const harper = { american: plainHarperChecker(Dialect.American), british: plainHarperChecker(Dialect.British) };
  const harperOut: Report = { version: harperVersion };
  report.harper = harperOut;
  try {
    await evaluateAll(Object.freeze({ out: harperOut, ...harper, holdoutOnly: true }));
  } finally {
    await Promise.all([harper.american.dispose(), harper.british.dispose()]);
  }
  const jar = findLanguageToolJar();
  if (jar === null) {
    report.languagetool = { skipped: `missing languagetool-server.jar in ${languageToolDirectory}` };
  } else {
    await startLanguageTool(jar);
    const out: Report = { version: /LanguageTool-([\d.]+)/u.exec(jar)?.[1] ?? null };
    report.languagetool = out;
    try {
      await evaluateAll(Object.freeze({
        out, american: languageToolChecker('en-US'), british: languageToolChecker('en-GB'), holdoutOnly: true,
      }));
    } finally {
      stopLanguageTool();
    }
  }
}
