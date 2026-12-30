import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CUSTOM_UNDERLINES, DEFAULT_SETTINGS, type TypeCheckSettings } from '#/core/settings';

const runtimeRequest = vi.hoisted(() => vi.fn());
const updateSettings = vi.hoisted(() => vi.fn());
vi.mock('wxt/browser', () => ({
  browser: { tabs: { create: vi.fn() }, storage: { onChanged: { addListener: vi.fn(), removeListener: vi.fn() } } },
}));
vi.mock('#/ui/runtime', () => ({ runtimeRequest }));
vi.mock('#/ui/settings-update', () => ({ updateSettings }));

afterEach(() => {
  vi.resetModules();
  runtimeRequest.mockReset();
  updateSettings.mockReset();
  document.body.replaceChildren();
});

async function waitFor(assertion: () => void): Promise<void> {
  await vi.waitFor(assertion, { timeout: 5_000 });
}

async function renderOptions(): Promise<void> {
  document.body.innerHTML = '<div id="root"></div>';
  await import('../entrypoints/options/main');
  await waitFor(() => expect(document.querySelector('#root')?.childElementCount).toBeGreaterThan(0));
}

describe('options settings UI', () => {
  it('also deletes the typing panel preference when clearing all data', async () => {
    const key = 'wordwarden-playground-panel';
    localStorage.setItem(key, 'hidden');
    vi.stubGlobal('confirm', () => true);
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => undefined);
    runtimeRequest.mockResolvedValue({ ok: true, settings: DEFAULT_SETTINGS });
    try {
      await renderOptions();
      await vi.waitFor(() => expect(document.querySelector('button.danger')).not.toBeNull());
      document.querySelector<HTMLButtonElement>('button.danger')?.click();
      await vi.waitFor(() => expect(localStorage.getItem(key)).toBeNull());
      expect(runtimeRequest).toHaveBeenCalledWith({ type: 'data:clear' });
      expect(reload).toHaveBeenCalledOnce();
    } finally {
      reload.mockRestore();
      vi.unstubAllGlobals();
      localStorage.removeItem(key);
    }
  });

  it('shows a failed settings load and retries it', async () => {
    runtimeRequest
      .mockRejectedValueOnce(new Error('Storage unavailable'))
      .mockResolvedValue({ ok: true, settings: {
        ...DEFAULT_SETTINGS, dialect: 'american' as const,
      } });

    await renderOptions();

    await waitFor(() => expect(document.body.textContent).toContain('Storage unavailable'));
    const retry = document.querySelector<HTMLButtonElement>('[data-testid="retry-settings-load"]');
    expect(retry).not.toBeNull();
    retry?.click();
    await waitFor(() => expect(document.querySelector('h1')?.textContent).toBe('Settings'));
    expect(document.body.textContent).not.toContain('Storage unavailable');
    expect(runtimeRequest).toHaveBeenCalledTimes(2);
  });

  it('saves custom underline colours typed as RGB numbers', async () => {
    const stored = {
      ...DEFAULT_SETTINGS, dialect: 'american' as const,
    };
    runtimeRequest.mockResolvedValue({ ok: true, settings: stored });
    updateSettings.mockImplementation(async (_current, next) => next);
    await renderOptions();
    await waitFor(() => expect(document.querySelector('[data-testid="underline-spelling-green"]')).not.toBeNull());
    const green = document.querySelector<HTMLInputElement>('[data-testid="underline-spelling-green"]');
    if (green === null) throw new Error('Green input is missing.');
    expect(green.value).toBe('47');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(green, '200');
    green.dispatchEvent(new Event('input', { bubbles: true }));
    const sample = document.querySelector<HTMLElement>('[data-testid="underline-spelling"] .underline-sample');
    await waitFor(() => expect(sample?.style.borderBottom).toContain('#d3c82f'));
    const preview = document.querySelector<HTMLElement>('[data-testid="underline-preview"] .spelling');
    expect(preview?.style.borderBottom).toContain('#d3c82f');
    expect(updateSettings).not.toHaveBeenCalled();
    document.querySelector<HTMLButtonElement>('[data-testid="apply-underlines"]')?.click();

    await waitFor(() => expect(updateSettings).toHaveBeenCalled());
    const [, next] = updateSettings.mock.calls[0] as [unknown, { colorVision: string; customUnderlines: typeof DEFAULT_CUSTOM_UNDERLINES }];
    expect(next.colorVision).toBe('custom');
    expect(next.customUnderlines.spelling.color).toBe('#d3c82f');
    expect(next.customUnderlines.grammar).toEqual(DEFAULT_CUSTOM_UNDERLINES.grammar);
  });

  it('keeps an added dictionary word after a failed save', async () => {
    runtimeRequest.mockResolvedValue({ ok: true, settings: {
      ...DEFAULT_SETTINGS, dialect: 'american' as const,
    } });
    updateSettings.mockRejectedValue(new Error('Save failed'));
    await renderOptions();
    await waitFor(() => expect(document.querySelector('[data-testid="dictionary-word"]')).not.toBeNull());
    const input = document.querySelector<HTMLInputElement>('[data-testid="dictionary-word"]');
    if (input === null) throw new Error('Dictionary input is missing.');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, 'Ada');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent === 'Add word')?.click();
    await waitFor(() => expect(document.body.textContent).toContain('Save failed'));
    expect(input.value).toBe('Ada');
  });

  it('clears an actionable import preview when a later import fails', async () => {
    runtimeRequest.mockResolvedValue({ ok: true, settings: {
      ...DEFAULT_SETTINGS, dialect: 'american' as const,
    } });
    await renderOptions();
    await waitFor(() => expect(document.querySelector('[data-testid="settings-import"]')).not.toBeNull());
    const input = document.querySelector<HTMLInputElement>('[data-testid="settings-import"]');
    if (input === null) throw new Error('Settings import input is missing.');
    const selectFile = (file: File): void => {
      Object.defineProperty(input, 'files', { configurable: true, value: [file] });
      input.dispatchEvent(new Event('change', { bubbles: true }));
    };

    selectFile(new File(['Ada'], 'dictionary.txt', { type: 'text/plain' }));
    await waitFor(() => expect(document.body.textContent).toContain('Merge 1 new word'));
    selectFile(new File(['two words'], 'invalid.txt', { type: 'text/plain' }));

    await waitFor(() => expect(document.body.textContent).toContain('Invalid dictionary word: two words'));
    expect(document.body.textContent).not.toContain('Merge 1 new word');
  });

  it('locks dictionary actions while a save is pending', async () => {
    const settings = {
      ...DEFAULT_SETTINGS, dialect: 'american' as const,
    };
    runtimeRequest.mockResolvedValue({ ok: true, settings });
    let finishSave!: (saved: Omit<typeof settings, 'dictionary'> & { dictionary: string[] }) => void;
    updateSettings.mockImplementation(() => new Promise<Parameters<typeof finishSave>[0]>((resolve) => { finishSave = resolve; }));
    await renderOptions();
    await waitFor(() => expect(document.querySelector('[data-testid="dictionary-word"]')).not.toBeNull());
    const input = document.querySelector<HTMLInputElement>('[data-testid="dictionary-word"]');
    if (input === null) throw new Error('Dictionary input is missing.');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, 'Ada');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const add = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent === 'Add word');
    add?.click();

    await waitFor(() => expect(updateSettings).toHaveBeenCalledTimes(1));
    expect(input.disabled).toBe(true);
    expect(add?.disabled).toBe(true);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(updateSettings).toHaveBeenCalledTimes(1);

    finishSave({ ...settings, dictionary: ['Ada'] });
    await waitFor(() => expect(input.disabled).toBe(false));
  });

  it('offers one Report issue button and a hint in the dictionary field', async () => {
    runtimeRequest.mockResolvedValue({ ok: true, settings: {
      ...DEFAULT_SETTINGS, dialect: 'american' as const,
    } });
    await renderOptions();
    await waitFor(() => expect(document.querySelector('h1')?.textContent).toBe('Settings'));
    const reportButtons = Array.from(document.querySelectorAll('button'))
      .filter((button) => button.textContent === 'Report issue');
    expect(reportButtons).toHaveLength(1);
    expect(document.querySelector<HTMLInputElement>('[data-testid="dictionary-word"]')?.placeholder)
      .toBe('Add a word, e.g. a name or brand');
  });

  it('focuses the report modal, makes its background inert, and restores its opener after Escape', async () => {
    runtimeRequest.mockResolvedValue({ ok: true, settings: {
      ...DEFAULT_SETTINGS, dialect: 'american' as const,
    } });
    await renderOptions();
    await waitFor(() => expect(document.querySelector('h1')?.textContent).toBe('Settings'));
    const opener = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find((button) => button.textContent === 'Report issue');
    opener?.focus();
    opener?.click();
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).not.toBeNull());

    const heading = document.getElementById('report-heading');
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(document.querySelector('header.settings-header')?.hasAttribute('inert')).toBe(true);
    expect(document.querySelector('.settings-layout')?.hasAttribute('inert')).toBe(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    const close = document.querySelector<HTMLButtonElement>('[aria-label="Close diagnostic report"]');
    await waitFor(() => expect(document.activeElement).toBe(close));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }));
    const generate = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')).find((button) => button.textContent === 'Generate diagnostic log');
    await waitFor(() => expect(document.activeElement).toBe(generate));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });
});

describe('choosing what is checked and where', () => {
  async function openWith(settings: Partial<TypeCheckSettings>): Promise<void> {
    runtimeRequest.mockResolvedValue({ ok: true, settings: { ...DEFAULT_SETTINGS, ...settings } });
    updateSettings.mockImplementation(async (_current, next) => next);
    await renderOptions();
    await waitFor(() => expect(document.querySelector('#checking')).not.toBeNull());
  }
  function control<T extends HTMLElement>(selector: string): T {
    const element = document.querySelector<T>(selector);
    if (element === null) throw new Error(`Missing: ${selector}`);
    return element;
  }
  async function saved(times = 1): Promise<TypeCheckSettings> {
    await waitFor(() => expect(updateSettings).toHaveBeenCalledTimes(times));
    const [, next] = updateSettings.mock.calls[times - 1] as [unknown, TypeCheckSettings];
    return next;
  }
  function type(input: HTMLInputElement, value: string): void {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  function pick(select: HTMLSelectElement, value: string): void {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }

  it('finds checks in a collapsed group without changing a setting or losing a draft', async () => {
    await openWith({});
    const search = control<HTMLInputElement>('[aria-label="Search settings"]');
    const entry = control<HTMLInputElement>('[data-testid="site-entry"]');
    type(entry, 'pending.example');
    const extra = control<HTMLDetailsElement>('details.extra-checks');
    expect(extra.open).toBe(false);
    type(search, '  OXFORD  ');
    await waitFor(() => expect(control('.settings-results button').textContent).toBe('Oxford comma'));
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await waitFor(() => expect(extra.open).toBe(true));
    expect(document.activeElement?.textContent).toBe('Oxford comma');
    expect(entry.value).toBe('pending.example');
    expect(updateSettings).not.toHaveBeenCalled();
  });

  it('announces no matching settings and restores section links on Escape', async () => {
    await openWith({});
    const search = control<HTMLInputElement>('[aria-label="Search settings"]');
    expect(control('.settings-nav [aria-current="location"]').textContent).toBe('Checking');
    type(search, 'pending.example');
    await waitFor(() => expect(control('.settings-nav [role="status"]').textContent).toContain('No matching settings'));
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await waitFor(() => expect(search.value).toBe(''));
    expect(control('.settings-nav [aria-current="location"]').textContent).toBe('Checking');
  });

  it('switches one kind of mistake off and keeps the rest', async () => {
    await openWith({});
    control('[role="switch"][aria-label="Punctuation"]').click();
    expect((await saved()).checks).toEqual({ ...DEFAULT_SETTINGS.checks, punctuation: false });
  });

  it('locks the kinds of mistake while corrections are off everywhere', async () => {
    await openWith({ enabled: false });
    expect(control<HTMLButtonElement>('[role="switch"][aria-label="Grammar"]').disabled).toBe(true);
  });

  it('switches an extra check on', async () => {
    await openWith({});
    const toggle = control('[role="switch"][aria-label="Long sentences"]');
    control('details.extra-checks summary').click();
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    toggle.click();
    expect((await saved()).extraChecks).toEqual({ oxfordComma: false, longSentences: true });
  });

  it('lists turned-off rules by name and turns one back on', async () => {
    await openWith({ disabledRules: ['AnA', 'RepeatedWords'] });
    expect(control('[aria-label="Rules you turned off"]').textContent).toContain('Repeated words');
    control('[aria-label="Turn back on: Repeated words"]').click();
    expect((await saved()).disabledRules).toEqual(['AnA']);
  });

  it('adds typed and pasted websites to the list in use', async () => {
    await openWith({ siteMode: 'listed', disabledSites: ['kept.example'] });
    type(control('[data-testid="site-entry"]'), 'https://Mail.example.com/inbox, notes.example');
    control('[data-testid="add-site"]').click();
    expect(await saved()).toMatchObject({ listedSites: ['mail.example.com', 'notes.example'], disabledSites: ['kept.example'] });
    await waitFor(() => expect(control<HTMLInputElement>('[data-testid="site-entry"]').value).toBe(''));
  });

  it('turns a typed website off when every site is checked', async () => {
    await openWith({});
    type(control('[data-testid="site-entry"]'), 'example.com');
    control('[data-testid="add-site"]').click();
    expect((await saved()).disabledSites).toEqual(['example.com']);
  });

  it('says which entry is not a website, and saves nothing', async () => {
    await openWith({});
    type(control('[data-testid="site-entry"]'), 'example.com a..b');
    control('[data-testid="add-site"]').click();
    await waitFor(() => expect(document.body.textContent).toContain('“a..b” is not a website address.'));
    expect(updateSettings).not.toHaveBeenCalled();
  });

  it('changes where to check, the badge and how suggestions open', async () => {
    await openWith({});
    pick(control('[data-testid="site-mode"]'), 'listed');
    expect((await saved()).siteMode).toBe('listed');
    await waitFor(() => expect(document.body.textContent).toContain('No websites listed, so nothing is checked yet.'));
    pick(control('[data-testid="open-suggestions"]'), 'click');
    expect((await saved(2)).openSuggestions).toBe('click');
    await waitFor(() => expect(control<HTMLButtonElement>('[role="switch"][aria-label="Badge in the text box"]').disabled).toBe(false));
    control('[role="switch"][aria-label="Badge in the text box"]').click();
    expect((await saved(3)).showBadge).toBe(false);
  });

  it('links to every section it has', async () => {
    await openWith({});
    const links = [...document.querySelectorAll('.settings-nav a')].map((link) => link.getAttribute('href')?.slice(1));
    expect(links).toEqual([...document.querySelectorAll('.settings-section')].map((section) => section.id));
    expect(links).toContain('support');
  });
});
