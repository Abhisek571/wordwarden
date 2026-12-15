use crate::{
    Token,
    char_string::CharStringExt,
    expr::Expr,
    irregular_nouns::IrregularNouns,
    irregular_verbs::IrregularVerbs,
    linting::{ExprLinter, Lint, LintKind, Suggestion, expr_linter::Chunk},
    spell::Dictionary,
};

pub struct RegularIrregulars<D> {
    exp: Box<dyn Expr>,
    dict: D,
}

impl<D: Dictionary> RegularIrregulars<D> {
    pub fn new(dict: D) -> Self {
        Self {
            exp: Box::new(|tok: &Token, src: &[char]| {
                tok.kind.is_oov()
                    && tok
                        .span
                        .get_content(src)
                        .ends_with_any_ignore_ascii_case_chars(&[
                            &['s'],
                            &['e', 'd'],
                            &['e', 'r'],
                            &['e', 's', 't'],
                        ])
            }),
            dict,
        }
    }
}

impl<D: Dictionary> ExprLinter for RegularIrregulars<D> {
    type Unit = Chunk;

    fn description(&self) -> &'static str {
        "Replaces wrong regular inflections of words with their correct irregular forms."
    }

    fn expr(&self) -> &dyn Expr {
        self.exp.as_ref()
    }

    fn match_to_lint_with_context(
        &self,
        toks: &[Token],
        src: &[char],
        context: Option<(&[Token], &[Token])>,
    ) -> Option<Lint> {
        if toks.len() != 1 {
            return None;
        }
        let tok = &toks[0];
        let span = tok.span;
        let chars = span.get_content(src);
        let word = span.get_content_string(src);

        // In the order found, so the same word always gets the same suggestions in the same order.
        let mut suggs: Vec<String> = Vec::new();

        handle_plural_nouns(&self.dict, &mut suggs, chars);
        let wants_participle =
            context.is_some_and(|(before, _)| follows_perfect_or_passive_auxiliary(before, src));
        handle_past_verbs(&self.dict, &mut suggs, chars, wants_participle);
        handle_adjectives(&mut suggs, chars);

        let suggestions: Vec<_> = suggs
            .iter()
            .map(|good_str| Suggestion::replace_with_match_case(good_str.chars().collect(), chars))
            .collect();

        if suggestions.is_empty() {
            return None;
        }
        let irregulars = suggs
            .iter()
            .map(|s| format!("'{}'", s))
            .collect::<Vec<_>>()
            .join(" or ");

        Some(Lint {
            span,
            lint_kind: LintKind::Grammar,
            message: format!(
                "Use the irregular form {} instead of '{}'",
                irregulars, word
            ),
            suggestions,
            priority: 62, // higher priority (lower number) than `SpellCheck` (which is 63)
        })
    }
}

/// Verbs that a past participle follows: "have written" (perfect), "was written" and "got written" (passive).
const PARTICIPLE_AUXILIARIES: &[&str] = &[
    "have", "has", "had", "having", "am", "is", "are", "was", "were", "be", "been", "being", "get",
    "gets", "got", "gotten", "getting",
];
/// Endings of their short forms: "I've", "she's", "I'd", "they're", "I'm".
const PARTICIPLE_AUXILIARY_ENDINGS: &[&[char]] = &[
    &['\'', 'v', 'e'],
    &['\'', 's'],
    &['\'', 'd'],
    &['\'', 'r', 'e'],
    &['\'', 'm'],
];
/// Words that can stand between the auxiliary and the participle, as can words in "-ly". Adverbs of place are left
/// out, since they end the phrase: "The man who was here wrote it."
const WORDS_BEFORE_PARTICIPLE: &[&str] = &[
    "not", "never", "ever", "always", "often", "already", "just", "also", "only", "even", "still",
    "now", "then", "since", "yet", "once", "all", "both", "well",
];

/// Whether the words before a verb call for its past participle.
fn follows_perfect_or_passive_auxiliary(before: &[Token], src: &[char]) -> bool {
    before
        .iter()
        .rev()
        .filter(|tok| !tok.kind.is_whitespace())
        .map(|tok| tok.get_ch(src).normalized())
        .find(|word| {
            !word.eq_any_ignore_ascii_case_str(WORDS_BEFORE_PARTICIPLE)
                && !word.ends_with_ignore_ascii_case_str("ly")
        })
        .is_some_and(|word| {
            let positive = word.strip_suffix(&['n', '\'', 't']).unwrap_or(&word);
            positive.eq_any_ignore_ascii_case_str(PARTICIPLE_AUXILIARIES)
                || word.ends_with_any_ignore_ascii_case_chars(PARTICIPLE_AUXILIARY_ENDINGS)
        })
}

/// Adds `form` to `suggs` unless it is there already.
fn add_once(suggs: &mut Vec<String>, form: String) {
    if !suggs.contains(&form) {
        suggs.push(form);
    }
}

fn get_irreg_compar(word: &str) -> Option<&'static [&'static str]> {
    match word {
        "good" => Some(&["better"]),
        "far" => Some(&["farther", "further"]),
        "well" => Some(&["better"]),
        "bad" => Some(&["worse"]),
        _ => None,
    }
}

fn get_irreg_super(word: &str) -> Option<&'static [&'static str]> {
    match word {
        "good" => Some(&["best"]),
        "far" => Some(&["farthest", "furthest"]),
        "well" => Some(&["best"]),
        "bad" => Some(&["worst"]),
        _ => None,
    }
}

fn handle_adjectives(suggs: &mut Vec<String>, chars: &[char]) {
    if chars.ends_with_ignore_ascii_case_str("er") {
        // Irregular comparatives: gooder -> better etc.
        let key = chars[..chars.len() - 2].iter().collect::<String>();
        if let Some(forms) = get_irreg_compar(&key) {
            for form in forms.iter() {
                add_once(suggs, form.to_string());
            }
        }
    }

    if chars.ends_with_ignore_ascii_case_str("est") {
        // Irregular superlatives: goodest -> best etc.
        let key = chars[..chars.len() - 2].iter().collect::<String>();
        if let Some(forms) = get_irreg_super(&key) {
            for form in forms.iter() {
                add_once(suggs, form.to_string());
            }
        }
    }
}

fn handle_plural_nouns(dict: &dyn Dictionary, suggs: &mut Vec<String>, chars: &[char]) {
    let mut plurals = vec![];
    let mut sg_candidates = vec![];

    if let Some(drop_s) = chars.strip_suffix(&['s']) {
        sg_candidates.push(drop_s);

        if let Some(drop_es) = drop_s.strip_suffix(&['e']) {
            sg_candidates.push(drop_es);
        }

        let singulars = sg_candidates.iter().filter(|sg| {
            dict.get_word_metadata(sg)
                .is_some_and(|m| m.is_singular_noun())
        });

        singulars.into_iter().for_each(|sg| {
            // irregular plurals
            if let Some(pl) =
                IrregularNouns::curated().get_plural_for_singular(&sg.iter().collect::<String>())
            {
                plurals.push(pl.chars().collect());
            }

            // skys -> sky -> skies etc.
            if let Some(drop_y) = sg.strip_suffix(&['y']) {
                let mut add_ies = drop_y.to_vec();
                add_ies.extend(['i', 'e', 's']);
                if dict
                    .get_word_metadata(&add_ies)
                    .is_some_and(|m| m.is_plural_noun())
                {
                    plurals.push(add_ies);
                }
            }

            // knifes -> knife -> knives etc. (No because "knifes" is a legit verb)
            if let Some(drop_fe) = sg.strip_suffix(&['f', 'e']) {
                let mut add_ves = drop_fe.to_vec();
                add_ves.extend(['v', 'e', 's']);
                if dict
                    .get_word_metadata(&add_ves)
                    .is_some_and(|m| m.is_plural_noun())
                {
                    plurals.push(add_ves);
                }
            }
            // calfs -> calf -> calves etc.
            if let Some(drop_f) = sg.strip_suffix(&['f']) {
                let mut add_ves = drop_f.to_vec();
                add_ves.extend(['v', 'e', 's']);
                if dict
                    .get_word_metadata(&add_ves)
                    .is_some_and(|m| m.is_plural_noun())
                {
                    plurals.push(add_ves);
                }
            }
            // tomatos -> tomato -> tomatoes etc.
            // TODO: boxs -> box -> boxes ?
            if sg.ends_with_ignore_ascii_case_chars(&['o']) {
                let mut add_es = sg.to_vec();
                add_es.extend(['e', 's']);
                if dict
                    .get_word_metadata(&add_es)
                    .is_some_and(|m| m.is_plural_noun())
                {
                    plurals.push(add_es);
                }
            }

            // TODO are there words which double the last consonant to pluralize? gas? whiz?
        });

        plurals.iter().for_each(|pl| {
            add_once(suggs, pl.iter().collect());
        });
    }
}

fn handle_past_verbs(
    dict: &dyn Dictionary,
    suggs: &mut Vec<String>,
    chars: &[char],
    participle_first: bool,
) {
    let mut vp_candidates = vec![];

    if chars.ends_with_ignore_ascii_case_chars(&['e', 'd']) {
        vp_candidates.push(&chars[..chars.len() - 2]); // drop_ed
        vp_candidates.push(&chars[..chars.len() - 1]); // drop_d

        // Handle doubled consonant before -ed (e.g., "resetted" -> "reset")
        // Check if position len-3 and len-4 are same char (the doubled consonant)
        if chars.len() >= 5 && chars[chars.len() - 3] == chars[chars.len() - 4] {
            vp_candidates.push(&chars[..chars.len() - 3]); // drop one of the doubled consonants + ed
        }
    }

    let lemmata = vp_candidates.into_iter().filter(|vp| {
        dict.get_word_metadata(vp)
            .is_some_and(|m| m.is_verb_lemma())
    });

    lemmata.into_iter().for_each(|lem| {
        let lem_str = lem.iter().collect::<String>();

        // Irregular verbs
        if let Some((pt, pp)) = IrregularVerbs::curated().get_pasts_for_lemma(&lem_str) {
            let forms = if participle_first { [pp, pt] } else { [pt, pp] };
            for form in forms {
                add_once(suggs, form.to_string());
            }
        }
    });
}

#[cfg(test)]
mod tests {
    mod nouns {
        use super::super::RegularIrregulars;
        use crate::linting::tests::assert_suggestion_result;
        use crate::spell::FstDictionary;

        #[test]
        fn fix_irregulars() {
            assert_suggestion_result(
                "Womans and childs first",
                RegularIrregulars::new(FstDictionary::curated()),
                "Women and children first",
            );
        }

        #[test]
        fn fix_ys_and_fs() {
            assert_suggestion_result(
                "Kittys playing on the shelfs.",
                RegularIrregulars::new(FstDictionary::curated()),
                "Kitties playing on the shelves.",
            );
        }

        #[test]
        fn fix_os_and_oes() {
            assert_suggestion_result(
                "The heros climb the volcanos",
                RegularIrregulars::new(FstDictionary::curated()),
                "The heroes climb the volcanoes",
            );
        }

        #[test]
        fn fix_oxen_and_meatloaves() {
            assert_suggestion_result(
                "These meatloafs are made out of oxes.",
                RegularIrregulars::new(FstDictionary::curated()),
                "These meatloaves are made out of oxen.",
            );
        }
    }

    mod verbs {
        use super::super::RegularIrregulars;
        use crate::linting::tests::assert_suggestion_result;
        use crate::spell::FstDictionary;

        #[test]
        fn fix_irregular_past_verb() {
            assert_suggestion_result(
                "I eated the banana.",
                RegularIrregulars::new(FstDictionary::curated()),
                "I ate the banana.",
            );
        }

        /// Asserts that the only finding in `text` offers these fixes, in this order.
        fn assert_fixes_in_order(text: &str, expected: [&str; 2]) {
            use crate::Document;
            use crate::linting::{Linter, Suggestion};

            let mut linter = RegularIrregulars::new(FstDictionary::curated());
            let lints = linter.lint(&Document::new_plain_english_curated(text));
            assert_eq!(lints.len(), 1, "{text}");
            let replacements: Vec<String> = lints[0]
                .suggestions
                .iter()
                .map(|suggestion| match suggestion {
                    Suggestion::ReplaceWith(chars) => chars.iter().collect(),
                    _ => String::new(),
                })
                .collect();
            assert_eq!(replacements, expected, "{text}");
        }

        #[test]
        fn simple_past_comes_before_participle() {
            for (text, expected) in [
                ("He last choosed to learn.", ["chose", "chosen"]),
                ("She writed many lines.", ["wrote", "written"]),
                ("I writed it and have left", ["wrote", "written"]),
                ("He was late and runned home", ["ran", "run"]),
                ("The man who was here writed it.", ["wrote", "written"]),
                ("All that I have, I writed myself.", ["wrote", "written"]),
                ("I never writed it.", ["wrote", "written"]),
                ("Writed by him.", ["Wrote", "Written"]),
            ] {
                assert_fixes_in_order(text, expected);
            }
        }

        #[test]
        fn participle_comes_first_after_perfect_or_passive_auxiliary() {
            for text in [
                "I have writed the code.",
                "It was writed by him.",
                "She HAS writed the code.",
                "I've writed the code.",
                "He\u{2019}s writed the code.",
                "I'd already writed the code.",
                "It has been writed by him.",
                "It is being writed now.",
                "It got writed in a day.",
                "It was not writed by him.",
                "I haven't ever writed code.",
                "I haven\u{2019}t writed code.",
                "It was quickly writed by him.",
            ] {
                assert_fixes_in_order(text, ["written", "wrote"]);
            }
        }

        #[test]
        fn fix_readed() {
            assert_suggestion_result(
                "He readed the newspaper",
                RegularIrregulars::new(FstDictionary::curated()),
                "He read the newspaper",
            );
        }

        #[test]
        fn fix_writed() {
            assert_suggestion_result(
                "She writed many lines of code.",
                RegularIrregulars::new(FstDictionary::curated()),
                "She wrote many lines of code.",
            );
        }

        #[test]
        fn fix_runned() {
            assert_suggestion_result(
                "I runned faster than ever!",
                RegularIrregulars::new(FstDictionary::curated()),
                "I ran faster than ever!",
            );
        }

        #[test]
        fn fix_resetted() {
            assert_suggestion_result(
                "I resetted the phone to factory settings.",
                RegularIrregulars::new(FstDictionary::curated()),
                "I reset the phone to factory settings.",
            );
        }

        #[test]
        fn fix_eat_drink_sleep() {
            assert_suggestion_result(
                "I eated and drinked too much but I sleeped good.",
                RegularIrregulars::new(FstDictionary::curated()),
                "I ate and drank too much but I slept good.",
            );
        }

        #[test]
        fn fix_digged() {
            assert_suggestion_result(
                "I digged a bit deeper.",
                RegularIrregulars::new(FstDictionary::curated()),
                "I dug a bit deeper.",
            );
        }

        #[test]
        fn fix_feeded() {
            use crate::Dialect;
            use crate::spell::FstDictionary;

            assert_suggestion_result(
                "Rune is a TUI editor, so I feeded the same terminal sequences to the old and new apps.",
                crate::linting::LintGroup::new_curated(FstDictionary::curated(), Dialect::American),
                "Rune is a TUI editor, so I fed the same terminal sequences to the old and new apps.",
            );
        }
    }

    mod adjectives {
        use super::super::RegularIrregulars;
        use crate::linting::tests::assert_good_and_bad_suggestions;
        use crate::spell::FstDictionary;

        #[test]
        fn fix_adjectives() {
            assert_good_and_bad_suggestions(
                "This way is farer.",
                RegularIrregulars::new(FstDictionary::curated()),
                &["This way is farther.", "This way is further."],
                &[],
            );
        }
    }
}
