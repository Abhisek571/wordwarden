// @vitest-environment node
import { afterAll, describe, expect, it } from 'vitest';
import { createProductionEngine } from './helpers/production-engine';

const engine = await createProductionEngine('american');
afterAll(async () => {
  await engine.dispose();
});

async function flagged(text: string, word: string): Promise<boolean> {
  return (await engine.lint(text)).some((issue) => issue.category === 'spelling' && issue.originalText === word);
}

describe('capitalised words in the middle of a sentence', () => {
  it('leaves a name alone when the closest word is a rare one', async () => {
    expect(await flagged('It features Diana Krall wearing a watch.', 'Krall')).toBe(false);
  });

  it('still flags a slip in a common capitalised word', async () => {
    expect(await flagged('We flew to Amercia last week.', 'Amercia')).toBe(true);
    expect(await flagged('See you on Wensday then.', 'Wensday')).toBe(true);
  });

  it.each([
    ['We drove through Liechtenstien last week.', 'Liechtenstien'],
    ['We went to see Stonehnege at dawn.', 'Stonehnege'],
    ['He studied the Zoroastrain faith for years.', 'Zoroastrain'],
    ['It is a Keynesain idea at heart.', 'Keynesain'],
  ])('flags a slip in a long name the dictionary has: %s', async (text, word) => {
    expect(await flagged(text, word)).toBe(true);
  });
});
