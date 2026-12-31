//! The grammar of Media Queries Level 4, section 3 (`<media-query>`, `<media-condition>`), and its logic
//! (section 3.2, "Evaluating Media Queries"). It knows no feature: the caller answers those.

use std::ops::Range;

use crate::text;

/// What a condition is: `None` is "unknown", the answer to a feature or value that nobody knows. `not` leaves it
/// unknown, `and` and `or` follow Kleene's three-valued logic, and a whole query that is unknown does not match.
pub(super) type Truth = Option<bool>;

/// A query that does not follow the grammar. It stands for `not all`.
#[derive(Debug, PartialEq)]
pub(super) struct Invalid;

/// Words that name no media type (`<media-type>`).
const NO_TYPE: [&str; 5] = ["only", "not", "and", "or", "layer"];

/// Hears the parts of a query while it is read. `()` keeps nothing, [`super::serialize`] writes the query again.
pub(super) trait Out {
    /// For the inside of a pair of parentheses.
    fn inside(&self) -> Self;
    /// A keyword or a media type.
    fn word(&mut self, word: &str);
    /// A pair of parentheses around the condition that `inside` heard.
    fn group(&mut self, inside: Self);
    /// Parentheses around `feature`, or anything else that is unknown (`<general-enclosed>`). `at`: its place in the
    /// query, with the parentheses.
    fn feature(&mut self, feature: &str, known: bool, at: Range<usize>);
}

impl Out for () {
    fn inside(&self) {}
    fn word(&mut self, _: &str) {}
    fn group(&mut self, (): ()) {}
    fn feature(&mut self, _: &str, _: bool, _: Range<usize>) {}
}

/// Whether one `<media-query>`, in lower case and without comments, matches. `feature` gets the inside of the
/// parentheses around one feature.
pub(super) fn matches<O: Out>(query: &str, feature: &dyn Fn(&str) -> Truth, out: O) -> Result<(bool, O), Invalid> {
    let mut p = Parser { s: query, i: 0, base: 0, feature, out };
    let truth = p.query()?;
    p.ws();
    if p.i < query.len() { Err(Invalid) } else { Ok((truth == Some(true), p.out)) }
}

struct Parser<'a, O> {
    s: &'a str,
    i: usize,
    /// Where `s` starts in the query.
    base: usize,
    feature: &'a dyn Fn(&str) -> Truth,
    out: O,
}

impl<'a, O: Out> Parser<'a, O> {
    fn ws(&mut self) {
        while self.s.as_bytes().get(self.i).is_some_and(|b| text::is_ws(*b)) {
            self.i += 1;
        }
    }

    /// The name at the cursor, and whether a `(` follows it at once: `not(` opens a function, it is no keyword.
    fn name(&self) -> (&'a str, bool) {
        let rest = &self.s[self.i..];
        let end = rest.find(|c: char| !(c.is_ascii_alphanumeric() || c == '-' || c == '_' || !c.is_ascii())).unwrap_or(rest.len());
        (&rest[..end], rest[end..].starts_with('('))
    }

    fn keyword(&mut self, word: &str) -> bool {
        self.ws();
        let found = self.name() == (word, false);
        if found {
            self.i += word.len();
            self.out.word(word);
        }
        found
    }

    fn query(&mut self) -> Result<Truth, Invalid> {
        self.ws();
        let not = self.keyword("not");
        let only = !not && self.keyword("only");
        self.ws();
        let (media_type, function) = self.name();
        if media_type.is_empty() || function {
            // `only` needs a media type after it, `not` does not.
            return match (not, only) {
                (true, _) => Ok(self.in_parens()?.map(|t| !t)),
                (_, true) => Err(Invalid),
                _ => self.condition(true),
            };
        }
        if NO_TYPE.contains(&media_type) {
            return Err(Invalid);
        }
        self.i += media_type.len();
        self.out.word(media_type);
        let mut truth = Some(matches!(media_type, "all" | "screen"));
        if self.keyword("and") {
            truth = and(truth, self.condition(false)?);
        }
        Ok(if not { truth.map(|t| !t) } else { truth })
    }

    /// `<media-condition>`, or `<media-condition-without-or>`. One level takes `and` or `or`, never both.
    fn condition(&mut self, or_allowed: bool) -> Result<Truth, Invalid> {
        if self.keyword("not") {
            return Ok(self.in_parens()?.map(|t| !t));
        }
        let mut truth = self.in_parens()?;
        if self.keyword("and") {
            truth = and(truth, self.in_parens()?);
            while self.keyword("and") {
                truth = and(truth, self.in_parens()?);
            }
        } else if or_allowed {
            while self.keyword("or") {
                truth = or(truth, self.in_parens()?);
            }
        }
        Ok(truth)
    }

    /// `<media-in-parens>`: a condition, a feature, or `<general-enclosed>`, which is anything else in parentheses
    /// or in a function and always unknown. The end of the text closes what is still open (CSS Syntax 3, 5.4.8).
    fn in_parens(&mut self) -> Result<Truth, Invalid> {
        self.ws();
        let (name, function) = self.name();
        let open = self.i + name.len();
        if !function {
            return Err(Invalid);
        }
        let end = text::matching_paren(self.s.as_bytes(), open);
        let inner = &self.s[open + 1..end.unwrap_or(self.s.len())];
        let at = self.base + self.i..self.base + end.map_or(self.s.len(), |close| close + 1);
        self.i = end.map_or(self.s.len(), |close| close + 1);
        if !name.is_empty() {
            self.out.feature(inner, false, at);
            return Ok(None);
        }
        let mut nested =
            Parser { s: inner, i: 0, base: self.base + open + 1, feature: self.feature, out: self.out.inside() };
        let condition = nested.condition(true);
        nested.ws();
        match condition {
            Ok(truth) if nested.i == inner.len() => {
                self.out.group(nested.out);
                Ok(truth)
            }
            _ => {
                let inner = text::trim(inner);
                let truth = (self.feature)(inner);
                self.out.feature(inner, truth.is_some(), at);
                Ok(truth)
            }
        }
    }
}

fn and(a: Truth, b: Truth) -> Truth {
    match (a, b) {
        (Some(false), _) | (_, Some(false)) => Some(false),
        (Some(true), Some(true)) => Some(true),
        _ => None,
    }
}

fn or(a: Truth, b: Truth) -> Truth {
    match (a, b) {
        (Some(true), _) | (_, Some(true)) => Some(true),
        (Some(false), Some(false)) => Some(false),
        _ => None,
    }
}
