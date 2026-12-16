import { issueHash } from '#/core/hash';
import type { WritingIssue } from '#/core/types';

/** A sentence with more words than this is called long. */
export const LONG_SENTENCE_WORDS = 40;
// Enough of the sentence to tell it from others, so an ignored one stays ignored while its end is edited.
const HASHED_LENGTH = 64;

/**
 * Sentences worth splitting. The core has such a rule, but it sees the text in sections cut shorter than the sentences
 * it looks for, so the whole text is read here. Only the first word is marked: an underline below the whole sentence
 * would cover the mistakes in it.
 */
export function findLongSentences(text: string): readonly WritingIssue[] {
  const issues: WritingIssue[] = [];
  let start = 0;
  for (const end of sentenceEnds(text)) {
    const sentence = text.slice(start, end);
    const words = [...sentence.matchAll(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)];
    const [first] = words;
    if (first !== undefined && words.length > LONG_SENTENCE_WORDS) {
      const from = start + first.index;
      const to = from + first[0].length;
      const hash = issueHash('LongSentences', text.slice(from, Math.min(end, from + HASHED_LENGTH)));
      issues.push(Object.freeze({
        id: `${hash}-${from}-${to}`,
        source: 'typecheck',
        ruleId: 'LongSentences',
        range: Object.freeze({ start: from, end: to }),
        category: 'style',
        message: `This sentence has ${words.length} words. Splitting it would make it easier to read.`,
        replacements: Object.freeze([]),
        originalText: first[0],
        issueHash: hash,
      }));
    }
    start = end;
  }
  return Object.freeze(issues);
}

// A full stop inside an abbreviation ("Dr. Smith") ends a sentence here too: that can only miss a long one.
function sentenceEnds(text: string): readonly number[] {
  return [...text.matchAll(/[.!?…]+["'”’)\]]*\s+|\n+/gu)].map((match) => match.index + match[0].length).concat(text.length);
}
