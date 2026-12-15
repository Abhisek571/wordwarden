// @vitest-environment node
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { Checker, Dialect, initSync } from '../core/dist/wordwarden_core.js';

type Finding = Readonly<{ rule: string; start: number; end: number; kind: string; suggestions: readonly string[] }>;

// The engine and the JavaScript that loads it are built together into core/dist by scripts/build-core.mjs.
initSync({ module: readFileSync(new URL('../core/dist/wordwarden_core_bg.wasm', import.meta.url)) });

const checkers: Checker[] = [];
function checker(): Checker {
  const next = new Checker(Dialect.American);
  checkers.push(next);
  return next;
}
afterEach(() => {
  for (const used of checkers.splice(0)) used.free();
});

describe('bundled Wordwarden core engine', () => {
  it('loads with its JavaScript and checks text', () => {
    const findings = checker().check('This is a apple.') as readonly Finding[];
    expect(findings).toContainEqual(expect.objectContaining({ rule: 'AnA', start: 8, end: 9, suggestions: ['an'] }));
  });

  it('gives positions in UTF-16 code units, as JavaScript strings count them', () => {
    const text = '😀 This is a apple.';
    const findings = checker().check(text) as readonly Finding[];
    const anA = findings.find((finding) => finding.rule === 'AnA');
    expect(anA).toBeDefined();
    expect(text.slice(anA?.start, anA?.end)).toBe('a');
  });

  it('keeps added words and rule settings', () => {
    const core = checker();
    const spelling = (): readonly Finding[] => (core.check('I met Zqxvbe today.') as readonly Finding[])
      .filter((finding) => finding.kind === 'Spelling');
    expect(spelling()).toHaveLength(1);
    core.add_words(['Zqxvbe']);
    expect(spelling()).toHaveLength(0);
    core.set_rules({ AnA: false });
    expect((core.check('This is a apple.') as readonly Finding[]).some((finding) => finding.rule === 'AnA')).toBe(false);
  });

  it('refuses words that are not a list of strings, and stays usable and unchanged', () => {
    const core = checker();
    const rules = (text: string): readonly string[] => (core.check(text) as readonly Finding[]).map((finding) => finding.rule);
    for (const words of [['Zqxvbe', null], [1], 'Zqxvbe', null, undefined, 5, {}, new Set(['Zqxvbe'])]) {
      expect(() => core.add_words(words as string[]), String(words)).toThrow(Error);
      expect(rules('I met Zqxvbe, a apple.')).toEqual(['AnA', 'SpellCheck']);
    }
    core.add_words(['Zqxvbe']);
    expect(rules('I met Zqxvbe, a apple.')).toEqual(['AnA']);
  });

  it('refuses rule settings that are not true or false, and keeps the settings it had', () => {
    const core = checker();
    core.set_rules({ AnA: false });
    for (const rules of ['AnA', null, undefined, 5, { AnA: 1 }, { AnA: true, SpellCheck: 'no' }]) {
      expect(() => core.set_rules(rules), String(rules)).toThrow(Error);
      expect(core.check('This is a apple.')).toEqual([]);
    }
    core.set_rules({ AnA: true });
    expect(core.check('This is a apple.')).toHaveLength(1);
  });

  // The automaton for a word of 54,611 characters was too large for the engine's memory, which aborted it.
  it('checks very long words quickly, and text after them', () => {
    const core = checker();
    for (const word of ['a'.repeat(54_610), 'a'.repeat(54_611), 'A'.repeat(60_000), `0x${'f'.repeat(50_000)}`]) {
      const spelling = (core.check(`See ${word} here.`) as readonly Finding[]).filter((finding) => finding.rule === 'SpellCheck');
      expect(spelling).toContainEqual(expect.objectContaining({ suggestions: [] }));
    }
    expect(core.check('This is a apple.')).toHaveLength(1);
  });

  it('finds the same in a text whatever it checked before', () => {
    const sentence = 'I need be able to clone receiver.';
    const quoted = `\u201c${sentence}\u201d`;
    const rules = (core: Checker, text: string): readonly string[] => (
      (core.check(text) as readonly Finding[]).map((finding) => finding.rule)
    );
    for (const texts of [[quoted, sentence], [sentence, quoted]]) {
      const core = checker();
      for (const text of texts) expect(rules(core, text), text).toEqual(text === sentence ? ['MissingTo'] : []);
    }
  });
});
