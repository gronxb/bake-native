//! W3C Selectors Level 4 parser backed by the canonical `selectors` crate (`cssparser 0.38`).
//!
//! Converts `selectors::parser::SelectorList<BakeSelectorImpl>` into `ComplexSelector` for
//! cascade/invalidation/matching and produces exact AST-driven `SelectorLintIssue` diagnostics
//! for the fail-closed native build gate (`lint.rs`), eliminating manual char-by-char scanning.

use std::borrow::Borrow;
use std::fmt;

use cssparser::{ParseError, Parser as CssParser, ToCss, serialize_identifier};
use precomputed_hash::PrecomputedHash;
use selectors::attr::{CaseSensitivity, ParsedCaseSensitivity};
use selectors::parser::{
    Combinator as SelCombinator, Component, NonTSPseudoClass, NthType, ParseRelative,
    Parser as SelParser, PseudoElement as SelPseudoElement, Selector, SelectorImpl,
    SelectorList, SelectorParseErrorKind,
};

use crate::fxhash::fnv;
use crate::layers::Specificity;
use crate::selectors::{
    AttrSelector, Combinator, ComplexSelector, Compound, PseudoClass, PseudoElement,
};
use crate::types::ElementState;

// MARK: - SelectorImpl

#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub(crate) struct CssIdent(pub String);

impl From<&str> for CssIdent {
    fn from(s: &str) -> Self {
        Self(s.to_owned())
    }
}

impl Borrow<str> for CssIdent {
    fn borrow(&self) -> &str {
        self.0.as_str()
    }
}

impl PrecomputedHash for CssIdent {
    fn precomputed_hash(&self) -> u32 {
        fnv(b's', &self.0) as u32
    }
}

impl ToCss for CssIdent {
    fn to_css<W: fmt::Write>(&self, dest: &mut W) -> fmt::Result {
        serialize_identifier(&self.0, dest)
    }
}

#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub(crate) struct CssAttrVal(pub String);

impl From<&str> for CssAttrVal {
    fn from(s: &str) -> Self {
        Self(s.to_owned())
    }
}

impl ToCss for CssAttrVal {
    fn to_css<W: fmt::Write>(&self, dest: &mut W) -> fmt::Result {
        cssparser::serialize_string(&self.0, dest)
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub(crate) enum BakeNonTSPseudoClass {
    AnyLink,
    Checked,
    Disabled,
    Enabled,
    Defined,
    State(ElementState, &'static str),
    Dir(bool),
    InvalidDir(String),
    Never(String),
}

impl NonTSPseudoClass for BakeNonTSPseudoClass {
    fn is_active_or_hover(&self) -> bool {
        matches!(self, Self::State(s, _) if (s.0 & (ElementState::ACTIVE.0 | ElementState::HOVER.0)) != 0)
    }

    fn is_user_action_state(&self) -> bool {
        let mask = ElementState::HOVER.0
            | ElementState::ACTIVE.0
            | ElementState::FOCUS.0
            | ElementState::FOCUS_VISIBLE.0
            | ElementState::FOCUS_WITHIN.0;
        matches!(self, Self::State(s, _) if (s.0 & mask) != 0)
    }
}

impl ToCss for BakeNonTSPseudoClass {
    fn to_css<W: fmt::Write>(&self, dest: &mut W) -> fmt::Result {
        match self {
            Self::AnyLink => dest.write_str(":any-link"),
            Self::Checked => dest.write_str(":checked"),
            Self::Disabled => dest.write_str(":disabled"),
            Self::Enabled => dest.write_str(":enabled"),
            Self::Defined => dest.write_str(":defined"),
            Self::State(_, name) => write!(dest, ":{name}"),
            Self::Dir(true) => dest.write_str(":dir(rtl)"),
            Self::Dir(false) => dest.write_str(":dir(ltr)"),
            Self::InvalidDir(arg) => write!(dest, ":dir({arg})"),
            Self::Never(name) => write!(dest, ":{name}"),
        }
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub(crate) enum BakePseudoElement {
    Supported(PseudoElement),
    Unsupported(String),
}

impl SelPseudoElement for BakePseudoElement {
    // Allow `:hover` etc. to parse after `::before` so runtime marks it never-matching and
    // lint reports the specific `css-interaction-pseudo` diagnostic instead of `css-selector`.
    fn accepts_state_pseudo_classes(&self) -> bool {
        true
    }
}

impl ToCss for BakePseudoElement {
    fn to_css<W: fmt::Write>(&self, dest: &mut W) -> fmt::Result {
        match self {
            Self::Supported(pe) => write!(dest, "::{}", pe.name()),
            Self::Unsupported(name) => write!(dest, "::{name}"),
        }
    }
}

#[derive(Clone, Debug)]
pub(crate) struct BakeSelectorImpl;

impl SelectorImpl for BakeSelectorImpl {
    type ExtraMatchingData<'a> = ();
    type AttrValue = CssAttrVal;
    type Identifier = CssIdent;
    type LocalName = CssIdent;
    type NamespaceUrl = CssIdent;
    type NamespacePrefix = CssIdent;
    type BorrowedNamespaceUrl = str;
    type BorrowedLocalName = str;
    type NonTSPseudoClass = BakeNonTSPseudoClass;
    type PseudoElement = BakePseudoElement;
}

// MARK: - Parser

pub(crate) const NEVER_PSEUDOS: &[&str] = &[
    "visited", "target", "target-within",
    "required", "optional", "read-only", "read-write", "placeholder-shown", "indeterminate",
    "default", "valid", "invalid", "user-valid", "user-invalid", "in-range", "out-of-range", "autofill",
    "-webkit-autofill", "fullscreen", "-webkit-full-screen", "open", "closed",
    "playing", "paused", "seeking", "buffering", "stalled", "muted", "volume-locked", "picture-in-picture",
    "host", "lang", "current", "past", "future", "-webkit-drag", "window-inactive", "corner-present",
    "horizontal", "vertical", "decrement", "increment", "start", "end", "double-button", "single-button",
    "no-button", "state", "blank", "local-link", "target-text", "-internal-list-box", "focus-ring",
];

struct BakeSelectorParser;

impl<'i> SelParser<'i> for BakeSelectorParser {
    type Impl = BakeSelectorImpl;
    type Error = SelectorParseErrorKind;

    fn parse_nth_child_of(&self) -> bool {
        true
    }

    fn parse_is_and_where(&self) -> bool {
        true
    }

    fn parse_has(&self) -> bool {
        true
    }

    fn is_is_alias(&self, name: &str) -> bool {
        name.eq_ignore_ascii_case("matches")
            || name.eq_ignore_ascii_case("-webkit-any")
            || name.eq_ignore_ascii_case("any")
    }

    fn parse_non_ts_pseudo_class(
        &self,
        name: &str,
    ) -> Result<BakeNonTSPseudoClass, ParseError<SelectorParseErrorKind>> {
        let low = name.to_ascii_lowercase();
        let pc = match low.as_str() {
            "any-link" | "link" | "-webkit-any-link" => BakeNonTSPseudoClass::AnyLink,
            "checked" => BakeNonTSPseudoClass::Checked,
            "disabled" => BakeNonTSPseudoClass::Disabled,
            "enabled" => BakeNonTSPseudoClass::Enabled,
            "defined" => BakeNonTSPseudoClass::Defined,
            "hover" => BakeNonTSPseudoClass::State(ElementState::HOVER, "hover"),
            "active" => BakeNonTSPseudoClass::State(ElementState::ACTIVE, "active"),
            "focus" => BakeNonTSPseudoClass::State(ElementState::FOCUS, "focus"),
            "focus-visible" => BakeNonTSPseudoClass::State(ElementState::FOCUS_VISIBLE, "focus-visible"),
            "popover-open" => BakeNonTSPseudoClass::State(ElementState::POPOVER_OPEN, "popover-open"),
            "modal" => BakeNonTSPseudoClass::State(ElementState::MODAL, "modal"),
            "focus-within" => BakeNonTSPseudoClass::State(ElementState::FOCUS_WITHIN, "focus-within"),
            _ if NEVER_PSEUDOS.contains(&low.as_str()) || low.starts_with("-webkit-") => {
                BakeNonTSPseudoClass::Never(low)
            }
            _ => {
                return Err(ParseError::custom(
                    SelectorParseErrorKind::UnsupportedPseudoClassOrElement,
                ));
            }
        };
        Ok(pc)
    }

    fn parse_non_ts_functional_pseudo_class(
        &self,
        name: &str,
        parser: &mut CssParser<'i>,
        _after_part: bool,
    ) -> Result<BakeNonTSPseudoClass, ParseError<SelectorParseErrorKind>> {
        let low = name.to_ascii_lowercase();
        match low.as_str() {
            "dir" => {
                let ident = parser.expect_ident()?.to_owned();
                if ident.eq_ignore_ascii_case("ltr") {
                    Ok(BakeNonTSPseudoClass::Dir(false))
                } else if ident.eq_ignore_ascii_case("rtl") {
                    Ok(BakeNonTSPseudoClass::Dir(true))
                } else {
                    Ok(BakeNonTSPseudoClass::InvalidDir(ident.to_string()))
                }
            }
            "lang" | "host" | "host-context" | "state" | "current" | "past" | "future" => {
                // Consume arbitrary balanced arguments for recognized-but-never-matching pseudos.
                while parser.next().is_ok() {}
                Ok(BakeNonTSPseudoClass::Never(low))
            }
            _ => Err(ParseError::custom(
                SelectorParseErrorKind::UnsupportedPseudoClassOrElement,
            )),
        }
    }

    fn parse_pseudo_element(
        &self,
        name: &str,
    ) -> Result<BakePseudoElement, ParseError<SelectorParseErrorKind>> {
        let low = name.to_ascii_lowercase();
        if low.starts_with("-moz-") || low.starts_with("-ms-") {
            return Err(ParseError::custom(
                SelectorParseErrorKind::UnsupportedPseudoClassOrElement,
            ));
        }
        if let Some(pe) = PseudoElement::from_name(&low) {
            return Ok(BakePseudoElement::Supported(pe));
        }
        Ok(BakePseudoElement::Unsupported(low))
    }

    fn parse_functional_pseudo_element(
        &self,
        name: &str,
        arguments: &mut CssParser<'i>,
    ) -> Result<BakePseudoElement, ParseError<SelectorParseErrorKind>> {
        let low = name.to_ascii_lowercase();
        if low.starts_with("-moz-") || low.starts_with("-ms-") || PseudoElement::from_name(&low).is_some() {
            return Err(ParseError::custom(
                SelectorParseErrorKind::UnsupportedPseudoClassOrElement,
            ));
        }
        while arguments.next().is_ok() {}
        Ok(BakePseudoElement::Unsupported(low))
    }
}

// MARK: - Conversion to ComplexSelector

pub(crate) fn parse_raw_list(s: &str, forgiving: bool) -> Option<SelectorList<BakeSelectorImpl>> {
    let mut parser = CssParser::new(s);
    let res = if forgiving {
        SelectorList::parse_forgiving(&BakeSelectorParser, &mut parser, ParseRelative::No)
    } else {
        SelectorList::parse(&BakeSelectorParser, &mut parser, ParseRelative::No)
    };
    let list = res.ok()?;
    if !parser.is_exhausted() {
        return None;
    }
    Some(list)
}

/// Parses a CSS selector list using W3C Selectors Level 4 (`selectors 0.44`).
pub(crate) fn parse_list(s: &str, forgiving: bool) -> Option<Vec<ComplexSelector>> {
    let list = parse_raw_list(s, forgiving)?;
    let mut out = Vec::with_capacity(list.slice().len());
    for sel in list.slice() {
        if let Some(c) = convert_selector(sel) {
            out.push(c);
        } else if !forgiving {
            return None;
        }
    }
    if out.is_empty() && !forgiving { None } else { Some(out) }
}

fn unpack_specificity(bits: u32) -> Specificity {
    Specificity((bits >> 20) & 0x3ff, (bits >> 10) & 0x3ff, bits & 0x3ff)
}

fn map_case(cs: ParsedCaseSensitivity) -> CaseSensitivity {
    match cs {
        ParsedCaseSensitivity::AsciiCaseInsensitive
        | ParsedCaseSensitivity::AsciiCaseInsensitiveIfInHtmlElementInHtmlDocument => {
            CaseSensitivity::AsciiCaseInsensitive
        }
        ParsedCaseSensitivity::CaseSensitive | ParsedCaseSensitivity::ExplicitCaseSensitive => {
            CaseSensitivity::CaseSensitive
        }
    }
}

fn map_combinator(c: SelCombinator) -> Option<Combinator> {
    match c {
        SelCombinator::Descendant => Some(Combinator::Descendant),
        SelCombinator::Child => Some(Combinator::Child),
        SelCombinator::NextSibling => Some(Combinator::NextSibling),
        SelCombinator::LaterSibling => Some(Combinator::SubsequentSibling),
        SelCombinator::PseudoElement | SelCombinator::SlotAssignment | SelCombinator::Part => None,
    }
}

/// Collects `(compound_components_in_parse_order, leading_combinator_from_left)` left-to-right.
/// Using `Selector::iter()` preserves exact parse order *within* each compound (unlike
/// `iter_raw_parse_order_from(0)`, which reverses simple selectors inside each compound).
fn collect_sequences_parse_order<'a>(
    sel: &'a Selector<BakeSelectorImpl>,
) -> Vec<(Option<SelCombinator>, Vec<&'a Component<BakeSelectorImpl>>)> {
    let mut seqs: Vec<(Option<SelCombinator>, Vec<&'a Component<BakeSelectorImpl>>)> = Vec::new();
    let mut iter = sel.iter();
    loop {
        let comps: Vec<&'a Component<BakeSelectorImpl>> = (&mut iter).collect();
        let comb = iter.next_sequence();
        seqs.push((comb, comps));
        if comb.is_none() {
            break;
        }
    }
    seqs.reverse();
    seqs
}

fn convert_selector(sel: &Selector<BakeSelectorImpl>) -> Option<ComplexSelector> {
    let mut compounds: Vec<Compound> = vec![Compound::default()];
    let mut combinators: Vec<Combinator> = Vec::new();
    let mut after_pseudo_element = false;
    let mut had_non_pseudo_component = false;
    let mut only_unsupported_pseudo = false;

    for (lead_comb, comps) in collect_sequences_parse_order(sel) {
        if let Some(c) = lead_comb {
            if c == SelCombinator::PseudoElement {
                after_pseudo_element = true;
            } else {
                if after_pseudo_element {
                    return None;
                }
                combinators.push(map_combinator(c)?);
                compounds.push(Compound::default());
            }
        }
        let is_single = compounds.len() == 1;
        let cur = compounds.last_mut().unwrap();
        for comp in comps {
            if after_pseudo_element {
                match comp {
                    Component::PseudoElement(BakePseudoElement::Supported(pe)) => {
                        if cur.pseudo_element.is_some() {
                            return None;
                        }
                        cur.pseudo_element = Some(*pe);
                        only_unsupported_pseudo = false;
                    }
                    Component::PseudoElement(BakePseudoElement::Unsupported(_)) => {
                        cur.never_matches = true;
                        if !had_non_pseudo_component && is_single {
                            only_unsupported_pseudo = true;
                        }
                    }
                    _ => {
                        // Pseudo-classes after a pseudo-element (e.g. `::before:hover`) never match natively.
                        cur.never_matches = true;
                    }
                }
                continue;
            }
            had_non_pseudo_component = true;
            apply_component(comp, cur)?;
        }
    }

    // Standalone unsupported pseudo-element (`::selection`) has no matchable host element.
    if only_unsupported_pseudo && !had_non_pseudo_component {
        compounds[0].never_matches = true;
    }

    Some(ComplexSelector {
        compounds,
        combinators,
        specificity: unpack_specificity(sel.specificity()),
    })
}

fn apply_component(comp: &Component<BakeSelectorImpl>, cur: &mut Compound) -> Option<()> {
    match comp {
        Component::LocalName(ln) => {
            cur.tag = Some(ln.lower_name.0.clone());
        }
        Component::ID(id) => {
            if cur.id.is_some() && cur.id.as_deref() != Some(id.0.as_str()) {
                cur.never_matches = true;
            }
            cur.id = Some(id.0.clone());
        }
        Component::Class(cls) => {
            cur.classes.push(cls.0.clone());
        }
        Component::AttributeInNoNamespaceExists { local_name_lower, .. } => {
            cur.attrs.push(AttrSelector {
                name: local_name_lower.0.clone(),
                op: None,
                value: String::new(),
                case_sensitivity: CaseSensitivity::CaseSensitive,
            });
        }
        Component::AttributeInNoNamespace { local_name, operator, value, case_sensitivity } => {
            cur.attrs.push(AttrSelector {
                name: local_name.0.clone(),
                op: Some(*operator),
                value: value.0.clone(),
                case_sensitivity: map_case(*case_sensitivity),
            });
        }
        Component::AttributeOther(other) => {
            let (op, value, cs) = match &other.operation {
                selectors::attr::ParsedAttrSelectorOperation::Exists => {
                    (None, String::new(), CaseSensitivity::CaseSensitive)
                }
                selectors::attr::ParsedAttrSelectorOperation::WithValue {
                    operator,
                    case_sensitivity,
                    value,
                } => (Some(*operator), value.0.clone(), map_case(*case_sensitivity)),
            };
            cur.attrs.push(AttrSelector {
                name: other.local_name_lower.0.clone(),
                op,
                value,
                case_sensitivity: cs,
            });
        }
        Component::ExplicitUniversalType | Component::ExplicitAnyNamespace | Component::ExplicitNoNamespace => {}
        Component::DefaultNamespace(_) | Component::Namespace(_, _) => {}
        Component::Root | Component::Scope | Component::ImplicitScope => {
            cur.pseudos.push(PseudoClass::Root);
        }
        Component::Empty => {
            // `:empty` is in BakeNative's NEVER_PSEUDOS (reported by lint as `css-pseudo-never`).
            cur.never_matches = true;
        }
        Component::Nth(data) => push_nth(data, None, cur),
        Component::NthOf(data) => {
            let list: Vec<ComplexSelector> = data
                .selectors()
                .iter()
                .filter_map(convert_selector)
                .collect();
            push_nth(data.nth_data(), Some(list), cur);
        }
        Component::Negation(list) => {
            let mut inner = Vec::with_capacity(list.slice().len());
            for s in list.slice() {
                inner.push(convert_selector(s)?);
            }
            cur.pseudos.push(PseudoClass::Not(inner));
        }
        Component::Is(list) | Component::Where(list) => {
            let mut inner = Vec::new();
            for s in list.slice() {
                if !is_invalid_selector(s)
                    && let Some(c) = convert_selector(s)
                {
                    inner.push(c);
                }
            }
            if inner.is_empty() {
                cur.never_matches = true;
            } else {
                cur.pseudos.push(PseudoClass::Is(inner));
            }
        }
        Component::Has(rel_list) => {
            let mut inner = Vec::with_capacity(rel_list.len());
            for rel in rel_list.iter() {
                let (comb, sel) = convert_relative_selector(&rel.selector)?;
                inner.push((comb, sel));
            }
            cur.pseudos.push(PseudoClass::Has(inner));
        }
        Component::NonTSPseudoClass(pc) => match pc {
            BakeNonTSPseudoClass::AnyLink => cur.pseudos.push(PseudoClass::AnyLink),
            BakeNonTSPseudoClass::Checked => cur.pseudos.push(PseudoClass::Checked),
            BakeNonTSPseudoClass::Disabled => cur.pseudos.push(PseudoClass::Disabled),
            BakeNonTSPseudoClass::Enabled => cur.pseudos.push(PseudoClass::Enabled),
            BakeNonTSPseudoClass::Defined => {}
            BakeNonTSPseudoClass::State(st, _) => cur.pseudos.push(PseudoClass::State(*st)),
            BakeNonTSPseudoClass::Dir(rtl) => cur.pseudos.push(PseudoClass::Dir(*rtl)),
            BakeNonTSPseudoClass::InvalidDir(_) | BakeNonTSPseudoClass::Never(_) => {
                cur.never_matches = true;
            }
        },
        Component::Invalid(_) => {
            cur.never_matches = true;
        }
        Component::PseudoElement(_)
        | Component::Combinator(_)
        | Component::RelativeSelectorAnchor
        | Component::ParentSelector
        | Component::Slotted(_)
        | Component::Part(_)
        | Component::Host(_) => {
            cur.never_matches = true;
        }
    }
    Some(())
}

pub(crate) fn is_invalid_selector(sel: &Selector<BakeSelectorImpl>) -> bool {
    sel.iter_raw_parse_order_from(0)
        .any(|c| matches!(c, Component::Invalid(_)))
}

fn convert_relative_selector(
    sel: &Selector<BakeSelectorImpl>,
) -> Option<(Combinator, ComplexSelector)> {
    let seqs = collect_sequences_parse_order(sel);
    // Relative selectors start with `[RelativeSelectorAnchor]` followed by a sequence with the leading combinator.
    let mut iter = seqs.into_iter();
    let (first_comb, first_comps) = iter.next()?;
    if first_comb.is_some() || !matches!(first_comps.as_slice(), [Component::RelativeSelectorAnchor]) {
        return None;
    }
    let (lead_comb, first_body) = iter.next()?;
    let lead = map_combinator(lead_comb?)?;
    let mut compounds: Vec<Compound> = vec![Compound::default()];
    let mut combinators: Vec<Combinator> = Vec::new();
    for comp in first_body {
        apply_component(comp, compounds.last_mut().unwrap())?;
    }
    for (comb, comps) in iter {
        combinators.push(map_combinator(comb?)?);
        compounds.push(Compound::default());
        for comp in comps {
            apply_component(comp, compounds.last_mut().unwrap())?;
        }
    }
    Some((
        lead,
        ComplexSelector {
            compounds,
            combinators,
            specificity: unpack_specificity(sel.specificity()),
        },
    ))
}

fn push_nth(
    data: &selectors::parser::NthSelectorData,
    of: Option<Vec<ComplexSelector>>,
    cur: &mut Compound,
) {
    let (a, b) = (i64::from(data.an_plus_b.0), i64::from(data.an_plus_b.1));
    match data.ty {
        NthType::Child => {
            cur.pseudos.push(PseudoClass::NthChild { a, b, from_end: false, of_type: false, of });
        }
        NthType::LastChild => {
            cur.pseudos.push(PseudoClass::NthChild { a, b, from_end: true, of_type: false, of });
        }
        NthType::OfType => {
            cur.pseudos.push(PseudoClass::NthChild { a, b, from_end: false, of_type: true, of });
        }
        NthType::LastOfType => {
            cur.pseudos.push(PseudoClass::NthChild { a, b, from_end: true, of_type: true, of });
        }
        NthType::OnlyChild | NthType::OnlyOfType => {
            let of_type = data.ty == NthType::OnlyOfType;
            cur.pseudos.push(PseudoClass::NthChild { a: 0, b: 1, from_end: false, of_type, of: None });
            cur.pseudos.push(PseudoClass::NthChild { a: 0, b: 1, from_end: true, of_type, of: None });
        }
    }
}
