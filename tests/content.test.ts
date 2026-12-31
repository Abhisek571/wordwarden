import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '#/core/settings';
import * as typing from '#/core/typing-stats';
import type { WritingIssue } from '#/core/types';

type Answer = Readonly<{ ok: boolean; issues?: readonly WritingIssue[] }>;

const runtime = vi.hoisted(() => ({
  changed: null as null | ((changes: unknown, area: string) => void),
  deltas: [] as typing.TypingStatsDelta[],
  checkedTexts: [] as string[],
  answer: null as null | ((text: string) => Promise<Answer>),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    runtime: {
      id: 'wordwarden',
      onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      sendMessage: vi.fn(async (request: { type: string; text?: string; delta?: typing.TypingStatsDelta }) => {
        if (request.type === 'settings:get') return { ok: true, settings: DEFAULT_SETTINGS };
        if (request.type === 'typing-stats:add' && request.delta) runtime.deltas.push(request.delta);
        if (request.type !== 'engine:lint') return { ok: true };
        runtime.checkedTexts.push(request.text ?? '');
        return runtime.answer === null ? { ok: true, issues: [] } : runtime.answer(request.text ?? '');
      }),
    },
    storage: {
      onChanged: {
        addListener: (listener: typeof runtime.changed) => { runtime.changed = listener; },
        removeListener: () => { runtime.changed = null; },
      },
    },
  },
}));

const PAST_ONE_CHECK_MS = 400;
let stop: (() => void)[] = [];

function issueFor(text: string, word: string, replacement: string): WritingIssue {
  const start = text.indexOf(word);
  return {
    id: `${word}-${start}`, source: 'core', ruleId: 'SpellCheck', range: { start, end: start + word.length },
    category: 'spelling', message: `Did you mean to spell ${word} this way?`, replacements: [replacement],
    originalText: word, issueHash: word,
  };
}

async function startChecking(): Promise<void> {
  const { startTypeCheck } = await import('../entrypoints/content');
  await startTypeCheck({ abort: () => undefined, onInvalidated: (callback) => { stop.push(callback); } });
}

function field<K extends 'input' | 'textarea' | 'div'>(tag: K, text: string): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (element instanceof HTMLDivElement) {
    element.contentEditable = 'true';
    element.tabIndex = 0;
    element.textContent = text;
  } else {
    (element as HTMLInputElement).value = text;
  }
  // happy-dom lays nothing out, and a field with no box counts as hidden.
  element.getClientRects = () => [new DOMRect(0, 0, 100, 20)] as unknown as DOMRectList;
  document.body.append(element);
  return element;
}

function badgeState(): string | undefined {
  return document.getElementById('typecheck-root')?.dataset.state;
}

beforeEach(() => {
  vi.stubGlobal('defineContentScript', vi.fn());
  vi.useFakeTimers();
  document.body.innerHTML = '';
  runtime.deltas.length = 0;
  runtime.checkedTexts.length = 0;
  runtime.answer = null;
});

afterEach(() => {
  for (const callback of stop) callback();
  stop = [];
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('a field that turns private', () => {
  const changes: readonly [string, (input: HTMLInputElement) => void][] = [
    ['a password field', (input) => { input.type = 'password'; }],
    ['a payment field', (input) => { input.autocomplete = 'cc-number'; }],
    ['a one-time code', (input) => { input.autocomplete = 'one-time-code'; }],
    ['a disabled field', (input) => { input.disabled = true; }],
    ['a read-only field', (input) => { input.readOnly = true; }],
  ];

  it.each(changes)('is not read by a check already waiting: %s', async (_name, change) => {
    await startChecking();
    const input = field('input', 'hunter2 secret');
    input.focus();
    change(input);
    await vi.advanceTimersByTimeAsync(PAST_ONE_CHECK_MS);
    expect(runtime.checkedTexts).toEqual([]);
  });

  it.each(changes)('is not sent by a check waiting for its turn: %s', async (_name, change) => {
    let finishFirst = (): void => undefined;
    runtime.answer = () => new Promise((resolve) => { finishFirst = () => resolve({ ok: true, issues: [] }); });
    await startChecking();
    const input = field('input', 'first text');
    input.focus();
    await vi.advanceTimersByTimeAsync(PAST_ONE_CHECK_MS);
    expect(runtime.checkedTexts).toEqual(['first text']);
    input.value = 'hunter2 secret';
    input.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText' }));
    await vi.advanceTimersByTimeAsync(PAST_ONE_CHECK_MS);
    change(input);
    finishFirst();
    await vi.advanceTimersByTimeAsync(PAST_ONE_CHECK_MS);
    expect(runtime.checkedTexts).toEqual(['first text']);
  });

  it('loses its badge and stays unchecked after "show password"', async () => {
    runtime.answer = async (text) => ({ ok: true, issues: [issueFor(text, 'teh', 'the')] });
    await startChecking();
    const input = field('input', 'teh word');
    input.focus();
    await vi.advanceTimersByTimeAsync(PAST_ONE_CHECK_MS);
    expect(badgeState()).toBe('issues');
    input.type = 'password';
    await vi.advanceTimersByTimeAsync(PAST_ONE_CHECK_MS);
    expect(badgeState()).toBeUndefined();
    input.type = 'text';
    input.value = 'hunter2';
    input.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText' }));
    await vi.advanceTimersByTimeAsync(PAST_ONE_CHECK_MS);
    expect(runtime.checkedTexts).toEqual(['teh word']);
  });
});

describe('a rich editor the page fills in', () => {
  it.each(['input', 'mutation', 'pending'])('defers a hidden tab check until visible (%s)', async (trigger) => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    await startChecking();
    const editor = field('div', 'First version.');
    editor.focus();
    if (trigger !== 'pending') await vi.advanceTimersByTimeAsync(PAST_ONE_CHECK_MS);
    const before = [...runtime.checkedTexts];
    visibility.mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    if (trigger !== 'pending') {
      editor.textContent = 'Second version.';
      if (trigger === 'input') editor.dispatchEvent(new Event('input', { bubbles: true }));
    }
    await vi.advanceTimersByTimeAsync(PAST_ONE_CHECK_MS * 3);
    expect(runtime.checkedTexts).toEqual(before);
    visibility.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(PAST_ONE_CHECK_MS * 3);
    expect(runtime.checkedTexts).toEqual([...before, editor.textContent]);
  });

  it('stops watching the previous field when another takes focus', async () => {
    await startChecking();
    const editor = field('div', 'First field.');
    editor.focus();
    await vi.advanceTimersByTimeAsync(PAST_ONE_CHECK_MS);
    editor.textContent = 'Pending change.';
    await vi.advanceTimersByTimeAsync(1);
    field('textarea', 'Second field.').focus();
    await vi.advanceTimersByTimeAsync(PAST_ONE_CHECK_MS * 3);
    expect(runtime.checkedTexts).toEqual(['First field.', 'Second field.']);
  });

  it('is checked again when it was empty at first', async () => {
    await startChecking();
    const editor = field('div', '');
    editor.focus();
    await vi.advanceTimersByTimeAsync(PAST_ONE_CHECK_MS);
    expect(runtime.checkedTexts).toEqual([]);
    editor.textContent = 'A saved draft.';
    await vi.advanceTimersByTimeAsync(PAST_ONE_CHECK_MS * 3);
    expect(runtime.checkedTexts).toEqual(['A saved draft.']);
  });

  it('is not checked again when only its markup changed', async () => {
    await startChecking();
    const editor = field('div', 'A saved draft.');
    editor.focus();
    await vi.advanceTimersByTimeAsync(PAST_ONE_CHECK_MS);
    editor.innerHTML = '<b>A saved</b> draft.';
    await vi.advanceTimersByTimeAsync(PAST_ONE_CHECK_MS * 3);
    expect(runtime.checkedTexts).toEqual(['A saved draft.']);
  });
});

describe('the marker on the page', () => {
  it('adds the badge by default only once a field is checked', async () => {
    await startChecking();
    expect(document.getElementById('typecheck-root')).toBeNull();
    field('textarea', 'Some text.').focus();
    await vi.advanceTimersByTimeAsync(PAST_ONE_CHECK_MS);
    expect(document.getElementById('typecheck-root')).not.toBeNull();
  });
});

describe('typing accuracy in a reused message field', () => {
  it.each([
    { [typing.TYPING_STATS_KEY]: { oldValue: { characters: 10 } } },
    { 'typecheck.settings.v1': { newValue: { ...DEFAULT_SETTINGS, typingStats: false } } },
  ])('discards pending counts on removal or opt-out (%#)', async (changes) => {
    await startChecking();
    const box = field('textarea', 'one');
    box.focus();
    vi.spyOn(typing, 'typedCharacterCount').mockReturnValue(3);
    box.dispatchEvent(new InputEvent('input', { bubbles: true, data: 'one', inputType: 'insertText' }));
    runtime.changed?.(changes, 'local');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(runtime.deltas).toEqual([]);
  });

  it('counts a typo once per message even when the same word returns at the same offset', async () => {
    await startChecking();
    const box = field('textarea', '');
    box.focus();
    vi.spyOn(typing, 'typedCharacterCount').mockImplementation((event) =>
      event instanceof InputEvent ? event.data?.length ?? 0 : 0);
    runtime.answer = async (text) => ({ ok: true, issues: [issueFor(text, 'wrods', 'words')] });
    async function type(text: string): Promise<void> {
      box.value += text;
      box.setSelectionRange(box.value.length, box.value.length);
      box.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }));
      await vi.advanceTimersByTimeAsync(PAST_ONE_CHECK_MS);
    }
    await type('wrods ');
    await type('a');
    box.value = '';
    box.dispatchEvent(new Event('input', { bubbles: true }));
    await vi.advanceTimersByTimeAsync(PAST_ONE_CHECK_MS);
    await type('wrods ');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(runtime.deltas).toMatchObject([{ characters: 13, mistakes: 2 }]);
  });
});
