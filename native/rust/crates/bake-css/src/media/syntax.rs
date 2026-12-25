//! The grammar of Media Queries Level 4, section 3 (`<media-query>`, `<media-condition>`), and its logic
//! (section 3.2, "Evaluating Media Queries"). It knows no feature: the caller answers those.

use crate::text;

/// What a condition is: `None` is "unknown", the answer to a feature or value that nobody knows. `not` leaves it
/// unknown, `and` and `or` follow Kleene's three-valued logic, and a whole query that is unknown does not match.
pub(super) type Truth = Option<bool>;

/// A query that does not follow the grammar. It stands for `not all`.
#[derive(Debug, PartialEq)]
pub(super) struct Invalid;

/// Words that name no media type (`<media-type>`).
const NO_TYPE: [&str; 5] = ["only", "not", "and", "or", "layer"];

/// Whether one `<media-query>`, in lower case and without comments, matches. `feature` gets the inside of the
/// parentheses around one feature.
pub(super) fn matches(query: &str, feature: &dyn Fn(&str) -> Truth) -> Result<bool, Invalid> {
    let mut p = Parser { s: query, i: 0, feature };
    let truth = p.query()?;
    p.ws();
    if p.i < query.len() { Err(Invalid) } else { Ok(truth == Some(true)) }
}

struct Parser<'a> {
    s: &'a str,
    i: usize,
    feature: &'a dyn Fn(&str) -> Truth,
}

impl<'a> Parser<'a> {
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
        }
        found
    }

    fn query(&mut self) -> Result<Truth, Invalid> {
        self.ws();
        let start = self.i;
        let not = self.keyword("not");
        let only = !not && self.keyword("only");
        self.ws();
        let (media_type, function) = self.name();
        if media_type.is_empty() || function {
            // `only` needs a media type after it, `not` does not.
            self.i = start;
            return if only { Err(Invalid) } else { self.condition(true) };
        }
        if NO_TYPE.contains(&media_type) {
            return Err(Invalid);
        }
        self.i += media_type.len();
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
        let inner = text::trim(&self.s[open + 1..end.unwrap_or(self.s.len())]);
        self.i = end.map_or(self.s.len(), |close| close + 1);
        if !name.is_empty() {
            return Ok(None);
        }
        let mut nested = Parser { s: inner, i: 0, feature: self.feature };
        let condition = nested.condition(true);
        nested.ws();
        match condition {
            Ok(truth) if nested.i == inner.len() => Ok(truth),
            _ => Ok((self.feature)(inner)),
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
