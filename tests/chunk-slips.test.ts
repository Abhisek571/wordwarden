import { describe, expect, it } from 'vitest';
import { createSlipScorer, LEAST_LIKELY, parseSlipTable } from '#/engines/chunk-slips';
import { formatSlipTable, learnSlips } from '../scripts/chunk-slips.mjs';

const learned = parseSlipTable(formatSlipTable(learnSlips([
  ['nashun', 'nation'], ['stashun', 'station'], ['moshun', 'motion'], ['fone', 'phone'], ['foto', 'photo'],
  ['grafic', 'graphic'], ['lesson', 'lesson'], ['teh', 'the'],
])));

describe('how likely a word was typed as another', () => {
  it('counts a chunk people swap as one slip, in words it has not seen', () => {
    const score = createSlipScorer(learned, 'loshun');
    expect(score('lotion')).toBeGreaterThan(score('lesson'));
    expect(score('lotion')).toBeGreaterThan(score('losing'));
  });

  it('tells which way round a swap goes', () => {
    expect(createSlipScorer(learned, 'fase')('phase')).toBeGreaterThan(createSlipScorer(learned, 'phase')('fase'));
  });

  it('gives the same answer whatever was scored before', () => {
    const score = createSlipScorer(learned, 'fotografic');
    const first = score('photographic');
    for (const other of ['graphic', 'photograph', 'fork']) score(other);
    expect(score('photographic')).toBe(first);
  });

  it('makes a letter never left out dearer than one that was', () => {
    const score = parseSlipTable(formatSlipTable(learnSlips([['te', 'the'], ['tem', 'them'], ['adze', 'adze']])));
    expect(createSlipScorer(score, 'ten')('then')).toBeGreaterThan(createSlipScorer(score, 'ae')('adze'));
  });

  it('has a floor, also for words it cannot compare', () => {
    expect(createSlipScorer(learned, 'a')('internationalisation')).toBeGreaterThanOrEqual(LEAST_LIKELY);
    expect(Number.isFinite(createSlipScorer(learned, 'alot')('a lot'))).toBe(true);
    expect(Number.isFinite(createSlipScorer(learned, 'café')('cafe'))).toBe(true);
    expect(Number.isFinite(createSlipScorer(learned, '')('the'))).toBe(true);
  });
});
