import { describe, expect, it } from 'vitest';
import { ruleName } from '#/core/rule-names';

describe('rule names shown to the writer', () => {
  it('turns a rule id into plain words', () => {
    expect(ruleName('RepeatedWords')).toBe('Repeated words');
    expect(ruleName('SentenceEndingPunctuation')).toBe('Sentence ending punctuation');
    expect(ruleName('HTMLNames')).toBe('HTML names');
  });

  it('writes out the ids that do not read well on their own', () => {
    expect(ruleName('AnA')).toBe('“a” or “an”');
    expect(ruleName('YoureWelcome')).toBe('“you’re welcome”');
    expect(ruleName('OxfordComma')).toBe('Oxford comma');
  });
});
