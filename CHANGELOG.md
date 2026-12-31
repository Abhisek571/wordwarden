# Changelog

Each release's section is also its release notes on GitHub. Accuracy and resource numbers are in the
README charts; method in [docs/BENCHMARKS.md](docs/BENCHMARKS.md).

## Unreleased

- Wordwarden can suggest a comma after an opening clause and a full stop or question mark at
  the end. “When the train arrived we left” becomes “When the train arrived, we left.”
- Spelling suggestions now favour familiar phrases such as “speed limit” and “bruised knee”.
  Wordwarden also finds more words spelt by ear, such as “connection” for “conneckshun”.
- Wordwarden now catches mistakes such as “I will meat you”, “I walked form home” and “The keys to
  the cabinet is missing”. It also checks for a missing “to” in phrases such as “I want go home”
  and suggests a question mark for direct questions such as “Where are you going.”
- Commands such as “Do it now.” keep their full stop. Wordwarden leaves “test runs” alone in
  “The results of the test runs were consistent.” and keeps “you” in “I’ll meet you next week.”
- Spelling suggestions use words on the same line. Large personal dictionaries and long documents
  with repeated grammar mistakes take less time to check. Hidden tabs wait until you return.
- Wordwarden now suggests a question mark in “Did you send the report” even though “report”
  can be extended to “reports”. It still waits on partial words like “repor”.
- The spellchecker uses nearby words to rank suggestions for missing initial letters. It recognises
  more programming and gaming terms, including camelCase, esbuild, loadout and modpack.
- The suggestion card highlights the first fix and shows keyboard shortcuts. Use the left and right
  arrow keys to move between focused suggestions. **Ignore once** hides one occurrence until you
  edit the field or move to another one.
- Search Settings to jump to a control and preview the underline colours. The text box badge is on
  by default. You can turn it off under **Appearance & keyboard** without losing underlines.
- The popup puts the current website first and labels daily accuracy as an estimate. On small
  screens the writing box now comes before the typing test. Test history appears after you finish
  a timed test.
- Corrections leave locked images and mentions alone and respect character limits in text boxes.
- Fixing a typo in a repeated paragraph keeps the other copies underlined.
- Ignoring a suggestion updates the badge immediately. If a page replaces a word while its card
  is open, Wordwarden checks the new text before you can add it to your dictionary. Adding a word
  also preserves changes to checking preferences made in another tab.
- Long runs of punctuation and documents with many suggestions take less work to check. The first
  underline draw reuses the positions measured while checking which words are visible.
- Typing the same mistake in a new message counts again. The accuracy counter no longer keeps the
  words it flagged.
- Open typing tests pick up resets and results from other tabs. Deleting local data also clears the
  typing test panel preference.
- Site rules now treat `example.org` and `example.org.` as the same address.

## 1.7.0 — 2026-12-16

- **Choose what is checked.** Spelling, grammar, punctuation, capital letters and style each have their own switch in
  Settings.
- **Turn off a single rule.** "Stop checking this" on a suggestion turns its rule off everywhere. Settings lists the
  rules you turned off, by name, and turns them back on.
- **Extra checks, off unless you want them:** the Oxford comma, and sentences of more than 40 words.
- **Choose where to check.** Add websites by typing or pasting their addresses in Settings, or have only the websites
  you list checked. "www.example.com" and "example.com" now count as the same website.
- **A quieter look.** The badge in the text box can be hidden, and suggestions can open on a click only.
- Settings are sorted into Checking, Appearance & keyboard, Dictionary & websites, and Backup, support & privacy.
  "Advanced editing" is now called "Custom underlines". Nothing changes until you change it.
- Clicking an underlined word keeps its suggestion open. Only hovering had opened it, so it closed when the pointer
  moved away.

## 1.6.5 — 2026-12-16

- **Better spelling suggestions.** Suggestions now weigh how many letters a word shares with what was typed, its
  first letter and its consonants, and badly misspelt words are matched against the whole word list
  ("exsepilay" → "especially"). They also know which runs of letters people swap, such as "shun" for "tion". On the
  scored halves of the benchmarks, the right word comes first more often: 45.2% → 53.6% for students' misspellings
  (Birkbeck), 92.0% → 94.4% for Wikipedia, 74.0% → 76.6% for tweets. Typing slips do slightly worse (56.0% → 55.3%).
- Guesses further off than half the word are no longer offered, nor is swearing for a word that only shares its
  letters.
- A name in mid-sentence is no longer flagged just because a rare word is one letter away ("Krall", "krill"). A
  long name one letter from a name in the dictionary still is ("Stonehnege" → "Stonehenge").
- "Everyone have a book." → "has", "I have writed" → "written" (the participle now comes first after "have" or
  "was"), "bare with me" → "bear", and "the holly grail" → "holy". "doorframe" and "instinctually" are known words.
- British, Canadian and Australian English flag "honor" again, with "honour" as the fix.
- **Fixes never undo your typing.** In a slow rich-text editor, a fix that took a moment to show could undo what you
  typed meanwhile, or an edit in another field. Nothing is put in once focus moves, while an input method is
  composing, or after a field turns into a password, payment or read-only field.
- **Fields that turn private.** A field that a page turns into a password or payment field after it was checked is
  dropped at once, with its underlines and badge, and its text is never sent to the checker.
- **Underlines stay inside the field.** They are no longer drawn outside a box that clips the field, below its last
  visible line, or off by the scale or zoom of a page, and none are drawn for hidden or locked parts of an editor.
  They go away with the badge when a panel around the field closes or the field is scrolled out of sight, and large
  text with tight lines gets them too.
- Screen readers hear the suggestion when the cursor moves onto a marked word.
- Wordwarden adds nothing to a page until it checks a field there.
- **Settings.** "Delete all data" works again from the Settings page. A full dictionary, ignore or site list now says
  so instead of dropping an entry, and two tabs adding the last entry at once can no longer lose one. Web pages can no
  longer read the diagnostics report.
- The engine no longer stops on a single very long word (over 54,000 letters), or on bad data given to it, and gives
  the same findings for a text whatever it checked before.
- Benchmarks: the word lists are split anew so no word is tuned on in one half and scored in the other; scores of the
  two lists from before are not comparable (see [docs/BENCHMARKS.md](docs/BENCHMARKS.md)).

## 1.6.4 — 2026-11-21

- **The card stays open in fast chats.** In a busy chat such as Twitch, the card for a word flickered open and shut
  while new messages scrolled in. Scrolling elsewhere on the page no longer redraws the underlines, and an open card
  now follows its word instead of closing.

## 1.6.3 — 2026-11-20

- **Better spelling suggestions.** Suggestions are chosen from many more words, and words a few letters off can win
  when they fit much better, so the right word comes first more often, most of all in chat and tweets. Informal
  spellings get the word they stand for ("dat" → "that", "pls" → "please", "goin" → "going").
- A misspelling at the start of a sentence gets a fix with a capital ("becuse" → "Because").
- A name's initials ("J. S. Bach") are no longer flagged, nor are old place names ("Bombay", "Turkey") and "not
  unusual", which were opinions rather than mistakes.
- **Fixes work in CKEditor 5.** Editors that draw their text from their own copy, such as CKEditor 5, threw away
  an applied fix. They now get it the way they expect. If an editor still takes neither, the text is left as it was.
- **Code boxes are left alone.** Code editors (CodeMirror, Monaco, Ace) and boxes set in a monospace font that ask
  for no spell checking are no longer checked. Chat boxes and rich text editors that ask the same are still checked.
- **Accented words pasted from a Mac.** Text that writes "é" as "e" plus a separate accent is checked as whole
  words, so "naïve" and "résumé" are no longer flagged, and fixes next to them land in the right place.
- A fix that an editor undoes while swapping a space for a no-break space no longer undoes your own last edit.
- **Smooth scrolling in long texts.** Underlines are moved rather than drawn again on every frame, and only the ones on
  screen are drawn. In a long post with 720 mistakes, scrolling took about 15 times less work and no longer got slower
  the longer you scrolled.

## 1.6.2 — 2026-10-17

- **Harper's newer rules and dictionary.** The rules and fixes Harper added in 2.11 and 2.12 are in, such as
  "comfortable of" → "comfortable with" and "such shame" → "such a shame", and about 40 modern words (worktree,
  permalink, framerate) are no longer flagged. "its" after a preposition and "one of the latter" are no longer flagged.
- **Better spelling.** "im" → "I'm", "beautifull" → "beautiful", "advices" → "advice", "thats" → "that's", and a
  spelling that your dialect's dictionary accepts ("dreamed" in British English) is no longer flagged.
- **Fewer false alarms from Wordwarden's own rules.** "Everything I told you was true", "The rest have gone", "Is he
  seen as…" and similar sentences are no longer flagged. "Add a full stop" no longer fires on sign-offs, headings,
  short chat lines, links or addresses, and never hides a real mistake on the last word.
- Mistakes that cross the cut between two parts of a long text, and the last words of a long text, are found again.
  Long links no longer get underlines inside them.
- Fixes for stray spaces and quotes ("Hello , world", "said\"hello") are offered.
- **Underlines stay right.** They follow the field when the page moves it or it is resized, disappear when it is
  removed, and are drawn in right-to-left fields. Editors that change text without typing (undo in some editors,
  Wikipedia's source editor) are checked again.
- The card no longer closes on the way from the word to it, closes when you click elsewhere, and its underlines are
  easier to see on white fields. Underlines are no longer in the Tab order.
- After an update the old underlines are removed from open pages. Turning Wordwarden or a site back on works without
  reloading. A page's own styles can no longer hide the underlines.
- Fields that were password fields stay unchecked after "show password". "plaintext-only" rich text boxes are checked.
- "Ignore" hides only the suggestion you chose. Note: suggestions ignored before this version show once more.
- Settings: a pasted list of words is added word by word, importing a word list keeps changes made meanwhile, full
  lists say so, and the page follows changes made on a web page. Two tabs saving at once no longer lose a change.
- Browsers set to New Zealand, Irish, Indian, South African and other Commonwealth English start with that spelling.
- LibreOffice: checking comes back a minute after the engine fails, English (Philippines) uses American spelling, and
  the add-on ships all its licence texts.
- The browser packages include Wordwarden's own licence and the licences of the engine's Rust libraries.

## 1.6.1 — 2026-10-17

- **Checking no longer stops.** Text such as "I want both 3" or "THERE'S PEOPLE" crashed the engine, and checking
  then stopped in every tab. Both are fixed, and if the engine ever fails it now restarts by itself.
- **Fixes that add a word keep yours.** "a lot people" now becomes "a lot of people", not "a  of people".
- **Better spelling suggestions.** Lowercase names get their capitals ("london" → "London", "i'm" → "I'm"), lowercase
  typos get lowercase fixes, and another dialect's spelling gets your dialect's word first ("colour" → "color",
  "gray" → "grey"). Slurs and sexual words are no longer offered as guesses.
- Specific fixes such as "1960's" → "1960s" and "atall" → "at all" are no longer hidden behind a spelling guess.
- "Does anyone know the answer?" and similar questions are no longer flagged.
- Fields inside frames, such as embedded comment boxes, are checked.
- Alt+1–3 now works only in the field being checked, and is off on macOS, where Option with a digit types a character.
- A fix is never written into another field, such as a password box, after its own field was removed.
- Email and web address fields are no longer checked.
- Dictionary words are limited to 80 characters; a pasted very long "word" stopped checking everywhere.
- LibreOffice: misspellings before a full stop or another word are underlined again, and the engine recovers after a
  failure.

## 1.6.0 — 2026-10-15

- **Wordwarden's own engine.** Spelling and grammar are now checked by Wordwarden core, our own engine. It
  began from Harper's code and has been reworked into a separate engine. On its own it uses about a quarter of
  Harper's memory and starts in half the time; in the browser the extension uses about half the memory of 1.5.2
  and checks new text many times as fast. It finds the same mistakes.
- Typing in long rich editors is lighter: the text is read once you pause, not on every key.
- Underlines in long text boxes are placed in one pass instead of one at a time.
- Fixes for wrong verb forms such as "choosed" always offer "chose" before "chosen".
- The website compares resource use with Harper and LanguageTool again.

## 1.5.2 — 2026-10-13

- A text box that already had focus when a page finished loading is now checked straight away, instead of
  only after the next keystroke.

## 1.5.1 — 2026-10-13

- **Fixes now work in Twitch chat.** A picked suggestion used to land at the end of the message ("sdasad")
  instead of replacing the word, because Twitch puts its old cursor back when the chat box gets focus.
- No more "Could not apply this suggestion safely" after a fix that worked, in editors that redraw a moment
  later, such as Twitch chat.
- Messages such as "The text changed" now disappear after a few seconds instead of staying on the page.

## 1.5.0 — 2026-10-12

- **Better spelling suggestions.** The correct word comes first more often, especially for sound-alike
  spellings ("becos", "frends") and typing slips. Suggestions now take the words around a mistake into
  account, and rank slips by how often people actually make them.
- **Fewer false alarms.** Twelve grammar checks that mostly flagged correct text are off, and three are
  narrower. About half as many correct sentences get an underline, and grammar fixes are right more often.
- **More words known.** About 4,300 more everyday words, such as "storyline" and "accelerometer", are no
  longer flagged, in the browser and in LibreOffice.
- Real-word slips such as "form" for "from" are flagged when the words around them make it clear.
- A test in real Firefox now runs on every change.

Measured on held-out test data against 1.4.0: correct word first +1.4 to +3.2 points on every spelling
set, helpful grammar fixes 58.1% → 65.6%, correct sentences flagged 11.3% → 6.5%, grammar mistakes
caught 67.4% → 64.6%.

## 1.4.0 — 2026-10-11

- All tabs share one checker instead of starting their own, so many open tabs use far less memory and
  later tabs show underlines sooner.
- New resource chart comparing memory, CPU and size with a LanguageTool server.

## 1.3.5 — 2026-10-11

- First version of the shared checker for all tabs.

## 1.3.4 — 2026-10-11

- The Firefox package builds from the sources zip, which has no `.gitignore`.

## 1.3.3 — 2026-10-11

- Licensed under the GNU General Public License v3.0 only.

## 1.3.2 — 2026-10-11

- Release fix: the LibreOffice add-ons are attached to the release again.

## 1.3.1 — 2026-10-11

- Release fix for building the LibreOffice add-on.

## 1.3.0 — 2026-10-11

- New LibreOffice add-on with the same spelling and grammar engine, for Windows, macOS and Linux.
- Applying a suggestion in rich text editors replaces the right word.

## 1.2.1 — 2026-10-11

- Export and import moved to Advanced in Settings, and now include all settings.
- Settings show the licence, the version and a link to the source code.

## 1.2.0 — 2026-10-11

- Clearer diagnostic log for bug reports.
- The accuracy chart compares Wordwarden with LanguageTool.

## 1.1.0 — 2026-10-11

- Accuracy chart in the README, redrawn for each bigger release.

## 1.0.1 — 2026-10-11

- First public release.
