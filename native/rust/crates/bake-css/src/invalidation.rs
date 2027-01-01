//! What a change to one element can do to the styles of others.
//!
//! An incremental restyle cascades only the elements a change can affect. A change to an
//! element's own classes, id or attributes always re-matches that element. It reaches other
//! elements only through selectors that test a compound *other than the subject* (left of a
//! combinator, or inside `:not()` / `:is()`): a class named there re-matches the element's
//! subtree (descendant / child combinators) and, when any selector has a sibling combinator,
//! its siblings' subtrees too. A change to a child list reaches the other children only
//! through positional selectors and sibling combinators ([`Positions`]).
//!
//! The index covers every active rule, the user-agent sheet included. Anything it cannot key
//! (a positional compound without tag, class or id) keys as `any`: fail closed, never open.

mod positions;

use std::collections::{HashMap, HashSet};

pub use positions::{Positions, Reach, Subjects};

use crate::element::El;
use crate::properties::Prop;
use crate::selectors::{Combinator, ComplexSelector, Compound, PseudoClass, matches_compound};
use crate::shorthands::{DeclValue, Declaration};
use crate::types::{CssElement, ElementState};

/// Which compound features of active selectors reach beyond their subject element.
#[derive(Clone, Debug, Default)]
pub struct InvalidationIndex {
    /// Classes / ids / attribute names tested in a non-subject position.
    pub relational_classes: HashSet<String>,
    pub relational_ids: HashSet<String>,
    pub relational_attrs: HashSet<String>,
    /// A selector reads the inline style attribute in any part of its match.
    pub(crate) reads_inline_style: bool,
    /// Every class / id / attribute change is relational (not produced by any selector today;
    /// the fail-closed switch for a pseudo-class with another input).
    pub relational_any: bool,
    /// Some selector has a `+` / `~` combinator.
    pub siblings: bool,
    /// Some selector tests an ancestor: a node with a new parent restyles its subtree.
    pub ancestors: bool,
    /// The elements whose match depends on their position among their siblings.
    pub positions: Positions,
    /// Whether a changed child list can restyle a child that stayed in it.
    pub reads_child_list: bool,
    /// Interaction states some selector tests anywhere: a state change nothing tests
    /// restyles nothing (hovering a page without `:hover` rules costs no style pass).
    pub states: ElementState,
    /// Static keys of compounds testing `:active`, including nested selector arguments.
    active_keys: Vec<Compound>,
    /// Interaction states tested in a non-subject position (`.card:hover .title`).
    pub relational_states: ElementState,
    /// Some selector has `:has()`: a change to an element can change the match of its
    /// ancestors (and, with `has_siblings`, their earlier siblings).
    pub has: bool,
    /// Keys of compounds that hold `:has()` (only such ancestors are restyled).
    pub has_tags: HashSet<String>,
    pub has_classes: HashSet<String>,
    pub has_ids: HashSet<String>,
    /// A `:has()` compound without a tag / class / id.
    pub has_any: bool,
    /// A `:has()` compound in a non-subject position (`.row:has(.on) .label`): its element's
    /// subtree is restyled with it.
    pub has_relational: bool,
    /// A `:has()` argument reaches siblings (`:has(+ .x)`, `:has(~ .x)`, or `+` / `~` inside).
    pub has_siblings: bool,
    /// Static keys of the elements whose layer an interaction state can change ([`Self::add_layers`]):
    /// by the first class of the key, and those without a class.
    layer_keys: HashMap<String, Vec<Compound>>,
    layer_keys_without_class: Vec<Compound>,
    /// An interaction state can change a custom property, so an inline `var()` can change too.
    state_vars: bool,
}

/// What decides whether a box is a layer that holds its descendants: a stacking context, a clip, a
/// positioned box or one that is not shown. A transition or animation of it counts too.
fn makes_layer(p: Prop) -> bool {
    matches!(
        p,
        Prop::Opacity | Prop::Transform | Prop::Translate | Prop::Rotate | Prop::Scale | Prop::Filter
            | Prop::BackdropFilter | Prop::Isolation | Prop::ClipPath | Prop::Position | Prop::ZIndex
            | Prop::OverflowX | Prop::OverflowY | Prop::Display | Prop::Visibility | Prop::PointerEvents
            | Prop::TransitionProperty | Prop::TransitionDuration | Prop::AnimationName
    )
}

/// The custom properties named in a value, those in a fallback too.
fn names_vars(value: &str) -> impl Iterator<Item = &str> {
    value.match_indices("--").filter_map(move |(at, _)| {
        let inside = value[..at].chars().next_back().is_some_and(|c| c.is_alphanumeric() || c == '-' || c == '_');
        let name = &value[at..];
        let end = name.find(|c: char| c.is_whitespace() || matches!(c, ',' | ')' | '(' | ';')).unwrap_or(name.len());
        (!inside && end > 2).then(|| &name[..end])
    })
}

fn layer_vars(d: &Declaration) -> impl Iterator<Item = &str> {
    let raw = match &d.value {
        DeclValue::Unresolved(raw) | DeclValue::Pending { raw, .. } if d.prop.is_some_and(makes_layer) => raw.as_str(),
        _ => "",
    };
    names_vars(raw)
}

/// Whether the match of `sel` depends on `:hover`, `:active` or `:focus*` of any element.
fn tests_interaction(sel: &ComplexSelector) -> bool {
    sel.compounds.iter().flat_map(|c| &c.pseudos).any(|p| match p {
        PseudoClass::State(_) => true,
        PseudoClass::Not(list) | PseudoClass::Is(list) => list.iter().any(tests_interaction),
        PseudoClass::NthChild { of: Some(list), .. } => list.iter().any(tests_interaction),
        PseudoClass::Has(list) => list.iter().any(|(_, sel)| tests_interaction(sel)),
        _ => false,
    })
}

/// One changed input of an element's selector matching.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ElementChange {
    Class(String),
    Id(String),
    Attr(String),
    /// Unknown or host-side state (a control's live `checked`, `<details>` toggled by a click,
    /// `visibility`): treated as relational in every way.
    Any,
    /// Interaction state bits that flipped (hover, active, focus, ...).
    State(ElementState),
}

/// Attributes a pseudo-class reads (`:checked` reads `checked` / `selected`, ...).
fn pseudo_attrs(p: &PseudoClass) -> &'static [&'static str] {
    match p {
        PseudoClass::Checked => &["checked", "selected"],
        PseudoClass::Disabled | PseudoClass::Enabled => &["disabled"],
        PseudoClass::AnyLink => &["href"],
        PseudoClass::Dir(_) => &["dir"],
        _ => &[],
    }
}

/// `c` without the conditions that can change while its element stays as it is.
fn static_key(c: &Compound) -> Compound {
    let mut key = c.clone();
    key.pseudos.retain(|p| matches!(p, PseudoClass::AnyLink));
    key
}

/// Whether a compound holds `:has()`, directly or inside `:not()` / `:is()`.
fn compound_has(c: &Compound) -> bool {
    c.pseudos.iter().any(|p| match p {
        PseudoClass::Has(_) => true,
        PseudoClass::Not(l) | PseudoClass::Is(l) => l.iter().any(|s| s.compounds.iter().any(compound_has)),
        _ => false,
    })
}

impl InvalidationIndex {
    pub(crate) fn add(&mut self, sel: &ComplexSelector) {
        self.positions.add(sel);
        self.add_features(sel);
        self.reads_child_list = self.has_siblings || !self.positions.is_empty();
    }

    /// Reads from all active rules which elements an interaction state can make a layer, or stop being
    /// one: the subjects of a rule that tests a state and sets such a property, and those of any rule
    /// that reads a custom property for it which a state can change.
    pub(crate) fn add_layers<'a>(&mut self, rules: &[(&'a [ComplexSelector], &'a [Declaration])]) {
        let mut changed: HashSet<&str> = HashSet::new();
        for &(selectors, declarations) in rules {
            let layer = declarations.iter().any(|d| d.prop.is_some_and(makes_layer));
            let vars = declarations.iter().any(|d| d.custom.is_some());
            if !layer && !vars {
                continue;
            }
            for sel in selectors.iter().filter(|sel| tests_interaction(sel)) {
                if layer {
                    self.add_layer_key(sel);
                }
                changed.extend(declarations.iter().filter_map(|d| d.custom.as_deref()));
            }
        }
        if changed.is_empty() {
            return;
        }
        self.state_vars = true;
        // A custom property that reads a changed one changes with it.
        loop {
            let before = changed.len();
            for d in rules.iter().flat_map(|&(_, declarations)| declarations) {
                if let Some(name) = &d.custom
                    && !changed.contains(name.as_str())
                    && names_vars(&d.custom_value).any(|v| changed.contains(v))
                {
                    changed.insert(name);
                }
            }
            if changed.len() == before {
                break;
            }
        }
        for &(selectors, declarations) in rules {
            if declarations.iter().flat_map(layer_vars).any(|v| changed.contains(v)) {
                selectors.iter().for_each(|sel| self.add_layer_key(sel));
            }
        }
    }

    fn add_layer_key(&mut self, sel: &ComplexSelector) {
        let subject = sel.subject();
        if subject.pseudo_element.is_some() || sel.compounds.iter().any(|c| c.never_matches) {
            return;
        }
        let key = static_key(subject);
        match key.classes.first() {
            Some(class) => self.layer_keys.entry(class.clone()).or_default().push(key),
            None => self.layer_keys_without_class.push(key),
        }
    }

    fn add_features(&mut self, sel: &ComplexSelector) {
        let last = sel.compounds.len() - 1;
        self.ancestors |= sel.combinators.iter().any(|c| matches!(c, Combinator::Descendant | Combinator::Child));
        if sel.combinators.iter().any(|c| matches!(c, Combinator::NextSibling | Combinator::SubsequentSibling)) {
            self.siblings = true;
        }
        for (i, c) in sel.compounds.iter().enumerate() {
            self.reads_inline_style |= c.attrs.iter().any(|a| a.name_lower == "style");
            if i < last {
                self.add_relational(c);
            }
            if compound_has(c) {
                self.has = true;
                self.add_has_key(c);
                if i < last {
                    self.has_relational = true;
                }
            }
            for p in &c.pseudos {
                match p {
                    PseudoClass::Has(list) => {
                        for (comb, inner) in list {
                            if matches!(comb, Combinator::NextSibling | Combinator::SubsequentSibling)
                                || inner.combinators.iter().any(|c| matches!(c, Combinator::NextSibling | Combinator::SubsequentSibling))
                            {
                                self.has_siblings = true;
                            }
                            // The states and features the argument tests (fail closed: every
                            // compound of it counts as relational too).
                            for ic in &inner.compounds {
                                self.add_relational(ic);
                            }
                            self.add_features(inner);
                        }
                    }
                    PseudoClass::State(s) => {
                        self.states = self.states.union(*s);
                        if s.contains(ElementState::ACTIVE) {
                            // Keep the same static predicates as the matcher (including the UA
                            // link's href check). Dynamic conditions can change during the press.
                            self.active_keys.push(static_key(c));
                        }
                    }
                    PseudoClass::NthChild { of, .. } => {
                        if let Some(list) = of {
                            // A sibling entering or leaving the filtered list changes ordinals.
                            self.siblings = true;
                            for inner in list {
                                for ic in &inner.compounds {
                                    self.add_relational(ic);
                                }
                                self.add_features(inner);
                            }
                        }
                    }
                    // Directionality comes from the nearest ancestor's `dir`: a change there
                    // restyles the subtree.
                    PseudoClass::Dir(_) => {
                        self.relational_attrs.insert("dir".to_owned());
                        self.ancestors = true;
                    }
                    PseudoClass::Not(list) | PseudoClass::Is(list) => {
                        for inner in list {
                            // Nested compounds: every feature counts as relational (fail closed).
                            for ic in &inner.compounds {
                                self.add_relational(ic);
                            }
                            self.add_features(inner);
                        }
                    }
                    _ => {}
                }
            }
        }
    }

    fn add_relational(&mut self, c: &Compound) {
        self.relational_classes.extend(c.classes.iter().cloned());
        if let Some(id) = &c.id {
            self.relational_ids.insert(id.clone());
        }
        for a in &c.attrs {
            self.relational_attrs.insert(a.name_lower.clone());
        }
        for p in &c.pseudos {
            self.relational_attrs.extend(pseudo_attrs(p).iter().map(|s| (*s).to_owned()));
            // `:root` and positional pseudo-classes do not read attributes: a child-list change
            // reaches them (`structural_*`), an attribute change does not.
            match p {
                PseudoClass::State(s) => self.relational_states = self.relational_states.union(*s),
                PseudoClass::Has(_) => self.has_relational = true,
                PseudoClass::Not(list) | PseudoClass::Is(list) => {
                    for inner in list {
                        for ic in &inner.compounds {
                            self.add_relational(ic);
                        }
                    }
                }
                _ => {}
            }
        }
    }

    fn add_has_key(&mut self, c: &Compound) {
        if let Some(id) = &c.id {
            self.has_ids.insert(id.clone());
        } else if let Some(cls) = c.classes.first() {
            self.has_classes.insert(cls.clone());
        } else if let Some(t) = &c.tag {
            self.has_tags.insert(t.clone());
        } else {
            self.has_any = true;
        }
    }

    /// Whether an element with this tag / id / classes can match a compound that holds
    /// `:has()`: then a change below it (or after it, with [`Self::has_siblings`]) restyles it.
    pub fn has_subject(&self, tag: &str, id: Option<&str>, classes: &[String]) -> bool {
        self.has
            && (self.has_any
                || self.has_tags.contains(tag)
                || id.is_some_and(|i| self.has_ids.contains(i))
                || classes.iter().any(|c| self.has_classes.contains(c)))
    }

    /// Whether `change` on an element can change the match of a selector whose subject is
    /// another element (a descendant, or a sibling's subtree when [`Self::siblings`]).
    pub fn is_relational(&self, change: &ElementChange) -> bool {
        match change {
            ElementChange::Any => true,
            ElementChange::Class(c) => {
                self.relational_any || self.relational_classes.contains(c) || self.relational_attrs.contains("class")
            }
            ElementChange::Id(i) => {
                self.relational_any || self.relational_ids.contains(i) || self.relational_attrs.contains("id")
            }
            ElementChange::Attr(a) => self.relational_any || self.relational_attrs.contains(&a.to_ascii_lowercase()),
            ElementChange::State(s) => self.relational_states.intersects(*s),
        }
    }

    /// Whether a change of these interaction states can change any element's style.
    pub fn tests_state(&self, s: ElementState) -> bool {
        self.states.intersects(s)
    }

    /// Conservative invalidation filter only. The full selector still decides the cascade.
    pub fn may_test_active<E: CssElement>(&self, element: E) -> bool {
        let el = El::Host(element);
        self.active_keys.iter().any(|key| matches_compound(key, &el))
    }

    /// Whether `:hover`, `:active` or `:focus*`, of this or another element, can make `element` a layer
    /// or stop it from being one. It does not depend on the states of the moment. True when in doubt.
    pub fn state_may_change_layer<E: CssElement>(&self, element: E) -> bool {
        if self.state_vars && element.attribute("style").is_some_and(|style| style.contains("--")) {
            return true;
        }
        let el = El::Host(element);
        self.layer_keys_without_class.iter().any(|key| matches_compound(key, &el))
            || (!self.layer_keys.is_empty()
                && el.classes().iter().any(|class| {
                    self.layer_keys.get(class).is_some_and(|keys| keys.iter().any(|key| matches_compound(key, &el)))
                }))
    }
}

#[cfg(test)]
mod tests {
    use std::borrow::Cow;

    use crate::types::{ColorScheme, CssElement, MediaEnvironment, Side};
    use crate::{StyleResolver, StyleSheet};

    #[derive(Clone)]
    struct TestBox<'a>(&'a [String], Option<&'a str>);

    impl CssElement for TestBox<'_> {
        fn tag(&self) -> &str {
            "view"
        }
        fn id(&self) -> Option<&str> {
            None
        }
        fn classes(&self) -> &[String] {
            self.0
        }
        fn attribute(&self, name: &str) -> Option<Cow<'_, str>> {
            self.1.filter(|_| name == "style").map(Cow::Borrowed)
        }
        fn parent(&self) -> Option<Self> {
            None
        }
        fn previous_sibling(&self) -> Option<Self> {
            None
        }
        fn next_sibling(&self) -> Option<Self> {
            None
        }
        fn siblings(&self, _: Side) -> impl Iterator<Item = Self> {
            std::iter::empty()
        }
        fn children(&self) -> impl Iterator<Item = Self> {
            std::iter::empty()
        }
    }

    fn may_change(css: &str, classes: &str, style: Option<&str>) -> bool {
        let sheet = StyleSheet::new(css);
        let resolver = StyleResolver::new(&[&sheet], MediaEnvironment::new(ColorScheme::Light, 400.0, 800.0));
        let classes: Vec<String> = classes.split(' ').map(str::to_owned).collect();
        resolver.invalidation().state_may_change_layer(TestBox(&classes, style))
    }

    #[test]
    fn a_state_rule_names_the_subject_whose_layer_it_changes() {
        for css in [
            ".w:hover { opacity: .8 }",
            ".w:active { transform: scale(.9) }",
            ".w:active { scale: .9 }",
            ".w:focus-within { filter: blur(0) }",
            ".group:hover .w { opacity: .8 }",
            ".peer:hover ~ .w { opacity: .8 }",
            ".w:hover:not(:active) { opacity: .8 }",
            ".w:not(:hover) { opacity: .8 }",
            ".w:has(.x:focus) { opacity: .8 }",
            ":is(.w, .v):hover { opacity: .8 }",
            ":hover > * { opacity: .8 }",
            ".w:hover { transition: opacity 1s }",
            ".w:hover { z-index: 1 }",
            ".w:hover { --o: .8 } .w { opacity: var(--o) }",
            ".card:hover { --o: .8 } .w { --p: calc(var(--o) * 1) } .w.on { opacity: var(--q, var(--p)) }",
        ] {
            assert!(may_change(css, "w on", None), "{css}");
        }
    }

    #[test]
    fn other_rules_and_other_elements_do_not_count() {
        for css in [
            ".w { opacity: .8 }",
            ".w:hover { color: red }",
            ".w:hover .x { opacity: .8 }",
            ".v.w:hover { opacity: .8 }",
            ".w:disabled { opacity: .8 }",
            ".w:hover::before { opacity: .8 }",
            ".w:hover { --o: .8 } .w { opacity: var(--other) } .w { width: var(--o) }",
            "@media (max-width: 1px) { .w:hover { opacity: .8 } }",
        ] {
            assert!(!may_change(css, "w on", None), "{css}");
        }
    }

    #[test]
    fn an_inline_value_that_reads_a_variable_counts_once_a_state_changes_any() {
        let inline = Some("opacity: var(--o)");
        assert!(may_change(".card:hover { --o: .8 }", "w", inline));
        assert!(!may_change(".card { --o: .8 }", "w", inline));
        assert!(!may_change(".card:hover { --o: .8 }", "w", Some("opacity: .5")));
    }
}
