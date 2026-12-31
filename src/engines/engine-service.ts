import { isPopularVocabularyWord } from '#/core/popular-vocabulary';
import type { TypeCheckSettings } from '#/core/settings';
import type { EnglishDialect, WritingIssue } from '#/core/types';
import { createWordwardenCore, type WordwardenCore } from './wordwarden-core';

export type EngineService = Readonly<{
  /** Checks text with an engine set up for these settings, building a new one when they changed. */
  lint(text: string, settings: TypeCheckSettings): Promise<readonly WritingIssue[]>;
  /** Sets up the engine for these settings ahead of the first check. */
  warm(settings: TypeCheckSettings): Promise<void>;
}>;

type CurrentEngine = Readonly<{ dialect: EnglishDialect; dictionary: readonly string[]; engine: WordwardenCore }>;

const wordKey = (word: string): string => word.toLocaleLowerCase('en');

/**
 * Words added to the personal dictionary go into the running engine. Removing a word, a word that differs from one
 * already there only in capitals, or another dialect needs a new engine.
 */
function wordsToAdd(current: CurrentEngine, settings: TypeCheckSettings): readonly string[] | null {
  if (settings.dialect !== current.dialect) return null;
  if (current.dictionary.length === settings.dictionary.length &&
    current.dictionary.every((word, index) => word === settings.dictionary[index])) return [];
  const next = new Set(settings.dictionary);
  if (current.dictionary.some((word) => !next.has(word))) return null;
  const previous = new Set(current.dictionary);
  const added = settings.dictionary.filter((word) => !previous.has(word));
  if (added.length === 0) return added;
  const keys = new Set(current.dictionary.map(wordKey));
  for (const word of added) {
    const key = wordKey(word);
    if (keys.has(key) && !isPopularVocabularyWord(word)) return null;
    keys.add(key);
  }
  return added;
}

/**
 * One checking engine for every tab. Each tab used to start its own (about 230 MB each); the background now holds
 * a single one and answers checks one at a time, in the order they arrive.
 */
export function createEngineService(createEngine: () => WordwardenCore = createWordwardenCore): EngineService {
  let current: CurrentEngine | null = null;
  let queue: Promise<void> = Promise.resolve();

  function remember(engine: WordwardenCore, { dialect, dictionary }: TypeCheckSettings): WordwardenCore {
    // Parsed dictionaries are frozen. Snapshot mutable inputs so a caller cannot change the cached contents.
    const words = Object.isFrozen(dictionary) ? dictionary : Object.freeze([...dictionary]);
    current = Object.freeze({ dialect, dictionary: words, engine });
    return engine;
  }

  async function engineFor(settings: TypeCheckSettings): Promise<WordwardenCore> {
    if (current?.dialect === settings.dialect && current.dictionary === settings.dictionary) return current.engine;
    const added = current === null ? null : wordsToAdd(current, settings);
    if (current !== null && added !== null) {
      if (added.length === 0) return remember(current.engine, settings);
      const { engine } = current;
      // An engine that failed halfway through is not used again.
      current = null;
      try {
        await engine.addWords(added);
      } catch (error) {
        await engine.dispose();
        throw error;
      }
      return remember(engine, settings);
    }
    const previous = current;
    current = null;
    await previous?.engine.dispose();
    const engine = createEngine();
    // A failed setup is not remembered, so the next check tries again.
    await engine.setup(settings.dialect, settings.dictionary);
    return remember(engine, settings);
  }

  // An engine whose check failed is not used again: the core may have aborted (see restartCore). One more try with a
  // new engine usually succeeds, since the text that aborted it is skipped from then on.
  async function lintWith(text: string, settings: TypeCheckSettings, retry: boolean): Promise<readonly WritingIssue[]> {
    const engine = await engineFor(settings);
    try {
      return await engine.lint(text, { choices: settings });
    } catch (error) {
      if (current?.engine === engine) current = null;
      // The failed engine has already been evicted. Cleanup must not mask the lint error or prevent recovery.
      await engine.dispose().catch(() => undefined);
      if (!retry) throw error;
      return lintWith(text, settings, false);
    }
  }

  return Object.freeze({
    lint(text: string, settings: TypeCheckSettings): Promise<readonly WritingIssue[]> {
      const result = queue.then(() => lintWith(text, settings, true));
      queue = result.then(() => undefined, () => undefined);
      return result;
    },
    warm(settings: TypeCheckSettings): Promise<void> {
      const result = queue.then(async () => { await engineFor(settings); });
      queue = result.then(() => undefined, () => undefined);
      return result;
    },
  });
}
