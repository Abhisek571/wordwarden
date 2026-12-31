import { describe, expect, it } from 'vitest';
import {
  isCapitalsWord,
  POPULAR_VOCABULARY,
  isPopularVocabularyWord,
  mergePopularVocabulary,
  popularVocabularyKeys,
} from '#/core/popular-vocabulary';

describe('popular vocabulary', () => {
  it('contains a small deterministic set of valid canonical single-token entries', () => {
    expect(POPULAR_VOCABULARY).toEqual([
      'Airbnb', 'Android', 'camelCase', 'ChatGPT', 'Docker', 'esbuild', 'Fortnite',
      'GitHub', 'GitLab', 'GraphQL', 'iOS', 'iPad', 'iPhone', 'Kubernetes', 'LinkedIn',
      'loadout', 'loadouts', 'macOS', 'modlist', 'modlists', 'modpack', 'modpacks',
      'MongoDB', 'Netflix', 'OK', 'OpenAI', 'PascalCase', 'PostgreSQL', 'questline',
      'questlines', 'Shopify', 'SpaceX', 'Spotify', 'TikTok', 'TypeScript', 'Valorant',
      'virtualenv', 'WhatsApp', 'YouTube',
    ]);
    expect(popularVocabularyKeys).toEqual([...popularVocabularyKeys].sort());
    expect(new Set(popularVocabularyKeys).size).toBe(popularVocabularyKeys.length);
    expect(POPULAR_VOCABULARY.every((word) => /^\p{L}[\p{L}\p{N}]*$/u.test(word))).toBe(true);
  });

  it('recognizes words written in capitals', () => {
    for (const word of ['SDE', 'FOMOD', "SDE's", 'SDE’s', 'MP3']) expect(isCapitalsWord(word)).toBe(true);
    for (const word of ['I', 'Serana', 'teh', 'iOS', '3D']) expect(isCapitalsWord(word)).toBe(false);
  });

  it('merges personal words without mutation and keeps curated canonical casing', () => {
    const variants = POPULAR_VOCABULARY.flatMap((word) => [word.toLowerCase(), word.toUpperCase()]);
    const personal = Object.freeze([...variants, 'ExampleWord']);
    const merged = mergePopularVocabulary(personal);

    expect(merged).toEqual([...POPULAR_VOCABULARY, 'ExampleWord']);
    expect(personal).toEqual([...variants, 'ExampleWord']);
    expect(Object.isFrozen(merged)).toBe(true);
  });

  it('recognizes only exact case-insensitive curated tokens', () => {
    for (const word of POPULAR_VOCABULARY) {
      expect(isPopularVocabularyWord(word.toLowerCase())).toBe(true);
      expect(isPopularVocabularyWord(word.toUpperCase())).toBe(true);
      expect(isPopularVocabularyWord(`${word}x`)).toBe(false);
    }
    expect(isPopularVocabularyWord('apple')).toBe(false);
  });
});
