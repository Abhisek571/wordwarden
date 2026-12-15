// How the spelling benchmarks are divided into a tuning half and a final half, in one place: the benchmark
// (tests/benchmark-evaluation.test.ts) also writes the tuning cases everything is fitted on (scripts/rank-cases.mjs), so
// words used for tuning are not scored as unseen. See "How the halves are made" in docs/BENCHMARKS.md.

/** Raised whenever a change here moves words between the halves: scores from different versions cannot be compared. */
export const SPLIT_VERSION = 2;

const PLAIN_WORD = /^[\p{L}'-]+$/u;

/** The form words are compared in, so "Café" written either way counts as one word. */
export function comparisonKey(word) {
  return word.normalize('NFC').toLocaleLowerCase('en');
}

/** The half a key belongs to, always the same one for the same key. */
export function splitFor(key) {
  let hash = 2166136261;
  for (const character of key) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  return (hash >>> 0) % 2 === 0 ? 'tune' : 'holdout';
}

/** Mitton's format: "$target" lines, each followed by its misspellings. Returns every right word of each misspelling. */
function parseMisspellingList(source) {
  const targetsByMisspelling = new Map();
  let target = null;
  for (const rawLine of source.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (line.length === 0) continue;
    if (line.startsWith('$')) {
      target = line.slice(1);
      continue;
    }
    // Composed first: an accent written as a separate character is not a letter.
    if (target === null || ![line, target].every((word) => PLAIN_WORD.test(word.normalize('NFC')))) continue;
    if (comparisonKey(line) === comparisonKey(target)) continue;
    const targets = targetsByMisspelling.get(line) ?? new Set();
    targets.add(target);
    targetsByMisspelling.set(line, targets);
  }
  return targetsByMisspelling;
}

function halfOfTargets(targets) {
  const halves = new Set(targets.map((target) => splitFor(comparisonKey(target))));
  return halves.size === 1 ? [...halves][0] : 'mixed-targets';
}

/**
 * Splits several misspelling lists together. `sources` maps a list's name to its text; the result maps the same names
 * to rows of { misspelling, targets, split }. A row is left out of both halves when its right words are in different
 * halves ('mixed-targets'), or when the same misspelling ends up in both halves ('conflicting-input').
 */
export function splitMisspellingLists(sources) {
  const lists = Object.entries(sources).map(([name, source]) => [
    name,
    [...parseMisspellingList(source)].map(([misspelling, targets]) => (
      { misspelling, targets: [...targets], split: halfOfTargets([...targets]) }
    )),
  ]);
  const conflicting = new Set(overlapBetweenHalves(lists.flatMap(([, rows]) => rows)).misspellings);
  return Object.fromEntries(lists.map(([name, rows]) => [name, rows.map((row) => (
    row.split !== 'mixed-targets' && conflicting.has(comparisonKey(row.misspelling))
      ? { ...row, split: 'conflicting-input' }
      : row
  ))]));
}

/** The right words and the misspellings that are in both halves, sorted; both lists are empty for a clean split. */
export function overlapBetweenHalves(rows) {
  const keysOf = (split, wordsOf) => new Set(
    rows.filter((row) => row.split === split).flatMap(wordsOf).map(comparisonKey),
  );
  const inBoth = (wordsOf) => {
    const final = keysOf('holdout', wordsOf);
    return [...keysOf('tune', wordsOf)].filter((key) => final.has(key)).sort();
  };
  return { targets: inBoth((row) => row.targets), misspellings: inBoth((row) => [row.misspelling]) };
}
