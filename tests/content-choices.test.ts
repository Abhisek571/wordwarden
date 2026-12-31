import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, mergeSettings, type TypeCheckSettings } from '#/core/settings';
import type { WritingIssue } from '#/core/types';

const runtime = vi.hoisted(() => ({
  settings: null as unknown as TypeCheckSettings,
  issues: [] as readonly WritingIssue[],
  checks: 0,
  changed: null as null | ((changes: unknown, area: string) => void),
}));

vi.mock('wxt/browser', () => ({
  browser: {
    runtime: {
      id: 'wordwarden',
      onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      sendMessage: vi.fn(async (request: { type: string; patch?: Partial<TypeCheckSettings> }) => {
        if (request.type === 'settings:get') return { ok: true, settings: runtime.settings };
        if (request.type === 'settings:update') {
          runtime.settings = mergeSettings(runtime.settings, request.patch ?? {});
          return { ok: true, settings: runtime.settings };
        }
        if (request.type !== 'engine:lint') return { ok: true };
        runtime.checks += 1;
        return { ok: true, issues: runtime.issues };
      }),
    },
    storage: {
      onChanged: {
        addListener: vi.fn((listener: (changes: unknown, area: string) => void) => { runtime.changed = listener; }),
        removeListener: vi.fn(),
      },
    },
  },
}));

const TEXT = 'We bought pizza, sushi and tacos.';
const PAST_ONE_CHECK_MS = 400;
let shadow: ShadowRoot | null = null;
let stop: (() => void)[] = [];

function issueOf(ruleId: string, word: string): WritingIssue {
  const start = TEXT.indexOf(word);
  return {
    id: ruleId, source: 'core', ruleId, range: { start, end: start + word.length }, category: 'style', message: 'A rule.',
    replacements: [`${word},`], originalText: word, issueHash: ruleId,
  };
}

async function checkField(settings: Partial<TypeCheckSettings>): Promise<HTMLTextAreaElement> {
  runtime.settings = mergeSettings(DEFAULT_SETTINGS, settings);
  const { startTypeCheck } = await import('../entrypoints/content');
  await startTypeCheck({ abort: () => undefined, onInvalidated: (callback) => { stop.push(callback); } });
  const area = document.createElement('textarea');
  area.value = TEXT;
  area.getClientRects = () => [new DOMRect(0, 0, 300, 100)] as unknown as DOMRectList;
  document.body.append(area);
  area.focus();
  await vi.advanceTimersByTimeAsync(PAST_ONE_CHECK_MS);
  return area;
}

async function change(patch: Partial<TypeCheckSettings>): Promise<void> {
  runtime.settings = mergeSettings(runtime.settings, patch);
  runtime.changed?.({ 'typecheck.settings.v1': { newValue: runtime.settings } }, 'local');
  await vi.advanceTimersByTimeAsync(PAST_ONE_CHECK_MS);
}

function openSuggestion(area: HTMLTextAreaElement, word: string): void {
  area.selectionStart = area.selectionEnd = TEXT.indexOf(word) + 1;
  area.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowLeft', bubbles: true, composed: true }));
}

async function choose(action: string): Promise<void> {
  const button = shadow?.querySelector<HTMLButtonElement>(`[data-testid="${action}"]`);
  if (!button) throw new Error(`Missing suggestion action: ${action}`);
  button.click();
  await vi.advanceTimersByTimeAsync(PAST_ONE_CHECK_MS);
}

function badge(): Element | null {
  return shadow?.querySelector('[data-testid="status-badge"]') ?? null;
}

beforeEach(() => {
  vi.stubGlobal('defineContentScript', vi.fn());
  vi.useFakeTimers();
  document.body.innerHTML = '';
  runtime.checks = 0;
  runtime.issues = [];
  const attachShadow = Element.prototype.attachShadow;
  vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function (this: Element, init: ShadowRootInit) {
    shadow = attachShadow.call(this, { ...init, mode: 'open' });
    return shadow;
  });
  vi.spyOn(Range.prototype, 'getClientRects')
    .mockReturnValue([new DOMRect(10, 10, 40, 18)] as unknown as DOMRectList);
});

afterEach(() => {
  for (const callback of stop) callback();
  stop = [];
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('where the page is checked', () => {
  it('leaves a site that is not listed alone, and starts once it is added', async () => {
    const area = await checkField({ siteMode: 'listed' });
    expect(runtime.checks).toBe(0);
    await change({ listedSites: [location.hostname] });
    area.blur();
    area.focus();
    await vi.advanceTimersByTimeAsync(PAST_ONE_CHECK_MS);
    expect(runtime.checks).toBeGreaterThan(0);
  });
});

describe('clicking an underlined word', () => {
  it('opens its card without any help from hovering', async () => {
    runtime.issues = [issueOf('RepeatedWords', 'pizza')];
    const area = await checkField({ openSuggestions: 'click' });
    area.selectionStart = area.selectionEnd = TEXT.indexOf('pizza') + 1;
    const click = new PointerEvent('pointerup', { bubbles: true, composed: true });
    area.dispatchEvent(click);
    // Browsers empty the path once the event is over; happy-dom keeps it.
    vi.spyOn(click, 'composedPath').mockReturnValue([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(shadow?.querySelector('[data-testid="issue-popover"]')).not.toBeNull();
  });
});

describe('changing what is checked', () => {
  it.each([
    ['a kind of mistake', { checks: { ...DEFAULT_SETTINGS.checks, style: false } }],
    ['an extra check', { extraChecks: { oxfordComma: true, longSentences: false } }],
    ['a rule', { disabledRules: ['AnA'] }],
  ])('checks the open field again after switching %s', async (_name, patch) => {
    await checkField({});
    const before = runtime.checks;
    await change(patch);
    expect(runtime.checks).toBe(before + 1);
  });

  it('turns a rule off from its card and says how to undo it', async () => {
    runtime.issues = [issueOf('RepeatedWords', 'pizza')];
    const area = await checkField({});
    openSuggestion(area, 'pizza');
    await choose('stop-rule');
    expect(runtime.settings.disabledRules).toEqual(['RepeatedWords']);
    expect(runtime.checks).toBe(2);
    expect(shadow?.querySelector('[data-testid="status"]')?.textContent)
      .toBe('Turned off: Repeated words. Turn it back on in Settings.');
  });

  it('switches an extra check off again instead of listing it as a rule', async () => {
    runtime.issues = [issueOf('OxfordComma', 'sushi')];
    const area = await checkField({ extraChecks: { oxfordComma: true, longSentences: true } });
    openSuggestion(area, 'sushi');
    await choose('stop-rule');
    expect(runtime.settings.extraChecks).toEqual({ oxfordComma: false, longSentences: true });
    expect(runtime.settings.disabledRules).toEqual([]);
  });

  it('keeps underlines when the default badge is disabled and re-enabled in a focused field', async () => {
    runtime.issues = [issueOf('RepeatedWords', 'pizza')];
    await checkField({});
    expect(badge()?.textContent).toBe('1');
    await change({ showBadge: false });
    expect(badge()).toBeNull();
    expect(shadow?.querySelector('[data-testid="issue-mark"]')).not.toBeNull();
    await change({ showBadge: true });
    expect(badge()?.textContent).toBe('1');
    expect(runtime.checks).toBe(1);
  });

  it('keeps the badge hidden when a pending check finishes after blur', async () => {
    const area = await checkField({});
    runtime.issues = [issueOf('RepeatedWords', 'pizza')];
    area.dispatchEvent(new Event('input', { bubbles: true }));
    area.blur();
    await vi.advanceTimersByTimeAsync(PAST_ONE_CHECK_MS);
    expect(shadow?.querySelector('[data-testid="issue-mark"]')).not.toBeNull();
    expect(badge()).toBeNull();
    await change({ showBadge: false });
    await change({ showBadge: true });
    expect(badge()).toBeNull();
  });
});

describe('actions on a suggestion card', () => {
  it.each(['add-word', 'ignore-always', 'ignore-once'])('rejects %s after the page silently changes the word', async (action) => {
    runtime.issues = [{ ...issueOf('SpellCheck', 'pizza'), category: 'spelling' }];
    const area = await checkField({});
    openSuggestion(area, 'pizza');
    area.value = TEXT.replace('pizza', 'toast');
    runtime.issues = [];
    await choose(action);
    expect(runtime.settings.dictionary).toEqual([]);
    expect(runtime.settings.ignoredIssueHashes).toEqual([]);
    expect(runtime.checks).toBe(2);
    expect(badge()?.getAttribute('data-state')).toBe('clear');
  });

  it('adds the word on the card when the field is unchanged', async () => {
    runtime.issues = [{ ...issueOf('SpellCheck', 'pizza'), category: 'spelling' }];
    const area = await checkField({});
    openSuggestion(area, 'pizza');
    await choose('add-word');
    expect(runtime.settings.dictionary).toEqual(['pizza']);
  });

  it('accepts an unchanged card while the refocus check is still pending', async () => {
    runtime.issues = [issueOf('RepeatedWords', 'pizza')];
    const area = await checkField({});
    openSuggestion(area, 'pizza');
    area.blur();
    area.focus();
    await choose('ignore-once');
    expect(shadow?.querySelectorAll('[data-testid="issue-mark"]')).toHaveLength(0);
    expect(badge()?.getAttribute('data-state')).toBe('clear');
  });

  it('keeps the count and marks in sync when saving and resetting ignored suggestions', async () => {
    const first = issueOf('RepeatedWords', 'pizza');
    runtime.issues = [first, issueOf('OxfordComma', 'sushi')];
    const area = await checkField({});
    openSuggestion(area, 'pizza');
    await choose('ignore-always');
    expect(runtime.settings.ignoredIssueHashes).toEqual([first.issueHash]);
    expect(shadow?.querySelectorAll('[data-testid="issue-mark"]')).toHaveLength(1);
    expect(badge()?.textContent).toBe('1');
    await change({ ignoredIssueHashes: [first.issueHash, 'OxfordComma'] });
    expect(shadow?.querySelectorAll('[data-testid="issue-mark"]')).toHaveLength(0);
    expect(badge()?.getAttribute('data-state')).toBe('clear');
    expect(runtime.checks).toBe(1);
    await change({ ignoredIssueHashes: [] });
    expect(shadow?.querySelectorAll('[data-testid="issue-mark"]')).toHaveLength(2);
    expect(badge()?.textContent).toBe('2');
  });
});

it('ignores one occurrence after refocusing the same text, until the next edit', async () => {
  const first = issueOf('RepeatedWords', 'pizza');
  runtime.issues = [first, { ...issueOf('RepeatedWords', 'sushi'), id: 'second' }];
  const area = await checkField({});
  openSuggestion(area, 'pizza');
  area.blur();
  // The background returns fresh objects for the same issues when the field regains focus.
  runtime.issues = runtime.issues.map((issue) => ({ ...issue }));
  area.focus();
  await vi.advanceTimersByTimeAsync(PAST_ONE_CHECK_MS);
  await choose('ignore-once');
  expect(shadow?.querySelectorAll('[data-testid="issue-mark"]')).toHaveLength(1);
  expect(badge()?.textContent).toBe('1');
  expect(runtime.settings.ignoredIssueHashes).toEqual([]);
  area.value += ' More.';
  area.dispatchEvent(new Event('input', { bubbles: true }));
  await vi.advanceTimersByTimeAsync(PAST_ONE_CHECK_MS);
  expect(shadow?.querySelectorAll('[data-testid="issue-mark"]')).toHaveLength(2);
});
