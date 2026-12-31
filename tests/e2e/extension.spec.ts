import {
  chromium,
  expect,
  test,
  type BrowserContext,
  type CDPSession,
  type Page,
} from '@playwright/test';
import { resolve } from 'node:path';
import { PAGE_STATUS_REQUEST } from '../../src/core/messages';
import { POPULAR_VOCABULARY } from '../../src/core/popular-vocabulary';
import type { PageStatus } from '../../src/core/diagnostics';

declare const chrome: typeof import('wxt/browser').browser;

let context: BrowserContext | null = null;

type ShadowNode = Readonly<{ nodeId: number; attributes?: string[] }>;

function attributes(node: ShadowNode): Readonly<Record<string, string>> {
  const values = node.attributes ?? [];
  return Object.freeze(
    Object.fromEntries(
      Array.from({ length: values.length / 2 }, (_, index) => [
        values[index * 2] ?? '',
        values[index * 2 + 1] ?? '',
      ]),
    ),
  );
}

async function shadowNodes(cdp: CDPSession, testId: string): Promise<readonly ShadowNode[]> {
  const result = await cdp.send('DOM.getFlattenedDocument', { depth: -1, pierce: true });
  return result.nodes.filter((node) => attributes(node)['data-testid'] === testId);
}

async function clickShadowNode(
  page: Page,
  cdp: CDPSession,
  node: ShadowNode,
): Promise<void> {
  const box = await cdp.send('DOM.getBoxModel', { nodeId: node.nodeId });
  const quad = box.model.border;
  await page.mouse.click(
    ((quad[0] ?? 0) + (quad[2] ?? 0) + (quad[4] ?? 0) + (quad[6] ?? 0)) / 4,
    ((quad[1] ?? 0) + (quad[3] ?? 0) + (quad[5] ?? 0) + (quad[7] ?? 0)) / 4,
  );
}

// The status listener is installed only after the content script has loaded its settings.
async function activeEditor(): Promise<PageStatus['editor'] | undefined> {
  const worker = context?.serviceWorkers()[0];
  if (!worker) throw new Error('Extension service worker is unavailable.');
  return worker.evaluate(async (type) => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (tab?.id === undefined) return undefined;
    // A tab still starting up has no receiver yet.
    const status: PageStatus | undefined = await chrome.tabs.sendMessage(
      tab.id, { type }, { frameId: 0 },
    ).catch(() => undefined);
    return status?.editor;
  }, PAGE_STATUS_REQUEST);
}

function loadedExtensionId(): string {
  const worker = context?.serviceWorkers()[0];
  if (worker === undefined) throw new Error('Extension service worker is unavailable.');
  return new URL(worker.url()).hostname;
}

test.beforeAll(async () => {
  const extensionPath = resolve('.output/chrome-mv3');
  context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    headless: true,
    ignoreDefaultArgs: ['--disable-extensions'],
    args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
  });
  if (context.serviceWorkers().length === 0) {
    await context.waitForEvent('serviceworker', { timeout: 10_000 });
  }
});

test.afterAll(async () => {
  await context?.close();
});

test('keeps underlines and suggestions when the default badge is switched off', async () => {
  if (context === null) throw new Error('Extension browser context did not start.');
  const settings = await context.newPage();
  await settings.goto(`chrome-extension://${loadedExtensionId()}/options.html`);
  const toggle = settings.getByRole('switch', { name: 'Badge in the text box' });
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(toggle).toBeEnabled();
  await settings.reload();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  const { page, cdp } = await openFixture('no-badge', '<textarea id="field">This has a speling mistake.</textarea>');
  await page.locator('#field').focus();
  await marksAppear(cdp, 1);
  expect(await shadowNodes(cdp, 'status-badge')).toHaveLength(0);
  const [mark] = await shadowNodes(cdp, 'issue-mark');
  await clickShadowNode(page, cdp, mark!);
  await expect.poll(async () => (await shadowNodes(cdp, 'apply-suggestion')).length).toBeGreaterThan(0);
  const [ignore] = await shadowNodes(cdp, 'ignore-once');
  await clickShadowNode(page, cdp, ignore!);
  await expect.poll(async () => (await shadowNodes(cdp, 'issue-mark')).length).toBe(0);
  await expect(page.locator('#field')).toBeFocused();
  await page.locator('#field').fill('This has a speling mistake again.');
  await marksAppear(cdp, 1);
  expect(await shadowNodes(cdp, 'status-badge')).toHaveLength(0);
  await toggle.click();
  await expect.poll(async () => (await shadowNodes(cdp, 'status-badge')).length).toBe(1);
  await page.close();
  await settings.close();
});

test('loads without touching sensitive fields', async () => {
  if (context === null) throw new Error('Extension browser context did not start.');
  const page = await context.newPage();
  const browserMessages: string[] = [];
  page.on('console', (message) => browserMessages.push(message.text()));
  page.on('pageerror', (error) => browserMessages.push(error.message));
  await page.goto('http://127.0.0.1:4173');
  await page.locator('#editor').focus();
  await expect(page.locator('#private')).toHaveValue('secret');
  await expect(
    page.locator('#typecheck-root'),
    `Browser messages: ${browserMessages.join(' | ')}`,
  ).toHaveCount(1);
});

test('checks a field that already had focus when the extension started', async () => {
  if (context === null) throw new Error('Extension browser context did not start.');
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('DOM.enable');
  await page.goto('http://127.0.0.1:4173/?autofocus');
  await expect
    .poll(async () => (await shadowNodes(cdp, 'issue-mark')).length, { timeout: 10_000 })
    .toBeGreaterThan(0);
  await page.close();
});

test('surfaces individual grammar issues in the reported sentence', async () => {
  if (context === null) throw new Error('Extension browser context did not start.');
  const extensionId = loadedExtensionId();
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('DOM.enable');
  await page.goto(`chrome-extension://${extensionId}/playground.html`);
  await page.locator('#editor').fill(
    'Me and my friend was going to the shops yesterday but we doesnt know where it is so we was walking around for nearly two hour and then someone tell us that the shop have already closed before we got there.',
  );

  await expect
    .poll(async () => (await shadowNodes(cdp, 'issue-mark')).length, { timeout: 10_000 })
    .toBe(7);
  const marks = await shadowNodes(cdp, 'issue-mark');
  expect(marks.filter((node) => attributes(node).class === 'mark grammar')).toHaveLength(6);
  expect(marks.filter((node) => attributes(node).class === 'mark spelling')).toHaveLength(1);
  await page.close();
});

test('keeps unresolved issue markers active after applying one correction', async () => {
  if (context === null) throw new Error('Extension browser context did not start.');
  const extensionId = loadedExtensionId();
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('DOM.enable');
  await page.goto(`chrome-extension://${extensionId}/playground.html`);
  const editor = page.locator('#editor');
  await editor.fill('wrods and teh');

  await expect
    .poll(async () => (await shadowNodes(cdp, 'issue-mark')).length, { timeout: 10_000 })
    .toBeGreaterThanOrEqual(2);
  const issueMarks = await shadowNodes(cdp, 'issue-mark');
  const firstIssue = issueMarks.find((node) => attributes(node)['aria-label']?.includes('wrods'));
  if (firstIssue === undefined) throw new Error('Expected a spelling marker for “wrods”.');
  await clickShadowNode(page, cdp, firstIssue);

  await expect
    .poll(async () => (await shadowNodes(cdp, 'apply-suggestion')).length)
    .toBeGreaterThan(0);
  const [replacement] = await shadowNodes(cdp, 'apply-suggestion');
  if (replacement === undefined) throw new Error('Expected a replacement button.');
  await clickShadowNode(page, cdp, replacement);
  await page.evaluate(() => window.dispatchEvent(new Event('resize')));

  expect((await shadowNodes(cdp, 'issue-mark')).length).toBeGreaterThanOrEqual(1);
  await expect(editor).not.toHaveValue(/wrods/u);
  await expect(editor).toHaveValue(/teh/u);
  await page.close();
});

test('preserves native undo and redo for a website textarea correction', async () => {
  if (context === null) throw new Error('Extension browser context did not start.');
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('DOM.enable');
  await page.goto('http://127.0.0.1:4173');
  const editor = page.locator('#editor');
  await editor.fill('wrods and text');
  await expect.poll(async () => (await shadowNodes(cdp, 'issue-mark'))
    .some((node) => attributes(node)['aria-label']?.includes('wrods')), { timeout: 10_000 }).toBe(true);
  const mark = (await shadowNodes(cdp, 'issue-mark'))
    .find((node) => attributes(node)['aria-label']?.includes('wrods'));
  if (!mark) throw new Error('Missing word marker.');
  await clickShadowNode(page, cdp, mark);
  await expect.poll(async () => (await shadowNodes(cdp, 'apply-suggestion')).length).toBeGreaterThan(0);
  const [button] = await shadowNodes(cdp, 'apply-suggestion');
  if (!button) throw new Error('Missing replacement.');
  await clickShadowNode(page, cdp, button);
  await expect(editor).not.toHaveValue('wrods and text');
  const corrected = await editor.inputValue();
  await editor.press('Control+z');
  await expect(editor).toHaveValue('wrods and text');
  await editor.press('Control+Shift+z');
  await expect(editor).toHaveValue(corrected);
  await page.close();
});

test('corrects the right word in a multi-paragraph contenteditable with undo and redo', async () => {
  if (context === null) throw new Error('Extension browser context did not start.');
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('DOM.enable');
  await page.goto('http://127.0.0.1:4173');
  const editor = page.locator('#rich-blocks');
  await editor.locator('div').first().click();
  await page.keyboard.press('End');
  await page.keyboard.type(' ');
  await expect.poll(async () => (await shadowNodes(cdp, 'issue-mark'))
    .some((node) => attributes(node)['aria-label']?.includes('wrods')), { timeout: 10_000 }).toBe(true);
  const mark = (await shadowNodes(cdp, 'issue-mark'))
    .find((node) => attributes(node)['aria-label']?.includes('wrods'));
  if (!mark) throw new Error('Missing word marker.');
  await clickShadowNode(page, cdp, mark);
  await expect.poll(async () => (await shadowNodes(cdp, 'apply-suggestion')).length).toBeGreaterThan(0);
  const [button] = await shadowNodes(cdp, 'apply-suggestion');
  if (!button) throw new Error('Missing replacement.');
  await clickShadowNode(page, cdp, button);
  await expect(editor).not.toContainText('wrods');
  await expect(editor.locator('div').nth(1)).toHaveText(/^Second [a-z]+ here\.$/u);
  await expect(editor.locator('div').first()).toContainText('First line here.');
  const corrected = await editor.innerHTML();
  await page.keyboard.press('Control+z');
  await expect(editor).toContainText('wrods');
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(() => editor.innerHTML()).toBe(corrected);
  await page.close();
});

test('replaces the word, not the cursor position, in an editor that tracks its own selection', async () => {
  if (context === null) throw new Error('Extension browser context did not start.');
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('DOM.enable');
  await page.goto('http://127.0.0.1:4173');
  const editor = page.locator('#lagging');
  await editor.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' ');
  const findMark = async () => (await shadowNodes(cdp, 'issue-mark'))
    .find((node) => /does not start with a capital/iu.test(attributes(node)['aria-label'] ?? ''));
  await expect.poll(async () => (await findMark()) !== undefined, { timeout: 10_000 }).toBe(true);
  const mark = await findMark();
  if (!mark) throw new Error('Missing marker for "which".');
  await clickShadowNode(page, cdp, mark);
  await expect.poll(async () => (await shadowNodes(cdp, 'apply-suggestion')).length).toBeGreaterThan(0);
  const [button] = await shadowNodes(cdp, 'apply-suggestion');
  if (!button) throw new Error('Missing replacement.');
  await clickShadowNode(page, cdp, button);
  await expect(editor).toHaveText(/^Some cloud features\. Which i find annoying\.\s?$/u);
  await page.close();
});

test('replaces the word in an editor that restores its cursor when it gets focus back', async () => {
  if (context === null) throw new Error('Extension browser context did not start.');
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('DOM.enable');
  await page.goto('http://127.0.0.1:4173');
  const editor = page.locator('#restoring');
  await editor.click();
  await page.keyboard.press('End');
  const findMark = async () => (await shadowNodes(cdp, 'issue-mark'))
    .find((node) => attributes(node)['aria-label']?.includes('sda'));
  await expect.poll(async () => (await findMark()) !== undefined, { timeout: 10_000 }).toBe(true);
  const [button] = await (async () => {
    const mark = await findMark();
    if (!mark) throw new Error('Missing marker for "sda".');
    await clickShadowNode(page, cdp, mark);
    await expect.poll(async () => (await shadowNodes(cdp, 'apply-suggestion')).length).toBeGreaterThan(0);
    return shadowNodes(cdp, 'apply-suggestion');
  })();
  if (!button) throw new Error('Missing replacement.');
  // Clicking the card takes focus from the field, as it does on Twitch.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await clickShadowNode(page, cdp, button);
  // The suggestions for "sda" are three or four letters; a fix put in the wrong place leaves more.
  await expect(editor).toHaveText(/^Say hi (?!sda$)[a-z]{3,4}$/u);
  await page.close();
});

test('reports success in an editor that draws the fix a moment later', async () => {
  if (context === null) throw new Error('Extension browser context did not start.');
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('DOM.enable');
  await page.goto('http://127.0.0.1:4173');
  const editor = page.locator('#delayed');
  await editor.click();
  await page.keyboard.press('End');
  const findMark = async () => (await shadowNodes(cdp, 'issue-mark'))
    .find((node) => attributes(node)['aria-label']?.includes('sda'));
  await expect.poll(async () => (await findMark()) !== undefined, { timeout: 10_000 }).toBe(true);
  const mark = await findMark();
  if (!mark) throw new Error('Missing marker for "sda".');
  await clickShadowNode(page, cdp, mark);
  await expect.poll(async () => (await shadowNodes(cdp, 'apply-suggestion')).length).toBeGreaterThan(0);
  const [button] = await shadowNodes(cdp, 'apply-suggestion');
  if (!button) throw new Error('Missing replacement.');
  await clickShadowNode(page, cdp, button);
  await expect(editor).toHaveText(/^Say hi (?!sda$)[a-z]{3,4}$/u);
  await expect(page.locator('#typecheck-root')).toHaveAttribute('data-state', /^(clear|issues)$/u);
  expect(await shadowNodes(cdp, 'status')).toHaveLength(0);
  await page.close();
});

test('shows an issue count badge in the field and a tick once the text is clean', async () => {
  if (context === null) throw new Error('Extension browser context did not start.');
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('DOM.enable');
  await page.goto('http://127.0.0.1:4173');
  const editor = page.locator('#editor');
  const badgeState = async (): Promise<string | undefined> => {
    const [badge] = await shadowNodes(cdp, 'status-badge');
    return badge === undefined ? undefined : attributes(badge)['data-state'];
  };
  await editor.fill('Thanks for teh update.');
  await expect.poll(badgeState, { timeout: 10_000 }).toBe('issues');
  const [badge] = await shadowNodes(cdp, 'status-badge');
  expect(attributes(badge!)['aria-label']).toBe('Wordwarden: 1 suggestion');
  await clickShadowNode(page, cdp, badge!);
  await expect.poll(async () => (await shadowNodes(cdp, 'issue-popover')).length).toBe(1);
  await expect(editor).toBeFocused();
  await editor.fill('Thanks for the update.');
  await expect.poll(badgeState, { timeout: 10_000 }).toBe('clear');
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await expect.poll(badgeState).toBeUndefined();
  await page.close();
});

test('opens Settings as a full tab and previews diagnostics before sharing', async () => {
  if (context === null) throw new Error('Extension browser context did not start.');
  const extensionId = loadedExtensionId();
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);

  const [settingsPage] = await Promise.all([
    context.waitForEvent('page'),
    popup.getByRole('button', { name: 'Report issue' }).click(),
  ]);
  await settingsPage.waitForLoadState();
  await expect(settingsPage.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
  const manifest = await settingsPage.evaluate(async () =>
    (await fetch('/manifest.json')).json() as Promise<{
      manifest_version: number;
      options_ui: { open_in_tab: boolean };
    }>,
  );
  expect(manifest.manifest_version).toBe(3);
  expect(manifest.options_ui.open_in_tab).toBe(true);

  await expect(settingsPage.getByTestId('issue-report')).toBeVisible();
  await expect(settingsPage.getByTestId('issue-report')).toHaveAttribute('role', 'dialog');
  await expect(settingsPage.locator('#report-heading')).toBeFocused();
  await expect(settingsPage.locator('#diagnostic-report')).toHaveCount(0);
  await expect(settingsPage.getByTestId('issue-report').getByRole('textbox')).toHaveCount(0);
  await settingsPage.getByRole('button', { name: 'Generate diagnostic log' }).click();

  const preview = settingsPage.locator('#diagnostic-report');
  await expect(preview).toBeVisible();
  const report = JSON.parse(await preview.inputValue()) as {
    schemaVersion: number;
    wordwarden: string;
    checker: { webAssembly: boolean };
    recentErrors: unknown[];
  };
  expect(report.schemaVersion).toBe(2);
  expect(report.wordwarden).toMatch(/^\d+\.\d+\.\d+$/u);
  expect(report.checker.webAssembly).toBe(true);
  expect(Array.isArray(report.recentErrors)).toBe(true);
  expect(report).toHaveProperty('site');
  await settingsPage.getByRole('button', { name: 'Copy log' }).click();
  await expect(settingsPage.getByText('Report copied to the clipboard.')).toBeVisible();
  await expect(settingsPage.getByRole('button', { name: 'Open GitHub Issue' })).toBeEnabled();
  await expect(settingsPage.getByText('Nothing is sent automatically.')).toBeVisible();
  await settingsPage.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(settingsPage.getByTestId('issue-report')).toHaveCount(0);
  const opener = settingsPage.getByRole('button', { name: 'Report issue', exact: true }).first();
  await opener.click();
  await expect(settingsPage.locator('#report-heading')).toBeFocused();
  await settingsPage.keyboard.press('Shift+Tab');
  await expect(settingsPage.getByRole('button', { name: 'Generate diagnostic log' })).toBeFocused();
  await settingsPage.keyboard.press('Tab');
  await expect(settingsPage.getByRole('button', { name: 'Close diagnostic report' })).toBeFocused();
  await settingsPage.keyboard.press('Escape');
  await expect(settingsPage.getByTestId('issue-report')).toHaveCount(0);
  await expect(opener).toBeFocused();
  await settingsPage.close();
});

test('does not annotate tokenized payment or OTP fields', async () => {
  if (context === null) throw new Error('Extension browser context did not start.');
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('DOM.enable');
  await page.goto('http://127.0.0.1:4173');
  await page.evaluate(() => {
    const payment = document.createElement('input');
    payment.id = 'payment';
    payment.autocomplete = 'section-checkout billing cc-number';
    const otp = document.createElement('textarea');
    otp.id = 'otp';
    otp.autocomplete = 'one-time-code';
    document.body.append(payment, otp);
  });
  await expect.poll(activeEditor).toBe('none');
  for (const id of ['payment', 'otp']) {
    await page.locator(`#${id}`).fill('wrods and teh');
    expect(await activeEditor()).toBe('none');
    expect(await shadowNodes(cdp, 'issue-mark')).toHaveLength(0);
    await expect(page.locator(`#${id}`)).toHaveValue('wrods and teh');
  }
  await page.close();
});

test('persists the dialect, searches the dictionary, and imports and exports settings', async () => {
  if (context === null) throw new Error('Extension browser context did not start.');
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${loadedExtensionId()}/options.html`);
  await popup.getByTestId('dialect').selectOption('australian');
  await expect(popup.getByTestId('dialect')).toBeEnabled();
  const options = await context.newPage();
  await options.goto(`chrome-extension://${loadedExtensionId()}/options.html`);
  await expect(options.getByTestId('dialect')).toHaveValue('australian');
  await options.getByTestId('dictionary-word').fill('TypeCheckTestWord');
  await options.getByRole('button', { name: 'Add word', exact: true }).click();
  await expect(options.getByTestId('dictionary-word')).toHaveValue('');
  await options.getByTestId('settings-import').setInputFiles({
    name: 'words.txt', mimeType: 'text/plain', buffer: Buffer.from('TypeCheckTestWord\nImportedTestWord\n'),
  });
  await expect(options.getByText('Merge 1 new word with the current dictionary?')).toBeVisible();
  await options.getByRole('button', { name: 'Confirm import', exact: true }).click();
  await expect(options.getByRole('button', { name: 'Remove ImportedTestWord', exact: true })).toBeVisible();
  await options.getByRole('searchbox', { name: 'Search dictionary' }).fill('Imported');
  await expect(options.getByRole('button', { name: 'Remove TypeCheckTestWord', exact: true })).toHaveCount(0);
  const downloadPromise = options.waitForEvent('download');
  await options.getByRole('button', { name: 'Export', exact: true }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('wordwarden-settings.json');
  const stream = await download.createReadStream();
  if (stream === null) throw new Error('Settings export was not downloaded.');
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  const exported = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { settings: { dialect: string; dictionary: string[] } };
  expect(exported.settings.dialect).toBe('australian');
  expect(exported.settings.dictionary).toEqual(expect.arrayContaining(['TypeCheckTestWord', 'ImportedTestWord']));
  for (const word of POPULAR_VOCABULARY) expect(exported.settings.dictionary).not.toContain(word);
  await options.getByTestId('settings-import').setInputFiles({
    name: 'wordwarden-settings.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ format: 'wordwarden-settings', version: 1, settings: { ...exported.settings, dialect: 'canadian' } })),
  });
  await expect(options.getByText('Replace your current settings with this file?', { exact: false })).toBeVisible();
  await options.getByRole('button', { name: 'Confirm import', exact: true }).click();
  await expect(options.getByTestId('dialect')).toHaveValue('canadian');
  await options.reload();
  await expect(options.getByRole('button', { name: 'Remove ImportedTestWord', exact: true })).toBeVisible();
  await expect(options.getByTestId('dialect')).toHaveValue('canadian');
  await options.close();
  await popup.close();
});

test('applies a dialect change to an open page without reloading it', async () => {
  if (context === null) throw new Error('Extension browser context did not start.');
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${loadedExtensionId()}/options.html`);
  await popup.getByTestId('dialect').selectOption('american');
  await expect(popup.getByTestId('dialect')).toBeEnabled();
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('DOM.enable');
  await page.goto('http://127.0.0.1:4173');
  await page.locator('#editor').fill('I like the colour red and teh blue.');
  const marked = async (word: string): Promise<boolean> => (await shadowNodes(cdp, 'issue-mark'))
    .some((node) => attributes(node)['aria-label']?.includes(word));
  await expect.poll(() => marked('colour'), { timeout: 10_000 }).toBe(true);
  await popup.bringToFront();
  await popup.getByTestId('dialect').selectOption('british');
  await expect(popup.getByText('Settings saved.', { exact: true })).toBeVisible();
  // The page re-checks with the new dialect: the typo comes back, the British spelling does not.
  await expect.poll(async () => [await marked('colour'), await marked('teh')], { timeout: 10_000 })
    .toEqual([false, true]);
  await page.close();
  await popup.close();
});

test('recognizes bundled brands offline without hiding nearby typos', async () => {
  if (context === null) throw new Error('Extension browser context did not start.');
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${loadedExtensionId()}/options.html`);
  await popup.getByTestId('dialect').selectOption('american');
  await expect(popup.getByTestId('dialect')).toBeEnabled();
  await popup.close();
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('DOM.enable');
  try {
    await context.setOffline(true);
    await page.goto(`chrome-extension://${loadedExtensionId()}/playground.html`);
    const names = POPULAR_VOCABULARY.flatMap((word) => [word, word.toLowerCase()]);
    await page.locator('#editor').fill(['Check these wrods.', ...names].join(' '));
    await expect.poll(async () => {
      const marks = await shadowNodes(cdp, 'issue-mark');
      return marks.map((node) => attributes(node)['aria-label'] ?? '').join(' | ');
    }, { timeout: 15_000 }).toContain('wrods');
    const labels = (await shadowNodes(cdp, 'issue-mark'))
      .filter((node) => attributes(node).class === 'mark spelling')
      .map((node) => attributes(node)['aria-label'] ?? '').join(' | ');
    for (const name of names) {
      expect(labels).not.toContain(name);
    }
  } finally {
    await context.setOffline(false);
    await page.close();
  }
});

test('opens the packaged typing test from the popup', async () => {
  if (context === null) throw new Error('Extension browser context did not start.');
  const extensionId = loadedExtensionId();
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);

  const [playground] = await Promise.all([
    context.waitForEvent('page'),
    popup.getByRole('button', { name: 'Open typing test page' }).click(),
  ]);
  await playground.waitForLoadState();

  expect(playground.url()).toBe(`chrome-extension://${extensionId}/playground.html`);
  await expect(playground.getByRole('heading', { name: 'Try your writing here.' })).toBeVisible();
  const editor = playground.locator('#editor');
  await playground.setViewportSize({ width: 320, height: 640 });
  await expect(editor).toBeInViewport();
  await expect(playground.getByTestId('averages')).toBeHidden();
  await expect(playground.getByTestId('current')).toBeHidden();
  await playground.getByRole('button', { name: 'Start typing test' }).click();
  await expect(playground.getByTestId('current')).toBeVisible();
  await expect(editor).toBeFocused();
  await playground.getByRole('button', { name: 'Stop test' }).click();
  await expect(playground.getByTestId('current')).toBeHidden();
  await playground.setViewportSize({ width: 1080, height: 740 });
  await editor.fill('wrods and teh');
  const cdp = await context.newCDPSession(playground);
  await cdp.send('DOM.enable');
  await expect
    .poll(async () => (await shadowNodes(cdp, 'issue-mark')).length, { timeout: 10_000 })
    .toBeGreaterThanOrEqual(2);

  await playground.close();
});

test('checks a field inside a frame', async () => {
  if (context === null) throw new Error('Extension browser context did not start.');
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('DOM.enable');
  await page.route('http://127.0.0.1:4173/framed', (route) => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><iframe id="frame" srcdoc="<textarea id=inner style=\'width:400px;height:80px\'></textarea>"></iframe>',
  }));
  await page.goto('http://127.0.0.1:4173/framed');
  const inner = page.frameLocator('#frame').locator('#inner');
  await inner.fill('wrods and teh');
  await expect
    .poll(async () => (await shadowNodes(cdp, 'issue-mark')).length, { timeout: 10_000 })
    .toBeGreaterThanOrEqual(2);
  await page.close();
});

test('leaves Alt+digit typed in another control alone while a card is open', async () => {
  if (context === null) throw new Error('Extension browser context did not start.');
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('DOM.enable');
  await page.goto('http://127.0.0.1:4173');
  await page.evaluate(() => {
    const other = document.createElement('input');
    other.id = 'other';
    document.body.append(other);
  });
  const editor = page.locator('#editor');
  await editor.fill('wrods and text');
  await expect.poll(async () => (await shadowNodes(cdp, 'issue-mark'))
    .some((node) => attributes(node)['aria-label']?.includes('wrods')), { timeout: 10_000 }).toBe(true);
  const mark = (await shadowNodes(cdp, 'issue-mark'))
    .find((node) => attributes(node)['aria-label']?.includes('wrods'));
  if (!mark) throw new Error('Missing word marker.');
  await clickShadowNode(page, cdp, mark);
  await expect.poll(async () => (await shadowNodes(cdp, 'apply-suggestion')).length).toBeGreaterThan(0);
  await page.locator('#other').focus();
  await page.keyboard.press('Alt+1');
  await expect(page.locator('#typecheck-root')).toHaveAttribute('data-state', 'clear');
  await expect(editor).toHaveValue('wrods and text');
  expect(await page.evaluate(() => document.activeElement?.id)).toBe('other');
  await page.close();
});

async function openFixture(path: string, body: string): Promise<Readonly<{ page: Page; cdp: CDPSession }>> {
  if (context === null) throw new Error('Extension browser context did not start.');
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('DOM.enable');
  const url = `http://127.0.0.1:4173/${path}`;
  await page.route(url, (route) => route.fulfill({ contentType: 'text/html', body: `<!doctype html>${body}` }));
  await page.goto(url);
  return { page, cdp };
}

type Box = Readonly<{ left: number; top: number; right: number; bottom: number }>;

/** The boxes of the underlines drawn, without the space around each word that makes it easier to point at. */
async function underlineBoxes(cdp: CDPSession): Promise<readonly Box[]> {
  const boxes: Box[] = [];
  for (const node of await shadowNodes(cdp, 'issue-mark')) {
    const { model } = await cdp.send('DOM.getBoxModel', { nodeId: node.nodeId });
    const [left = 0, top = 0, , , right = 0, bottom = 0] = model.border;
    boxes.push({ left: left + 4, top: top + 4, right: right - 4, bottom: bottom - 8 });
  }
  return boxes;
}

async function marksAppear(cdp: CDPSession, count: number): Promise<void> {
  await expect.poll(async () => (await shadowNodes(cdp, 'issue-mark')).length, { timeout: 10_000 }).toBe(count);
}

test('clears local data from the Settings page', async () => {
  if (context === null) throw new Error('Extension browser context did not start.');
  const settings = await context.newPage();
  await settings.goto(`chrome-extension://${loadedExtensionId()}/options.html`);
  await settings.getByTestId('dictionary-word').fill('Clearable');
  await settings.getByRole('button', { name: 'Add word', exact: true }).click();
  await expect(settings.getByRole('button', { name: 'Remove Clearable', exact: true })).toBeVisible();
  settings.on('dialog', (dialog) => void dialog.accept());
  await settings.locator('.danger-zone').getByRole('button').click();
  await expect(settings.getByRole('button', { name: 'Remove Clearable', exact: true })).toHaveCount(0);
  await settings.close();
});

test('leaves no trace on a page until a field is checked', async () => {
  const { page, cdp } = await openFixture('untouched', '<textarea id="field" style="width:400px;height:80px"></textarea><button>Away</button>');
  await expect.poll(activeEditor).toBe('none');
  await expect(page.locator('#typecheck-root')).toHaveCount(0);
  await page.locator('#field').fill('Some wrods here.');
  await marksAppear(cdp, 1);
  await page.locator('#field').fill('');
  await page.locator('button').focus();
  await expect(page.locator('#typecheck-root')).toHaveCount(0);
  await page.close();
});

test('draws underlines and the badge only in the part of a field that shows', async () => {
  const lines = Array.from({ length: 12 }, () => 'wrods').join('\n');
  const { page, cdp } = await openFixture('clipped', `
    <div id="clip" style="overflow:hidden;width:300px;height:90px;border:1px solid">
      <textarea id="field" style="width:500px;height:400px;font:16px/20px Arial;margin:0;border:0;padding:0">${lines}</textarea>
    </div>`);
  await page.locator('#field').focus();
  await marksAppear(cdp, 4);
  const clip = await page.locator('#clip').boundingBox();
  if (clip === null) throw new Error('The clipped box is not on the page.');
  for (const box of await underlineBoxes(cdp)) expect(box.bottom).toBeLessThanOrEqual(clip.y + clip.height + 3);
  const [badge] = await shadowNodes(cdp, 'status-badge');
  if (!badge) throw new Error('Missing badge.');
  const { model } = await cdp.send('DOM.getBoxModel', { nodeId: badge.nodeId });
  expect(model.border[4]).toBeLessThanOrEqual(clip.x + clip.width);
  expect(model.border[5]).toBeLessThanOrEqual(clip.y + clip.height);
  await page.close();
});

test('hides the badge while its field is scrolled out of sight', async () => {
  const { page, cdp } = await openFixture('scrolled-away', `
    <div id="box" style="overflow:auto;width:400px;height:150px;border:1px solid">
      <textarea id="field" style="width:300px;height:80px;margin:0">Some wrods here.</textarea><div style="height:900px"></div>
    </div>`);
  await page.locator('#field').focus();
  await marksAppear(cdp, 1);
  const badgeShows = async (): Promise<boolean> => {
    const [badge] = await shadowNodes(cdp, 'status-badge');
    if (!badge) return false;
    // A box model exists only for what is drawn.
    return cdp.send('DOM.getBoxModel', { nodeId: badge.nodeId }).then(() => true, () => false);
  };
  expect(await badgeShows()).toBe(true);
  await page.locator('#box').evaluate((box) => { box.scrollTop = 600; });
  await expect.poll(badgeShows).toBe(false);
  await page.locator('#box').evaluate((box) => { box.scrollTop = 0; });
  await expect.poll(badgeShows).toBe(true);
  await page.close();
});

test('underlines a word in a large title with tight lines', async () => {
  const { page, cdp } = await openFixture('title', `
    <h1 id="field" contenteditable="true" style="font:700 32px/1 'Segoe UI', Arial;margin:20px;padding:0;width:500px">A wrods title</h1>`);
  await page.locator('#field').focus();
  await marksAppear(cdp, 1);
  await page.close();
});

test('removes underlines when the box around the field closes', async () => {
  const { page, cdp } = await openFixture('collapsing', `
    <div id="panel" style="overflow:hidden;height:200px">
      <textarea id="field" style="width:300px;height:80px">Some wrods here.</textarea>
    </div>`);
  await page.locator('#field').focus();
  await marksAppear(cdp, 1);
  await page.locator('#panel').evaluate((panel) => { panel.style.height = '0'; });
  await marksAppear(cdp, 0);
  await page.close();
});

for (const [name, style] of [
  ['a scaled box', '#box { transform: scale(1.5); transform-origin: 0 0; }'],
  ['a zoomed box', '#box { zoom: 1.5; }'],
  ['a zoomed page', 'html { zoom: 1.25; }'],
] as const) {
  test(`puts underlines under the words in ${name}`, async () => {
    // The same text in a div laid out the same way shows where the word really is.
    const look = 'position:absolute;left:20px;top:20px;width:300px;height:100px;margin:0;border:0;padding:0;font:16px/20px Arial;white-space:pre-wrap';
    const text = 'First line here.\nThen some wrods come.';
    const { page, cdp } = await openFixture(`scaled-${name.replaceAll(' ', '-')}`, `<style>${style}</style>
      <div id="box"><div id="twin" style="${look};visibility:hidden">${text}</div><textarea id="field" style="${look};resize:none">${text}</textarea></div>`);
    await page.locator('#field').focus();
    await marksAppear(cdp, 1);
    const word = await page.evaluate(() => {
      const node = document.getElementById('twin')?.firstChild;
      if (!(node instanceof Text)) throw new Error('Missing text.');
      const range = document.createRange();
      range.setStart(node, node.data.indexOf('wrods'));
      range.setEnd(node, node.data.indexOf('wrods') + 5);
      const { left, right, bottom } = range.getBoundingClientRect();
      return { left, right, bottom };
    });
    const [box] = await underlineBoxes(cdp);
    if (box === undefined) throw new Error('Missing underline.');
    for (const side of ['left', 'right', 'bottom'] as const) {
      expect(Math.abs(box[side] - word[side]), `${side}: ${box[side]} and ${word[side]}`).toBeLessThanOrEqual(3);
    }
    await page.close();
  });
}

test('leaves the original text intact when a suggestion would exceed maxlength', async () => {
  const text = 'This has a speling mistake.';
  const { page, cdp } = await openFixture('length-limit',
    `<textarea id="field" maxlength="${text.length}" style="width:500px;height:80px">${text}</textarea>`);
  const field = page.locator('#field');
  await field.focus();
  await marksAppear(cdp, 1);
  const [mark] = await shadowNodes(cdp, 'issue-mark');
  await clickShadowNode(page, cdp, mark!);
  await expect.poll(async () => (await shadowNodes(cdp, 'apply-suggestion')).length).toBeGreaterThan(0);
  const [option] = await shadowNodes(cdp, 'apply-suggestion');
  await clickShadowNode(page, cdp, option!);
  await expect.poll(async () => (await shadowNodes(cdp, 'status')).length).toBe(1);
  await expect(field).toHaveValue(text);
  await page.close();
});

test('does not offer a correction across a locked image', async () => {
  const { page, cdp } = await openFixture('inline-widget',
    '<div id="field" contenteditable="true">This has a spe<span contenteditable="false"><img alt="badge"></span>ling mistake.</div>');
  await page.locator('#field').focus();
  await expect(page.locator('#typecheck-root')).toHaveAttribute('data-state', 'clear', { timeout: 10_000 });
  expect(await shadowNodes(cdp, 'issue-mark')).toHaveLength(0);
  await expect(page.locator('#field img')).toHaveCount(1);
  await page.close();
});

test('skips hidden and locked text inside an editor', async () => {
  const { page, cdp } = await openFixture('locked', `
    <style>.gone { display: none }</style>
    <div id="field" contenteditable="true" style="width:500px">
      <p>Plain wrods here.</p><p contenteditable="false">Locked wrods here.</p><p>Some <span class="gone">teh hidden</span> text.</p>
    </div>`);
  await page.locator('#field').focus();
  await marksAppear(cdp, 1);
  const [badge] = await shadowNodes(cdp, 'status-badge');
  expect(attributes(badge!)['aria-label']).toBe('Wordwarden: 1 suggestion');
  await page.close();
});

test('applies the opening comma and final mark as separate corrections', async () => {
  const { page, cdp } = await openFixture('two-marks',
    '<textarea id="field" style="width:500px;height:80px">When the meeting ended we reviewed the plan</textarea>');
  const field = page.locator('#field');
  await field.focus();
  await marksAppear(cdp, 2);
  for (const [label, expected] of [
    ['opening clause', 'When the meeting ended, we reviewed the plan'],
    ['End this sentence', 'When the meeting ended, we reviewed the plan.'],
  ] as const) {
    const mark = (await shadowNodes(cdp, 'issue-mark')).find((node) => attributes(node)['aria-label']?.includes(label));
    if (!mark) throw new Error('Missing punctuation marker for ' + label);
    await clickShadowNode(page, cdp, mark);
    await expect.poll(async () => (await shadowNodes(cdp, 'apply-suggestion')).length).toBe(1);
    const [option] = await shadowNodes(cdp, 'apply-suggestion');
    if (!option) throw new Error('Missing punctuation suggestion.');
    await clickShadowNode(page, cdp, option);
    await expect(field).toHaveValue(expected);
  }
  await expect(page.locator('#typecheck-root')).toHaveAttribute('data-state', 'clear');
  await page.close();
});

test('keeps what is typed while a slow editor takes a fix', async () => {
  // Hold the redraw until typing has started, regardless of when selectionchange fires.
  const { page, cdp } = await openFixture('slow', `
    <div id="field" contenteditable="true" style="width:500px">Say wrods</div>
    <script>
      const field = document.getElementById('field');
      field.addEventListener('input', (event) => {
        if (event.inputType !== 'insertText' || event.data !== null && event.data.length === 1) return;
        const fixed = field.textContent;
        field.textContent = 'Say wrods';
        document.getSelection().collapse(field.firstChild, field.firstChild.length);
        field.dataset.pending = 'true';
        field.addEventListener('redraw', () => {
          const typed = field.textContent.slice('Say wrods'.length);
          field.textContent = fixed + typed;
          field.dataset.drawn = 'true';
          document.getSelection().collapse(field.firstChild, field.firstChild.length);
        }, { once: true });
      });
    </script>`);
  await page.locator('#field').click();
  await page.keyboard.press('End');
  await marksAppear(cdp, 1);
  await page.evaluate(() => {
    const commands: string[] = [];
    (window as unknown as { commands: string[] }).commands = commands;
    document.addEventListener('beforeinput', (event) => commands.push(event.inputType), true);
    document.addEventListener('input', (event) => commands.push((event as InputEvent).inputType), true);
  });
  const [mark] = await shadowNodes(cdp, 'issue-mark');
  await clickShadowNode(page, cdp, mark!);
  await expect.poll(async () => (await shadowNodes(cdp, 'apply-suggestion')).length).toBeGreaterThan(0);
  const [option] = await shadowNodes(cdp, 'apply-suggestion');
  await clickShadowNode(page, cdp, option!);
  const field = page.locator('#field');
  await expect(field).toHaveAttribute('data-pending', 'true');
  await page.keyboard.type(' now');
  await field.dispatchEvent('redraw');
  await expect(field).toHaveAttribute('data-drawn', 'true');
  await expect(page.locator('#typecheck-root')).toHaveAttribute('data-state', /^(clear|issues)$/u);
  await expect(field).toHaveText('Say words now');
  expect(await page.evaluate(() => (window as unknown as { commands: string[] }).commands)).not.toContain('historyUndo');
  await page.close();
});

test('tells screen readers about the suggestion under the cursor', async () => {
  const { page, cdp } = await openFixture('announced', '<textarea id="field" style="width:400px;height:80px">Some wrods here.</textarea>');
  await page.locator('#field').focus();
  await marksAppear(cdp, 1);
  await page.keyboard.press('Control+Home');
  for (let index = 0; index < 7; index += 1) await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await shadowNodes(cdp, 'issue-popover')).length).toBe(1);
  const [announcer] = await shadowNodes(cdp, 'announcer');
  if (!announcer) throw new Error('Missing announcement.');
  const { outerHTML } = await cdp.send('DOM.getOuterHTML', { nodeId: announcer.nodeId });
  expect(outerHTML).toContain('aria-live="polite"');
  expect(outerHTML).toContain('wrods');
  await page.close();
});

test('follows every choice of what to check, where, and how suggestions show', async () => {
  if (context === null) throw new Error('Extension browser context did not start.');
  const settings = await context.newPage();
  await settings.goto(`chrome-extension://${loadedExtensionId()}/options.html`);
  const flip = async (name: string): Promise<void> => {
    const toggle = settings.getByRole('switch', { name, exact: true });
    const before = await toggle.getAttribute('aria-checked');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', before === 'true' ? 'false' : 'true');
    await expect(toggle).toBeEnabled();
  };
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('DOM.enable');
  await page.goto('http://127.0.0.1:4173');
  const editor = page.locator('#editor');
  await editor.fill('Teh shop sold a apple, pear and plum.');
  const marks = async (): Promise<number> => (await shadowNodes(cdp, 'issue-mark')).length;
  const card = async (): Promise<number> => (await shadowNodes(cdp, 'issue-popover')).length;
  await expect.poll(marks, { timeout: 10_000 }).toBe(2);

  await flip('Spelling');
  await expect.poll(marks, { timeout: 10_000 }).toBe(1);

  // "Click only": pointing at the word does nothing, clicking in it opens the card.
  await settings.getByTestId('open-suggestions').selectOption('click');
  await expect(settings.getByTestId('open-suggestions')).toBeEnabled();
  await page.bringToFront();
  const [mark] = await shadowNodes(cdp, 'issue-mark');
  if (mark === undefined) throw new Error('The grammar mistake has no underline.');
  const quad = (await cdp.send('DOM.getBoxModel', { nodeId: mark.nodeId })).model.border;
  const word = [((quad[0] ?? 0) + (quad[2] ?? 0)) / 2, ((quad[1] ?? 0) + (quad[5] ?? 0)) / 2] as const;
  await page.mouse.move(...word);
  // Observe the entire hover window, including a card that opens and closes again.
  const started = performance.now();
  let opened = false;
  await expect.poll(async () => {
    opened ||= await card() > 0;
    return performance.now() - started;
  }, { intervals: [50] }).toBeGreaterThan(600);
  expect(opened).toBe(false);
  await page.mouse.click(...word);
  await expect.poll(card).toBe(1);

  // "Stop checking this" turns the rule off here, and Settings turns it back on.
  const [stop] = await shadowNodes(cdp, 'stop-rule');
  if (stop === undefined) throw new Error('The card has no "Stop checking this".');
  await clickShadowNode(page, cdp, stop);
  await expect.poll(marks, { timeout: 10_000 }).toBe(0);
  await settings.bringToFront();
  await settings.getByRole('button', { name: 'Turn back on: “a” or “an”' }).click();
  await expect.poll(marks, { timeout: 10_000 }).toBe(1);

  const search = settings.getByRole('searchbox', { name: 'Search settings' });
  await search.fill('Oxford');
  await search.press('Enter');
  await expect(settings.getByRole('heading', { name: 'Oxford comma', exact: true })).toBeFocused();
  await expect(settings.getByRole('switch', { name: 'Oxford comma' })).toBeInViewport();
  await flip('Oxford comma');
  await expect.poll(marks, { timeout: 10_000 }).toBe(2);
  await flip('Oxford comma');
  await expect.poll(marks, { timeout: 10_000 }).toBe(1);

  await flip('Badge in the text box');
  await expect.poll(async () => (await shadowNodes(cdp, 'status-badge')).length).toBe(0);
  expect(await marks()).toBe(1);

  // Only listed sites: this one goes quiet until it is added.
  await settings.getByTestId('site-mode').selectOption('listed');
  await expect.poll(marks, { timeout: 10_000 }).toBe(0);
  await settings.getByTestId('site-entry').fill('http://127.0.0.1:4173/page');
  await settings.getByTestId('add-site').click();
  await expect(settings.getByRole('button', { name: 'Stop checking 127.0.0.1' })).toBeVisible();
  await page.bringToFront();
  await editor.fill('This is a apple.');
  await expect.poll(marks, { timeout: 10_000 }).toBe(1);

  // An editor in a frame without an address belongs to the page that wrote it.
  await page.evaluate(() => {
    const frame = document.createElement('iframe');
    frame.id = 'blank';
    document.body.append(frame);
    frame.contentDocument?.body.append(Object.assign(frame.contentDocument.createElement('textarea'), { id: 'inner' }));
  });
  const before = await marks();
  await page.frameLocator('#blank').locator('#inner').fill('This is a apple.');
  await expect.poll(marks, { timeout: 10_000 }).toBeGreaterThan(before);

  settings.on('dialog', (dialog) => void dialog.accept());
  await settings.locator('.danger-zone').getByRole('button').click();
  await expect(settings.getByTestId('site-mode')).toHaveValue('all');
  await page.close();
  await settings.close();
});
