import { describe, expect, it } from 'vitest';
import { LONG_SENTENCE_WORDS, findLongSentences } from '#/engines/long-sentences';

const words = (count: number): string => Array.from({ length: count }, (_, index) => `word${index}`).join(' ');

describe('long sentences', () => {
  it('flags the first word of a sentence over the limit', () => {
    const before = 'Short one. ';
    const text = `${before}${words(LONG_SENTENCE_WORDS + 1)}. Another short one.`;
    const issues = findLongSentences(text);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      ruleId: 'LongSentences', category: 'style', originalText: 'word0', replacements: [],
      range: { start: before.length, end: before.length + 5 },
    });
    expect(issues[0]?.message).toContain(String(LONG_SENTENCE_WORDS + 1));
  });

  it('leaves a sentence at the limit alone', () => {
    expect(findLongSentences(`${words(LONG_SENTENCE_WORDS)}.`)).toEqual([]);
  });

  it('counts each line on its own, so a list is not one long sentence', () => {
    expect(findLongSentences(`${words(30)}\n${words(30)}`)).toEqual([]);
  });

  it('finds a long sentence however long the text around it is', () => {
    const text = `${'Short one here. '.repeat(60)}${words(60)}! ${'Short one here. '.repeat(60)}`;
    expect(findLongSentences(text)).toHaveLength(1);
  });

  it('keeps the same hash while the rest of the text changes, so ignoring it lasts', () => {
    const long = `${words(50)}.`;
    expect(findLongSentences(`Hello there. ${long}`)[0]?.issueHash).toBe(findLongSentences(long)[0]?.issueHash);
  });
});
