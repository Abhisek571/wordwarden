export type RankCaseLine = Readonly<{
  set: string;
  misspelling: string;
  targets: readonly string[];
  candidates: readonly Readonly<{ word: string; tier: number; signals: Readonly<Record<string, number>> }>[];
}>;

export declare function readRankCases(path: string): RankCaseLine[];
export declare function tunePairs(
  cases: readonly Pick<RankCaseLine, 'misspelling' | 'targets'>[],
): (readonly [typed: string, right: string])[];
