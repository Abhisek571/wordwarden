<div align="center">
  <a href="https://abhisek571.github.io/wordwarden/"><img src="public/icon.svg" width="96" alt="Wordwarden"></a>
  <h1>Wordwarden</h1>
  <p><strong>Spelling and grammar checks that never leave your device.</strong><br>
  Free and open source, for Firefox, Chromium browsers and LibreOffice.</p>
</div>

Wordwarden underlines English spelling and grammar mistakes as you type and fixes them in one click. Every
check runs on the device with files bundled in the package; nothing the user writes is sent anywhere.
Accuracy and performance charts are on the [website](https://abhisek571.github.io/wordwarden/).

## Install

- **Firefox:** from [Firefox Add-ons](https://addons.mozilla.org/en-GB/firefox/addon/wordwarden-spell-grammar/).
  It updates itself.
- **Chromium browsers (Chrome, Edge, Brave and others):** download the `chrome` zip from
  [Releases](https://github.com/Abhisek571/wordwarden/releases/latest), unzip it, open `chrome://extensions`,
  turn on Developer mode and choose **Load unpacked**. This copy does not update itself.
- **LibreOffice:** download the `libreoffice` file for your system (`windows`, `macos` or `linux`) from
  [Releases](https://github.com/Abhisek571/wordwarden/releases/latest) and double-click it, or open
  **Tools > Extension Manager** and choose **Add**, then restart LibreOffice. Settings are in
  **Tools > Options > Languages and Locales > Wordwarden**.

## Settings

Open **Settings** from the toolbar popup. Search for a setting and press Enter to go to the first match.
Changes save automatically.

**To hide the number or green tick in text boxes**, go to **Appearance & keyboard** and turn off
**Badge in the text box**. The badge is on by default. Underlines and suggestions work either way.

Choose **Ignore once** to hide a suggestion until you edit the field or switch to another one.
**Add to ignore list** saves the choice for future checks. The count updates as soon as you
ignore a suggestion. To see saved suggestions again, choose **Reset ignored suggestions** in Settings.

- **Checking:** dialect, which kinds of mistake to check, extra checks (Oxford comma, long sentences), and the rules
  turned off with **Stop checking this** on a suggestion.
- **Appearance & keyboard:** open suggestions on hover or click, the shortcut, the badge, underline colours (also for
  colour blindness) and the fix animation.
- **Dictionary & websites:** your own words, and whether to check every website except some or only the ones you list.
  A trailing dot on a website address makes no difference to these rules.
- **Backup, support & privacy:** export and import, a diagnostic log, and deleting all stored data.

The popup estimates typing accuracy from the number of flagged mistakes, counting five characters
as a word. The typing test measures the words you type against a practice paragraph. Only completed
tests count toward your personal records.

The LibreOffice add-on has its own, smaller settings page.

## How it works

- **Extension:** Manifest V3, built with [WXT](https://wxt.dev/) and React. A content script finds text
  boxes, draws the underlines and suggestion card in a closed shadow root, and applies a fix only when the
  user picks one. Wordwarden skips corrections that cross locked content, such as a mention or an image.
  If a replacement would exceed a field's character limit, the original text stays in place.
- **One checker for all tabs.** Tabs share a local engine and your personal dictionary. If text changes
  in a hidden tab, Wordwarden waits until you return and checks the latest version.
- **Core engine:** Wordwarden core, our own grammar and spelling engine, written in Rust and compiled to
  WebAssembly (see [`core`](core/README.md)). Releases up to 1.5.2 were built on
  [Harper](https://github.com/Automattic/harper)'s engine, run through the `harper.js` package. Wordwarden core
  replaces it: it began from Harper 2.10.0's source code and has since been reworked into a separate engine, so the
  extension no longer uses Harper or `harper.js`. It uses about a quarter of Harper's memory, starts in half the
  time, checks new text about three times as fast, and gives Wordwarden's ranker more spelling suggestions to
  choose from.
- **Spelling suggestions.** Wordwarden checks words with nspell and Hunspell dictionaries. It weighs
  spelling, sound, word frequency and neighbouring words on the same line. For example, “the speen
  limit” brings “speed” to the top of the list.
- **Grammar and punctuation.** Wordwarden reuses core findings for unchanged sections and checks the
  surrounding text. In “When the meeting ended we reviewed the plan”, it suggests a comma after
  “ended” and a full stop after “plan”. You can apply either suggestion first.
- **LibreOffice add-on:** a Python UNO component that runs the same engine with a bundled Node.js.

| Folder | What is in it |
|---|---|
| `core/` | Wordwarden core: the Rust engine, and the built engine in `core/dist` |
| `entrypoints/` | Background script, content script, popup, settings page and typing test |
| `src/engines/` | Spelling, grammar and ranking |
| `src/editors/` | Finding text boxes and applying fixes in text areas and rich editors |
| `src/ui/` | The underlines, suggestion card and status badge |
| `src/standalone/` | The engine host used by the LibreOffice add-on |
| `libreoffice/` | The LibreOffice add-on |
| `public/spelling/` | Bundled word lists and word-pair data |
| `scripts/` | Build, chart, benchmark and website scripts |
| `tests/` | Unit tests, browser tests and the Firefox smoke test |
| `website/` | The project website, filled with release notes and benchmark numbers by `scripts/build-website.mjs` |

## Development

Requires Node.js 22 or newer and npm 12 (`npm install -g npm@12.0.2`); the lock file is written by npm 12.

```sh
npm ci
npm run dev            # Chromium
npm run dev:firefox
```

Checks (the same ones run on GitHub for every push):

```sh
npm run compile
npm test
npm run build
npm run build:firefox
npm run lint:firefox
npm run test:firefox   # needs Firefox installed
npm run test:e2e
```

The browser tests need an open-source Chromium build, because branded Chrome and Edge 137+ block
command-line extension loading.

The built engine in `core/dist` is part of the repository, so none of this needs Rust. After changing the Rust
code in `core/`, rebuild it with `node scripts/build-core.mjs` (see [core/README.md](core/README.md)).

### Building the Firefox package from source

```sh
npm ci
npm run zip:firefox
```

The package is written to `.output/wordwarden-<version>-firefox.zip`, and the unpacked files to
`.output/firefox-mv3/`. `npm run zip` builds the Chromium package.

Release steps are in [docs/RELEASING.md](docs/RELEASING.md); benchmark method and test sets in
[docs/BENCHMARKS.md](docs/BENCHMARKS.md).

## Reporting a problem

Open Wordwarden's settings, choose **Report issue**, then **Generate diagnostic log** and **Copy log**.
**Open GitHub Issue** opens a new issue; pick **Bug report** and paste the log into it. The log holds browser
and extension details only, never your writing, and nothing is sent automatically. Security or privacy
problems: see [SECURITY.md](SECURITY.md).

See also: [privacy](docs/PRIVACY.md), [permissions](docs/PERMISSIONS.md),
[third-party notices](THIRD_PARTY_NOTICES.md) and the [changelog](CHANGELOG.md).

## License

Copyright (C) 2026 Wordwarden contributors. Licensed under the
[GNU General Public License v3.0](LICENSE), except Wordwarden core in `core/`, which stays under the
[Apache License 2.0](core/LICENSE) of the Harper code it started from.

For the licences of the open-source parts it includes, see [third-party notices](THIRD_PARTY_NOTICES.md).
