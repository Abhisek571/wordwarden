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

  it('keeps ordinary words from displacing part of a place name', async () => {
    expect(await flagged('We visited Ho Chi Minh City last week.', 'Minh')).toBe(false);
    expect(await flagged('We visited Ho Chi Minh city last week.', 'Minh')).toBe(false);
    expect(await flagged('We visited Jeju Island last week.', 'Jeju')).toBe(false);
    expect(await flagged('We crossed the Minh River yesterday.', 'Minh')).toBe(false);
    expect(await flagged('She joined the North Amercia Division.', 'Amercia')).toBe(true);
    expect(await flagged('I read The Quik Brown Fox.', 'Quik')).toBe(true);
  });

  it('recognises a surname after a title without treating a new sentence as a name', async () => {
    expect(await flagged('I spoke to Dr. Krall last week.', 'Krall')).toBe(false);
    expect(await flagged('I spoke to Mr. Minh last week.', 'Minh')).toBe(false);
    expect(await flagged('I left. Wrods matter.', 'Wrods')).toBe(true);
  });

  it.each([
    ['We reviewed the Annual Financial Reprot together.', 'Reprot'],
    ['We reviewed the Annual Finacial Report together.', 'Finacial'],
    ['I visited New York Ctiy Hall last week.', 'Ctiy'],
    ['We discussed the World Healt Organization.', 'Healt'],
  ])('keeps likely typos in titles and names visible in %s', async (text, word) => {
    expect(await flagged(text, word)).toBe(true);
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
