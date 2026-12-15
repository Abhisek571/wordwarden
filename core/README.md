# Wordwarden core

The grammar and spelling engine under Wordwarden's own layer (the spelling ranker, word lists and local rules in
`src/engines`). It is written in Rust and compiled to WebAssembly. The browser extension and the LibreOffice add-on
ship `dist/wordwarden_core_bg.wasm`, loaded by the JavaScript in `dist/wordwarden_core.js`.

It started as [Harper](https://github.com/Automattic/harper) 2.10.0 and is licensed, like Harper, under the Apache
License 2.0 (see `NOTICE` and `LICENSE`).

| Folder | What is in it |
|---|---|
| `wordwarden-core` | Splitting text into words and sentences, the dictionary, the spelling check and the grammar rules |
| `wordwarden-brill` | The part-of-speech tagger and the noun-phrase finder, with their trained data |
| `wordwarden-pos-utils` | Tagging and chunking code used by `wordwarden-brill` |
| `wordwarden-wasm` | The WebAssembly interface: a `Checker` that checks plain text and returns plain objects |
| `dist` | The built engine and its JavaScript, kept in the repository so the extension builds without Rust |

## Changes from Harper 2.10.0

- Only the parts Wordwarden uses are here: no thesaurus, Typst or other document parsers, language server or
  command-line tools. Harper's `harper-wasm` and the `harper.js` package are replaced by `wordwarden-wasm`, which
  checks a text in one call and returns plain objects, so nothing has to be freed one by one.
- Harper keeps two complete copies of its built-in dictionary in memory: a cached one, and a copy inside the
  fast-lookup dictionary that checking uses. The core keeps one, and builds the fast-lookup map over it without
  copying it.
- Harper keeps the dictionary's 134,790 words in a hash table of whole entries, about half of it empty. The core
  keeps them in one list with a small index, and reserves room for them once instead of growing the table.
- Harper's rule for missing spaces ("insteadof") builds a prefix tree of the whole dictionary at start-up. The core
  looks each start of the word up in the dictionary instead, which finds the same words.
- Harper keeps the findings of its pattern rules for recent sentences and clauses, by their text. The core does not:
  the tags on a clause's words depend on the text around it, and some rules read that text, so a clause could get
  the findings it had in another text ("I need be able to …" with and without quotes).
- For a word with no match within three edits, Harper searches four edits away with an automaton that takes about
  a second and 64 MB to build, and keeps it. The core compares the word with each dictionary word instead, using a
  bit-vector form of the same edit distance (about 8 ms for a lowercase word and 10 ms for a capitalised one), with
  nothing to build or keep. A capitalised word is compared with dictionary words that have no capitals in
  lowercase only, since that is never further from them.
- Harper finds noun phrases with a small neural network (a bidirectional LSTM) run through the Burn
  machine-learning library, which spends most of its time on general tensor work. The core computes the same
  network directly (`LstmChunker`), from the same weights converted to `wordwarden-brill/finished_chunker/weights.bin`
  and in the same order of operations: on 807,762 words in WebAssembly its scores were the same as Burn's to the
  bit. Burn is no longer needed.
- Harper tries each of its 743 pattern rules at every word. For 654 of them the core works out which words a match
  can start with, and tries them only where one of those words is, looking each word of the text up once
  (`first_words_cover_every_match` checks on the test texts that no match starts anywhere else). Without stored findings,
  a check while typing takes about 1 ms more.
- Spelling mistakes come with up to 48 suggestions instead of three, which Wordwarden's ranker sorts again with
  word frequency, typing slips and context. Case variants ("Polish", "polish") count once, and a word of six or more
  letters also gets words three edits away when some are two away ("beutifull" → "bountiful" as well as "beautiful").
- A name's initials ("J. S. Bach"), which the document joins into one word each, are not flagged as spelling.
- `RegularIrregulars` gave its fixes for a verb ("chose", "chosen") in random order; the core gives the simple past
  first, and the past participle first after "have", "be" or "get" ("I have writed" → "written").
- Fixes for four panics that also abort Harper 2.12.0: a text ending in "both" and a number, an upper-case
  "THERE'S" before a plural, a word over 255 letters in the edit distance, and a word of 54,611 letters or more,
  whose spelling automaton is too large for WebAssembly's memory. Spelling and SplitWords skip a word too long to be
  near a dictionary word (or two), so a word of 50,000 letters takes milliseconds instead of seconds.
- `add_words` and `set_rules` throw an error for anything but an array of strings or an object of true and false,
  and leave the checker as it was. A bad word used to leave the checker unusable.
- `IndefinitePronounHave` corrects "Everyone have a book." at the start of a statement ("Everyone have a seat." is
  left alone), and `HolyGrail` corrects "the holly grail" (not "Holly Grail" on its own, which can be a name).
  "doorframe" and "instinctually" are in the dictionary.
- `checker.check` returns an insertion ("lot" + " of") as the whole replacement ("lot of"), so every fix replaces its
  span.
- SpellCheck says when a word is another dialect's spelling ("`colour` is spelled this way in another variety of
  English."), so Wordwarden's ranker can keep the dialect's own word first.
- Harper's later fix for SplitWords (f41bec48: short words that are not function words no longer anchor a split).
- Everything Harper changed in its core from 2.10.0 to 2.12.0 is ported, with its tests: the new rules, the
  dictionary curation, and the false-alarm fixes. Two commits are left out: 8612f3e1 (an internal rewrite of the
  pattern loop, which the first-words optimisation above relies on) and 2064305b (rule priorities between MassNouns
  and SplitWords, which Wordwarden settles in its own layer).
- From Harper's changes after 2.12.0 (to 5a8c3561): the dictionary curation (without "Neo"), "strive" and "prebind"
  as irregular verbs, BellowBelow, BareWithMe, ResponsibleFor and the new forms in BeckAndCall.
- Four typo entries in the dictionary are corrected (preselect, soupçon, diachronic, bluefin), and "data center" and
  "data centre" have their dialects the right way round.
- `add_words` rebuilds the rules when any spelling is new, not only when the word count grows: adding "wordwarden"
  after "Wordwarden" changes a spelling without adding a word.

In Node, the core's memory, which never shrinks, is 38 MB after start-up instead of Harper's 161 MB, and 43 MB
instead of 225 MB after checking 300 learner sentences. Start-up takes 0.4 s instead of 0.9 s, and checking 500
words it has not seen about 20 ms instead of 60 ms. The engine file is 6.6 MB instead of 16.1 MB. Apart from the
extra suggestions and the fixed order above, the core found the same as Harper 2.10.0 when it was made: on 5,002
texts (the JFLEG sentences and 2,000 Birkbeck misspellings) both returned the same 9,959 results, with the same first
three suggestions. Harper's snapshot tests in `wordwarden-core/tests` were updated for the extra suggestions, and
again with the changes ported from Harper 2.11 and 2.12.

## Building

Needs [Rust](https://rustup.rs/) with `rustup target add wasm32-unknown-unknown`, and
[wasm-pack](https://github.com/rustwasm/wasm-pack) (`cargo install wasm-pack`). From the repository's root:

```sh
node scripts/build-core.mjs
```

This writes `dist`. Rust does not build the engine byte for byte the same every time, so a rebuild can differ from
the committed file in its bytes, though not in what it finds. The current file was built with Rust 1.99.0 and
wasm-pack 0.15.0 on Windows.

## Testing

```sh
cargo test --workspace
```

The extension's own tests (`npm test` in the repository's root) also run the built engine in `dist`.
