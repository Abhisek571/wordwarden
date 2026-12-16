// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '#/core/settings';
import type { WritingChoices, WordwardenCore } from '#/engines/wordwarden-core';
import { createProductionEngine } from './helpers/production-engine';

let engine: WordwardenCore;
beforeAll(async () => { engine = await createProductionEngine(); }, 60_000);
afterAll(async () => { await engine.dispose(); });

async function rules(text: string, choices: Partial<WritingChoices> = {}): Promise<readonly string[]> {
  const { checks, extraChecks, disabledRules } = DEFAULT_SETTINGS;
  const issues = await engine.lint(text, { choices: { checks, extraChecks, disabledRules, ...choices } });
  return issues.map((issue) => issue.ruleId);
}
const without = (kind: keyof WritingChoices['checks']): Partial<WritingChoices> => (
  { checks: { ...DEFAULT_SETTINGS.checks, [kind]: false } }
);

describe('choosing what is checked', () => {
  it('finds the same with the standard choices as with none', async () => {
    for (const text of ['I recieve a apple , and and it.', 'i met John on monday. We was late']) {
      expect(await rules(text)).toEqual((await engine.lint(text)).map((issue) => issue.ruleId));
    }
  });

  it('leaves out one kind of mistake and keeps the others', async () => {
    const text = 'This is a apple and I recieve it.';
    expect(await rules(text)).toEqual(['AnA', 'SpellCheck']);
    expect(await rules(text, without('spelling'))).toEqual(['AnA']);
    expect(await rules(text, without('grammar'))).toEqual(['SpellCheck']);
  });

  it('does not offer grammar fixes built on a misspelling when spelling is off', async () => {
    const text = 'I has recieve recieve it.';
    const shown = await engine.lint(text);
    const misspelt = shown.filter((issue) => issue.category === 'spelling').map((issue) => issue.range.start);
    expect(misspelt.length).toBeGreaterThan(0);
    const { checks, extraChecks, disabledRules } = DEFAULT_SETTINGS;
    const rest = await engine.lint(text, { choices: { checks: { ...checks, spelling: false }, extraChecks, disabledRules } });
    expect(rest).toEqual(shown.filter((issue) => issue.category !== 'spelling'));
  });

  it('leaves out a rule the writer turned off, from the core or our own', async () => {
    expect(await rules('This is a apple and I recieve it.', { disabledRules: ['AnA'] })).toEqual(['SpellCheck']);
    expect(await rules('I am agree with you.')).toContain('AgreeIsAVerb');
    expect(await rules('I am agree with you.', { disabledRules: ['AgreeIsAVerb'] })).not.toContain('AgreeIsAVerb');
  });

  it('checks the Oxford comma only when asked, and stops again', async () => {
    const text = 'We bought pizza, sushi and tacos.';
    const on = { extraChecks: { oxfordComma: true, longSentences: false } };
    expect(await rules(text)).not.toContain('OxfordComma');
    expect(await rules(text, on)).toContain('OxfordComma');
    // Asked for by name, so it does not need the style switch as well.
    expect(await rules(text, { ...on, ...without('style') })).toContain('OxfordComma');
    expect(await rules(text)).not.toContain('OxfordComma');
    const [issue] = (await engine.lint(text, { choices: { ...DEFAULT_SETTINGS, ...on } })).filter((item) => item.ruleId === 'OxfordComma');
    expect(issue?.replacements).toEqual(['sushi,']);
  });

  it('keeps the muted rules muted while the Oxford comma is on', async () => {
    const on = { extraChecks: { oxfordComma: true, longSentences: false } };
    expect(await rules('Wait... it is not unusual.', on)).toEqual(await rules('Wait... it is not unusual.'));
  });

  it('checks for long sentences only when asked, past the length sections are cut at', async () => {
    const text = `${'The team met on Tuesday and talked about the plan for the new garden, '.repeat(8)}and then they went home.`;
    expect(text.length).toBeGreaterThan(400);
    expect(await rules(text)).not.toContain('LongSentences');
    expect(await rules(text, { extraChecks: { oxfordComma: false, longSentences: true } })).toContain('LongSentences');
  });
});
