// @vitest-environment node
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { crossFittedTables, foldOf, learnSlips } from '../scripts/chunk-slips.mjs';
import { readRankCases, tunePairs } from '../scripts/rank-cases.mjs';

describe('the tuning cases everything is fitted on', () => {
  it('are read line by line, with blank lines skipped', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'rank-cases-'));
    try {
      const path = join(folder, 'cases.jsonl');
      const item = { set: 'birkbeck', misspelling: 'Teh', targets: ['the'], candidates: [] };
      await writeFile(path, `${JSON.stringify(item)}\r\n\r\n${JSON.stringify(item)}\n`);
      expect(readRankCases(path)).toEqual([item, item]);
    } finally {
      await rm(folder, { recursive: true });
    }
  });

  it('give each misspelling and right word once, in lower case', () => {
    expect(tunePairs([
      { misspelling: 'Teh', targets: ['the'] }, { misspelling: 'teh', targets: ['the', 'ten'] },
      { misspelling: 'The', targets: ['the'] }, { misspelling: 'nuthin', targets: [] },
    ])).toEqual([['teh', 'the']]);
  });
});

describe('the tables the ranking weights are fitted with', () => {
  const rights = ['lotion', 'station', 'nation', 'motion', 'action', 'portion', 'fraction', 'caution', 'option', 'ration', 'notion', 'potion'];
  const pairs = rights.map((right) => [right.replace('tion', 'shun'), right] as const);

  it('never saw the right word of a case they score', () => {
    const tables = crossFittedTables(pairs);
    for (const right of rights) {
      const others = pairs.filter(([, other]) => foldOf(other) !== foldOf(right));
      expect(others.some(([, other]) => other === right)).toBe(false);
      expect(tables[foldOf(right)]).toEqual(learnSlips(others));
    }
  });

  it('are spread over the groups, also for the words of one benchmark half', () => {
    expect(new Set(rights.map(foldOf)).size).toBeGreaterThan(4);
  });
});
