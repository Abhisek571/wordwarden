import { browser } from 'wxt/browser';
import { withTestRecordsLock } from '#/core/storage';
import { TYPING_BESTS_KEY } from '#/core/typing-stats';

export const RECORD_KEYS = Object.freeze(['time', 'wpm', 'accuracy', 'mistakes'] as const);
export type RecordKey = (typeof RECORD_KEYS)[number];
type Total = Readonly<{ sum: number; count: number }>;
type Records = Readonly<{ best: Partial<Record<RecordKey, number>>; total: Partial<Record<RecordKey, Total>> }>;
type TestResult = Readonly<Record<RecordKey, number | null>>;
const LOWER_IS_BETTER: ReadonlySet<RecordKey> = new Set(['time', 'mistakes']);

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/** Read current records, legacy flat bests or a removed storage entry. */
export function parseRecords(value: unknown): Records {
  if (typeof value !== 'object' || value === null) return { best: {}, total: {} };
  const record = value as Partial<Record<'best' | 'total', Record<string, unknown>>>;
  const best: Partial<Record<RecordKey, number>> = {};
  const total: Partial<Record<RecordKey, Total>> = {};
  for (const key of RECORD_KEYS) {
    const bestValue = record.best?.[key] ?? (value as Record<string, unknown>)[key];
    if (isCount(bestValue)) best[key] = bestValue;
    const previous = record.total?.[key] as Partial<Total> | undefined;
    if (isCount(previous?.sum) && isCount(previous?.count)) {
      total[key] = { sum: previous.sum, count: previous.count };
    }
  }
  return { best, total };
}

function addResult(records: Records, result: TestResult): Records {
  const best = { ...records.best };
  const total = { ...records.total };
  for (const key of RECORD_KEYS) {
    const value = result[key];
    if (value === null) continue;
    const old = best[key];
    if (old === undefined || (LOWER_IS_BETTER.has(key) ? value < old : value > old)) best[key] = value;
    const sum = total[key] ?? { sum: 0, count: 0 };
    total[key] = { sum: sum.sum + value, count: sum.count + 1 };
  }
  return { best, total };
}

/** Save a completed test against the latest records, or reset them when passed null. */
export function saveTestResult(result: TestResult | null): Promise<void> {
  return withTestRecordsLock(async () => {
    const stored = result === null ? undefined : (await browser.storage.local.get(TYPING_BESTS_KEY))[TYPING_BESTS_KEY];
    const records = parseRecords(stored);
    await browser.storage.local.set({ [TYPING_BESTS_KEY]: result === null ? records : addResult(records, result) });
  });
}
