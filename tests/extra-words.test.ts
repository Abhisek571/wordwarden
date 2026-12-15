// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { WritingIssue } from '#/core/types';
import { createProductionEngine, readBundledExtraWords } from './helpers/production-engine';

function spellingIssuesFor(issues: readonly WritingIssue[], text: string): readonly WritingIssue[] {
  return issues.filter((issue) => issue.category === 'spelling' && issue.originalText === text);
}

describe('bundled extra words (SCOWL size 70)', () => {
  it('ships a sorted list of plain lower-case words for each dialect', async () => {
    for (const dialect of ['american', 'british', 'canadian', 'australian'] as const) {
      const words = await readBundledExtraWords(dialect);
      expect(words.length).toBeGreaterThan(4000);
      expect(words).toEqual([...words].sort());
      expect(words.every((word) => /^[a-z]{3,}$/u.test(word))).toBe(true);
    }
  });

  it('leaves out words that only another variety of English spells that way', async () => {
    for (const [dialect, foreign] of [
      ['american', ['coloured']], ['british', ['counselor', 'honor', 'mold']],
      ['canadian', ['counselor', 'honor', 'mold']], ['australian', ['counselor', 'honor', 'mold']],
    ] as const) {
      const words = new Set(await readBundledExtraWords(dialect));
      expect(foreign.filter((word) => words.has(word)), dialect).toEqual([]);
    }
  });

  it('flags the American spelling for a British writer, with the British one as the fix', async () => {
    const engine = await createProductionEngine('british');
    try {
      const issues = await engine.lint('It was an honor to see you.');
      expect(spellingIssuesFor(issues, 'honor')[0]?.replacements[0]).toBe('honour');
    } finally {
      await engine.dispose();
    }
  }, 60_000);

  it('stops flagging less common words while still catching misspellings', async () => {
    const engine = await createProductionEngine('american');
    try {
      const issues = await engine.lint('The storyline of the matchup read like a wrogn accelerometer trace from Wembley.');
      expect(spellingIssuesFor(issues, 'storyline')).toEqual([]);
      expect(spellingIssuesFor(issues, 'matchup')).toEqual([]);
      expect(spellingIssuesFor(issues, 'accelerometer')).toEqual([]);
      expect(spellingIssuesFor(issues, 'Wembley')).toEqual([]);
      expect(spellingIssuesFor(issues, 'wrogn')).toHaveLength(1);
    } finally {
      await engine.dispose();
    }
  }, 60_000);
});
