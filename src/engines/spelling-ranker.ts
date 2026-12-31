import nspell from 'nspell';
import { browser } from 'wxt/browser';
import type { EnglishDialect, IssueCategory } from '#/core/types';
import { isPopularVocabularyWord } from '#/core/popular-vocabulary';
import { SLIP_TABLE } from '#/engines/chunk-slip-table';
import { createSlipScorer, parseSlipTable } from '#/engines/chunk-slips';
import { DELETION, DOUBLE_DROP, INSERTION, SUBSTITUTION, SWAP } from '#/engines/edit-costs';
import { phoneticKey } from '#/engines/phonetic-key';
import { EMPTY_WORD_PAIRS, parseWordPairs, type WordPairs } from '#/engines/word-pairs';
import { SLURS, SWEARING, VULGAR_WORDS } from '#/engines/offensive-words';

/** The words either side of a misspelling, lower-cased, when only spaces separate them from it. */
export type WordContext = Readonly<{
  previous?: string;
  next?: string;
}>;

export type SpellingRanker = Readonly<{
  rank(token: string, coreCandidates: readonly string[], context?: WordContext): readonly string[];
  /** Every candidate `rank` chose its three from, best first, with what it was ranked by; the benchmarks read it. */
  candidateEvidence(token: string, coreCandidates: readonly string[], context?: WordContext): readonly CandidateEvidence[];
  hasPrefixCompletion(token: string, nounPosition?: boolean): boolean;
  /** Whether the dialect's own dictionary has this word ("dreamed" in British English, "larrikin" in Australian). */
  accepts(word: string): boolean;
  /** Adds personal words, as if they had been given when the ranker was made. */
  addWords(words: readonly string[]): void;
  wordPairs: WordPairs;
}>;

/**
 * `otherDialect`: the core knows the word as another dialect's spelling (`grey` in American English). Its first fix
 * is then this dialect's spelling, which the ranker's typo signals would push down (`grey` → `grew`), so it stays first.
 */
export function rankIssueReplacements(
  category: IssueCategory,
  token: string,
  coreCandidates: readonly string[],
  spellingRanker: SpellingRanker,
  context: WordContext = Object.freeze({}),
  otherDialect = false,
): readonly string[] {
  if (category !== 'spelling') return Object.freeze([...coreCandidates]);
  const ranked = spellingRanker.rank(token, coreCandidates, context);
  const variant = otherDialect ? coreCandidates[0] : undefined;
  if (variant === undefined) return ranked;
  const key = variant.toLocaleLowerCase('en');
  return Object.freeze([variant, ...ranked.filter((word) => word.toLocaleLowerCase('en') !== key)].slice(0, 3));
}

type FrequencyEntry = Readonly<{
  word: string;
  count: number;
}>;

type DictionaryText = Readonly<{
  aff: string;
  dic: string;
}>;

const DICTIONARY_STEMS: Readonly<Record<EnglishDialect, string>> = Object.freeze({
  american: 'en',
  australian: 'en-au',
  canadian: 'en-ca',
  british: 'en-gb',
});

const INFLECTION_ENDINGS = Object.freeze(['ing', 'ed', 'ly', 'es', 's']);

// Regular "-ed" forms of irregular verbs: "buyed" should suggest "bought", not "buoyed".
const IRREGULAR_PAST_TENSES: ReadonlyMap<string, string> = Object.freeze(
  new Map([
    ['blowed', 'blew'], ['breaked', 'broke'], ['bringed', 'brought'], ['builded', 'built'],
    ['buyed', 'bought'], ['catched', 'caught'], ['choosed', 'chose'], ['comed', 'came'],
    ['digged', 'dug'], ['drawed', 'drew'], ['drinked', 'drank'], ['drived', 'drove'],
    ['eated', 'ate'], ['falled', 'fell'], ['feeled', 'felt'], ['fighted', 'fought'],
    ['finded', 'found'], ['flied', 'flew'], ['forgetted', 'forgot'], ['forgived', 'forgave'],
    ['freezed', 'froze'], ['getted', 'got'], ['gived', 'gave'], ['goed', 'went'],
    ['growed', 'grew'], ['hided', 'hid'], ['hitted', 'hit'], ['holded', 'held'],
    ['hurted', 'hurt'], ['keeped', 'kept'], ['knowed', 'knew'], ['leaved', 'left'],
    ['lended', 'lent'], ['losed', 'lost'], ['maked', 'made'], ['meeted', 'met'],
    ['readed', 'read'], ['rided', 'rode'], ['rised', 'rose'], ['runned', 'ran'],
    ['sayed', 'said'], ['seeked', 'sought'], ['sended', 'sent'], ['shaked', 'shook'],
    ['sitted', 'sat'], ['sleeped', 'slept'], ['speaked', 'spoke'], ['spended', 'spent'],
    ['standed', 'stood'], ['stealed', 'stole'], ['sweared', 'swore'], ['swimmed', 'swam'],
    ['taked', 'took'], ['teached', 'taught'], ['telled', 'told'], ['thinked', 'thought'],
    ['throwed', 'threw'], ['understanded', 'understood'], ['weared', 'wore'],
    ['winned', 'won'], ['writed', 'wrote'],
  ]),
);

// Informal spellings in chat and tweets, each seen at least four times in the tune half of the tweet benchmark.
const INFORMAL_SPELLINGS: ReadonlyMap<string, string> = Object.freeze(
  new Map([
    ['abt', 'about'], ['bck', 'back'], ['cus', 'because'], ['cuz', 'because'], ['dat', 'that'], ['dats', "that's"],
    ['dnt', "don't"], ['hve', 'have'], ['jst', 'just'], ['kno', 'know'], ['knw', 'know'], ['pls', 'please'],
    ['plz', 'please'], ['ppl', 'people'], ['tha', 'the'], ['tho', 'though'], ['tht', 'that'], ['thx', 'thanks'],
    ['txt', 'text'], ['urself', 'yourself'], ['wat', 'what'], ['wid', 'with'], ['wut', 'what'],
  ]),
);

function extensionUrl(path: string): string {
  const getUrl = browser.runtime.getURL as (assetPath: string) => string;
  return getUrl(path);
}

function frequencyEntries(value: unknown): readonly FrequencyEntry[] {
  if (!Array.isArray(value)) {
    throw new TypeError('Bundled spelling frequency data must be an array.');
  }
  return Object.freeze(
    value.map((item, index) => {
      if (typeof item !== 'object' || item === null) {
        throw new TypeError(`Spelling frequency entry ${index} must be an object.`);
      }
      const record = item as Record<string, unknown>;
      if (typeof record.word !== 'string' || typeof record.count !== 'number') {
        throw new TypeError(`Spelling frequency entry ${index} is missing word or count.`);
      }
      return Object.freeze({ word: record.word, count: record.count });
    }),
  );
}

function frequencyIndex(entries: readonly FrequencyEntry[]): Readonly<{
  counts: ReadonlyMap<string, number>;
  displayWords: ReadonlyMap<string, string>;
  sortedWords: readonly string[];
  soundGroups: ReadonlyMap<string, readonly string[]>;
}> {
  const counts = new Map<string, number>();
  const displayWords = new Map<string, string>();
  for (const entry of entries) {
    const normalizedWord = entry.word.toLocaleLowerCase('en');
    if (!counts.has(normalizedWord) && entry.word !== normalizedWord) {
      displayWords.set(normalizedWord, entry.word);
    }
    counts.set(normalizedWord, entry.count);
  }
  // Words that sound alike, most common first, so "becos" can find "because" three edits away.
  const soundGroups = new Map<string, string[]>();
  for (const [word] of [...counts].sort((left, right) => right[1] - left[1])) {
    const key = phoneticKey(word);
    if (key.length === 0) continue;
    const group = soundGroups.get(key);
    if (group === undefined) soundGroups.set(key, [word]);
    else group.push(word);
  }
  return Object.freeze({
    counts,
    displayWords,
    sortedWords: Object.freeze([...counts.keys()].sort()),
    soundGroups,
  });
}

const SOUND_CANDIDATE_LIMIT = 20;
const MIN_DISTINCTIVE_SOUND_KEY = 4;

// How far a word that sounds right may be in spelling: "nite" is three edits from "night".
function soundEditLimit(token: string): number {
  return token.length <= 3 ? 1 : 3;
}

function lowerBound(values: readonly string[], target: string): number {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2);
    if ((values[middle] ?? '') < target) low = middle + 1;
    else high = middle;
  }
  return low;
}

// Optimal string alignment distance: a swap of two adjacent letters ("teh") is one typo.
export function editDistance(source: string, target: string): number {
  let beforePrevious = new Array<number>(target.length + 1).fill(0);
  let previous = Array.from({ length: target.length + 1 }, (_, index) => index);
  let current = new Array<number>(target.length + 1);
  for (let sourceIndex = 1; sourceIndex <= source.length; sourceIndex += 1) {
    current[0] = sourceIndex;
    for (let targetIndex = 1; targetIndex <= target.length; targetIndex += 1) {
      const substitutionCost = source[sourceIndex - 1] === target[targetIndex - 1] ? 0 : 1;
      let distance = Math.min(
        (current[targetIndex - 1] ?? 0) + 1,
        (previous[targetIndex] ?? 0) + 1,
        (previous[targetIndex - 1] ?? 0) + substitutionCost,
      );
      if (
        sourceIndex > 1 &&
        targetIndex > 1 &&
        source[sourceIndex - 1] === target[targetIndex - 2] &&
        source[sourceIndex - 2] === target[targetIndex - 1]
      ) {
        distance = Math.min(distance, (beforePrevious[targetIndex - 2] ?? 0) + 1);
      }
      current[targetIndex] = distance;
    }
    const completedRow = beforePrevious;
    beforePrevious = previous;
    previous = current;
    current = completedRow;
  }
  return previous[target.length] ?? target.length;
}

const EDIT_ALPHABET = "abcdefghijklmnopqrstuvwxyz'";
const MAX_EDIT_CANDIDATE_LENGTH = 20;

// Every string one deletion, swap, replacement, or insertion away from the token.
function singleEdits(token: string): readonly string[] {
  if (token.length > MAX_EDIT_CANDIDATE_LENGTH) return Object.freeze([]);
  const edits: string[] = [];
  for (let index = 0; index <= token.length; index += 1) {
    const head = token.slice(0, index);
    const tail = token.slice(index);
    if (tail.length > 0) edits.push(head + tail.slice(1));
    if (tail.length > 1) edits.push(head + tail[1] + tail[0] + tail.slice(2));
    for (const letter of EDIT_ALPHABET) {
      if (tail.length > 0) edits.push(head + letter + tail.slice(1));
      edits.push(head + letter + tail);
    }
  }
  return Object.freeze(edits);
}

// Left-out letters ("workd" for "worked"), swapped letters ("teh") and a doubled letter ("beautifull") are the most
// common typos.
function isCommonTypoOf(token: string, candidate: string): boolean {
  if (candidate.length === token.length + 1) {
    for (let index = 0; index < candidate.length; index += 1) {
      if (candidate.slice(0, index) + candidate.slice(index + 1) === token) return true;
    }
    return false;
  }
  if (token.length === candidate.length + 1) {
    for (let index = 1; index < token.length; index += 1) {
      if (token[index] === token[index - 1] && token.slice(0, index) + token.slice(index + 1) === candidate) return true;
    }
    return false;
  }
  if (candidate.length !== token.length) return false;
  for (let index = 0; index < token.length - 1; index += 1) {
    if (
      token[index] === candidate[index + 1] &&
      token[index + 1] === candidate[index] &&
      token.slice(0, index) === candidate.slice(0, index) &&
      token.slice(index + 2) === candidate.slice(index + 2)
    ) {
      return true;
    }
  }
  return false;
}

// Neighbouring keys on a QWERTY keyboard: "uo" for "up" is one slipped finger.
const KEYBOARD_ROWS = Object.freeze(['qwertyuiop', 'asdfghjkl', 'zxcvbnm']);

// Each row sits about half a key to the right of the one above it.
function keyPosition(letter: string): Readonly<{ row: number; x: number }> | null {
  const row = KEYBOARD_ROWS.findIndex((keys) => keys.includes(letter));
  const column = KEYBOARD_ROWS[row]?.indexOf(letter) ?? -1;
  return row < 0 ? null : Object.freeze({ row, x: column + row * 0.5 });
}

export function areNeighbourKeys(left: string, right: string): boolean {
  const a = keyPosition(left);
  const b = keyPosition(right);
  return a !== null && b !== null && left !== right &&
    Math.abs(a.row - b.row) <= 1 && Math.abs(a.x - b.x) <= 1;
}

function isNeighbourKeySlip(token: string, candidate: string): boolean {
  if (token.length !== candidate.length) return false;
  const differences = [...token].flatMap((letter, index) => (letter === candidate[index] ? [] : [index]));
  const [index] = differences;
  return differences.length === 1 && index !== undefined &&
    areNeighbourKeys(token[index] ?? '', candidate[index] ?? '');
}

function isShortFragment(token: string, candidate: string): boolean {
  return token === token.toLocaleLowerCase('en') &&
    candidate.length <= 2 &&
    candidate !== candidate.toLocaleLowerCase('en');
}

function inflectionEnding(word: string): string | null {
  return (
    INFLECTION_ENDINGS.find(
      (ending) => word.length > ending.length + 1 && word.endsWith(ending),
    ) ?? null
  );
}

function preserveCase(token: string, replacement: string): string {
  if (isPopularVocabularyWord(replacement)) return replacement;
  if (token === token.toLocaleUpperCase('en')) return replacement.toLocaleUpperCase('en');
  const first = token[0];
  if (
    first !== undefined &&
    first === first.toLocaleUpperCase('en') &&
    token.slice(1) === token.slice(1).toLocaleLowerCase('en')
  ) {
    return `${replacement.slice(0, 1).toLocaleUpperCase('en')}${replacement.slice(1)}`;
  }
  return replacement;
}

// Words whose 's is a contraction, not a possessive.
const CONTRACTION_BASES = new Set([
  'everyone', 'everything', 'he', 'here', 'how', 'it', 'let', 'nobody', 'nothing', 'she', 'somebody', 'someone',
  'something', 'that', 'there', 'what', 'when', 'where', 'who', 'why',
]);

// A slur is never offered, and a vulgar word only for a typo of that word (`peniss`), not as a guess further away.
function isOffensiveGuess(normalizedToken: string, candidate: string): boolean {
  return SLURS.has(candidate) || (VULGAR_WORDS.has(candidate) && editDistance(normalizedToken, candidate) > 1);
}

function structuralMatch(token: string, replacement: string): boolean {
  return replacement.replace(/[\s'-]/gu, '') === token.replace(/[\s'-]/gu, '');
}

// "nite" and "night" share a first vowel; "not" does not, so it was not spelt by ear.
function firstVowel(word: string): string {
  return /[aeiouy]/u.exec(word)?.[0] ?? '';
}

// "-ing", "-ed" and "-ly" are heard; a final "s" may just be how "becos" was spelt.
function spokenEnding(word: string): string | null {
  const ending = inflectionEnding(word);
  return ending === 's' || ending === 'es' ? null : ending;
}

// Spelling by ear drops letters ("nite"), so the word meant is rarely shorter than the misspelling,
// and it keeps the grammatical ending: "alcoholical" is "alcoholic", not "alcoholically".
function soundsLike(token: string, tokenKey: string, candidate: string): boolean {
  return candidate.length >= token.length &&
    phoneticKey(candidate) === tokenKey &&
    firstVowel(candidate) === firstVowel(token) &&
    spokenEnding(candidate) === spokenEnding(token);
}

const LETTER_A = 'a'.charCodeAt(0);

function letterIndex(letter: string | undefined): number {
  return letter === undefined ? -1 : letter.charCodeAt(0) - LETTER_A;
}

// The learned weight (10 × log2 of how likely, against a typical slip of its kind) of the slips that
// turn the candidate into the token, lined up as in the edit distance above; 0 when either has a
// character that is not a plain letter, so nothing is read for it.
function slipWeight(token: string, candidate: string): number {
  if (!/^[a-z]+$/u.test(token) || !/^[a-z]+$/u.test(candidate)) return 0;
  const rows = token.length + 1;
  const columns = candidate.length + 1;
  const cost: number[][] = Array.from({ length: rows }, (_, row) => {
    const line = new Array<number>(columns).fill(0);
    line[0] = row;
    return line;
  });
  for (let column = 0; column < columns; column += 1) (cost[0] ?? [])[column] = column;
  const at = (row: number, column: number): number => cost[row]?.[column] ?? 0;
  const swapped = (row: number, column: number): boolean => row > 1 && column > 1 &&
    token[row - 1] === candidate[column - 2] && token[row - 2] === candidate[column - 1] &&
    token[row - 1] !== token[row - 2];
  for (let row = 1; row < rows; row += 1) {
    for (let column = 1; column < columns; column += 1) {
      let best = Math.min(
        at(row - 1, column) + 1,
        at(row, column - 1) + 1,
        at(row - 1, column - 1) + (token[row - 1] === candidate[column - 1] ? 0 : 1),
      );
      if (swapped(row, column)) best = Math.min(best, at(row - 2, column - 2) + 1);
      (cost[row] ?? [])[column] = best;
    }
  }
  let weight = 0;
  let row = token.length;
  let column = candidate.length;
  while (row > 0 || column > 0) {
    const here = at(row, column);
    if (swapped(row, column) && here === at(row - 2, column - 2) + 1) {
      weight += SWAP[letterIndex(candidate[column - 2])] ?? 0;
      row -= 2;
      column -= 2;
    } else if (row > 0 && column > 0 && token[row - 1] === candidate[column - 1] && here === at(row - 1, column - 1)) {
      row -= 1;
      column -= 1;
    } else if (row > 0 && column > 0 && here === at(row - 1, column - 1) + 1) {
      weight += SUBSTITUTION[letterIndex(token[row - 1])]?.[letterIndex(candidate[column - 1])] ?? 0;
      row -= 1;
      column -= 1;
    } else if (column > 0 && here === at(row, column - 1) + 1) {
      const letter = candidate[column - 1];
      const doubled = candidate[column - 2] === letter || candidate[column] === letter;
      weight += (doubled ? DOUBLE_DROP : DELETION)[letterIndex(letter)] ?? 0;
      column -= 1;
    } else {
      weight += INSERTION[letterIndex(token[row - 1])] ?? 0;
      row -= 1;
    }
  }
  return weight;
}

/** How much of the two words is the same letters, in any order: 1 for "freind" and "friend", 0 for "cat" and "dog". */
function sharedLetters(token: string, candidate: string): number {
  const left = new Map<string, number>();
  for (const letter of token) left.set(letter, (left.get(letter) ?? 0) + 1);
  let shared = 0;
  for (const letter of candidate) {
    const count = left.get(letter) ?? 0;
    if (count === 0) continue;
    left.set(letter, count - 1);
    shared += 1;
  }
  return (2 * shared) / (token.length + candidate.length);
}

// People who cannot spell a word mostly get its consonants right: "definately" and "definitely" are both "dfntl".
function consonants(word: string): string {
  return word.replace(/[^b-df-hj-np-tv-xz]/gu, '').replace(/(.)\1+/gu, '$1');
}

const LETTER_COUNT = 26;

/** Which letters a word has, one bit each. */
function letterSet(word: string): number {
  let letters = 0;
  for (let index = 0; index < word.length; index += 1) {
    const letter = word.charCodeAt(index) - LETTER_A;
    if (letter >= 0 && letter < LETTER_COUNT) letters |= 1 << letter;
  }
  return letters;
}

// Adds up neighbouring bits in pairs, fours and eights at once; a loop over the bits took a fifth of the ranker's time.
function bitCount(value: number): number {
  const pairs = value - ((value >>> 1) & 0x55555555);
  const fours = (pairs & 0x33333333) + ((pairs >>> 2) & 0x33333333);
  return Math.imul((fours + (fours >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
}

// A badly misspelt word ("exsepilay") is further from the right one than the searches by edits go, but has most of its
// letters. With these limits the right word was found for 81% of the Birkbeck tune half, up from 71%; wider ones found
// hardly more and took several times as long.
const LOOKALIKE_MAX_OTHER_LETTERS = 3;
const LOOKALIKE_MAX_LENGTH_DIFFERENCE = 3;
const LOOKALIKE_MIN_SHARED = 0.65;
const LOOKALIKE_LIMIT = 20;

// A guess further from the word than half its letters is a guess at random ("menhadenhresting" → "misunderstanding").
// Leaving those out made the right word come first more often on the Birkbeck tune half, and the card offers them less.
function farLimit(token: string): number {
  return Math.max(3, Math.ceil(token.length / 2));
}

const RANK_CACHE_SIZE = 2000;
const MIN_FINISHED_WORD_LENGTH = 4;
const MIN_FINISHED_WORD_COUNT = 100;
const COMMON_COMPLETION_RATIO = 2;
const FRAGMENT_COMPLETION_RATIO = 10;

const CONTEXT_FLOOR = 0.01;
const CONTEXT_CEILING = 100;
// Approximate word total in the bundled news vocabulary, after filtering and rounding.
const PAIR_CORPUS_WORDS = 37_000_000;

// Compare observed pairs with the count expected if the words occurred independently.
// Adding one to both counts keeps sparse pairs close to neutral.
function neighbourFit(observed: number, expected: number): number {
  return Math.min(CONTEXT_CEILING, Math.max(CONTEXT_FLOOR, (observed + 1) / (expected + 1)));
}

/** Score candidates against the same neighbours. Unknown words provide no evidence. */
function createContextScorer(pairs: WordPairs, { previous, next }: WordContext): (word: string) => number {
  const left = previous === undefined ? 0 : pairs.wordCount(previous) / PAIR_CORPUS_WORDS;
  const right = next === undefined ? 0 : pairs.wordCount(next) / PAIR_CORPUS_WORDS;
  if (left === 0 && right === 0) return () => 0;
  return (word) => {
    const count = pairs.wordCount(word);
    if (count === 0) return 0;
    const before = previous && left > 0 ? neighbourFit(pairs.pairCount(previous, word), left * count) : 1;
    const after = next && right > 0 ? neighbourFit(pairs.pairCount(word, next), right * count) : 1;
    return Math.log2(before * after);
  };
}

// A dropped initial loses the first-letter signal even when every other letter is correct.
// Restore half the credit only when both pairs are common, as in "working rom home".
const MIN_INITIAL_PAIR_COUNT = 32;

function firstLetterMatch(token: string, word: string, context: WordContext, pairs: WordPairs): number {
  if (word[0] === token[0]) return 1;
  if (token.length < 3 || word.slice(1) !== token || !context.previous || !context.next) return 0;
  return pairs.pairCount(context.previous, word) >= MIN_INITIAL_PAIR_COUNT &&
    pairs.pairCount(word, context.next) >= MIN_INITIAL_PAIR_COUNT ? 0.5 : 0;
}

/**
 * What is known of one candidate, each in powers of two of how likely it makes the candidate: how common the word is,
 * whether a left-out or swapped letter ("workd" is "worked"), a slipped finger, a kept ending ("-ing") or a word that
 * sounds right ("nite" is "night") turns it into the misspelling, which letters slipped ("e" for "a" is common, "z"
 * for "a" is not), how well it fits the words either side ("the form of", not "the from of"), how many letters
 * are off, how many of its letters were typed at all, how many it has more or fewer, and whether its first letter and
 * its consonants were right. `likelihood` is the log2 chance that the word was typed this way, by the runs of letters
 * people swap ("tion" typed as "shun"; chunk-slips.ts).
 */
export type RankSignals = Readonly<{
  frequency: number;
  commonTypo: number;
  keySlip: number;
  endingMatch: number;
  byEar: number;
  slip: number;
  context: number;
  droppedG: number;
  personal: number;
  twoEdits: number;
  threeEdits: number;
  moreEdits: number;
  sharedLetters: number;
  missingLetters: number;
  extraLetters: number;
  firstLetter: number;
  sameConsonants: number;
  likelihood: number;
}>;

export type RankWeights = Readonly<Record<keyof RankSignals, number>>;

/**
 * How much each signal counts in the one score candidates are sorted by. Fitted on the tune halves of the spelling
 * benchmarks only (Birkbeck, Wikipedia, typing slips and tweets, each counted equally, leaving out any case that shares
 * a word with a holdout half), by trying each weight up and
 * down in turn for as long as the share of right words ranked first went up: `node scripts/rank-weights.mjs` (see
 * docs/BENCHMARKS.md). Before, distance was a hard tier: a word two letters off never beat one a letter off.
 * The letter signals (shared letters to same consonants) count far more than the old ones: once they were added, a
 * word spelt by ear ("nite") and a neighbour's word ("of chese days") no longer outweighed them, and making them do
 * so cost 0.5 to 1.7 points of typing slips and tweets.
 */
export const RANK_WEIGHTS: RankWeights = Object.freeze({
  frequency: 2,
  commonTypo: 8.13,
  keySlip: 4.44,
  endingMatch: -1,
  byEar: 0.63,
  slip: 1,
  context: 2.5,
  droppedG: 6,
  // The benchmarks have no personal dictionaries. This weight lets a personal
  // or bundled word one slip away outrank a common word two letters away.
  personal: 16,
  twoEdits: -6.12,
  threeEdits: -11.5,
  moreEdits: -15.56,
  sharedLetters: 28,
  missingLetters: 3,
  extraLetters: -3,
  firstLetter: 7.97,
  sameConsonants: 3,
  likelihood: 1.13,
});

export function blendedScore(signals: RankSignals, weights: RankWeights = RANK_WEIGHTS): number {
  let score = 0;
  for (const name of Object.keys(weights) as (keyof RankSignals)[]) score += weights[name] * signals[name];
  return score;
}

/** One candidate and what it was ranked by. `tier` goes before the score: a case fix 3, a known form (an irregular
 * past or an informal spelling) 2, the same letters with a space or apostrophe ("alot" → "a lot") 1. */
export type CandidateEvidence = Readonly<{ word: string; tier: number; signals: RankSignals }>;

const NO_SIGNALS: RankSignals = Object.freeze({
  frequency: 0, commonTypo: 0, keySlip: 0, endingMatch: 0, byEar: 0, slip: 0, context: 0, droppedG: 0,
  personal: 0, twoEdits: 0, threeEdits: 0, moreEdits: 0, sharedLetters: 0, missingLetters: 0, extraLetters: 0,
  firstLetter: 0, sameConsonants: 0, likelihood: 0,
});

export function createSpellingRankerFromData(
  dictionary: DictionaryText,
  entries: readonly FrequencyEntry[],
  personalWords: readonly string[],
  wordPairs: WordPairs = EMPTY_WORD_PAIRS,
  weights: RankWeights = RANK_WEIGHTS,
): SpellingRanker {
  const checker = nspell(dictionary.aff, dictionary.dic);
  const personalCandidates: { word: string; key: string; letters: number }[] = [];
  const personalCompletionPrefixes = new Set<string>();
  // The same misspelling next to the same words gets the same suggestions; most of a text is the same as at the
  // last check. Most recently used last.
  const rankCache = new Map<string, readonly string[]>();

  function addWords(words: readonly string[]): void {
    rankCache.clear();
    for (const word of words) {
      const normalizedWord = word.toLocaleLowerCase('en');
      // Bundled brands must not make ordinary words such as “space” look unfinished.
      if (!isPopularVocabularyWord(word)) {
        for (let length = 2; length < normalizedWord.length; length += 1) {
          personalCompletionPrefixes.add(normalizedWord.slice(0, length));
        }
      }
      personalCandidates.push({ word, key: normalizedWord, letters: letterSet(normalizedWord) });
      checker.add(word);
      checker.add(normalizedWord);
    }
  }
  addWords(personalWords);
  const frequencies = frequencyIndex(entries);
  const slipTable = parseSlipTable(SLIP_TABLE);

  // What the search for look-alikes needs of each word in `sortedWords`, so going through all of them stays quick.
  const letterSets = Int32Array.from(frequencies.sortedWords, letterSet);
  const wordLengths = Uint8Array.from(frequencies.sortedWords, (word) => Math.min(word.length, 255));
  const logFrequencies = Float64Array.from(frequencies.sortedWords, (word) => Math.log2(1 + frequencyOf(word)));

  /** The common words that have most letters in common with the token, likeliest first. */
  function lookalikes(token: string, tokenLetters: number): readonly string[] {
    const found: { word: string; score: number }[] = [];
    // The whole list is gone through, so the cheap tests come first.
    for (let index = 0; index < letterSets.length; index += 1) {
      const longer = (wordLengths[index] ?? 0) - token.length;
      if (longer > LOOKALIKE_MAX_LENGTH_DIFFERENCE || longer < -LOOKALIKE_MAX_LENGTH_DIFFERENCE) continue;
      if (bitCount((letterSets[index] ?? 0) ^ tokenLetters) > LOOKALIKE_MAX_OTHER_LETTERS) continue;
      const word = frequencies.sortedWords[index] ?? '';
      const shared = sharedLetters(token, word);
      if (shared < LOOKALIKE_MIN_SHARED || SWEARING.test(word)) continue;
      const score = weights.sharedLetters * shared + weights.frequency * (logFrequencies[index] ?? 0) +
        weights.firstLetter * Number(word[0] === token[0]) +
        (longer > 0 ? weights.missingLetters * longer : weights.extraLetters * -longer);
      found.push({ word, score });
    }
    return found.sort((left, right) => right.score - left.score).slice(0, LOOKALIKE_LIMIT).map(({ word }) => word);
  }

  // Film subtitles leave out newer words ("smartphone", "covid") and contractions; news text, from the word pairs,
  // has many of them, in about as many words of text.
  function frequencyOf(word: string): number {
    return frequencies.counts.get(word) ?? wordPairs.wordCount(word);
  }

  // The frequency list spells a word as it is most often written, which can be the capital at the start of a
  // subtitle line (`Excuse`). A lowercase typo gets the lowercase word when the dictionary has it.
  function displayFor(normalizedWord: string, lowercaseToken: boolean): string {
    const display = frequencies.displayWords.get(normalizedWord);
    if (display === undefined) return normalizedWord;
    return lowercaseToken && checker.correct(normalizedWord) ? normalizedWord : display;
  }

  function rank(
    token: string,
    coreCandidates: readonly string[],
    context: WordContext = Object.freeze({}),
  ): readonly string[] {
    const key = [token, context.previous ?? '', context.next ?? '', ...coreCandidates].join('\u0000');
    const cached = rankCache.get(key);
    if (cached !== undefined) {
      rankCache.delete(key);
      rankCache.set(key, cached);
      return cached;
    }
    const ranked = uncachedRank(token, coreCandidates, context);
    rankCache.set(key, ranked);
    if (rankCache.size > RANK_CACHE_SIZE) rankCache.delete(rankCache.keys().next().value ?? key);
    return ranked;
  }

  // Every candidate for the token, best first, and the token with its capitals put right when that goes first.
  function scoredCandidates(
    token: string,
    coreCandidates: readonly string[],
    context: WordContext,
  ) {
    const normalizedToken = token.toLocaleLowerCase('en');
    const lowercaseToken = token === normalizedToken;
    const ending = inflectionEnding(normalizedToken);
    const prefixCandidates: string[] = [];
    for (
      let index = lowerBound(frequencies.sortedWords, normalizedToken);
      index < frequencies.sortedWords.length;
      index += 1
    ) {
      const normalizedWord = frequencies.sortedWords[index];
      if (normalizedWord === undefined || !normalizedWord.startsWith(normalizedToken)) break;
      const display = displayFor(normalizedWord, lowercaseToken);
      // The frequency list has every dialect's spellings; `colours` is no fix for `colour` in American English.
      if (checker.correct(display)) prefixCandidates.push(display);
    }
    // The frequency list has no words with apostrophes, so contractions ("don;t" → "don't") need only be in the
    // dictionary.
    // "im" → "I'm": the dictionary has the contraction only with its capital.
    const editCandidates = singleEdits(normalizedToken).flatMap((edit) => {
      if (!(frequencyOf(edit) > 0 || edit.includes("'"))) return [];
      if (checker.correct(edit)) return [edit];
      const capital = `${edit.slice(0, 1).toLocaleUpperCase('en')}${edit.slice(1)}`;
      return edit.includes("'") && checker.correct(capital) ? [capital] : [];
    });
    // A word this spelling is known to stand for: "buyed" is "bought", "dat" is "that".
    const knownForm = IRREGULAR_PAST_TENSES.get(normalizedToken) ?? INFORMAL_SPELLINGS.get(normalizedToken);
    // "goin" for "going" is how it is said, but "beggin" may be "begin": a dropped "g" only counts in the score.
    const droppedG = /^[a-z]{2,}in$/u.test(normalizedToken) && checker.correct(`${normalizedToken}g`)
      ? `${normalizedToken}g`
      : undefined;
    // Personal and bundled words are offered only for near misses, never for unrelated typos.
    const personalLimit = normalizedToken.length <= 4 ? 1 : 2;
    const tokenLetters = letterSet(normalizedToken);
    const nearPersonal: string[] = [];
    const nearPersonalKeys = new Set<string>();
    for (const { word, key, letters } of personalCandidates) {
      // One edit changes the length by at most one and adds or removes at most two distinct letters.
      if (Math.abs(key.length - normalizedToken.length) > personalLimit) continue;
      if (bitCount(letters ^ tokenLetters) > 2 * personalLimit) continue;
      if (editDistance(normalizedToken, key) > personalLimit) continue;
      nearPersonal.push(word);
      nearPersonalKeys.add(key);
    }
    // Words spelt by ear ("fone", "becos") are often too far from the right word for the edits above.
    // Only plain letters can be read aloud: "don;t" sounds nothing like "donate".
    const spokenToken = /^[a-z]+$/u.test(normalizedToken);
    const tokenKey = phoneticKey(normalizedToken);
    const soundLimit = soundEditLimit(normalizedToken);
    // A long sound key can recover "konversashun" even when the first vowel or ending differs.
    // The shared distance limit still applies, and only close sound matches get the scoring bonus.
    const distinctive = normalizedToken.length > 3 && tokenKey.length >= MIN_DISTINCTIVE_SOUND_KEY;
    const soundCandidates = (spokenToken ? frequencies.soundGroups.get(tokenKey) ?? [] : [])
      .slice(0, SOUND_CANDIDATE_LIMIT)
      .filter((word) => (
        ((distinctive && !SWEARING.test(word)) ||
          (soundsLike(normalizedToken, tokenKey, word) && editDistance(normalizedToken, word) <= soundLimit)) &&
        checker.correct(word)
      ));
    const candidates = [
      ...(knownForm === undefined ? [] : [knownForm]),
      ...(droppedG === undefined ? [] : [droppedG]),
      ...nearPersonal,
      ...prefixCandidates,
      ...coreCandidates,
      ...editCandidates.map((edit) => displayFor(edit, lowercaseToken)),
      ...soundCandidates.map((word) => displayFor(word, lowercaseToken)),
      ...(spokenToken ? lookalikes(normalizedToken, tokenLetters) : [])
        .map((word) => displayFor(word, lowercaseToken))
        .filter((word) => checker.correct(word)),
    ];
    const unique = new Map<string, string>();
    // The token with its capitals put right (`london` → `London`, `i'm` → `I'm`) goes first, as it is, when the core
    // puts it first or it is a personal word. Taken from anywhere else it costs more than it gives: "brian" was
    // usually "brain".
    let caseFix: string | undefined;
    for (const candidate of candidates) {
      const trimmed = candidate.trim();
      if (trimmed.length === 0) continue;
      const key = trimmed.toLocaleLowerCase('en');
      if (key === normalizedToken) {
        if (
          caseFix === undefined && lowercaseToken && trimmed !== token &&
          (coreCandidates[0] === trimmed || nearPersonal.includes(trimmed))
        ) {
          caseFix = trimmed;
        }
        continue;
      }
      if (unique.has(key) || isShortFragment(token, trimmed) || isOffensiveGuess(normalizedToken, key)) continue;
      unique.set(key, trimmed);
    }

    const tokenConsonants = consonants(normalizedToken);
    const likelihoodOf = createSlipScorer(slipTable, normalizedToken);
    const contextScore = createContextScorer(wordPairs, context);
    const reach = farLimit(normalizedToken);
    const ranked = [...unique]
      .flatMap(([normalizedCandidate, candidate]) => {
        const distance = editDistance(normalizedToken, normalizedCandidate);
        const structural = structuralMatch(normalizedToken, normalizedCandidate);
        const personal = nearPersonalKeys.has(normalizedCandidate);
        if (distance > reach && normalizedCandidate !== knownForm && !structural && !personal) return [];
        // Two or more edits that keep the sound ("nite" for "night") were spelt by ear, not mistyped.
        const byEar = spokenToken && distance >= 2 && soundsLike(normalizedToken, tokenKey, normalizedCandidate);
        const commonTypo = isCommonTypoOf(normalizedToken, normalizedCandidate);
        const keySlip = isNeighbourKeySlip(normalizedToken, normalizedCandidate);
        const frequency = frequencyOf(normalizedCandidate);
        // A word spelt by ear counts as one typo away, however far off the letters are.
        const rankDistance = byEar ? 1 : distance;
        const signals: RankSignals = Object.freeze({
          frequency: Math.log2(1 + frequency),
          commonTypo: Number(commonTypo),
          keySlip: Number(keySlip),
          endingMatch: Number(ending !== null && normalizedCandidate.endsWith(ending)),
          byEar: Number(byEar),
          // Which letters slipped only tells mistypings apart; a word spelt by ear is judged by its sound.
          slip: distance <= 2 && !byEar ? slipWeight(normalizedToken, normalizedCandidate) / 10 : 0,
          context: contextScore(normalizedCandidate),
          droppedG: Number(normalizedCandidate === droppedG),
          personal: Number(personal),
          twoEdits: Number(rankDistance === 2),
          threeEdits: Number(rankDistance === 3),
          moreEdits: Number(rankDistance > 3),
          sharedLetters: sharedLetters(normalizedToken, normalizedCandidate),
          missingLetters: Math.max(0, normalizedCandidate.length - normalizedToken.length),
          extraLetters: Math.max(0, normalizedToken.length - normalizedCandidate.length),
          firstLetter: firstLetterMatch(normalizedToken, normalizedCandidate, context, wordPairs),
          sameConsonants: Number(consonants(normalizedCandidate) === tokenConsonants),
          likelihood: likelihoodOf(normalizedCandidate),
        });
        return Object.freeze({
          candidate,
          // "advices" is a plural that should not be one, not a possessive: "advice's" is no closer than "advice".
          // After words like "that" or "let" the 's is a contraction ("thats" → "that's").
          structural: structural &&
            !(normalizedCandidate === `${normalizedToken.slice(0, -1)}'s` &&
              frequencyOf(normalizedToken.slice(0, -1)) > 0 && !CONTRACTION_BASES.has(normalizedToken.slice(0, -1))),
          distance,
          knownForm: normalizedCandidate === knownForm,
          commonTypo,
          keySlip,
          frequency,
          signals,
          score: blendedScore(signals, weights),
        });
      })
      .sort(
        (left, right) =>
          Number(right.knownForm) - Number(left.knownForm) ||
          Number(right.structural) - Number(left.structural) ||
          right.score - left.score ||
          left.candidate.localeCompare(right.candidate, 'en'),
      );
    return Object.freeze({ ranked, caseFix });
  }

  function uncachedRank(
    token: string,
    coreCandidates: readonly string[],
    context: WordContext,
  ): readonly string[] {
    const { ranked, caseFix } = scoredCandidates(token, coreCandidates, context);
    const shown = ranked.slice(0, 3);
    // "uo" ranks "ufo" first; keep the far more common "up" (one key over) on the card in the last spot.
    const best = shown[0];
    const mostCommon = best === undefined ? undefined : ranked
      .filter((item) => item.distance === best.distance && item.frequency > 0 && (item.commonTypo || item.keySlip))
      .reduce<(typeof ranked)[number] | undefined>(
        (top, item) => (top === undefined || item.frequency > top.frequency ? item : top),
        undefined,
      );
    if (mostCommon !== undefined && shown.length === 3 && !shown.includes(mostCommon)) {
      shown[2] = mostCommon;
    }
    const words = shown.map((item) => preserveCase(token, item.candidate));
    return Object.freeze(caseFix === undefined ? words : [caseFix, ...words].slice(0, 3));
  }

  function candidateEvidence(
    token: string,
    coreCandidates: readonly string[],
    context: WordContext = Object.freeze({}),
  ): readonly CandidateEvidence[] {
    const { ranked, caseFix } = scoredCandidates(token, coreCandidates, context);
    const evidence = ranked.map((item) => Object.freeze({
      word: item.candidate,
      tier: item.knownForm ? 2 : Number(item.structural),
      signals: item.signals,
    }));
    return Object.freeze(caseFix === undefined ? evidence : [Object.freeze({ word: caseFix, tier: 3, signals: NO_SIGNALS }), ...evidence]);
  }

  function hasPrefixCompletion(token: string, nounPosition = false): boolean {
    const normalizedToken = token.toLocaleLowerCase('en');
    if (normalizedToken.length < 2) return false;
    if (personalCompletionPrefixes.has(normalizedToken)) return true;
    const index = lowerBound(frequencies.sortedWords, normalizedToken);
    const first = frequencies.sortedWords[index];
    const tokenCount = first === normalizedToken ? frequencies.counts.get(normalizedToken) ?? 0 : 0;
    // Require stronger evidence for extending a likely noun, but still wait on
    // short or rare prefixes ("lab" → "label") and unknown words.
    const common = normalizedToken.length >= MIN_FINISHED_WORD_LENGTH && tokenCount >= MIN_FINISHED_WORD_COUNT;
    const threshold = common && nounPosition && checker.correct(normalizedToken)
      ? tokenCount * COMMON_COMPLETION_RATIO
      : tokenCount / (common ? COMMON_COMPLETION_RATIO : FRAGMENT_COMPLETION_RATIO);
    for (let offset = first === normalizedToken ? 1 : 0; offset <= 50; offset += 1) {
      const candidate = frequencies.sortedWords[index + offset];
      if (candidate === undefined || !candidate.startsWith(normalizedToken)) break;
      if ((frequencies.counts.get(candidate) ?? 0) >= threshold) return true;
    }
    return false;
  }

  function accepts(word: string): boolean {
    return checker.correct(word);
  }

  return Object.freeze({ rank, candidateEvidence, hasPrefixCompletion, accepts, addWords, wordPairs });
}

async function fetchText(path: string): Promise<string> {
  const url = extensionUrl(path);
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(
      `Could not load bundled spelling asset ${path}: HTTP ${response.status} ${response.statusText}`,
    );
  }
  return response.text();
}

async function fetchWordPairs(): Promise<WordPairs> {
  const path = 'spelling/pairs.bin';
  const response = await fetch(extensionUrl(path));
  if (!response.ok) {
    throw new Error(
      `Could not load bundled spelling asset ${path}: HTTP ${response.status} ${response.statusText}`,
    );
  }
  return parseWordPairs(new Uint8Array(await response.arrayBuffer()));
}

async function fetchFrequencies(): Promise<readonly FrequencyEntry[]> {
  const path = 'spelling/frequencies.json';
  const url = extensionUrl(path);
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(
      `Could not load bundled spelling asset ${path}: HTTP ${response.status} ${response.statusText}`,
    );
  }
  return frequencyEntries(await response.json());
}

export async function createSpellingRanker(
  dialect: EnglishDialect,
  personalWords: readonly string[],
): Promise<SpellingRanker> {
  const stem = DICTIONARY_STEMS[dialect];
  const [aff, dic, entries, wordPairs] = await Promise.all([
    fetchText(`spelling/${stem}.aff`),
    fetchText(`spelling/${stem}.dic`),
    fetchFrequencies(),
    fetchWordPairs(),
  ]);
  return createSpellingRankerFromData(Object.freeze({ aff, dic }), entries, personalWords, wordPairs);
}
