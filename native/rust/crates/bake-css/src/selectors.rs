//! Selector parsing and matching (port of `Selectors/Selectors.swift`).

use crate::element::El;
use crate::text;
use crate::types::{CssElement, ElementState};

// MARK: - Model

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Combinator {
    Descendant,
    Child,
    NextSibling,
    SubsequentSibling,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum AttrOp {
    Exists,
    Equals,
    Includes,
    DashMatch,
    Prefix,
    Suffix,
    Substring,
}

#[derive(Clone, Debug)]
pub(crate) struct AttrSelector {
    pub name: String,
    pub op: AttrOp,
    pub value: String,
    pub case_insensitive: bool,
}

#[derive(Clone, Debug)]
pub(crate) enum PseudoClass {
    Root,
    NthChild { a: i64, b: i64, from_end: bool, of_type: bool },
    Not(Vec<ComplexSelector>),
    Is(Vec<ComplexSelector>),
    /// `:has(<relative-selector-list>)`: some element reached from this one through the leading
    /// combinator (descendant when none) matches the rest.
    Has(Vec<(Combinator, ComplexSelector)>),
    AnyLink,
    Checked,
    Disabled,
    Enabled,
    /// `:hover`, `:active`, `:focus`, `:focus-visible`, `:focus-within`: the element's
    /// interaction state has these bits.
    State(crate::types::ElementState),
    /// `:dir(rtl)` (true) / `:dir(ltr)`: the element's directionality from the nearest `dir`
    /// attribute on it or an ancestor (html included), ltr without one (HTML, not CSS `direction`).
    Dir(bool),
    Always,
    Never,
}

/// A generated-content or input pseudo-element: `::before` / `::after` (and the legacy
/// single-colon forms), `::backdrop` of a top layer element, and `::placeholder` of a text input.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum PseudoElement {
    Before,
    After,
    Backdrop,
    Placeholder,
}

impl PseudoElement {
    pub fn from_name(n: &str) -> Option<PseudoElement> {
        match n {
            "before" => Some(PseudoElement::Before),
            "after" => Some(PseudoElement::After),
            "backdrop" => Some(PseudoElement::Backdrop),
            "placeholder" => Some(PseudoElement::Placeholder),
            _ => None,
        }
    }
    /// The single-colon spelling (`:before`, `:after`; `::backdrop` and `::placeholder` have none).
    pub fn from_legacy_name(n: &str) -> Option<PseudoElement> {
        Self::from_name(n).filter(|&p| matches!(p, PseudoElement::Before | PseudoElement::After))
    }
    pub fn name(self) -> &'static str {
        match self {
            PseudoElement::Before => "before",
            PseudoElement::After => "after",
            PseudoElement::Backdrop => "backdrop",
            PseudoElement::Placeholder => "placeholder",
        }
    }
    #[inline]
    pub(crate) fn bit(self) -> u8 {
        match self {
            PseudoElement::Before => 1 << 0,
            PseudoElement::After => 1 << 1,
            PseudoElement::Backdrop => 1 << 2,
            PseudoElement::Placeholder => 1 << 3,
        }
    }
}

#[derive(Clone, Debug, Default)]
pub(crate) struct Compound {
    /// None == any.
    pub tag: Option<String>,
    pub id: Option<String>,
    pub classes: Vec<String>,
    pub attrs: Vec<AttrSelector>,
    pub pseudos: Vec<PseudoClass>,
    /// Pseudo-elements, interaction states.
    pub never_matches: bool,
    /// The subject's `::before` / `::after`: the selector styles that pseudo-element of the
    /// elements the rest of it matches.
    pub pseudo_element: Option<PseudoElement>,
}

#[derive(Clone, Debug)]
pub(crate) struct ComplexSelector {
    /// Left to right. `combinators[i]` sits between `compounds[i]` and `compounds[i+1]`.
    pub compounds: Vec<Compound>,
    pub combinators: Vec<Combinator>,
    pub specificity: i64,
}

impl ComplexSelector {
    pub fn subject(&self) -> &Compound {
        &self.compounds[self.compounds.len() - 1]
    }
}

#[inline(always)]
fn spec(a: i64, b: i64, c: i64) -> i64 {
    a * 1_000_000 + b * 1_000 + c
}

// MARK: - Parsing

/// Parses a selector list. Returns None if any selector is invalid (the whole rule is dropped).
pub(crate) fn parse_list(s: &str, forgiving: bool) -> Option<Vec<ComplexSelector>> {
    let mut out = Vec::new();
    for part in text::split_top_level(s, b',') {
        if let Some(c) = parse_complex(&part) {
            out.push(c);
        } else if !forgiving {
            return None;
        }
    }
    if out.is_empty() && !forgiving { None } else { Some(out) }
}

fn parse_complex(s: &str) -> Option<ComplexSelector> {
    let mut p = Scanner { chars: s.chars().collect(), i: 0 };
    let mut compounds: Vec<Compound> = Vec::new();
    let mut combinators: Vec<Combinator> = Vec::new();
    let (mut sa, mut sb, mut sc) = (0i64, 0i64, 0i64);
    p.skip_ws();
    if p.at_end() {
        return None;
    }
    loop {
        let saw_ws = p.skip_ws();
        if p.at_end() {
            break;
        }
        if !compounds.is_empty() {
            let c = p.peek();
            if c == '>' || c == '+' || c == '~' {
                p.i += 1;
                combinators.push(match c {
                    '>' => Combinator::Child,
                    '+' => Combinator::NextSibling,
                    _ => Combinator::SubsequentSibling,
                });
                p.skip_ws();
            } else if saw_ws {
                combinators.push(Combinator::Descendant);
            } else {
                return None;
            }
        } else if p.peek() == '>' || p.peek() == '+' || p.peek() == '~' {
            return None; // relative selectors unsupported at top level
        }
        // Nothing follows a pseudo-element's compound (`.a::before .b` is invalid).
        if compounds.last().is_some_and(|c: &Compound| c.pseudo_element.is_some()) {
            return None;
        }
        let (comp, a, b, c) = parse_compound(&mut p)?;
        compounds.push(comp);
        sa += a;
        sb += b;
        sc += c;
    }
    if compounds.is_empty() || combinators.len() != compounds.len() - 1 {
        return None;
    }
    Some(ComplexSelector { compounds, combinators, specificity: spec(sa, sb, sc) })
}

struct Scanner {
    chars: Vec<char>,
    i: usize,
}

impl Scanner {
    fn at_end(&self) -> bool {
        self.i >= self.chars.len()
    }
    fn peek(&self) -> char {
        self.chars[self.i]
    }
    fn skip_ws(&mut self) -> bool {
        let mut any = false;
        while self.i < self.chars.len() && matches!(self.chars[self.i], ' ' | '\t' | '\n' | '\r' | '\u{0C}') {
            self.i += 1;
            any = true;
        }
        any
    }
    fn is_ident_char(c: char) -> bool {
        c.is_ascii_alphanumeric() || c == '-' || c == '_' || (c as u32) > 0x7F
    }
    fn ident(&mut self) -> Option<String> {
        let mut out = String::new();
        let chars = &self.chars;
        while self.i < chars.len() {
            let c = chars[self.i];
            if Scanner::is_ident_char(c) {
                out.push(c);
                self.i += 1;
                continue;
            }
            if c == '\\' && self.i + 1 < chars.len() {
                let mut hex = String::new();
                let mut j = self.i + 1;
                while j < chars.len() && hex.len() < 6 && chars[j].is_ascii_hexdigit() {
                    hex.push(chars[j]);
                    j += 1;
                }
                if !hex.is_empty() {
                    if let Some(sc) = u32::from_str_radix(&hex, 16).ok().and_then(char::from_u32) {
                        out.push(sc);
                    }
                    if j < chars.len() && chars[j] == ' ' {
                        j += 1;
                    }
                    self.i = j;
                } else {
                    out.push(chars[self.i + 1]);
                    self.i += 2;
                }
                continue;
            }
            break;
        }
        if out.is_empty() { None } else { Some(out) }
    }
    /// Raw text up to the matching `)` (cursor must be just after `(`).
    fn paren_content(&mut self) -> Option<String> {
        let mut depth = 1;
        let mut out = String::new();
        let mut quote: Option<char> = None;
        while self.i < self.chars.len() {
            let c = self.chars[self.i];
            self.i += 1;
            if let Some(q) = quote {
                if c == q {
                    quote = None;
                }
            } else if c == '"' || c == '\'' {
                quote = Some(c);
            } else if c == '(' {
                depth += 1;
            } else if c == ')' {
                depth -= 1;
                if depth == 0 {
                    return Some(out);
                }
            }
            out.push(c);
        }
        None
    }
}

fn parse_compound(p: &mut Scanner) -> Option<(Compound, i64, i64, i64)> {
    let mut comp = Compound::default();
    let (mut a, mut b, mut c) = (0i64, 0i64, 0i64);
    let mut any = false;
    if !p.at_end() {
        if p.peek() == '*' {
            p.i += 1;
            any = true;
            if !p.at_end() && p.peek() == '|' {
                p.i += 1;
                if !p.at_end() && p.peek() == '*' {
                    p.i += 1;
                } else if let Some(t) = p.ident() {
                    comp.tag = Some(text::lowercased(&t));
                    c += 1;
                }
            }
        } else if Scanner::is_ident_char(p.peek()) || p.peek() == '\\' {
            let t = p.ident()?;
            comp.tag = Some(text::lowercased(&t));
            c += 1;
            any = true;
        }
    }
    while !p.at_end() {
        let ch = p.peek();
        // Only pseudo-classes may follow a pseudo-element in its compound.
        if comp.pseudo_element.is_some() && matches!(ch, '.' | '#' | '[') {
            return None;
        }
        match ch {
            '.' => {
                p.i += 1;
                let n = p.ident()?;
                comp.classes.push(n);
                b += 1;
            }
            '#' => {
                p.i += 1;
                let n = p.ident()?;
                if comp.id.is_some() && comp.id.as_deref() != Some(n.as_str()) {
                    comp.never_matches = true;
                }
                comp.id = Some(n);
                a += 1;
            }
            '[' => {
                p.i += 1;
                let attr = parse_attr(p)?;
                comp.attrs.push(attr);
                b += 1;
            }
            ':' => {
                p.i += 1;
                if !p.at_end() && p.peek() == ':' {
                    p.i += 1;
                    let n = text::lowercased(&p.ident()?);
                    if n.starts_with("-moz-") || n.starts_with("-ms-") {
                        return None;
                    }
                    if let Some(pe) = PseudoElement::from_name(&n) {
                        // A second pseudo-element, or one with arguments, never matches.
                        if comp.pseudo_element.is_some() || !p.at_end() && p.peek() == '(' {
                            return None;
                        }
                        comp.pseudo_element = Some(pe);
                        c += 1;
                        any = true;
                        continue;
                    }
                    if !p.at_end() && p.peek() == '(' {
                        p.i += 1;
                        p.paren_content()?;
                    }
                    comp.never_matches = true;
                    c += 1;
                    // Swift `continue loop` skips the `any = true` below: a compound that is only a
                    // pseudo-element (`::selection`) is invalid and drops the rule.
                    continue;
                }
                let n = text::lowercased(&p.ident()?);
                // Legacy single-colon `:before` / `:after` are the pseudo-elements.
                if let Some(pe) = PseudoElement::from_legacy_name(&n)
                    && (p.at_end() || p.peek() != '(')
                {
                    if comp.pseudo_element.is_some() {
                        return None;
                    }
                    comp.pseudo_element = Some(pe);
                    c += 1;
                    any = true;
                    continue;
                }
                // Anything after a pseudo-element (`::before:hover`) never matches natively.
                if comp.pseudo_element.is_some() {
                    comp.never_matches = true;
                }
                let mut args: Option<String> = None;
                if !p.at_end() && p.peek() == '(' {
                    p.i += 1;
                    args = Some(p.paren_content()?);
                }
                let (pc, xa, xb, xc) = pseudo_class(&n, args.as_deref())?;
                a += xa;
                b += xb;
                c += xc;
                match pc {
                    PseudoClass::Never => comp.never_matches = true,
                    PseudoClass::Always => {}
                    other => comp.pseudos.push(other),
                }
            }
            _ => break,
        }
        any = true;
    }
    if any { Some((comp, a, b, c)) } else { None }
}

fn parse_attr(p: &mut Scanner) -> Option<AttrSelector> {
    p.skip_ws();
    let mut name = p.ident()?;
    if !p.at_end() && p.peek() == '|' && p.i + 1 < p.chars.len() && p.chars[p.i + 1] != '=' {
        p.i += 1;
        name = p.ident()?;
    }
    p.skip_ws();
    if p.at_end() {
        return None;
    }
    if p.peek() == ']' {
        p.i += 1;
        return Some(AttrSelector { name: text::lowercased(&name), op: AttrOp::Exists, value: String::new(), case_insensitive: false });
    }
    let op = match p.peek() {
        '=' => AttrOp::Equals,
        '~' => AttrOp::Includes,
        '|' => AttrOp::DashMatch,
        '^' => AttrOp::Prefix,
        '$' => AttrOp::Suffix,
        '*' => AttrOp::Substring,
        _ => return None,
    };
    p.i += if op == AttrOp::Equals { 1 } else { 2 };
    if op != AttrOp::Equals && !(p.i - 1 < p.chars.len() && p.chars[p.i - 1] == '=') {
        return None;
    }
    p.skip_ws();
    if p.at_end() {
        return None;
    }
    let value: String;
    if p.peek() == '"' || p.peek() == '\'' {
        let q = p.peek();
        p.i += 1;
        let mut out = String::new();
        while !p.at_end() && p.peek() != q {
            if p.peek() == '\\' && p.i + 1 < p.chars.len() {
                out.push(p.chars[p.i + 1]);
                p.i += 2;
                continue;
            }
            out.push(p.peek());
            p.i += 1;
        }
        if p.at_end() {
            return None;
        }
        p.i += 1;
        value = out;
    } else {
        value = p.ident()?;
    }
    p.skip_ws();
    let mut ci = false;
    if !p.at_end() && matches!(p.peek(), 'i' | 'I' | 's' | 'S') {
        ci = p.peek() == 'i' || p.peek() == 'I';
        p.i += 1;
        p.skip_ws();
    }
    if !(!p.at_end() && p.peek() == ']') {
        return None;
    }
    p.i += 1;
    Some(AttrSelector { name: text::lowercased(&name), op, value, case_insensitive: ci })
}

pub(crate) const NEVER_PSEUDOS: &[&str] = &[
    "visited", "target", "target-within",
    "required", "optional", "read-only", "read-write", "placeholder-shown", "empty", "indeterminate",
    "default", "valid", "invalid", "user-valid", "user-invalid", "in-range", "out-of-range", "autofill",
    "-webkit-autofill", "fullscreen", "-webkit-full-screen", "open", "closed",
    "playing", "paused", "seeking", "buffering", "stalled", "muted", "volume-locked", "picture-in-picture",
    "host", "lang", "current", "past", "future", "-webkit-drag", "window-inactive", "corner-present",
    "horizontal", "vertical", "decrement", "increment", "start", "end", "double-button", "single-button",
    "no-button", "state", "blank", "local-link", "target-text", "-internal-list-box", "focus-ring",
];
pub(crate) const LEGACY_PSEUDO_ELEMENTS: &[&str] =
    &["before", "after", "first-line", "first-letter", "marker", "selection"];

fn split_spec(s: i64) -> (i64, i64, i64) {
    (s / 1_000_000, (s / 1000) % 1000, s % 1000)
}

/// Returns the pseudo-class with its specificity contribution.
fn pseudo_class(n: &str, args: Option<&str>) -> Option<(PseudoClass, i64, i64, i64)> {
    if let Some(args) = args {
        return match n {
            "not" => {
                let list = parse_list(args, false)?;
                if has_pseudo_element(&list) {
                    return None;
                }
                let s = list.iter().map(|c| c.specificity).max().unwrap_or(0);
                let (a, b, c) = split_spec(s);
                Some((PseudoClass::Not(list), a, b, c))
            }
            "is" | "matches" | "-webkit-any" | "any" => {
                let mut list = parse_list(args, true).unwrap_or_default();
                list.retain(|s| !has_pseudo_element(std::slice::from_ref(s)));
                if list.is_empty() {
                    return Some((PseudoClass::Never, 0, 0, 0));
                }
                let s = list.iter().map(|c| c.specificity).max().unwrap_or(0);
                let (a, b, c) = split_spec(s);
                Some((PseudoClass::Is(list), a, b, c))
            }
            "where" => {
                let mut list = parse_list(args, true).unwrap_or_default();
                list.retain(|s| !has_pseudo_element(std::slice::from_ref(s)));
                if list.is_empty() {
                    return Some((PseudoClass::Never, 0, 0, 0));
                }
                Some((PseudoClass::Is(list), 0, 0, 0))
            }
            "nth-child" | "nth-last-child" | "nth-of-type" | "nth-last-of-type" => {
                let expr = match args.find(" of ") {
                    Some(r) => &args[..r],
                    None => args,
                };
                let (a, b) = parse_nth(expr)?;
                Some((
                    PseudoClass::NthChild { a, b, from_end: n.contains("last"), of_type: n.ends_with("of-type") },
                    0,
                    1,
                    0,
                ))
            }
            "dir" => match text::lowercased(text::trim(args)).as_ref() {
                "ltr" => Some((PseudoClass::Dir(false), 0, 1, 0)),
                "rtl" => Some((PseudoClass::Dir(true), 0, 1, 0)),
                _ => Some((PseudoClass::Never, 0, 1, 0)),
            },
            "has" => {
                let list = parse_relative_list(args)?;
                let s = list.iter().map(|(_, c)| c.specificity).max().unwrap_or(0);
                let (a, b, c) = split_spec(s);
                Some((PseudoClass::Has(list), a, b, c))
            }
            "lang" | "host" | "host-context" | "state" | "current" | "past" | "future" => {
                Some((PseudoClass::Never, 0, 1, 0))
            }
            _ => None,
        };
    }
    let nth = |from_end: bool, of_type: bool| PseudoClass::NthChild { a: 0, b: 1, from_end, of_type };
    Some(match n {
        "root" | "scope" => (PseudoClass::Root, 0, 1, 0),
        "first-child" => (nth(false, false), 0, 1, 0),
        "last-child" => (nth(true, false), 0, 1, 0),
        "first-of-type" => (nth(false, true), 0, 1, 0),
        "last-of-type" => (nth(true, true), 0, 1, 0),
        "only-child" => (PseudoClass::Is(vec![only_child_helper(false)]), 0, 1, 0),
        "only-of-type" => (PseudoClass::Is(vec![only_child_helper(true)]), 0, 1, 0),
        "any-link" | "link" | "-webkit-any-link" => (PseudoClass::AnyLink, 0, 1, 0),
        "checked" => (PseudoClass::Checked, 0, 1, 0),
        "disabled" => (PseudoClass::Disabled, 0, 1, 0),
        "enabled" => (PseudoClass::Enabled, 0, 1, 0),
        "defined" => (PseudoClass::Always, 0, 1, 0),
        "hover" => (PseudoClass::State(ElementState::HOVER), 0, 1, 0),
        "active" => (PseudoClass::State(ElementState::ACTIVE), 0, 1, 0),
        "focus" => (PseudoClass::State(ElementState::FOCUS), 0, 1, 0),
        "focus-visible" => (PseudoClass::State(ElementState::FOCUS_VISIBLE), 0, 1, 0),
        "popover-open" => (PseudoClass::State(ElementState::POPOVER_OPEN), 0, 1, 0),
        "modal" => (PseudoClass::State(ElementState::MODAL), 0, 1, 0),
        "focus-within" => (PseudoClass::State(ElementState::FOCUS_WITHIN), 0, 1, 0),
        _ => {
            if LEGACY_PSEUDO_ELEMENTS.contains(&n) {
                return Some((PseudoClass::Never, 0, 0, 1));
            }
            if NEVER_PSEUDOS.contains(&n) || n.starts_with("-webkit-") {
                return Some((PseudoClass::Never, 0, 1, 0));
            }
            return None;
        }
    })
}

/// A `:has()` argument: relative selectors, each with its leading combinator (descendant when
/// none). Invalid (the whole selector is dropped) when one fails to parse, has a pseudo-element
/// or nests `:has()`, as in Chromium.
fn parse_relative_list(args: &str) -> Option<Vec<(Combinator, ComplexSelector)>> {
    let mut out = Vec::new();
    for part in text::split_top_level(args, b',') {
        let part = text::trim(&part);
        let (comb, rest) = match part.chars().next()? {
            '>' => (Combinator::Child, &part[1..]),
            '+' => (Combinator::NextSibling, &part[1..]),
            '~' => (Combinator::SubsequentSibling, &part[1..]),
            _ => (Combinator::Descendant, part),
        };
        let sel = parse_complex(rest)?;
        if has_pseudo_element(std::slice::from_ref(&sel)) || nests_has(&sel) {
            return None;
        }
        out.push((comb, sel));
    }
    if out.is_empty() { None } else { Some(out) }
}

fn nests_has(sel: &ComplexSelector) -> bool {
    sel.compounds.iter().any(|c| {
        c.pseudos.iter().any(|p| match p {
            PseudoClass::Has(_) => true,
            PseudoClass::Not(l) | PseudoClass::Is(l) => l.iter().any(nests_has),
            _ => false,
        })
    })
}

fn has_pseudo_element(list: &[ComplexSelector]) -> bool {
    list.iter().any(|s| s.compounds.iter().any(|c| c.pseudo_element.is_some()))
}

fn only_child_helper(of_type: bool) -> ComplexSelector {
    let c = Compound {
        pseudos: vec![
            PseudoClass::NthChild { a: 0, b: 1, from_end: false, of_type },
            PseudoClass::NthChild { a: 0, b: 1, from_end: true, of_type },
        ],
        ..Compound::default()
    };
    ComplexSelector { compounds: vec![c], combinators: vec![], specificity: 0 }
}

fn strip_plus(s: &str) -> &str {
    s.strip_prefix('+').unwrap_or(s)
}

fn parse_nth(raw: &str) -> Option<(i64, i64)> {
    let s = text::lowercased(raw).replace(' ', "");
    if s == "odd" {
        return Some((2, 1));
    }
    if s == "even" {
        return Some((2, 0));
    }
    if let Some(n) = text::parse_int(strip_plus(&s)) {
        return Some((0, n));
    }
    let n_idx = s.find('n')?;
    let a_part = &s[..n_idx];
    let b_part = &s[n_idx + 1..];
    let a = match a_part {
        "" | "+" => 1,
        "-" => -1,
        _ => text::parse_int(strip_plus(a_part))?,
    };
    let mut b = 0;
    if !b_part.is_empty() {
        b = text::parse_int(strip_plus(b_part))?;
    }
    Some((a, b))
}

// MARK: - Matching

pub(crate) fn matches<E: CssElement>(sel: &ComplexSelector, el: &El<E>) -> bool {
    match_from(sel, sel.compounds.len() - 1, el)
}

fn match_from<E: CssElement>(sel: &ComplexSelector, idx: usize, el: &El<E>) -> bool {
    if !matches_compound(&sel.compounds[idx], el) {
        return false;
    }
    if idx == 0 {
        return true;
    }
    match sel.combinators[idx - 1] {
        Combinator::Child => match el.parent() {
            Some(p) => match_from(sel, idx - 1, &p),
            None => false,
        },
        Combinator::Descendant => {
            let mut cur = el.parent();
            while let Some(p) = cur {
                if match_from(sel, idx - 1, &p) {
                    return true;
                }
                cur = p.parent();
            }
            false
        }
        Combinator::NextSibling => match el.previous_sibling() {
            Some(s) => match_from(sel, idx - 1, &s),
            None => false,
        },
        Combinator::SubsequentSibling => {
            let mut cur = el.previous_sibling();
            while let Some(s) = cur {
                if match_from(sel, idx - 1, &s) {
                    return true;
                }
                cur = s.previous_sibling();
            }
            false
        }
    }
}

fn matches_compound<E: CssElement>(c: &Compound, el: &El<E>) -> bool {
    if c.never_matches {
        return false;
    }
    if let Some(t) = &c.tag
        && t != el.tag()
    {
        return false;
    }
    if let Some(id) = &c.id
        && el.id() != Some(id.as_str())
    {
        return false;
    }
    if !c.classes.is_empty() {
        let cls = el.classes();
        for k in &c.classes {
            if !cls.iter().any(|x| x == k) {
                return false;
            }
        }
    }
    for a in &c.attrs {
        if !matches_attr(a, el) {
            return false;
        }
    }
    for p in &c.pseudos {
        if !matches_pseudo(p, el) {
            return false;
        }
    }
    true
}

fn matches_attr<E: CssElement>(a: &AttrSelector, el: &El<E>) -> bool {
    let raw: Option<String> = match a.name.as_str() {
        "class" => el
            .attribute("class")
            .map(|v| v.into_owned())
            .or_else(|| if el.classes().is_empty() { None } else { Some(el.classes().join(" ")) }),
        "id" => el.attribute("id").map(|v| v.into_owned()).or_else(|| el.id().map(str::to_owned)),
        _ => el.attribute(&a.name).map(|v| v.into_owned()),
    };
    let Some(mut v) = raw else { return false };
    if a.op == AttrOp::Exists {
        return true;
    }
    let mut want = a.value.clone();
    if a.case_insensitive {
        v = text::lowercased(&v);
        want = text::lowercased(&want);
    }
    match a.op {
        AttrOp::Exists => true,
        AttrOp::Equals => v == want,
        AttrOp::Includes => !want.is_empty() && v.split([' ', '\t', '\n']).filter(|w| !w.is_empty()).any(|w| w == want),
        AttrOp::DashMatch => v == want || v.starts_with(&format!("{want}-")),
        AttrOp::Prefix => !want.is_empty() && v.starts_with(&want),
        AttrOp::Suffix => !want.is_empty() && v.ends_with(&want),
        AttrOp::Substring => !want.is_empty() && v.contains(&want),
    }
}

const FORM_TAGS: [&str; 7] = ["button", "input", "select", "textarea", "option", "optgroup", "fieldset"];

fn matches_pseudo<E: CssElement>(p: &PseudoClass, el: &El<E>) -> bool {
    match p {
        PseudoClass::Root => el.parent().is_none(),
        PseudoClass::NthChild { a, b, from_end, of_type } => {
            if el.parent().is_none() {
                return false;
            }
            let mut n: i64 = 1;
            let mut cur = if *from_end { el.next_sibling() } else { el.previous_sibling() };
            let tag = el.tag();
            while let Some(s) = cur {
                if !*of_type || s.tag() == tag {
                    n += 1;
                }
                cur = if *from_end { s.next_sibling() } else { s.previous_sibling() };
            }
            if *a == 0 {
                return n == *b;
            }
            let diff = n - b;
            diff % a == 0 && diff / a >= 0
        }
        PseudoClass::Not(list) => !list.iter().any(|s| matches(s, el)),
        PseudoClass::Is(list) => list.iter().any(|s| matches(s, el)),
        PseudoClass::Has(list) => list.iter().any(|(comb, sel)| {
            let mut found = false;
            reached(el, *comb, &mut |d| {
                found = match_forward(sel, 0, d);
                found
            });
            found
        }),
        PseudoClass::AnyLink => {
            let t = el.tag();
            (t == "a" || t == "area") && el.attribute("href").is_some()
        }
        PseudoClass::Checked => {
            (el.tag() == "input" && el.attribute("checked").is_some())
                || (el.tag() == "option" && el.attribute("selected").is_some())
        }
        PseudoClass::Disabled => FORM_TAGS.contains(&el.tag()) && el.attribute("disabled").is_some(),
        PseudoClass::Enabled => FORM_TAGS.contains(&el.tag()) && el.attribute("disabled").is_none(),
        PseudoClass::State(s) => el.state().contains(*s),
        PseudoClass::Dir(rtl) => directionality_rtl(el) == *rtl,
        PseudoClass::Always => true,
        PseudoClass::Never => false,
    }
}

/// Calls `f` on each element `comb` reaches from `el` (children, descendants in tree order,
/// the next sibling, or the following siblings) until it returns true.
fn reached<E: CssElement>(el: &El<E>, comb: Combinator, f: &mut dyn FnMut(&El<E>) -> bool) -> bool {
    match comb {
        Combinator::Child => {
            let mut cur = el.first_child();
            while let Some(c) = cur {
                if f(&c) {
                    return true;
                }
                cur = c.next_sibling();
            }
            false
        }
        Combinator::Descendant => {
            let mut cur = el.first_child();
            while let Some(c) = cur {
                if f(&c) || reached(&c, Combinator::Descendant, f) {
                    return true;
                }
                cur = c.next_sibling();
            }
            false
        }
        Combinator::NextSibling => el.next_sibling().is_some_and(|s| f(&s)),
        Combinator::SubsequentSibling => {
            let mut cur = el.next_sibling();
            while let Some(s) = cur {
                if f(&s) {
                    return true;
                }
                cur = s.next_sibling();
            }
            false
        }
    }
}

/// A relative selector matched left to right from `el` (its first compound's element).
fn match_forward<E: CssElement>(sel: &ComplexSelector, idx: usize, el: &El<E>) -> bool {
    if !matches_compound(&sel.compounds[idx], el) {
        return false;
    }
    if idx + 1 == sel.compounds.len() {
        return true;
    }
    reached(el, sel.combinators[idx], &mut |d| match_forward(sel, idx + 1, d))
}

/// HTML directionality: the `dir` attribute of the element or its nearest ancestor that has a
/// valid one (`ltr` / `rtl`, ASCII case-insensitive), ltr when none does. `dir="auto"` (the
/// direction of the first strong character) is rejected by the lint and counts as ltr here.
pub(crate) fn directionality_rtl<E: CssElement>(el: &El<E>) -> bool {
    let mut cur = Some(el.clone());
    while let Some(e) = cur {
        if let Some(v) = e.attribute("dir") {
            if v.eq_ignore_ascii_case("rtl") {
                return true;
            }
            if v.eq_ignore_ascii_case("ltr") || v.eq_ignore_ascii_case("auto") {
                return false;
            }
        }
        cur = e.parent();
    }
    false
}
