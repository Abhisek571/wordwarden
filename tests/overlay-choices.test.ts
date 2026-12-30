import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EditorAdapter, WritingIssue } from '#/core/types';
import { createTypeCheckOverlay, type TypeCheckOverlay } from '#/ui/overlay';

const issue: WritingIssue = Object.freeze({
  id: 'issue-1', source: 'core', ruleId: 'RepeatedWords', range: Object.freeze({ start: 0, end: 4 }), category: 'grammar',
  message: 'This word is repeated.', replacements: Object.freeze(['the']), originalText: 'wors', issueHash: 'hash-1',
});
const FIELD = new DOMRect(0, 0, 300, 100);

let shadow: ShadowRoot;
let overlay: TypeCheckOverlay;
const actions = { apply: vi.fn(), ignoreOnce: vi.fn(), ignoreAlways: vi.fn(), addWord: vi.fn(), stopRule: vi.fn() };

function adapter(): EditorAdapter {
  const element = document.createElement('textarea');
  document.body.append(element);
  return Object.freeze({
    id: 'editor-1', element,
    capture: () => Object.freeze({ revision: 0, text: 'wors' }),
    rangesToRects: (ranges: readonly unknown[]) => ranges.map(() => Object.freeze([new DOMRect(10, 10, 40, 18)])),
    areEditable: (ranges: readonly unknown[]) => ranges.map(() => true),
    applySuggestion: () => Promise.resolve(Object.freeze({ applied: true, revision: 1 })),
  });
}
const find = (testId: string): HTMLElement | null => shadow.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
function hoverWord(): void {
  document.dispatchEvent(new PointerEvent('pointermove', { clientX: 20, clientY: 15 }));
  vi.advanceTimersByTime(500);
}

beforeEach(() => {
  vi.useFakeTimers();
  const attachShadow = Element.prototype.attachShadow;
  vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function (this: Element, init: ShadowRootInit) {
    shadow = attachShadow.call(this, { ...init, mode: 'open' });
    return shadow;
  });
  overlay = createTypeCheckOverlay(actions);
});

afterEach(() => {
  overlay.destroy();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('turning a rule off from its card', () => {
  it('hands the issue over and closes the card', () => {
    overlay.renderIssues(adapter(), [issue]);
    overlay.followCaret(1);
    expect(find('stop-rule')?.textContent).toBe('Stop checking this');
    find('stop-rule')?.click();
    expect(actions.stopRule).toHaveBeenCalledWith(issue);
    expect(find('issue-popover')).toBeNull();
  });

  it('is not offered on a misspelling, where it would turn off all spelling', () => {
    overlay.renderIssues(adapter(), [{ ...issue, ruleId: 'SpellCheck', category: 'spelling' }]);
    overlay.followCaret(1);
    expect(find('issue-popover')).not.toBeNull();
    expect(find('stop-rule')).toBeNull();
  });
});

describe('opening suggestions on click only', () => {
  it('ignores the pointer but opens for the cursor, and follows a change back', () => {
    overlay.setOpenSuggestions('click');
    overlay.renderIssues(adapter(), [issue]);
    hoverWord();
    expect(find('issue-popover')).toBeNull();
    overlay.followCaret(1);
    expect(find('issue-popover')).not.toBeNull();
    overlay.closeIssuePopover();
    overlay.setOpenSuggestions('hover');
    hoverWord();
    expect(find('issue-popover')).not.toBeNull();
  });

  it('closes a card that hovering had opened when the setting changes', () => {
    overlay.renderIssues(adapter(), [issue]);
    hoverWord();
    expect(find('issue-popover')).not.toBeNull();
    overlay.setOpenSuggestions('click');
    expect(find('issue-popover')).toBeNull();
  });
});

describe('hiding the badge', () => {
  it('removes it, keeps it away, and leaves underlines and messages', () => {
    overlay.showBadge(FIELD, 'issues', 2);
    expect(find('status-badge')).not.toBeNull();
    overlay.setBadgeShown(false);
    expect(find('status-badge')).toBeNull();
    overlay.showBadge(FIELD, 'issues', 2);
    expect(find('status-badge')).toBeNull();
    overlay.renderIssues(adapter(), [issue]);
    expect(find('issue-mark')).not.toBeNull();
    overlay.showStatus('Could not apply this suggestion safely.');
    expect(find('status')).not.toBeNull();
    overlay.setBadgeShown(true);
    overlay.showBadge(FIELD, 'clear', 0);
    expect(find('status-badge')).not.toBeNull();
  });
});

describe('keyboard suggestions', () => {
  it('shows the configured shortcut and includes the explanation in the announcement', () => {
    const field = adapter();
    overlay.setApplyShortcut('Alt+Shift');
    overlay.renderIssues(field, [issue]);
    overlay.followCaret(1);
    expect(find('apply-suggestion')?.querySelector('kbd')?.textContent).toBe('Alt+Shift+1');
    expect(find('announcer')?.textContent).toContain(issue.message);
    overlay.setApplyShortcut(null);
    expect(find('apply-suggestion')?.querySelector('kbd')).toBeNull();
    expect(find('apply-suggestion')?.hasAttribute('aria-keyshortcuts')).toBe(false);
    expect(find('issue-popover')?.getAttribute('aria-describedby')).toBe('issue-explanation');
  });

  it('navigates options by arrow key and returns focus when dismissed', () => {
    const field = adapter();
    field.element.focus();
    overlay.renderIssues(field, [{ ...issue, replacements: ['the', 'then'] }]);
    overlay.followCaret(1);
    const first = find('apply-suggestion');
    first?.focus();
    first?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(shadow.activeElement?.textContent).toBe('then');
    overlay.closeIssuePopover();
    expect(document.activeElement).toBe(field.element);
  });
});
