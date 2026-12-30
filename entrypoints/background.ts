import { browser } from 'wxt/browser';
import {
  clearSettings, loadRecentErrors, loadSettings, recordRecentError, recordTypingStats, saveSettings,
} from '#/core/storage';
import {
  PAGE_STATUS_REQUEST, isRuntimeRequest, type Diagnostics, type RuntimeRequest, type RuntimeResponse,
  type SettingsPatch,
} from '#/core/messages';
import {
  MAX_SETTINGS_LIST_LENGTH, SETTINGS_LIST_FIELDS, mergeSettings, parseSettings, withSite, type SettingsListField,
  type TypeCheckSettings,
} from '#/core/settings';
import { createDiagnostics, isPageStatus, type PageStatus, type RecentError } from '#/core/diagnostics';
import { createEngineService } from '#/engines/engine-service';

const PAGE_STATUS_TIMEOUT_MS = 1500;
// Started on the first check. The browser frees it with the rest of the background after a short idle time.
const engine = createEngineService();
let settingsWriteTail: Promise<void> = Promise.resolve();
// Settings as last read, for checks, which need them each time. Forgotten whenever stored settings change.
let settingsForChecks: Promise<TypeCheckSettings> | null = null;
let errorWriteTail: Promise<void> = Promise.resolve();

// One at a time, so two errors arriving together are both kept. A failure to record is not reported again.
function recordError(where: RecentError['where'], message: string): Promise<void> {
  errorWriteTail = errorWriteTail.then(() => recordRecentError(where, message)).catch(() => undefined);
  return errorWriteTail;
}

// Asks the content script on that tab how checking went. No answer (no page, not checked yet) is null.
async function pageStatus(tabId: number | null): Promise<PageStatus | null> {
  if (tabId === null) return null;
  const timeout = new Promise<null>((done) => setTimeout(() => done(null), PAGE_STATUS_TIMEOUT_MS));
  const answer = browser.tabs.sendMessage(tabId, Object.freeze({ type: PAGE_STATUS_REQUEST }))
    .then((value: unknown) => (isPageStatus(value) ? value : null), () => null);
  return Promise.race([answer, timeout]);
}

// Both sides come from parseSettings, so their fields are in the same order and a whole comparison is exact.
function settingsEqual(left: TypeCheckSettings, right: TypeCheckSettings): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function enqueueSettingsWrite<T>(operation: () => Promise<T>): Promise<T> {
  const result = settingsWriteTail.then(operation).finally(forgetSettings);
  settingsWriteTail = result.then(() => undefined, () => undefined);
  return result;
}

function forgetSettings(): void {
  settingsForChecks = null;
}

function checkSettings(): Promise<TypeCheckSettings> {
  settingsForChecks ??= loadSettings().catch((error: unknown) => {
    forgetSettings();
    throw error;
  });
  return settingsForChecks;
}

// Requests only the popup and Settings may make. A content script runs inside web pages, so it may not wipe or
// replace settings or read the diagnostic log.
const EXTENSION_PAGE_REQUESTS: ReadonlySet<RuntimeRequest['type']> = new Set<RuntimeRequest['type']>([
  'data:clear', 'settings:replace', 'site:set-enabled', 'diagnostics:get',
]);

type RequestSender = Readonly<{ tab?: unknown; url?: string }>;

// Settings opens in a tab of its own, so having a tab does not make a sender a web page; its address does.
function isExtensionPage(sender: RequestSender): boolean {
  if (sender.url === undefined) return sender.tab === undefined;
  return sender.url.startsWith(browser.runtime.getURL('/'));
}

const LIST_FULL_ERRORS: Readonly<Record<SettingsListField, string>> = Object.freeze({
  dictionary: 'The dictionary is full. Remove some words in Settings to add more.',
  ignoredIssueHashes: 'The ignore list is full. Reset ignored suggestions in Settings to add more.',
  disabledSites: 'The list of turned-off websites is full. Turn some back on in Settings to add more.',
  listedSites: 'The list of websites to check is full. Remove some in Settings to add more.',
  disabledRules: 'The list of turned-off rules is full. Turn some back on in Settings to add more.',
});

// Checked before saving: parseSettings cuts a list that is too long, which would drop an entry without a word.
function fullListError(patch: SettingsPatch): string | null {
  const full = SETTINGS_LIST_FIELDS.find((field) => (patch[field]?.length ?? 0) > MAX_SETTINGS_LIST_LENGTH);
  return full === undefined ? null : LIST_FULL_ERRORS[full];
}

/** `stored` with only the additions and removals that turned `base` into `next`. */
function mergeListChange(stored: readonly string[], base: readonly string[], next: readonly string[]): string[] {
  const before = new Set(base);
  const after = new Set(next);
  const kept = stored.filter((value) => after.has(value) || !before.has(value));
  return [...new Set([...kept, ...next.filter((value) => !before.has(value))])];
}

export async function handleRequest(
  request: unknown,
  sender: RequestSender = Object.freeze({}),
): Promise<RuntimeResponse> {
  if (!isRuntimeRequest(request)) return Object.freeze({ ok: false, error: 'Invalid request.' });
  if (EXTENSION_PAGE_REQUESTS.has(request.type) && !isExtensionPage(sender)) {
    return Object.freeze({ ok: false, error: 'Not allowed from a web page.' });
  }
  if (request.type === 'settings:get') {
    return Object.freeze({ ok: true, settings: await loadSettings() });
  }
  if (request.type === 'settings:replace') {
    return enqueueSettingsWrite(async () => {
      const settings = parseSettings(request.settings);
      await saveSettings(settings);
      return Object.freeze({ ok: true, settings });
    });
  }
  if (request.type === 'settings:update') {
    return enqueueSettingsWrite(async () => {
      const current = await loadSettings();
      // A list changed in another tab since this one read it: apply only this tab's additions and removals to the
      // stored list, so neither tab's change is lost.
      const patch: Record<string, unknown> = { ...request.patch };
      for (const field of SETTINGS_LIST_FIELDS) {
        const base = request.base?.[field];
        const next = request.patch[field];
        if (next === undefined || base === undefined) continue;
        if (base.length === current[field].length && base.every((value, index) => value === current[field][index])) continue;
        const merged = mergeListChange(current[field], base, next);
        patch[field] = field === 'ignoredIssueHashes' ? merged : merged.sort();
      }
      const error = fullListError(patch);
      if (error !== null) return Object.freeze({ ok: false, error });
      const settings = mergeSettings(current, patch as Partial<TypeCheckSettings>);
      if (settingsEqual(current, settings)) return Object.freeze({ ok: true, settings: current });
      await saveSettings(settings);
      return Object.freeze({ ok: true, settings });
    });
  }
  if (request.type === 'site:set-enabled') {
    return enqueueSettingsWrite(async () => {
      const current = await loadSettings();
      const settings = withSite(current, request.hostname, request.enabled);
      const error = fullListError(settings);
      if (error !== null) return Object.freeze({ ok: false, error });
      await saveSettings(settings);
      return Object.freeze({ ok: true, settings });
    });
  }
  if (request.type === 'typing-stats:add') {
    // Queued with settings writes so tabs typing at the same time never overwrite each other's counts.
    return enqueueSettingsWrite(async () => {
      if ((await loadSettings()).typingStats) await recordTypingStats(request.delta);
      return Object.freeze({ ok: true });
    });
  }
  if (request.type === 'error:report') {
    await recordError('page', request.message);
    return Object.freeze({ ok: true });
  }
  if (request.type === 'engine:keep-alive') {
    // A field got focus: start the engine now, so the first check does not wait for it.
    // Warming is optional. The next lint request reports any failure to start the engine.
    void checkSettings().then((settings) => engine.warm(settings)).catch(() => undefined);
    return Object.freeze({ ok: true });
  }
  if (request.type === 'engine:lint') {
    const issues = await engine.lint(request.text, await checkSettings());
    return Object.freeze({ ok: true, issues });
  }
  if (request.type === 'data:clear') {
    return enqueueSettingsWrite(async () => {
      await errorWriteTail;
      await clearSettings();
      return Object.freeze({ ok: true });
    });
  }
  const [settings, platform, page, recentErrors] = await Promise.all([
    loadSettings(),
    browser.runtime.getPlatformInfo(),
    pageStatus(request.tabId),
    errorWriteTail.then(loadRecentErrors),
  ]);
  const diagnostics: Diagnostics = createDiagnostics(settings, {
    generatedAt: new Date().toISOString(),
    extensionVersion: browser.runtime.getManifest().version,
    userAgent: navigator.userAgent,
    platformOs: platform.os,
    hostname: request.hostname,
    page,
    webAssemblyAvailable: request.webAssemblyAvailable,
    recentErrors,
  });
  return Object.freeze({ ok: true, diagnostics });
}

export default defineBackground(() => {
  browser.storage.onChanged.addListener((_changes, areaName) => {
    if (areaName === 'local') forgetSettings();
  });
  browser.runtime.onMessage.addListener((request: unknown, sender: RequestSender) =>
    handleRequest(request, sender).catch((error: unknown): RuntimeResponse => {
      const message = error instanceof Error ? error.message : String(error);
      void recordError('background', message);
      return Object.freeze({ ok: false, error: message });
    }),
  );
});
