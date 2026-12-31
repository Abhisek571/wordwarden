// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { findConfusedWords } from '#/engines/confused-words';
import { EMPTY_WORD_PAIRS, type WordPairs } from '#/engines/word-pairs';
import type { WordwardenCore } from '#/engines/wordwarden-core';
import { createProductionEngine } from './helpers/production-engine';

let engine: WordwardenCore;
let pairs: WordPairs;
const observeContext = vi.fn();

beforeAll(async () => {
  engine = await createProductionEngine('american', (ranker) => {
    pairs = ranker.wordPairs;
    return {
      ...ranker,
      rank(token, candidates, context) {
        observeContext(token, context);
        return ranker.rank(token, candidates, context);
      },
    };
  });
}, 60_000);

afterAll(async () => {
  await engine.dispose();
});

describe('real words in a strong grammatical context', () => {
  it.each([
    ['I will meat you next week.', 'meet'],
    ['I will meat you tomorrow.', 'meet'],
    ['We can sea you tonight.', 'see'],
    ['I will meat you Monday.', 'meet'],
  ])('fixes the verb without changing the object in %s', async (text, replacement) => {
    const issues = await engine.lint(text);
    expect(issues.map((issue) => issue.replacements[0])).toEqual([replacement]);
    const fixed = text.replace(/meat|sea/u, replacement);
    expect(await engine.lint(fixed)).toEqual([]);
  });

  it.each([
    'I met you last month.',
    'Can I call you next Friday?',
    'I will meet you next door.',
    'I will meet you next to the car.',
  ])('keeps the object pronoun in %s', async (text) => {
    expect(await engine.lint(text)).toEqual([]);
  });

  it.each([
    'Give me you last name.',
    'Give me you next appointment.',
    'Please send me you Monday schedule.',
    'Please send me you next week’s schedule.',
    'You Monday schedule is full.',
  ])('keeps the possessive correction in %s', async (text) => {
    const [issue] = await engine.lint(text);
    expect(issue?.originalText.toLowerCase()).toBe('you');
    expect(issue?.replacements[0]?.toLowerCase()).toBe('your');
  });

  it.each([
    ['I will meat you at the station.', 'meat', 'meet'],
    ['She can meat the client today.', 'meat', 'meet'],
    ['We could sea the mountains.', 'sea', 'see'],
    ['I can sea you.', 'sea', 'see'],
    ['I wood like a coffee.', 'wood', 'would'],
    ['They wood have finished.', 'wood', 'would'],
    ['I walked form home to work.', 'form', 'from'],
    ['She drove form the office.', 'form', 'from'],
    ['We came form the station.', 'form', 'from'],
  ])('suggests the right word first in %s', async (text, original, replacement) => {
    const issues = await engine.lint(text);
    const issue = issues.find((item) => item.originalText === original);
    expect(issue?.replacements[0]).toBe(replacement);
    expect(findConfusedWords(text, EMPTY_WORD_PAIRS)).toEqual([]);
  });

  it.each([
    'I will meet you there.',
    'Will meat be served?',
    'Will meat you froze last year still taste good?',
    'Can meat you buy at the market be safely frozen?',
    'The returned form the clerk signed was illegible.',
    'Please return this form. The next one is ready.',
    'The question is, can meat you buy here be frozen?',
    'We can meat for the winter.',
    'I prefer fish to meat with rice.',
    'Why can sea lions dive so deep?',
    'How far can sea ice spread?',
    'I can see you.',
    'I gave you wood like this last time.',
    'We cut the wood by hand.',
    'Please fill in the form today.',
    'Please give the travel form to her.',
    'The application form is ready.',
    'They will form the new team tomorrow.',
    'We walked from home to work.',
    'We saw a letter. Form the groups now.',
    'I got a letter.\nForm my group.',
    'I got a letter\nForm my group.',
    'I will meat\nyou at noon.',
    'We\ncould sea the mountains.',
  ])('leaves %s alone', (text) => {
    expect(findConfusedWords(text, pairs)).toEqual([]);
  });
});

describe('spelling with a missing first letter', () => {
  it('uses only neighbours on the same line to rank a typo', async () => {
    observeContext.mockClear();
    await engine.lint('They came\nfom\nthe station.');
    expect(observeContext).toHaveBeenCalledWith('fom', {});
    await engine.lint('They came\tfom the station.');
    expect(observeContext).toHaveBeenCalledWith('fom', { previous: 'came', next: 'the' });
  });

  it.each([
    ['I am working rom home.', 'rom', 'from'],
    ['I ook forward to seeing you.', 'ook', 'look'],
  ])('uses both neighbours in %s', async (text, token, expected) => {
    const issue = (await engine.lint(text)).find((item) => item.originalText === token);
    expect(issue?.replacements[0]).toBe(expected);
  });
});

describe('punctuation after a complete word', () => {
  it.each([
    ['Did you send the report', 'report?'],
    ['Have you checked the new design', 'design?'],
    ['Please send the file', 'file.'],
    ['We closed the support ticket', 'ticket.'],
    ['We received the request', 'request.'],
    ['Can you see the message', 'message?'],
    ['Please confirm the deadline', 'deadline.'],
    ['We met at the station', 'station.'],
  ])('recognises the final word in %s', async (text, replacement) => {
    const issues = await engine.lint(text);
    expect(issues).toMatchObject([{ ruleId: 'SentenceEndingPunctuation', replacements: [replacement] }]);
    expect(await engine.lint(text + replacement.slice(-1))).toEqual([]);
  });

  it.each(['Did you send the repo', 'We received the requ', 'We met at the statio'])(
    'waits for the rest of the word in %s', async (text) => {
      expect((await engine.lint(text)).some((issue) => issue.ruleId === 'SentenceEndingPunctuation')).toBe(false);
    },
  );
});

describe('developer and gaming vocabulary', () => {
  it.each([
    'We use camelCase and PascalCase in our code.',
    'I installed esbuild and virtualenv.',
    'I play Fortnite and Valorant.',
    'I saved a loadout and edited two loadouts.',
    'The modlist has a new questline.',
    'The modpack adds new questlines.',
    'The modlists use several modpacks.',
  ])('leaves the technical words in %s alone', async (text) => {
    expect((await engine.lint(text)).filter((issue) => issue.category === 'spelling')).toEqual([]);
  });

  it('keeps common misspellings visible beside technical terms', async () => {
    const issues = await engine.lint('I updated the modlist and recieved a mesage.');
    expect(issues.find((issue) => issue.originalText === 'recieved')?.replacements[0]).toBe('received');
    expect(issues.find((issue) => issue.originalText === 'mesage')?.replacements[0]).toBe('message');
  });
});
