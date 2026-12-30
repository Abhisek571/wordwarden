// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findConfusedWords } from '#/engines/confused-words';
import { EMPTY_WORD_PAIRS, type WordPairs } from '#/engines/word-pairs';
import type { WordwardenCore } from '#/engines/wordwarden-core';
import { createProductionEngine } from './helpers/production-engine';

let engine: WordwardenCore;
let pairs: WordPairs;

beforeAll(async () => {
  engine = await createProductionEngine('american', (ranker) => {
    pairs = ranker.wordPairs;
    return ranker;
  });
}, 60_000);

afterAll(async () => {
  await engine.dispose();
});

describe('real words in a strong grammatical context', () => {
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
  ])('leaves %s alone', (text) => {
    expect(findConfusedWords(text, pairs)).toEqual([]);
  });
});

describe('spelling with a missing first letter', () => {
  it.each([
    ['I am working rom home.', 'rom', 'from'],
    ['I ook forward to seeing you.', 'ook', 'look'],
  ])('uses both neighbours in %s', async (text, token, expected) => {
    const issue = (await engine.lint(text)).find((item) => item.originalText === token);
    expect(issue?.replacements[0]).toBe(expected);
  });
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
