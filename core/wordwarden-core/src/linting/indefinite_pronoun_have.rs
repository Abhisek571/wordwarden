use crate::{
    CharStringExt, Lint, Token, TokenStringExt,
    expr::{Expr, FixedPhrase, SequenceExpr},
    linting::{
        ExprLinter, LintKind, Suggestion,
        expr_linter::{Sentence, at_start_of_sentence},
    },
    patterns::WordSet,
};

/// Words that make "Everyone have a ..." an invitation or a wish: "Everyone have a seat.", "Everyone have a good trip."
const INVITATION_WORDS: &[&str] = &[
    "ball",
    "beer",
    "bite",
    "blast",
    "blessed",
    "break",
    "chat",
    "coffee",
    "cookie",
    "dance",
    "drink",
    "fabulous",
    "fantastic",
    "fun",
    "glass",
    "go",
    "good",
    "great",
    "guess",
    "happy",
    "laugh",
    "look",
    "lovely",
    "merry",
    "nap",
    "nice",
    "party",
    "piece",
    "pleasant",
    "ready",
    "rest",
    "safe",
    "seat",
    "sip",
    "slice",
    "snack",
    "taste",
    "tea",
    "think",
    "toast",
    "try",
    "wonderful",
];

/// Corrects "Everyone have a book." at the start of a sentence, where nothing before the pronoun asks for a base verb
/// ("Does everyone have", "let everyone have"). Only plain statements count: "Everyone have a pen?" leaves out "does",
/// and "Everyone have fun!" is a wish.
pub struct IndefinitePronounHave {
    expr: SequenceExpr,
}

impl Default for IndefinitePronounHave {
    fn default() -> Self {
        Self {
            expr: SequenceExpr::any_of([
                Box::new(WordSet::new([
                    "everyone",
                    "everybody",
                    "someone",
                    "somebody",
                    "nobody",
                ])) as Box<dyn Expr>,
                Box::new(FixedPhrase::from_phrase("no one")),
            ])
            .t_ws()
            .t_aco("have"),
        }
    }
}

/// Whether the words after "have" show a statement, not an invitation.
fn is_statement(after: &[Token], src: &[char]) -> bool {
    if !after
        .iter()
        .rev()
        .find(|tok| !tok.kind.is_whitespace())
        .is_some_and(|tok| tok.kind.is_period())
    {
        return false;
    }
    let words: Vec<String> = after
        .iter_words()
        .map(|tok| tok.get_str(src).to_lowercase())
        .collect();
    if words
        .iter()
        .any(|word| INVITATION_WORDS.contains(&word.as_str()))
    {
        return false;
    }
    match words.first().map(String::as_str) {
        Some("to" | "a" | "an") => true,
        Some("their") => words.get(1).is_some_and(|word| word == "own"),
        _ => false,
    }
}

impl ExprLinter for IndefinitePronounHave {
    type Unit = Sentence;

    fn expr(&self) -> &dyn Expr {
        &self.expr
    }

    fn match_to_lint_with_context(
        &self,
        matched_tokens: &[Token],
        source: &[char],
        context: Option<(&[Token], &[Token])>,
    ) -> Option<Lint> {
        let (_, after) = context?;
        if !at_start_of_sentence(context) || !is_statement(after, source) {
            return None;
        }
        let (have, pronoun) = matched_tokens.split_last()?;
        let pronoun = pronoun.span()?.get_content(source).to_lower().to_string();

        Some(Lint {
            span: have.span,
            lint_kind: LintKind::Agreement,
            suggestions: vec![Suggestion::replace_with_match_case_str(
                "has",
                have.get_ch(source),
            )],
            message: format!("`{}` is singular, so use `has`.", pronoun.trim_end()),
            ..Default::default()
        })
    }

    fn description(&self) -> &str {
        "Corrects `have` to `has` after `everyone`, `somebody` and similar words at the start of a sentence."
    }
}

#[cfg(test)]
mod tests {
    use super::IndefinitePronounHave;
    use crate::linting::tests::{assert_no_lints, assert_suggestion_result};

    #[test]
    fn corrects_statements() {
        for (text, fixed) in [
            ("Everyone have a book.", "Everyone has a book."),
            (
                "Everybody have to work today.",
                "Everybody has to work today.",
            ),
            ("We left. Nobody have a car.", "We left. Nobody has a car."),
            ("No one have an answer.", "No one has an answer."),
            (
                "Someone have their own opinion, of course.",
                "Someone has their own opinion, of course.",
            ),
        ] {
            assert_suggestion_result(text, IndefinitePronounHave::default(), fixed);
        }
    }

    #[test]
    fn allows_base_verb_and_other_subjects() {
        for text in [
            "Does everyone have a book?",
            "Will everyone have a book?",
            "Will everyone have a book.",
            "I let everyone have a book.",
            "All of them have a book.",
            "People everyone have met.",
            "Everyone has a book.",
        ] {
            assert_no_lints(text, IndefinitePronounHave::default());
        }
    }

    #[test]
    fn allows_invitations_wishes_and_short_questions() {
        for text in [
            "Everyone have a seat.",
            "Everyone have a good weekend.",
            "Everybody have fun.",
            "Everyone have a book!",
            "Everyone have a book?",
            "Everyone have a book ready.",
            "Somebody have a look at this.",
            "Everyone have their passports out.",
        ] {
            assert_no_lints(text, IndefinitePronounHave::default());
        }
    }
}
