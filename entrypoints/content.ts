import { browser } from 'wxt/browser';
import {
  PAGE_STATUS_REQUEST,
  isRuntimeResponse,
  type RuntimeRequest,
  type RuntimeResponse,
} from '#/core/messages';
import type { PageStatus } from '#/core/diagnostics';
import { createEditorEffectQueue } from '#/core/effect-queue';
import { pageHostname } from '#/core/hostname';
import { issueMatchesText, rebaseIssuesAfterReplacement } from '#/core/issue-ranges';
import {
  MAX_DICTIONARY_WORD_LENGTH, MAX_SETTINGS_LIST_LENGTH, isSiteChecked, mergeSettings, parseSettings, withRuleOff,
  type TypeCheckSettings,
} from '#/core/settings';
import { ruleName } from '#/core/rule-names';
import type { EditorAdapter, EditorSnapshot, WritingIssue } from '#/core/types';
import { caretOffset, createEditorAdapter } from '#/editors/editor-adapter';
import { isCapitalsWord } from '#/core/popular-vocabulary';
import { createTypingTracker } from '#/editors/typing-tracker';
import { TYPING_STATS_KEY } from '#/core/typing-stats';
import {
  closestSupportedEditor, editorFromEvent, rememberPasswordField, scrollCanMove, type SupportedEditor,
} from '#/editors/editor-detection';
import { watchEditor } from '#/editors/watch-editor';
import { updateSettings } from '#/ui/settings-update';
import { createTypeCheckOverlay, type TypeCheckOverlay } from '#/ui/overlay';

const LINT_DEBOUNCE_MS = 260;
// Browsers stop an idle extension background after about 30 seconds, and with it the checking engine.
const ENGINE_KEEP_ALIVE_MS = 20_000;
function writingConfigurationKey(settings: TypeCheckSettings): string {
  return JSON.stringify([
    settings.dialect, [...settings.dictionary].sort(), settings.ignoreCapitals, settings.checks, settings.extraChecks,
    [...settings.disabledRules].sort(),
  ]);
}

const CARET_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']);

const SHORTCUT_LABELS = Object.freeze({ alt: 'Alt', 'alt-shift': 'Alt+Shift', off: null });

// On macOS, Option with a digit types a character (¡ ™ £, or # and @ on other layouts), so it cannot be a shortcut.
function isMac(): boolean {
  return /^Mac/u.test(navigator.platform);
}

function shortcutLabel(shortcut: TypeCheckSettings['applyShortcut']): string | null {
  return isMac() ? null : SHORTCUT_LABELS[shortcut];
}

function matchesApplyShortcut(event: KeyboardEvent, shortcut: TypeCheckSettings['applyShortcut']): boolean {
  // AltGr reports Ctrl+Alt on Windows, so a held Ctrl never counts.
  if (shortcut === 'off' || isMac() || !event.altKey || event.ctrlKey || event.metaKey) return false;
  return event.shiftKey === (shortcut === 'alt-shift');
}

async function sendRequest(request: RuntimeRequest): Promise<RuntimeResponse> {
  const response: unknown = await browser.runtime.sendMessage(request);
  if (!isRuntimeResponse(response)) throw new TypeError('Runtime returned an invalid response.');
  return response;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// Kept for the diagnostic log (the background strips quoted text). Reporting must never cause a new error.
function reportError(message: string): void {
  void sendRequest(Object.freeze({ type: 'error:report', message: message.slice(0, 1000) })).catch(() => undefined);
}

function editorKind(element: HTMLElement | undefined): PageStatus['editor'] {
  if (element === undefined) return 'none';
  if (element instanceof HTMLTextAreaElement) return 'textarea';
  return element instanceof HTMLInputElement ? 'input' : 'rich text';
}

export async function startTypeCheck(context: Readonly<{
  abort: () => void;
  onInvalidated: (callback: () => void) => void;
}>, options: Readonly<{ alwaysEnabled?: boolean }> = {}): Promise<void> {
    const response = await sendRequest(Object.freeze({ type: 'settings:get' }));
    if (!response.ok || !('settings' in response)) {
      throw new Error(response.ok ? 'Settings response is missing data.' : response.error);
    }
    let settings = response.settings;
    let ignoredIssueHashes = new Set(settings.ignoredIssueHashes);
    const hostname = pageHostname(location, window.origin);
    const isAvailable = (): boolean =>
      options.alwaysEnabled === true || (settings.enabled && isSiteChecked(settings, hostname));

    let activeAdapter: EditorAdapter | null = null;
    let revision = 0;
    // Applying a fix in a rich editor waits briefly; a second click meanwhile is ignored.
    let applying = false;
    const ignoredOnce = new Set<string>();
    let currentIssues: readonly WritingIssue[] = Object.freeze([]);
    let checkerState: PageStatus['checker'] = 'not started';
    let lastCheckMs: number | null = null;
    // Answers the diagnostic log's question about this tab, even when the site is turned off.
    const onStatusRequest = (message: unknown): Promise<PageStatus> | undefined => {
      if ((message as { type?: unknown } | null)?.type !== PAGE_STATUS_REQUEST) return undefined;
      return Promise.resolve(Object.freeze({
        hostname: location.hostname,
        editor: editorKind(activeAdapter?.element),
        checker: checkerState,
        lastCheckMs,
        underlines: currentIssues.length,
      }));
    };
    browser.runtime.onMessage.addListener(onStatusRequest);
    context.onInvalidated(() => browser.runtime.onMessage.removeListener(onStatusRequest));
    // A page opened while Wordwarden or its site is off still listens, so switching back on works without a reload;
    // every handler checks isAvailable first.

    const effects = createEditorEffectQueue();
    let keepAliveTimer: number | null = null;
    let activeWritingConfiguration = writingConfigurationKey(settings);
    let writingConfigurationRevision = 0;
    let engineQueue: Promise<void> = Promise.resolve();
    let repositionFrame: number | null = null;
    let invalidated = false;
    const typing = createTypingTracker(async (delta) => {
      const result = await sendRequest({ type: 'typing-stats:add', delta });
      if (!result.ok) throw new Error(result.error);
    }, () => {
      if (!isCutOff()) reportError('Could not save typing counts.');
    });

    let checkWhenVisible = false;
    // Typing, DOM changes and settings can all schedule a check. A background tab only needs its latest text.
    function deferWhileHidden(): boolean {
      if (document.visibilityState !== 'hidden') return false;
      checkWhenVisible = true;
      return true;
    }

    function onPageHidden(): void {
      if (document.visibilityState !== 'hidden') {
        if (activeAdapter?.element.matches(':focus, :focus-within') && isStillOpen(activeAdapter)) keepEngineAlive();
        if (checkWhenVisible && activeAdapter !== null) scheduleAnalysis(activeAdapter);
        checkWhenVisible = false;
        return;
      }
      typing.flush();
      stopKeepingEngineAlive();
    }

    function enqueueEngineOperation<T>(operation: () => Promise<T>): Promise<T> {
      const result = engineQueue.then(operation, operation);
      engineQueue = result.then(() => undefined, () => undefined);
      return result;
    }

    /** A card can survive a recheck, and a page can replace the word without sending an input event. */
    function editorForIssue(issue: WritingIssue): EditorAdapter | null {
      const adapter = activeAdapter;
      if (adapter === null || !isStillOpen(adapter)) return null;
      if (!adapter.element.isConnected) {
        forgetField();
        return null;
      }
      // Refocusing keeps the card open while the issue list is empty until the next result.
      if (currentIssues.length > 0 && !currentIssues.some((item) => item.id === issue.id)) return null;
      if (issueMatchesText(issue, adapter.capture(revision).text)) return adapter;
      revision += 1;
      ignoredOnce.clear();
      overlay.clear();
      scheduleAnalysis(adapter);
      overlay.showStatus('The text changed. Check again before using this suggestion.');
      return null;
    }

    const overlay: TypeCheckOverlay = createTypeCheckOverlay(
      Object.freeze({
        apply: (issue: WritingIssue, replacement: string): void => {
          const adapter = editorForIssue(issue);
          if (adapter === null || applying) return;
          const remainingIssues = rebaseIssuesAfterReplacement(
            currentIssues,
            issue,
            replacement,
          );
          applying = true;
          void adapter.applySuggestion(issue.range, replacement, revision).then((result) => {
            applying = false;
            if (activeAdapter !== adapter) return;
            if (!result.applied) {
              overlay.showStatus('Could not apply this suggestion safely.');
              scheduleAnalysis(adapter);
              return;
            }
            // Never back to an earlier number: the writer may have typed meanwhile, and a check of that text would then
            // count as a check of the next one.
            revision = Math.max(revision, result.revision);
            scheduleAnalysis(adapter);
            const textNow = adapter.capture(revision).text;
            currentIssues = remainingIssues.filter((remaining) => issueMatchesText(remaining, textNow));
            overlay.renderIssues(adapter, currentIssues);
          }, (error: unknown) => {
            applying = false;
            reportError(`Could not apply suggestion: ${errorText(error)}`);
            overlay.showStatus('Could not apply this suggestion safely.');
          });
        },
        ignoreOnce(issue: WritingIssue): void {
          if (editorForIssue(issue) === null) return;
          ignoredOnce.add(issue.id);
          removeIgnoredIssues();
        },
        ignoreAlways: (issue: WritingIssue): void => {
          if (editorForIssue(issue) === null) return;
          const hashes = new Set(ignoredIssueHashes);
          if (hashes.size >= MAX_SETTINGS_LIST_LENGTH) {
            overlay.showStatus('The ignore list is full. Reset ignored suggestions in Settings to add more.');
            return;
          }
          hashes.add(issue.issueHash);
          const next = mergeSettings(settings, { ignoredIssueHashes: [...hashes] });
          void persistSettings(next).catch((error: unknown) => {
            reportError(`Could not ignore issue: ${errorText(error)}`);
            overlay.showStatus(`Could not ignore issue: ${errorText(error)}`);
          });
        },
        addWord: (issue: WritingIssue): void => {
          if (editorForIssue(issue) === null) return;
          const word = issue.originalText.trim();
          if (word.length === 0) return;
          if (word.length > MAX_DICTIONARY_WORD_LENGTH) {
            overlay.showStatus(`A dictionary word can be at most ${MAX_DICTIONARY_WORD_LENGTH} characters long.`);
            return;
          }
          const words = new Set(settings.dictionary);
          if (!words.has(word) && words.size >= MAX_SETTINGS_LIST_LENGTH) {
            overlay.showStatus('The dictionary is full. Remove some words in Settings to add more.');
            return;
          }
          words.add(word);
          const next = mergeSettings(settings, { dictionary: [...words].sort() });
          void persistSettings(next).catch((error: unknown) => {
            reportError(`Could not add word: ${errorText(error)}`);
            overlay.showStatus(`Could not add word: ${errorText(error)}`);
          });
        },
        stopRule: (issue: WritingIssue): void => {
          void persistSettings(withRuleOff(settings, issue.ruleId))
            .then(() => overlay.showStatus(`Turned off: ${ruleName(issue.ruleId)}. Turn it back on in Settings.`))
            .catch((error: unknown) => {
              reportError(`Could not turn off the rule: ${errorText(error)}`);
              overlay.showStatus(`Could not turn off the rule: ${errorText(error)}`);
            });
        },
      }),
    );
    showChoices(settings);

    function showChoices(next: TypeCheckSettings): void {
      overlay.setColorVision(next.colorVision, next.customUnderlines);
      overlay.setApplyShortcut(shortcutLabel(next.applyShortcut));
      overlay.setFixEffect(next.fixEffect);
      overlay.setBadgeShown(next.showBadge);
      overlay.setOpenSuggestions(next.openSuggestions);
    }

    // Whether the field may still be read and written. A page can turn it into a password or payment field, or lock it,
    // between a check being asked for and its turn; everything about it is then dropped.
    function isStillOpen(adapter: EditorAdapter): boolean {
      if (closestSupportedEditor(adapter.element) === adapter.element) return true;
      if (adapter.element instanceof HTMLInputElement && adapter.element.type === 'password') {
        rememberPasswordField(adapter.element);
      }
      if (activeAdapter?.element === adapter.element) forgetField();
      return false;
    }

    function updateBadge(adapter: EditorAdapter, checking = false): void {
      // A pending check can finish after focus has left both the field and the card.
      if (!adapter.element.matches(':focus, :focus-within') && document.activeElement?.id !== 'typecheck-root') {
        overlay.hideBadge();
        return;
      }
      const count = currentIssues.length;
      overlay.showBadge(adapter.element, checking ? 'checking' : count === 0 ? 'clear' : 'issues', count);
    }

    function isIgnored(issue: WritingIssue): boolean {
      return ignoredOnce.has(issue.id) || ignoredIssueHashes.has(issue.issueHash);
    }

    function removeIgnoredIssues(): void {
      if (activeAdapter === null || !isStillOpen(activeAdapter)) return;
      const remaining = currentIssues.filter((issue) => !isIgnored(issue));
      if (remaining.length === currentIssues.length) return;
      currentIssues = remaining;
      overlay.renderIssues(activeAdapter, currentIssues);
      updateBadge(activeAdapter);
    }

    function visibleIssues(adapter: EditorAdapter, issues: readonly WritingIssue[]) {
      const candidates = issues.filter((issue) => (
        !isIgnored(issue) &&
        !(settings.ignoreCapitals && issue.category === 'spelling' && isCapitalsWord(issue.originalText))
      ));
      // Use the same measurements for visibility and the first draw. Scrolling still measures afresh.
      const ranges = candidates.map((issue) => issue.range);
      const rects = adapter.rangesToRects(ranges);
      const editable = adapter.areEditable(ranges, rects);
      return {
        issues: Object.freeze(candidates.filter((_, index) => editable[index])),
        rects: rects.filter((_, index) => editable[index]),
      };
    }

    // The background rebuilds its engine for the new settings on the next check; this tab only checks again.
    function queueWritingEngineReset(targetRevision: number): Promise<void> {
      effects.cancel();
      return enqueueEngineOperation(async () => {
        if (
          !invalidated &&
          targetRevision === writingConfigurationRevision &&
          activeAdapter !== null &&
          isAvailable()
        ) {
          scheduleAnalysis(activeAdapter);
        }
      });
    }

    function applySettings(next: TypeCheckSettings): Promise<void> {
      settings = next;
      showChoices(next);
      const previous = ignoredIssueHashes;
      ignoredIssueHashes = new Set(next.ignoredIssueHashes);
      const nextConfiguration = writingConfigurationKey(next);
      // New ignores can be filtered immediately. Restoring a hidden suggestion needs the engine's full result.
      const restored = [...previous].some((hash) => !ignoredIssueHashes.has(hash));
      if (nextConfiguration === activeWritingConfiguration && !restored) {
        if (ignoredIssueHashes.size > previous.size) removeIgnoredIssues();
        return Promise.resolve();
      }
      activeWritingConfiguration = nextConfiguration;
      writingConfigurationRevision += 1;
      currentIssues = Object.freeze([]);
      overlay.clear();
      return queueWritingEngineReset(writingConfigurationRevision);
    }

    async function persistSettings(next: TypeCheckSettings): Promise<void> {
      const saved = await updateSettings(settings, next);
      await applySettings(saved);
    }

    // A background that the browser stopped mid-check drops the answer; asking once more starts it again.
    async function requestLint(text: string): Promise<RuntimeResponse> {
      try {
        return await sendRequest(Object.freeze({ type: 'engine:lint', text }));
      } catch (error) {
        if (!/message channel closed|Receiving end does not exist|Could not establish connection/iu.test(errorText(error))) {
          throw error;
        }
        return sendRequest(Object.freeze({ type: 'engine:lint', text }));
      }
    }

    async function lintText(text: string): Promise<readonly WritingIssue[]> {
      if (checkerState !== 'ready') checkerState = 'starting';
      try {
        const answer = await requestLint(text);
        if (!answer.ok) throw new Error(answer.error);
        if (!('issues' in answer)) throw new Error('Checker response is missing data.');
        checkerState = 'ready';
        return answer.issues;
      } catch (error) {
        checkerState = 'failed';
        throw error;
      }
    }

    // After an update or reload of the extension this script is cut off from it; it then removes what it drew.
    function isCutOff(): boolean {
      return (browser.runtime as { id?: string } | undefined)?.id === undefined;
    }

    function pingEngine(): void {
      // Warming is optional. The next lint request starts the engine and reports any failure.
      void sendRequest(Object.freeze({ type: 'engine:keep-alive' })).catch(() => undefined);
    }

    function keepEngineAlive(): void {
      if (keepAliveTimer !== null) return;
      // The first ping also starts the engine, so the first check after an idle spell is not slow.
      pingEngine();
      keepAliveTimer = window.setInterval(() => {
        if (isCutOff()) {
          teardown();
          return;
        }
        pingEngine();
      }, ENGINE_KEEP_ALIVE_MS);
    }

    function stopKeepingEngineAlive(): void {
      if (keepAliveTimer !== null) window.clearInterval(keepAliveTimer);
      keepAliveTimer = null;
    }

    async function analyze(adapter: EditorAdapter, snapshot: EditorSnapshot): Promise<void> {
      const sourceRevision = snapshot.revision;
      const sourceConfigurationRevision = writingConfigurationRevision;
      await enqueueEngineOperation(async () => {
        const isStale = (): boolean =>
          invalidated ||
          revision !== sourceRevision ||
          writingConfigurationRevision !== sourceConfigurationRevision ||
          activeAdapter !== adapter;
        if (isStale() || !isStillOpen(adapter) || deferWhileHidden()) return;
        if (snapshot.text.trim().length === 0) {
          typing.clearField(adapter.element);
          currentIssues = Object.freeze([]);
          overlay.clear();
          updateBadge(adapter);
          return;
        }
        try {
          const started = performance.now();
          const issues = await lintText(snapshot.text);
          lastCheckMs = Math.round(performance.now() - started);
          if (isStale() || !isStillOpen(adapter)) return;
          const visible = visibleIssues(adapter, issues);
          currentIssues = visible.issues;
          overlay.renderIssues(adapter, currentIssues, visible.rects);
          if (settings.typingStats) typing.checked(adapter.element, currentIssues);
          updateBadge(adapter);
        } catch (error) {
          if (isStale()) return;
          overlay.hideBadge();
          reportError(`Grammar checker failed: ${errorText(error)}`);
          overlay.showStatus(`Grammar checker failed: ${errorText(error)}`);
        }
      });
    }

    function scheduleAnalysis(adapter: EditorAdapter): void {
      if (invalidated || !isAvailable()) return;
      effects.cancel();
      currentIssues = Object.freeze([]);
      if (deferWhileHidden()) return;
      updateBadge(adapter, true);
      // The text is read once typing pauses, not on every key: in a rich editor reading it walks the whole field.
      effects.schedule(LINT_DEBOUNCE_MS, () => {
        if (activeAdapter !== adapter || !isStillOpen(adapter) || deferWhileHidden()) return;
        const snapshot = adapter.capture(revision);
        watcher?.captured(snapshot.text);
        void analyze(adapter, snapshot);
      });
    }

    function activate(event: Event): void {
      const editor = editorFromEvent(event);
      if (editor !== null) activateEditor(editor);
    }

    let watcher: ReturnType<typeof watchEditor> | null = null;

    function useEditor(editor: SupportedEditor): EditorAdapter {
      if (activeAdapter?.element === editor) return activeAdapter;
      watcher?.stop();
      const adapter = createEditorAdapter(editor);
      activeAdapter = adapter;
      revision = 0;
      ignoredOnce.clear();
      typing.changeField();
      currentIssues = Object.freeze([]);
      overlay.clear();
      watcher = watchEditor(editor, LINT_DEBOUNCE_MS, {
        available() {
          if (isCutOff()) teardown();
          return !invalidated && activeAdapter === adapter && isStillOpen(adapter);
        },
        read: () => applying ? null : adapter.capture(revision).text,
        changed() {
          ignoredOnce.clear();
          revision += 1;
          overlay.clear();
          scheduleAnalysis(adapter);
        },
        moved: reposition,
        removed: forgetField,
      });
      return adapter;
    }

    function activateEditor(editor: SupportedEditor): void {
      if (!isAvailable()) return;
      const adapter = useEditor(editor);
      if (document.visibilityState !== 'hidden') keepEngineAlive();
      scheduleAnalysis(adapter);
    }

    function forgetField(): void {
      effects.cancel();
      currentIssues = Object.freeze([]);
      overlay.clear();
      overlay.hideBadge();
      activeAdapter = null;
      watcher?.stop();
      watcher = null;
      stopKeepingEngineAlive();
    }

    function onInput(event: Event): void {
      if (!isAvailable()) return;
      const editor = editorFromEvent(event);
      if (editor === null) {
        if (activeAdapter !== null) isStillOpen(activeAdapter);
        return;
      }
      const adapter = useEditor(editor);
      ignoredOnce.clear();
      if (settings.typingStats) typing.input(editor, event);
      revision += 1;
      overlay.clear();
      scheduleAnalysis(adapter);
    }

    function deactivate(event: FocusEvent): void {
      if (activeAdapter === null || editorFromEvent(event) !== activeAdapter.element) return;
      // Focus moving into the suggestion card or badge keeps the badge visible.
      const next = event.relatedTarget;
      if (next instanceof Element && next.id === 'typecheck-root') return;
      stopKeepingEngineAlive();
      overlay.hideBadge();
    }

    // Keys typed in another field, a button or a password box are not for the card, even while it is open.
    function isForActiveEditor(event: KeyboardEvent): boolean {
      if (activeAdapter === null) return false;
      return editorFromEvent(event) === activeAdapter.element ||
        event.composedPath().some((node) => node instanceof Element && node.id === 'typecheck-root');
    }

    function onKeyDown(event: KeyboardEvent): void {
      // While an input method is open, its keys choose characters.
      if (!isAvailable() || event.isComposing) return;
      if (event.key === 'Escape') {
        const issueClosed = overlay.closeIssuePopover();
        if (issueClosed) event.preventDefault();
        return;
      }
      // Digit codes keep the shortcut on the same keys in every keyboard layout.
      const option = /^Digit([1-3])$/u.exec(event.code)?.[1];
      if (option !== undefined && matchesApplyShortcut(event, settings.applyShortcut) &&
          isForActiveEditor(event) && overlay.applyOption(Number(option) - 1)) {
        event.preventDefault();
        event.stopPropagation();
      }
    }

    // Clicking into a marked word, or moving onto it with the arrow keys, opens its card.
    function followCaret(event: Event): void {
      if (activeAdapter === null || editorFromEvent(event) !== activeAdapter.element) return;
      if (event instanceof KeyboardEvent && !CARET_KEYS.has(event.key)) return;
      showCardAtCaret();
    }

    function showCardAtCaret(): void {
      if (activeAdapter !== null) overlay.followCaret(caretOffset(activeAdapter.element));
    }

    // A click inside a selection moves the caret only after the mouse is released, so it is read a moment later. The
    // field clicked is read now: the event no longer knows it once it is over.
    function followClick(event: Event): void {
      const clicked = editorFromEvent(event);
      if (clicked === null || clicked !== activeAdapter?.element) return;
      window.setTimeout(() => {
        if (!invalidated && activeAdapter?.element === clicked) showCardAtCaret();
      }, 0);
    }

    // A pinned card closes when the writer clicks anywhere outside the field and the card.
    function closeOnOutsideClick(event: PointerEvent): void {
      const path = event.composedPath();
      if (path.some((node) => node instanceof Element && node.id === 'typecheck-root')) return;
      if (activeAdapter !== null && path.includes(activeAdapter.element)) return;
      overlay.closeIssuePopover();
    }

    // Remembers fields that were password fields, so a "show password" button does not expose them.
    function rememberPasswords(event: Event): void {
      const target = event.composedPath()[0];
      if (target instanceof HTMLInputElement && target.type === 'password') rememberPasswordField(target);
    }

    function reposition(): void {
      if (activeAdapter === null || repositionFrame !== null || invalidated) return;
      repositionFrame = window.requestAnimationFrame(() => {
        repositionFrame = null;
        if (activeAdapter !== null && !invalidated) {
          overlay.renderIssues(activeAdapter, currentIssues);
          overlay.moveBadge(activeAdapter.element);
        }
      });
    }

    // Only scrolls that can move the field redraw: a fast chat scrolls its message list several times a second, and
    // each redraw closed the card the writer was hovering.
    function repositionOnScroll(event: Event): void {
      if (activeAdapter === null || !scrollCanMove(event.target, activeAdapter.element)) return;
      reposition();
    }

    for (const field of document.querySelectorAll<HTMLInputElement>('input[type="password"]')) rememberPasswordField(field);
    document.addEventListener('focusin', rememberPasswords, true);
    document.addEventListener('focusin', activate, true);
    document.addEventListener('focusout', deactivate, true);
    document.addEventListener('input', onInput, true);
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('keyup', followCaret, true);
    document.addEventListener('pointerup', followClick, true);
    document.addEventListener('pointerdown', closeOnOutsideClick, true);
    document.addEventListener('scroll', repositionOnScroll, true);
    window.addEventListener('resize', reposition);
    document.addEventListener('visibilitychange', onPageHidden);
    // A field that had focus before these listeners existed (a slow start, or a page that focuses a field as it
    // loads) gets no focus event; check it now.
    const focused = document.activeElement === null ? null : closestSupportedEditor(document.activeElement);
    if (focused !== null) activateEditor(focused);

    const onStorageChanged: Parameters<typeof browser.storage.onChanged.addListener>[0] = (
      changes,
      areaName,
    ) => {
      if (areaName !== 'local') return;
      const change = changes['typecheck.settings.v1'];
      if ((change && change.newValue === undefined) ||
          (changes[TYPING_STATS_KEY] && changes[TYPING_STATS_KEY].newValue === undefined)) typing.reset();
      if (change === undefined) return;
      const nextSettings = parseSettings(change.newValue);
      const wasAvailable = isAvailable();
      if (!nextSettings.typingStats) typing.reset();
      settings = nextSettings;
      if (!isAvailable()) {
        forgetField();
        return;
      }
      void applySettings(nextSettings).catch((error: unknown) => {
        overlay.showStatus(
          `Could not reload writing checker: ${error instanceof Error ? error.message : String(error)}`,
        );
      });
      // Switched back on: check the field the writer is in straight away.
      const current = document.activeElement === null ? null : closestSupportedEditor(document.activeElement);
      if (!wasAvailable && current !== null) activateEditor(current);
    };
    browser.storage.onChanged.addListener(onStorageChanged);

    function teardown(): void {
      if (invalidated) return;
      invalidated = true;
      effects.dispose();
      if (repositionFrame !== null) window.cancelAnimationFrame(repositionFrame);
      repositionFrame = null;
      watcher?.stop();
      document.removeEventListener('focusin', rememberPasswords, true);
      document.removeEventListener('focusin', activate, true);
      document.removeEventListener('focusout', deactivate, true);
      document.removeEventListener('input', onInput, true);
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('keyup', followCaret, true);
      document.removeEventListener('pointerup', followClick, true);
      document.removeEventListener('pointerdown', closeOnOutsideClick, true);
      document.removeEventListener('scroll', repositionOnScroll, true);
      window.removeEventListener('resize', reposition);
      document.removeEventListener('visibilitychange', onPageHidden);
      if (!isCutOff()) {
        browser.storage.onChanged.removeListener(onStorageChanged);
        typing.flush();
      }
      typing.reset();
      stopKeepingEngineAlive();
      overlay.destroy();
    }
    context.onInvalidated(teardown);
}

type ContentContext = Parameters<typeof startTypeCheck>[0];

// Fields inside frames (comment boxes, embedded editors) are checked too. A frame starts checking only when one of its
// fields gets focus, so the many frames that hold no field (adverts, videos) never wake the background.
async function startInFrame(context: ContentContext): Promise<void> {
  if (window === window.top) return startTypeCheck(context);
  const focused = document.activeElement === null ? null : closestSupportedEditor(document.activeElement);
  if (focused === null) {
    await new Promise<void>((resolve) => {
      const onFocus = (event: Event): void => {
        if (editorFromEvent(event) === null) return;
        document.removeEventListener('focusin', onFocus, true);
        resolve();
      };
      document.addEventListener('focusin', onFocus, true);
      context.onInvalidated(() => document.removeEventListener('focusin', onFocus, true));
    });
  }
  return startTypeCheck(context);
}

export default defineContentScript({
  matches: ['<all_urls>'],
  allFrames: true,
  matchAboutBlank: true,
  matchOriginAsFallback: true,
  runAt: 'document_idle',
  main: startInFrame,
});
