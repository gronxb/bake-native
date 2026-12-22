//! Selector AST and matching backed by W3C Selectors Level 4 (`selectors` crate).
//!
//! Parsing lives in [`crate::selectors_parse`]. Attribute matching delegates directly to
//! `selectors::attr::AttrSelectorOperator::eval_str` so whitespace (`\r`, `\f`, etc.) and
//! ASCII-only case-insensitive (`i`) matching follow Selectors Level 4 §6 strictly.

use selectors::attr::{AttrSelectorOperator, CaseSensitivity, ParsedCaseSensitivity};

use crate::element::El;
use crate::layers::Specificity;
use crate::types::{CssElement, ElementState};

pub(crate) use crate::selectors_lint::{SelectorLintIssue, lint_selector_ast};
pub(crate) use crate::selectors_parse::parse_list;

// MARK: - Model

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Combinator {
    Descendant,
    Child,
    NextSibling,
    SubsequentSibling,
}

#[derive(Clone)]
pub(crate) struct AttrSelector {
    /// Exact parsed attribute local name (used on non-HTML elements such as `<svg>`).
    pub name: String,
    /// ASCII-lowercased local name (used on HTML elements in an HTML document).
    pub name_lower: String,
    /// `None` means `[attr]` existence check; `Some(op)` delegates to `AttrSelectorOperator::eval_str`.
    pub op: Option<AttrSelectorOperator>,
    pub value: String,
    pub case_sensitivity: ParsedCaseSensitivity,
}

impl std::fmt::Debug for AttrSelector {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let op = self.op.map(|o| match o {
            AttrSelectorOperator::Equal => "=",
            AttrSelectorOperator::Includes => "~=",
            AttrSelectorOperator::DashMatch => "|=",
            AttrSelectorOperator::Prefix => "^=",
            AttrSelectorOperator::Substring => "*=",
            AttrSelectorOperator::Suffix => "$=",
        });
        f.debug_struct("AttrSelector")
            .field("name", &self.name)
            .field("op", &op)
            .field("value", &self.value)
            .field("case_sensitivity", &self.case_sensitivity)
            .finish()
    }
}

#[derive(Clone, Debug)]
pub(crate) enum PseudoClass {
    Root,
    NthChild { a: i64, b: i64, from_end: bool, of_type: bool, of: Option<Vec<ComplexSelector>> },
    Not(Vec<ComplexSelector>),
    Is(Vec<ComplexSelector>),
    /// `:has(<relative-selector-list>)`: some element reached from this one through the leading
    /// combinator (descendant when none) matches the rest.
    Has(Vec<(Combinator, ComplexSelector)>),
    AnyLink,
    Checked,
    Disabled,
    Enabled,
    /// `:hover`, `:active`, `:focus`, `:focus-visible`, `:focus-within`.
    State(ElementState),
    /// `:dir(rtl)` (true) / `:dir(ltr)`: HTML directionality from the nearest `dir` attribute.
    Dir(bool),
}

/// A generated-content or input pseudo-element: `::before` / `::after` (and the legacy
/// single-colon forms), and `::placeholder` of a text input.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum PseudoElement {
    Before,
    After,
    Placeholder,
}

impl PseudoElement {
    pub fn from_name(n: &str) -> Option<PseudoElement> {
        match n {
            "before" => Some(PseudoElement::Before),
            "after" => Some(PseudoElement::After),
            "placeholder" => Some(PseudoElement::Placeholder),
            _ => None,
        }
    }
    /// The single-colon spelling (`:before`, `:after`; `::placeholder` has none).
    pub fn from_legacy_name(n: &str) -> Option<PseudoElement> {
        Self::from_name(n).filter(|&p| matches!(p, PseudoElement::Before | PseudoElement::After))
    }
    pub fn name(self) -> &'static str {
        match self {
            PseudoElement::Before => "before",
            PseudoElement::After => "after",
            PseudoElement::Placeholder => "placeholder",
        }
    }
    #[inline]
    pub(crate) fn bit(self) -> u8 {
        match self {
            PseudoElement::Before => 1 << 0,
            PseudoElement::After => 1 << 1,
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
    /// Unsupported pseudo-elements, conflicting IDs, or non-matching pseudo-classes.
    pub never_matches: bool,
    /// The subject's `::before` / `::after` / `::placeholder`.
    pub pseudo_element: Option<PseudoElement>,
}

#[derive(Clone, Debug)]
pub(crate) struct ComplexSelector {
    /// Left to right. `combinators[i]` sits between `compounds[i]` and `compounds[i+1]`.
    pub compounds: Vec<Compound>,
    pub combinators: Vec<Combinator>,
    pub specificity: Specificity,
}

impl ComplexSelector {
    pub fn subject(&self) -> &Compound {
        &self.compounds[self.compounds.len() - 1]
    }
}

// MARK: - Matching

/// Returns true when 1-based sibling index `index` matches `a * k + b` for some integer `k >= 0`.
#[inline]
pub(crate) fn matches_nth_index(a: i64, b: i64, index: i64) -> bool {
    if a == 0 {
        return index == b;
    }
    let diff = index - b;
    diff % a == 0 && diff / a >= 0
}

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
        Combinator::Child => el.parent().is_some_and(|p| match_from(sel, idx - 1, &p)),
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
        Combinator::NextSibling => el.previous_sibling().is_some_and(|s| match_from(sel, idx - 1, &s)),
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

pub(crate) fn matches_compound<E: CssElement>(c: &Compound, el: &El<E>) -> bool {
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

fn resolve_case_sensitivity(cs: ParsedCaseSensitivity, is_html: bool) -> CaseSensitivity {
    match cs {
        ParsedCaseSensitivity::AsciiCaseInsensitive => CaseSensitivity::AsciiCaseInsensitive,
        ParsedCaseSensitivity::AsciiCaseInsensitiveIfInHtmlElementInHtmlDocument => {
            if is_html {
                CaseSensitivity::AsciiCaseInsensitive
            } else {
                CaseSensitivity::CaseSensitive
            }
        }
        ParsedCaseSensitivity::CaseSensitive | ParsedCaseSensitivity::ExplicitCaseSensitive => {
            CaseSensitivity::CaseSensitive
        }
    }
}

fn matches_attr<E: CssElement>(a: &AttrSelector, el: &El<E>) -> bool {
    let is_html = el.is_html_element();
    let lookup = if is_html { a.name_lower.as_str() } else { a.name.as_str() };
    let raw: Option<std::borrow::Cow<'_, str>> = match lookup {
        "class" => el
            .attribute("class")
            .or_else(|| (!el.classes().is_empty()).then(|| std::borrow::Cow::Owned(el.classes().join(" ")))),
        "id" => el.attribute("id").or_else(|| el.id().map(std::borrow::Cow::Borrowed)),
        _ => el.attribute(lookup),
    };
    let Some(val) = raw else { return false };
    match a.op {
        None => true,
        Some(op) => op.eval_str(val.as_ref(), &a.value, resolve_case_sensitivity(a.case_sensitivity, is_html)),
    }
}

const FORM_TAGS: [&str; 7] = ["button", "input", "select", "textarea", "option", "optgroup", "fieldset"];

fn matches_pseudo<E: CssElement>(p: &PseudoClass, el: &El<E>) -> bool {
    match p {
        PseudoClass::Root => el.parent().is_none(),
        PseudoClass::NthChild { a, b, from_end, of_type, of } => {
            if el.parent().is_none() {
                return false;
            }
            if let Some(list) = of
                && !list.iter().any(|sel| matches(sel, el))
            {
                return false;
            }
            let mut n: i64 = 1;
            let mut cur = if *from_end { el.next_sibling() } else { el.previous_sibling() };
            let tag = el.tag();
            while let Some(s) = cur {
                let count = match of {
                    Some(list) => list.iter().any(|sel| matches(sel, &s)),
                    None => !*of_type || s.tag() == tag,
                };
                if count {
                    n += 1;
                }
                cur = if *from_end { s.next_sibling() } else { s.previous_sibling() };
            }
            matches_nth_index(*a, *b, n)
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
    }
}

/// Calls `f` on each element `comb` reaches from `el` until it returns true.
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
/// valid one (`ltr` / `rtl`, ASCII case-insensitive), ltr when none does.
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_nth_index_handles_zero_positive_and_negative_steps() {
        assert!(matches_nth_index(2, 1, 3));
        assert!(!matches_nth_index(2, 1, 4));
        assert!(matches_nth_index(-1, 3, 2));
        assert!(!matches_nth_index(-1, 3, 4));
        assert!(matches_nth_index(0, 5, 5));
        assert!(!matches_nth_index(0, 5, 4));
    }

    #[test]
    fn selectors_crate_parses_forgiving_and_nth_of_and_escapes() {
        let list = parse_list(r".\:has\(x\):nth-child(2n + 1 of .hi, .lo)", false).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].compounds[0].classes, vec![":has(x)"]);

        let issues = lint_selector_ast(".a:where(.b, :bogus)");
        assert!(issues.iter().any(|i| matches!(i, SelectorLintIssue::ForgivingInvalid(_))));
    }
}
