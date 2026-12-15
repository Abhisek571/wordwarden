import { describe, expect, it } from 'vitest';
import {
  comparisonKey, overlapBetweenHalves, splitFor, splitMisspellingLists, type SplitRow,
} from '../scripts/benchmark-split.mjs';

// Words by the half their own hash puts them in, so the cases below do not depend on which words those are.
const WORDS = ['apple', 'bridge', 'candle', 'doctor', 'engine', 'forest', 'garden', 'hammer', 'island', 'jacket', 'kitchen', 'letter'];
const TUNE = WORDS.filter((word) => splitFor(word) === 'tune');
const FINAL = WORDS.filter((word) => splitFor(word) === 'holdout');
const [tuneA = '', tuneB = ''] = TUNE;
const [finalA = '', finalB = ''] = FINAL;

function list(entries: Readonly<Record<string, readonly string[]>>): string {
  return Object.entries(entries).flatMap(([target, misspellings]) => [`$${target}`, ...misspellings]).join('\n');
}

function halfOf(rows: readonly SplitRow[], misspelling: string): string | undefined {
  return rows.find((row) => row.misspelling === misspelling)?.split;
}

describe('benchmark split', () => {
  it('has words for both halves to test with', () => {
    expect(TUNE.length).toBeGreaterThanOrEqual(2);
    expect(FINAL.length).toBeGreaterThanOrEqual(2);
  });

  it('leaves out a misspelling whose right words are in different halves', () => {
    const { birkbeck = [] } = splitMisspellingLists({
      birkbeck: list({ [tuneA]: ['shared', 'onlytune'], [finalA]: ['shared', 'onlyfinal'] }),
    });
    expect(halfOf(birkbeck, 'shared')).toBe('mixed-targets');
    expect(halfOf(birkbeck, 'onlytune')).toBe('tune');
    expect(halfOf(birkbeck, 'onlyfinal')).toBe('holdout');
    expect(overlapBetweenHalves(birkbeck)).toEqual({ targets: [], misspellings: [] });
  });

  it('keeps every right word of a misspelling when they share a half', () => {
    const { birkbeck = [] } = splitMisspellingLists({ birkbeck: list({ [tuneA]: ['shared'], [tuneB]: ['shared'] }) });
    expect(birkbeck).toEqual([{ misspelling: 'shared', targets: [tuneA, tuneB], split: 'tune' }]);
  });

  it('leaves out a misspelling that is in different halves in different lists', () => {
    const lists = splitMisspellingLists({
      birkbeck: list({ [tuneA]: ['Shared', 'onlytune'] }),
      wikipedia: list({ [finalA]: ['shared', 'onlyfinal'] }),
    });
    expect(halfOf(lists.birkbeck ?? [], 'Shared')).toBe('conflicting-input');
    expect(halfOf(lists.wikipedia ?? [], 'shared')).toBe('conflicting-input');
    expect(overlapBetweenHalves(Object.values(lists).flat())).toEqual({ targets: [], misspellings: [] });
  });

  it('puts a right word in the same half in every list, whatever its capitals or accent encoding', () => {
    const composed = 'café'.normalize('NFC');
    const decomposedCapitals = composed.normalize('NFD').toUpperCase();
    const lists = splitMisspellingLists({
      birkbeck: list({ [composed]: ['caffay'] }),
      wikipedia: list({ [decomposedCapitals]: ['kafay'] }),
    });
    expect(comparisonKey(decomposedCapitals)).toBe(composed);
    expect(lists.birkbeck?.[0]?.split).toBe(splitFor(composed));
    expect(lists.wikipedia?.[0]?.split).toBe(splitFor(composed));
  });

  it('does not depend on the order of the words or the lists, and counts a repeated line once', () => {
    const entries = { [tuneA]: ['one', 'shared'], [tuneB]: ['two'], [finalA]: ['three', 'shared'], [finalB]: ['four', 'four'] };
    const reversed = Object.fromEntries(Object.entries(entries).reverse().map(([target, words]) => [target, [...words].reverse()]));
    const sorted = (rows: readonly SplitRow[] = []): readonly SplitRow[] => rows
      .map((row) => ({ ...row, targets: [...row.targets].sort() }))
      .sort((left, right) => left.misspelling.localeCompare(right.misspelling, 'en'));
    const forwards = splitMisspellingLists({ a: list(entries), b: list({ [finalA]: ['one'] }) });
    const backwards = splitMisspellingLists({ b: list({ [finalA]: ['one'] }), a: list(reversed) });
    expect(sorted(backwards.a)).toEqual(sorted(forwards.a));
    expect(sorted(backwards.b)).toEqual(sorted(forwards.b));
    expect(forwards.a).toHaveLength(5);
  });

  it('skips lines that are not one plain word, and a spelling that differs only in capitals', () => {
    const source = ['stray', `$${tuneA}`, 'two_words', 'has space', tuneA.toUpperCase(), '', 'kept', '$two_words', 'skipped'].join('\n');
    const { birkbeck = [] } = splitMisspellingLists({ birkbeck: source });
    expect(birkbeck.map((row) => row.misspelling)).toEqual(['kept']);
  });

  it('reports words found in both halves', () => {
    expect(overlapBetweenHalves([
      { misspelling: 'x', targets: ['Word'], split: 'tune' },
      { misspelling: 'X', targets: ['word'], split: 'holdout' },
      { misspelling: 'y', targets: ['other'], split: 'mixed-targets' },
    ])).toEqual({ targets: ['word'], misspellings: ['x'] });
  });
});
