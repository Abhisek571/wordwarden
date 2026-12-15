export type Split = 'tune' | 'holdout';
export type SplitRow = Readonly<{
  misspelling: string;
  targets: readonly string[];
  split: Split | 'mixed-targets' | 'conflicting-input';
}>;

export declare const SPLIT_VERSION: number;
export declare function comparisonKey(word: string): string;
export declare function splitFor(key: string): Split;
export declare function splitMisspellingLists(
  sources: Readonly<Record<string, string>>,
): Readonly<Record<string, readonly SplitRow[]>>;
export declare function overlapBetweenHalves(
  rows: readonly SplitRow[],
): Readonly<{ targets: readonly string[]; misspellings: readonly string[] }>;
