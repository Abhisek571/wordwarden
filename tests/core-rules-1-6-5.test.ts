// @vitest-environment node
import { afterAll, describe, expect, it } from 'vitest';
import { createProductionEngine } from './helpers/production-engine';

const engine = await createProductionEngine('american');
afterAll(async () => {
  await engine.dispose();
});

async function fixesFor(text: string): Promise<readonly (readonly [string, string | undefined])[]> {
  return (await engine.lint(text)).map((issue) => [issue.originalText, issue.replacements[0]] as const);
}

describe('engine rules added in this release', () => {
  it.each([
    ['Everyone have a book.', 'have', 'has'],
    ['I have writed the code.', 'writed', 'written'],
    ['Please bare with me.', 'bare', 'bear'],
    ['It is the holly grail of design.', 'holly', 'holy'],
  ])('fixes %s', async (text, word, fix) => {
    expect(await fixesFor(text)).toContainEqual([word, fix]);
  });

  it.each([
    'We heard him bellow the order.',
    'The bulls bellow a lot at night.',
    'They are responsible about its use.',
    'Everyone have a great day!',
    'The doorframe was painted.',
    'She was instinctually careful.',
  ])('leaves correct English alone: %s', async (text) => {
    expect(await fixesFor(text)).toEqual([]);
  });
});
