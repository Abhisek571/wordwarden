import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TYPING_BESTS_KEY } from '#/core/typing-stats';

const storage = vi.hoisted(() => ({
  local: { get: vi.fn(), set: vi.fn(), remove: vi.fn() },
  session: { remove: vi.fn() },
  onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
}));
vi.mock('wxt/browser', () => ({ browser: { storage } }));
vi.mock('../entrypoints/content', () => ({ startTypeCheck: async () => undefined }));

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  let pending = Promise.resolve();
  vi.stubGlobal('navigator', {
    language: 'en-US',
    locks: {
      request: (key: string, operation: () => Promise<void>) => {
        expect(key).toBe(TYPING_BESTS_KEY);
        const result = pending.then(operation);
        pending = result.catch(() => undefined);
        return result;
      },
    },
  });
  storage.local.get.mockResolvedValue({ [TYPING_BESTS_KEY]: { time: 2000 } });
  storage.local.set.mockResolvedValue(undefined);
  document.body.innerHTML = '<p id="playground-status"></p><span data-best="time"></span><button data-action="reset-bests"></button>';
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

it('drops legacy bests in an open test tab when Settings deletes them', async () => {
  await import('../entrypoints/playground/main');
  const best = document.querySelector('[data-best="time"]');
  expect(best?.textContent).toBe('0:02.0');
  const onChanged = storage.onChanged.addListener.mock.calls[0]?.[0];
  expect(onChanged).toBeTypeOf('function');
  onChanged({ [TYPING_BESTS_KEY]: { oldValue: { time: 2000 } } }, 'local');
  expect(best?.textContent).toBe('–');
});

it('reports a failed initial read without exposing the storage error', async () => {
  storage.local.get.mockRejectedValueOnce(new Error('internal reason'));
  await import('../entrypoints/playground/main');
  expect(document.querySelector('#playground-status')?.textContent).toBe('Wordwarden could not load your typing test records.');
});

it('shows a failed reset and keeps the saved value visible', async () => {
  storage.local.set.mockRejectedValueOnce(new Error('quota'));
  vi.stubGlobal('confirm', () => true);
  await import('../entrypoints/playground/main');
  document.querySelector('button')?.click();
  await vi.waitFor(() => expect(document.querySelector('#playground-status')?.textContent).toContain('could not save'));
  expect(document.querySelector('[data-best="time"]')?.textContent).toBe('0:02.0');
});

it('keeps both tabs’ results and starts from zero after deletion', async () => {
  const { saveTestResult } = await import('../entrypoints/playground/records');
  const { clearSettings } = await import('#/core/storage');
  let stored: Record<string, unknown> = {};
  storage.local.get.mockImplementation(async () => stored);
  storage.local.set.mockImplementation(async (value) => { stored = value; });
  storage.local.remove.mockImplementation(async () => { stored = {}; });
  const result = { time: 3000, wpm: null, accuracy: 95, mistakes: 1 };
  await Promise.all([saveTestResult(result), saveTestResult({ ...result, time: 2000 })]);
  expect(stored[TYPING_BESTS_KEY]).toMatchObject({ best: { time: 2000 }, total: { time: { count: 2, sum: 5000 } } });
  await Promise.all([saveTestResult(result), clearSettings(), saveTestResult(result)]);
  expect(stored[TYPING_BESTS_KEY]).toMatchObject({ best: { time: 3000 }, total: { time: { count: 1, sum: 3000 } } });
});

it('hides empty history and shows it when a test is saved in another tab', async () => {
  const panel = document.createElement('details');
  panel.id = 'history';
  document.body.append(panel);
  storage.local.get.mockResolvedValueOnce({});
  await import('../entrypoints/playground/main');
  expect(panel.hidden).toBe(true);
  const changed = storage.onChanged.addListener.mock.calls[0]?.[0];
  changed({ [TYPING_BESTS_KEY]: { newValue: { best: { time: 3000 } } } }, 'local');
  expect(panel.hidden).toBe(false);
  changed({ [TYPING_BESTS_KEY]: { newValue: { best: {}, total: {} } } }, 'local');
  expect(panel.hidden).toBe(true);
});
