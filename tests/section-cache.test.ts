// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Checker } from '../core/dist/wordwarden_core.js';
import { createProductionEngine } from './helpers/production-engine';

// The sections the engine keeps at least, however short the last text was.
const SMALLEST_CACHE = 256;

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the cache of checked sections', () => {
  it('lets go of a long document once a short one is being written', async () => {
    const engine = await createProductionEngine('american');
    try {
      const paragraphs = Array.from({ length: 4_000 }, (_, index) => `Paragraph number ${index} is about nothing much.`);
      const check = vi.spyOn(Checker.prototype, 'check');
      await engine.lint(paragraphs.join('\n\n'));
      const sections = check.mock.calls.length;
      await engine.lint('A short note.');
      check.mockClear();
      await engine.lint(paragraphs.join('\n\n'));
      expect(check.mock.calls.length).toBeGreaterThanOrEqual(sections - SMALLEST_CACHE);
      check.mockClear();
      await engine.lint(paragraphs.join('\n\n'));
      expect(check).not.toHaveBeenCalled();
    } finally {
      await engine.dispose();
    }
  }, 120_000);
});
