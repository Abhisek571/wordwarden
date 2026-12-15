export type HistoryRow = Readonly<{
  version: string; date: string; splitVersion?: number; wordwarden: Readonly<Record<string, number>>;
}>;
export type MeasuredRelease = Readonly<{ version: string; date: string; scores: Readonly<Record<string, number>> }>;
export type ReleasePoint = Readonly<{
  from: string;
  to: string;
  date: string;
  scores: Readonly<Record<string, number>>;
  changes: Readonly<Record<string, number | null>>;
}>;

export declare const MAX_POINTS: number;
export declare function measuredReleases(rows: readonly HistoryRow[]): readonly MeasuredRelease[];
export declare function releasePoints(rows: readonly HistoryRow[]): readonly ReleasePoint[];
