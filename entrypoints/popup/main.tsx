import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { browser } from 'wxt/browser';
import { isSiteChecked, type TypeCheckSettings } from '#/core/settings';
import { loadTypingStats } from '#/core/storage';
import { accuracyPercent, wordsPerMinute, type TypingStats } from '#/core/typing-stats';
import { isSafeHostname } from '#/core/hostname';
import { runtimeRequest } from '#/ui/runtime';
import { updateSettings } from '#/ui/settings-update';
import { Toggle } from '#/ui/settings-cards';
import { BrandMark } from '#/ui/brand';
import '#/ui/app.css';

// Online office editors (Google Docs, Sheets and Slides, Microsoft 365 on the web) keep the document text out of
// reach of extensions, so the popup says so instead of claiming to check the page.
const LIMITED_SITES = Object.freeze(['docs.google.com', 'word.cloud.microsoft', 'excel.cloud.microsoft',
  'powerpoint.cloud.microsoft', 'officeapps.live.com']);

// Sites where browsers never run extensions' scripts: their stores and, in Firefox, Mozilla's account and add-on sites.
const RESTRICTED_HOSTS: ReadonlySet<string> = new Set([
  'chromewebstore.google.com', 'microsoftedge.microsoft.com',
  'accounts-static.cdn.mozilla.net', 'accounts.firefox.com', 'addons.cdn.mozilla.net', 'addons.mozilla.org',
  'api.accounts.firefox.com', 'content.cdn.mozilla.net', 'discovery.addons.mozilla.org', 'install.mozilla.org',
  'oauth.accounts.firefox.com', 'profile.accounts.firefox.com', 'support.mozilla.org', 'sync.services.mozilla.com',
]);

function isLimitedSite(hostname: string): boolean {
  return LIMITED_SITES.some((site) => hostname === site || hostname.endsWith(`.${site}`));
}

function TypingToday(props: Readonly<{ stats: TypingStats | null }>): React.JSX.Element {
  const stats = props.stats;
  const wpm = stats === null ? null : wordsPerMinute(stats.characters, stats.typingMs);
  const accuracy = stats === null ? null : accuracyPercent(stats.characters / 5, stats.mistakes);
  return (
    <section className="card typing-today" aria-labelledby="typing-today-heading" data-testid="typing-today">
      <h2 id="typing-today-heading">Typing today</h2>
      {wpm === null && accuracy === null ? (
        <p className="muted">{stats === null ? 'Typing stats are unavailable.' : 'Start typing in a text box to see your speed and estimated accuracy.'}</p>
      ) : (
        <dl>
          {wpm !== null && <div><dt>Words per minute</dt><dd data-testid="today-wpm">{wpm}</dd></div>}
          {accuracy !== null && <div><dt>Estimated accuracy</dt><dd data-testid="today-accuracy">{accuracy}%</dd></div>}
        </dl>
      )}
    </section>
  );
}

function Popup(): React.JSX.Element {
  const [settings, setSettings] = useState<TypeCheckSettings | null>(null);
  const [hostname, setHostname] = useState<string | null>(null);
  const [tabId, setTabId] = useState<number | null>(null);
  const [typing, setTyping] = useState<TypingStats | null>(null);
  const [message, setMessage] = useState('');
  const [hasError, setHasError] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }

  function reportError(error: unknown): void {
    setHasError(true);
    setMessage(errorMessage(error));
  }

  async function load(): Promise<void> {
    setLoadError(null);
    try {
      const [response, tabs] = await Promise.all([
        runtimeRequest(Object.freeze({ type: 'settings:get' })),
        browser.tabs.query({ active: true, currentWindow: true }),
      ]);
      if (!response.ok || !('settings' in response)) {
        throw new Error(response.ok ? 'Settings response is missing.' : response.error);
      }
      setSettings(response.settings);
      // The numbers are a nicety: if they cannot be read the popup still works.
      if (response.settings.typingStats) void loadTypingStats().then(setTyping, () => setTyping(null));
      setTabId(tabs[0]?.id ?? null);
      const url = tabs[0]?.url;
      if (url === undefined) return;
      try {
        const parsedUrl = new URL(url);
        const parsedHostname = parsedUrl.hostname.toLowerCase().replace(/\.$/u, '');
        setHostname(
          (parsedUrl.protocol === 'http:' || parsedUrl.protocol === 'https:') && isSafeHostname(parsedHostname) &&
            !RESTRICTED_HOSTS.has(parsedHostname)
            ? parsedHostname
            : null,
        );
      } catch {
        setHostname(null);
      }
    } catch (error) {
      setLoadError(errorMessage(error));
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function replaceSettings(next: TypeCheckSettings, successMessage: string): Promise<void> {
    const current = settings;
    if (current === null || isSaving) return;
    setIsSaving(true);
    setHasError(false);
    setMessage('Saving…');
    try {
      const saved = await updateSettings(current, next);
      setSettings(saved);
      setMessage(successMessage);
    } catch (error) {
      reportError(error);
    } finally {
      setIsSaving(false);
    }
  }

  async function toggleSite(): Promise<void> {
    if (settings === null || hostname === null || !settings.enabled || isSaving) return;
    setIsSaving(true);
    setHasError(false);
    setMessage('Saving…');
    try {
      const enabled = !isSiteChecked(settings, hostname);
      const response = await runtimeRequest(
        Object.freeze({ type: 'site:set-enabled', hostname, enabled }),
      );
      if (!response.ok || !('settings' in response)) {
        throw new Error(response.ok ? 'Missing settings response.' : response.error);
      }
      setSettings(response.settings);
      // Both directions apply to open pages at once.
      setMessage(enabled ? 'On for this site.' : 'Off for this site.');
    } catch (error) {
      reportError(error);
    } finally {
      setIsSaving(false);
    }
  }

  async function openPlayground(): Promise<void> {
    await browser.tabs.create({ url: browser.runtime.getURL('/playground.html') });
  }

  async function openSettings(reportIssue = false): Promise<void> {
    const url = new URL(browser.runtime.getURL('/options.html'));
    if (hostname !== null) url.searchParams.set('site', hostname);
    // Lets the diagnostic log ask that tab how checking went.
    if (hostname !== null && tabId !== null) url.searchParams.set('tab', String(tabId));
    if (reportIssue) {
      url.searchParams.set('report', 'issue');
      url.hash = 'support';
    }
    await browser.tabs.create({ url: url.href });
    window.close();
  }

  if (settings === null) {
    return (
      <main className="shell popup">
        {loadError === null
          ? <p>Loading local settings…</p>
          : <div role="alert">Wordwarden did not answer ({loadError}). It may be starting up; try again in a moment.</div>}
        {loadError === null ? null : (
          <button type="button" className="secondary" aria-label="Retry loading settings" onClick={() => void load()}>
            Retry
          </button>
        )}
      </main>
    );
  }

  const siteEnabled = hostname !== null && isSiteChecked(settings, hostname);
  const siteLabel = hostname === null ? 'Unavailable on this website' : `Check ${hostname}`;
  const siteControlDisabled = hostname === null || !settings.enabled || isSaving;
  const pageStatus = hostname === null
    ? 'This website is browser-restricted or unsupported.'
    : !settings.enabled
      ? 'Off everywhere. Turn on Corrections to check this site.'
      : !siteEnabled
        ? settings.siteMode === 'listed'
          ? 'Only websites you list are checked. Turn this on to add the site.'
          : 'Off on this site.'
        : isLimitedSite(hostname)
          ? 'Known issue: this site draws its own editor, so Wordwarden cannot read or fix its text.'
          : 'Checking text boxes on this site.';

  return (
    <main className="shell popup">
      <header className="popup-header">
        <div className="brand">
          <BrandMark />
          <h1>Wordwarden</h1>
        </div>
        <button
          className="secondary compact"
          type="button"
          onClick={() => void openSettings().catch(reportError)}
        >
          Settings
        </button>
      </header>
      <div className="privacy-line"><span className="privacy-ring" aria-hidden="true" />Your writing stays on this device</div>

      <section className="card current-site">
        <div className="row">
          <h2 className="site" title={hostname ?? undefined}>{hostname ?? 'Unavailable on this website'}</h2>
          <Toggle enabled={settings.enabled && siteEnabled} disabled={siteControlDisabled} label={siteLabel}
            testId={`toggle-${siteLabel.toLowerCase().replaceAll(' ', '-')}`} describedBy="page-status" onToggle={() => void toggleSite()} />
        </div>
        <p className="muted" id="page-status" data-testid="page-status">{pageStatus}</p>
      </section>

      <section className="card row global-switch">
        <div><h2>Corrections</h2><p id="global-status" className="muted">Applies across all websites.</p></div>
        <Toggle
          enabled={settings.enabled}
          label="Corrections"
          testId="toggle-corrections"
          describedBy="global-status"
          disabled={isSaving}
          onToggle={() => void replaceSettings(
            { ...settings, enabled: !settings.enabled },
            settings.enabled ? 'Turned off.' : 'Turned on.',
          )}
        />
      </section>

      {settings.typingStats ? <TypingToday stats={typing} /> : null}

      <div className="message" role={hasError ? 'alert' : 'status'} aria-live="polite">{message}</div>
      <button className="secondary wide playground-button" type="button" onClick={() => void openPlayground().catch(reportError)}>
        Open typing test page
      </button>
      <div className="footer">
        <button className="link-button" type="button" onClick={() => void openSettings(true).catch(reportError)}>
          Report issue
        </button>
      </div>
    </main>
  );
}

const root = document.getElementById('root');
if (root === null) throw new Error('Popup root element is missing.');
createRoot(root).render(<Popup />);
