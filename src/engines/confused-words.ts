import type { WordPairs } from '#/engines/word-pairs';

// Real words often typed for one another that the core has no rule for (it already covers there/their/
// they're, then/than, to/too, were/where, its/it's, your/you're, quite/quiet, lose/loose and
// weather/whether). A word is flagged only when the words either side fit the other member far better.
const CONFUSION_SETS: readonly (readonly string[])[] = Object.freeze([
  ['form', 'from'], ['of', 'off'], ['accept', 'except'], ['advice', 'advise'], ['lead', 'led'],
  ['no', 'know'], ['now', 'not'], ['our', 'are'], ['ate', 'eat'], ['bean', 'been'],
  ['affect', 'effect'], ['loss', 'lose'], ['chose', 'choose'], ['cloths', 'clothes'],
  ['breath', 'breathe'], ['passed', 'past'], ['by', 'buy'], ['new', 'knew'], ['hear', 'here'],
  ['week', 'weak'], ['peace', 'piece'], ['whole', 'hole'], ['you', 'your'], ['life', 'live'],
  ['though', 'through', 'thought'], ['want', 'went'], ['with', 'which'],
].map((set) => Object.freeze(set)));

const ALTERNATIVES: ReadonlyMap<string, readonly string[]> = new Map(
  CONFUSION_SETS.flatMap((set) => set.map((word) => [word, set.filter((other) => other !== word)] as const)),
);

// The other word must be at least this much likelier from both neighbours together, and each of the
// original's pairs must be rare in news text while each of the alternative's is common.
const EVIDENCE_RATIO = 20;
const RARE_PAIR = 100;
const COMMON_PAIR = 20;
const SMOOTHING = 100;

// Only these directions are safe: "I will meat you" needs a verb, but "meet" can also be a noun.
const VERB_AFTER_MODAL = new Map([['meat', 'meet'], ['sea', 'see']]);
const MODALS = new Set(['will', 'would', 'can', 'could', 'should', 'must']);
const OBJECT_STARTS = new Set(['a', 'an', 'the', 'me', 'you', 'him', 'her', 'them', 'us', 'it', 'my', 'our', 'your']);
const SUBJECTS = new Set(['i', 'we', 'he', 'she', 'they']);
const AFTER_WOULD = new Set(['like', 'love', 'prefer', 'be', 'have', 'need', 'want']);
const TRAVEL_VERBS = new Set(['came', 'went', 'walked', 'drove', 'flew', 'ran', 'travelled', 'traveled']);
const PLACE_STARTS = new Set(['home', 'here', 'there', 'school', 'work', 'the', 'my', 'our', 'their', 'his', 'her']);

function verbAlternative(subject: string | undefined, previous: string, word: string, next: string): string | undefined {
  if (word === 'wood' && SUBJECTS.has(previous) && AFTER_WOULD.has(next)) return 'would';
  // "Will meat you froze last year still taste good?" has a noun after the modal.
  if (subject === undefined || !(SUBJECTS.has(subject) || subject === 'you')) return undefined;
  if (MODALS.has(previous) && OBJECT_STARTS.has(next)) return VERB_AFTER_MODAL.get(word);
  return undefined;
}

// The pair "form the" is common in "form the team", hiding "walked form the station".
// Require a past-tense motion verb and independent support for both sides of "from".
function followsTravelVerb(pairs: WordPairs, previous: string, next: string): boolean {
  return TRAVEL_VERBS.has(previous) && PLACE_STARTS.has(next) &&
    pairs.pairCount(previous, 'form') === 0 && pairs.pairCount(previous, 'from') > 0 &&
    pairs.pairCount('from', next) >= COMMON_PAIR;
}

/** The chance of seeing these neighbours around the word, from how much of the word's use they make up. */
function evidence(count: number, left: number, right: number): number {
  const total = count + SMOOTHING;
  return ((left + 1) / total) * ((right + 1) / total);
}

function bestAlternative(
  pairs: WordPairs, previous: string, word: string, next: string, alternatives: readonly string[],
): string | undefined {
  if (pairs.wordCount(previous) === 0 || pairs.wordCount(next) === 0) return undefined;
  if (word === 'form' && followsTravelVerb(pairs, previous, next)) return 'from';
  const left = pairs.pairCount(previous, word);
  const right = pairs.pairCount(word, next);
  if (left > RARE_PAIR || right > RARE_PAIR) return undefined;
  const minimum = EVIDENCE_RATIO * evidence(pairs.wordCount(word), left, right);
  let best: string | undefined;
  let bestScore = 0;
  for (const candidate of alternatives) {
    const before = pairs.pairCount(previous, candidate);
    if (before < COMMON_PAIR) continue;
    const after = pairs.pairCount(candidate, next);
    if (after < COMMON_PAIR) continue;
    const score = evidence(pairs.wordCount(candidate), before, after);
    if (score < minimum || score <= bestScore) continue;
    bestScore = score;
    best = candidate;
  }
  return best;
}

function preserveCase(source: string, replacement: string): string {
  if (source === source.toLocaleUpperCase('en')) return replacement.toLocaleUpperCase('en');
  const first = source[0];
  if (first === undefined || first === first.toLocaleLowerCase('en')) return replacement;
  return `${replacement.slice(0, 1).toLocaleUpperCase('en')}${replacement.slice(1)}`;
}

export type ConfusedWord = Readonly<{ start: number; end: number; original: string; replacement: string }>;

// "Meet you next week" takes an object. "Give me you last name" still needs a possessive.
const WEEKDAYS = new Set(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']);
const TIME_UNITS = new Set(['time', 'morning', 'afternoon', 'evening', 'night', 'week', 'weekend', 'month', 'year']);
const RELATIVE_DAYS = new Set(['today', 'tomorrow', 'tonight', 'yesterday']);
const RECEIVERS = new Set(['me', 'us', 'him', 'her', 'them']);

/** Check for an object before a time or place phrase, as in “meet you next week”. */
export function isObjectYou(text: string, end: number, previous: string | undefined): boolean {
  // At a sentence start or after a recipient, “you Monday schedule” still needs “your”.
  if (!previous || RECEIVERS.has(previous)) return false;
  const following = /^[\t\p{Zs}]+([a-z]+)\b(?:[\t\p{Zs}]+([a-z]+)\b)?/iu.exec(text.slice(end));
  const first = following?.[1]?.toLowerCase();
  if (!first) return false;
  if (WEEKDAYS.has(first) || RELATIVE_DAYS.has(first)) return true;
  const second = following?.[2]?.toLowerCase();
  if (!second) return false;
  if (first === 'next' && (second === 'door' || second === 'to')) return true;
  return (first === 'next' || first === 'last' || first === 'this') && (WEEKDAYS.has(second) || TIME_UNITS.has(second));
}

/** Words from the confusion sets whose neighbours clearly belong to another member of the set. */
export function findConfusedWords(text: string, pairs: WordPairs): readonly ConfusedWord[] {
  const found: ConfusedWord[] = [];
  let subject: string | undefined;
  let previous: string | undefined;
  let token: { start: number; end: number; original: string; word: string } | undefined;
  // Only the last three words matter when the right neighbour arrives. Punctuation and line breaks reset them.
  for (const { 0: original, index: start } of text.matchAll(/[\p{L}'’]+/gu)) {
    const word = original.toLowerCase().replaceAll('’', "'");
    if (token && !/^[\t\p{Zs}]+$/u.test(text.slice(token.end, start))) {
      subject = undefined;
      previous = undefined;
      token = undefined;
    }
    if (token && previous && !(token.word === 'you' && isObjectYou(text, token.end, previous))) {
      const verb = verbAlternative(subject, previous, token.word, word);
      const alternatives = verb === undefined ? ALTERNATIVES.get(token.word) : [verb];
      const best = alternatives && bestAlternative(pairs, previous, token.word, word, alternatives);
      if (best !== undefined) {
        found.push(Object.freeze({
          start: token.start, end: token.end, original: token.original, replacement: preserveCase(token.original, best),
        }));
      }
    }
    subject = previous;
    previous = token?.word;
    token = { start, end: start + original.length, original, word };
  }
  return Object.freeze(found);
}
