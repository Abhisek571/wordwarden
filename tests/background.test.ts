import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, MAX_SETTINGS_LIST_LENGTH, type TypeCheckSettings } from '#/core/settings';

const storage = vi.hoisted(() => ({
  loadSettings: vi.fn<() => Promise<TypeCheckSettings>>(),
  saveSettings: vi.fn<(settings: TypeCheckSettings) => Promise<void>>(),
  clearSettings: vi.fn<() => Promise<void>>(),
  recordTypingStats: vi.fn<(delta: unknown) => Promise<void>>(),
  loadRecentErrors: vi.fn<() => Promise<readonly unknown[]>>(),
  recordRecentError: vi.fn<(where: string, message: string) => Promise<void>>(),
}));
const tabs = vi.hoisted(() => ({ sendMessage: vi.fn<(tabId: number, message: unknown) => Promise<unknown>>() }));

vi.mock('#/core/storage', () => storage);
vi.mock('wxt/browser', () => ({
  browser: {
    runtime: {
      getManifest: vi.fn(),
      getPlatformInfo: vi.fn(),
      getURL: (path: string) => `chrome-extension://wordwarden${path}`,
      onMessage: { addListener: vi.fn() },
    },
    tabs,
  },
}));

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.stubGlobal('defineBackground', vi.fn());
});

describe('background settings writes', () => {
  it('serializes concurrent site updates so neither change is lost', async () => {
    let stored: TypeCheckSettings = DEFAULT_SETTINGS;
    storage.loadSettings.mockImplementation(async () => stored);
    storage.saveSettings.mockImplementation(async (settings) => {
      stored = settings;
    });

    const { handleRequest } = await import('../entrypoints/background');
    await Promise.all([
      handleRequest({ type: 'site:set-enabled', hostname: 'one.example', enabled: false }),
      handleRequest({ type: 'site:set-enabled', hostname: 'two.example', enabled: false }),
    ]);

    expect(stored.disabledSites).toEqual(['one.example', 'two.example']);
  });

  it('keeps changes made in another tab when a stale list arrives', async () => {
    let stored: TypeCheckSettings = { ...DEFAULT_SETTINGS, dictionary: ['newword'] };
    storage.loadSettings.mockImplementation(async () => stored);
    storage.saveSettings.mockImplementation(async (settings) => {
      stored = settings;
    });
    const { handleRequest } = await import('../entrypoints/background');
    await handleRequest({ type: 'settings:update', patch: { dictionary: ['imported'] }, base: { dictionary: [] } });
    expect(stored.dictionary).toEqual(['imported', 'newword']);
  });

  it.each([
    ['dictionary', { dictionary: ['first'] }, { dictionary: ['second'] }, { dictionary: [] }, 'dictionary'],
    ['ignored issue hashes', { ignoredIssueHashes: ['first'] }, { ignoredIssueHashes: ['second'] }, { ignoredIssueHashes: [] }, 'ignoredIssueHashes'],
    ['disabled sites', { disabledSites: ['first.example'] }, { disabledSites: ['second.example'] }, { disabledSites: [] }, 'disabledSites'],
  ] as const)('merges concurrent %s array edits from two tabs', async (_field, firstPatch, secondPatch, base, key) => {
    let stored: TypeCheckSettings = DEFAULT_SETTINGS;
    storage.loadSettings.mockImplementation(async () => stored);
    storage.saveSettings.mockImplementation(async (settings) => {
      stored = settings;
    });
    const { handleRequest } = await import('../entrypoints/background');

    await Promise.all([
      handleRequest({ type: 'settings:update', patch: firstPatch, base }),
      handleRequest({ type: 'settings:update', patch: secondPatch, base }),
    ]);

    expect([...stored[key]].sort()).toEqual([...Object.values(firstPatch)[0], ...Object.values(secondPatch)[0]].sort());
  });

  const restrictedRequests = [
    { type: 'data:clear' },
    { type: 'settings:replace', settings: DEFAULT_SETTINGS },
    { type: 'site:set-enabled', hostname: 'one.example', enabled: false },
    { type: 'diagnostics:get', hostname: null, tabId: null, webAssemblyAvailable: true },
  ] as const;

  it.each(restrictedRequests)('refuses $type from a content script', async (request) => {
    storage.loadSettings.mockResolvedValue(DEFAULT_SETTINGS);
    const { handleRequest } = await import('../entrypoints/background');
    for (const sender of [
      { tab: { id: 1 } },
      { tab: { id: 1 }, url: 'https://web.example/' },
      // A frame without a tab (a prerendered page) is still a web page.
      { url: 'https://web.example/' },
      { tab: { id: 1 }, url: 'https://web.example/?chrome-extension://wordwarden/options.html' },
      { tab: { id: 1 }, url: 'chrome-extension://wordwarden-lookalike/options.html' },
    ]) {
      await expect(handleRequest(request, sender)).resolves.toEqual({ ok: false, error: 'Not allowed from a web page.' });
    }
    expect(storage.saveSettings).not.toHaveBeenCalled();
    expect(storage.clearSettings).not.toHaveBeenCalled();
  });

  it.each(restrictedRequests)('allows $type from Settings in its own tab and from the popup', async (request) => {
    storage.loadSettings.mockResolvedValue(DEFAULT_SETTINGS);
    storage.loadRecentErrors.mockResolvedValue([]);
    const { browser } = await import('wxt/browser');
    vi.mocked(browser.runtime.getManifest).mockReturnValue({ version: '1.6.4' } as never);
    vi.mocked(browser.runtime.getPlatformInfo).mockResolvedValue({ os: 'win' } as never);
    const { handleRequest } = await import('../entrypoints/background');
    for (const sender of [
      { tab: { id: 1 }, url: 'chrome-extension://wordwarden/options.html#advanced' },
      { url: 'chrome-extension://wordwarden/popup.html' },
    ]) {
      await expect(handleRequest(request, sender)).resolves.toMatchObject({ ok: true });
    }
  });

  describe('full lists', () => {
    const entries = (count: number): readonly string[] =>
      Array.from({ length: count }, (_, index) => `w${String(index).padStart(5, '0')}`);

    function storeIn(initial: Partial<TypeCheckSettings>): () => TypeCheckSettings {
      let stored: TypeCheckSettings = { ...DEFAULT_SETTINGS, ...initial };
      storage.loadSettings.mockImplementation(async () => stored);
      storage.saveSettings.mockImplementation(async (settings) => {
        stored = settings;
      });
      return () => stored;
    }

    it.each(['dictionary', 'ignoredIssueHashes', 'disabledSites'] as const)(
      'refuses the second of two tabs adding the last %s entry instead of dropping one', async (field) => {
        const base = entries(MAX_SETTINGS_LIST_LENGTH - 1);
        const stored = storeIn({ [field]: base });
        const { handleRequest } = await import('../entrypoints/background');
        const [first, second] = await Promise.all(['aaa', 'zzz'].map((added) => handleRequest({
          type: 'settings:update', patch: { [field]: [...base, added].sort() }, base: { [field]: base },
        })));
        expect(first).toMatchObject({ ok: true });
        expect(second).toMatchObject({ ok: false, error: expect.stringContaining('full') });
        expect(stored()[field]).toHaveLength(MAX_SETTINGS_LIST_LENGTH);
        expect(stored()[field]).toEqual([...base, 'aaa'].sort());
      },
    );

    it('still takes a duplicate, a removal and a swap when the list is full', async () => {
      const full = entries(MAX_SETTINGS_LIST_LENGTH);
      const stored = storeIn({ dictionary: full });
      const { handleRequest } = await import('../entrypoints/background');
      const stale = full.slice(0, -1);
      const last = full[full.length - 1] ?? '';
      await expect(handleRequest({
        type: 'settings:update', patch: { dictionary: full }, base: { dictionary: stale },
      })).resolves.toMatchObject({ ok: true });
      await expect(handleRequest({
        type: 'settings:update', patch: { dictionary: [...stale.slice(1), 'swapped'] }, base: { dictionary: stale },
      })).resolves.toMatchObject({ ok: true });
      expect(stored().dictionary).toHaveLength(MAX_SETTINGS_LIST_LENGTH);
      expect(stored().dictionary).toContain(last);
      expect(stored().dictionary).not.toContain(full[0]);
    });

    it('says so when no more websites can be turned off, and still turns one back on', async () => {
      const sites = entries(MAX_SETTINGS_LIST_LENGTH).map((name) => `${name}.example`);
      const stored = storeIn({ disabledSites: sites });
      const { handleRequest } = await import('../entrypoints/background');
      await expect(handleRequest({ type: 'site:set-enabled', hostname: 'a.example', enabled: false }))
        .resolves.toMatchObject({ ok: false, error: expect.stringContaining('full') });
      expect(stored().disabledSites).toEqual(sites);
      await expect(handleRequest({ type: 'site:set-enabled', hostname: sites[0], enabled: false }))
        .resolves.toMatchObject({ ok: true });
      await expect(handleRequest({ type: 'site:set-enabled', hostname: sites[0], enabled: true }))
        .resolves.toMatchObject({ ok: true });
      expect(stored().disabledSites).toHaveLength(MAX_SETTINGS_LIST_LENGTH - 1);
    });

    it('keeps the stored list and takes the next change after a rejected write', async () => {
      const stored = storeIn({ dictionary: ['kept'] });
      const { handleRequest } = await import('../entrypoints/background');
      storage.saveSettings.mockRejectedValueOnce(new Error('QUOTA_BYTES quota exceeded'));
      const add = (word: string) => handleRequest({
        type: 'settings:update', patch: { dictionary: ['kept', word] }, base: { dictionary: ['kept'] },
      });
      await expect(add('lost')).rejects.toThrow('quota');
      expect(stored().dictionary).toEqual(['kept']);
      await expect(add('next')).resolves.toMatchObject({ ok: true });
      expect(stored().dictionary).toEqual(['kept', 'next']);
    });
  });

  it('returns authoritative settings without saving a no-op patch', async () => {
    const stored = { ...DEFAULT_SETTINGS, dictionary: ['existing'] };
    storage.loadSettings.mockResolvedValue(stored);
    const { handleRequest } = await import('../entrypoints/background');

    await expect(handleRequest({ type: 'settings:update', patch: { dictionary: ['existing'] } }))
      .resolves.toEqual({ ok: true, settings: stored });
    expect(storage.saveSettings).not.toHaveBeenCalled();
  });

  it('records typing counts only while typing stats are on', async () => {
    const delta = { characters: 120, typingMs: 30_000, mistakes: 2 };
    storage.loadSettings.mockResolvedValue(DEFAULT_SETTINGS);
    const { handleRequest } = await import('../entrypoints/background');
    await expect(handleRequest({ type: 'typing-stats:add', delta })).resolves.toEqual({ ok: true });
    expect(storage.recordTypingStats).toHaveBeenCalledWith(delta);

    storage.recordTypingStats.mockClear();
    storage.loadSettings.mockResolvedValue({ ...DEFAULT_SETTINGS, typingStats: false });
    await handleRequest({ type: 'typing-stats:add', delta });
    expect(storage.recordTypingStats).not.toHaveBeenCalled();
    await expect(handleRequest({ type: 'typing-stats:add', delta: { ...delta, characters: -1 } }))
      .resolves.toEqual({ ok: false, error: 'Invalid request.' });
  });

  it('saves a colour-vision change', async () => {
    let stored: TypeCheckSettings = DEFAULT_SETTINGS;
    storage.loadSettings.mockImplementation(async () => stored);
    storage.saveSettings.mockImplementation(async (settings) => {
      stored = settings;
    });

    const { handleRequest } = await import('../entrypoints/background');
    await handleRequest({ type: 'settings:update', patch: { colorVision: 'red-green' } });

    expect(stored.colorVision).toBe('red-green');
  });

  it('merges a settings patch with concurrent site changes', async () => {
    let stored: TypeCheckSettings = DEFAULT_SETTINGS;
    storage.loadSettings.mockImplementation(async () => stored);
    storage.saveSettings.mockImplementation(async (settings) => {
      stored = settings;
    });

    const { handleRequest } = await import('../entrypoints/background');
    const [updateResponse, siteResponse] = await Promise.all([
      handleRequest({ type: 'settings:update', patch: { enabled: false } }),
      handleRequest({ type: 'site:set-enabled', hostname: 'example.com', enabled: false }),
    ]);

    expect(updateResponse).toEqual({ ok: true, settings: { ...DEFAULT_SETTINGS, enabled: false } });
    expect(siteResponse).toEqual({
      ok: true,
      settings: { ...DEFAULT_SETTINGS, enabled: false, disabledSites: ['example.com'] },
    });
    expect(stored).toEqual({ ...DEFAULT_SETTINGS, enabled: false, disabledSites: ['example.com'] });
  });

  it('adds and removes a site in the list of websites to check when only those are checked', async () => {
    let stored: TypeCheckSettings = { ...DEFAULT_SETTINGS, siteMode: 'listed', disabledSites: ['kept.example'] };
    storage.loadSettings.mockImplementation(async () => stored);
    storage.saveSettings.mockImplementation(async (settings) => { stored = settings; });
    const { handleRequest } = await import('../entrypoints/background');
    await handleRequest({ type: 'site:set-enabled', hostname: 'Example.com', enabled: true });
    expect(stored).toMatchObject({ listedSites: ['example.com'], disabledSites: ['kept.example'] });
    await handleRequest({ type: 'site:set-enabled', hostname: 'example.com', enabled: false });
    expect(stored).toMatchObject({ listedSites: [], disabledSites: ['kept.example'] });
  });

  it('keeps rules turned off in two tabs at once', async () => {
    let stored: TypeCheckSettings = DEFAULT_SETTINGS;
    storage.loadSettings.mockImplementation(async () => stored);
    storage.saveSettings.mockImplementation(async (settings) => { stored = settings; });
    const { handleRequest } = await import('../entrypoints/background');
    for (const rule of ['AnA', 'RepeatedWords']) {
      await handleRequest({ type: 'settings:update', patch: { disabledRules: [rule] }, base: { disabledRules: [] } });
    }
    expect(stored.disabledRules).toEqual(['AnA', 'RepeatedWords']);
  });

  it('finishes earlier diagnostic writes before clearing local data', async () => {
    const { handleRequest } = await import('../entrypoints/background');
    const order: string[] = [];
    storage.recordRecentError.mockImplementationOnce(async () => {
      await Promise.resolve();
      order.push('reported');
    });
    storage.clearSettings.mockImplementationOnce(async () => { order.push('cleared'); });
    await Promise.all([
      handleRequest({ type: 'error:report', message: 'Test error' }),
      handleRequest({ type: 'data:clear' }),
    ]);
    expect(order).toEqual(['reported', 'cleared']);
  });

  it('keeps reported errors and asks the reporting tab how checking went', async () => {
    storage.loadSettings.mockResolvedValue(DEFAULT_SETTINGS);
    storage.recordRecentError.mockResolvedValue(undefined);
    storage.loadRecentErrors.mockResolvedValue([
      { at: '2026-10-11T00:00:00.000Z', where: 'page', message: 'Grammar checker failed: out of memory' },
    ]);
    tabs.sendMessage.mockResolvedValue({
      hostname: 'github.com', editor: 'textarea', checker: 'ready', lastCheckMs: 31, underlines: 2,
    });
    const { browser } = await import('wxt/browser');
    vi.mocked(browser.runtime.getManifest).mockReturnValue({ version: '1.1.0' } as never);
    vi.mocked(browser.runtime.getPlatformInfo).mockResolvedValue({ os: 'win' } as never);

    const { handleRequest } = await import('../entrypoints/background');
    expect(await handleRequest({ type: 'error:report', message: 'Grammar checker failed: out of memory' }))
      .toEqual({ ok: true });
    expect(storage.recordRecentError).toHaveBeenCalledWith('page', 'Grammar checker failed: out of memory');

    const response = await handleRequest({ type: 'diagnostics:get', hostname: 'github.com', tabId: 7, webAssemblyAvailable: true });
    expect(tabs.sendMessage).toHaveBeenCalledWith(7, { type: 'page:status' });
    if (!response.ok || !('diagnostics' in response)) throw new Error('Expected diagnostics.');
    expect(response.diagnostics.site).toEqual({
      hostname: 'github.com', on: true, page: { editor: 'textarea', checker: 'ready', lastCheckMs: 31, underlines: 2 },
    });
    expect(response.diagnostics.recentErrors).toHaveLength(1);
  });
});
