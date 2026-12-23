//! What a change to one element can do to the styles of others.
//!
//! An incremental restyle cascades only the elements a change can affect. A change to an
//! element's own classes, id or attributes always re-matches that element. It reaches other
//! elements only through selectors that test a compound *other than the subject* (left of a
//! combinator, or inside `:not()` / `:is()`): a class named there re-matches the element's
//! subtree (descendant / child combinators) and, when any selector has a sibling combinator,
//! its siblings' subtrees too. A change to a child list reaches the other children only
//! through positional selectors (`:nth-*`, `:first/last/only-*`) and sibling combinators,
//! keyed by the tag / class / id of the compound that holds them.
//!
//! The index covers every active rule, the user-agent sheet included. Anything it cannot key
//! (a positional compound without tag, class or id) keys as `any`: fail closed, never open.

use std::collections::HashSet;

use crate::element::El;
use crate::selectors::{Combinator, ComplexSelector, Compound, PseudoClass, matches_compound};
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
    /// Keys of compounds whose match depends on the element's position among its siblings.
    pub structural_tags: HashSet<String>,
    pub structural_classes: HashSet<String>,
    pub structural_ids: HashSet<String>,
    /// A positional compound without a tag / class / id (`:first-child`, `*:nth-child(2n)`).
    pub structural_any: bool,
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

/// Attributes a pseudo-class reads (`:checked` reads `checked` / `selected`, ...). `:disabled` and
/// `:enabled` read `type` too: a host's box is a button by its `type`.
fn pseudo_attrs(p: &PseudoClass) -> &'static [&'static str] {
    match p {
        PseudoClass::Checked => &["checked", "selected"],
        PseudoClass::Disabled | PseudoClass::Enabled => &["disabled", "type"],
        PseudoClass::AnyLink => &["href"],
        PseudoClass::Dir(_) => &["dir"],
        _ => &[],
    }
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
        let last = sel.compounds.len() - 1;
        if sel.combinators.iter().any(|c| matches!(c, Combinator::NextSibling | Combinator::SubsequentSibling)) {
            self.siblings = true;
        }
        for (i, c) in sel.compounds.iter().enumerate() {
            self.reads_inline_style |= c.attrs.iter().any(|a| a.name_lower == "style");
            let next_is_sibling = i < last
                && matches!(sel.combinators[i], Combinator::NextSibling | Combinator::SubsequentSibling);
            let prev_is_sibling =
                i > 0 && matches!(sel.combinators[i - 1], Combinator::NextSibling | Combinator::SubsequentSibling);
            if i < last {
                self.add_relational(c);
            }
            // Both sides of a sibling combinator depend on the child list.
            if next_is_sibling || prev_is_sibling {
                self.add_structural(c);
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
                            self.add(inner);
                        }
                    }
                    PseudoClass::State(s) => {
                        self.states = self.states.union(*s);
                        if s.contains(ElementState::ACTIVE) {
                            // Keep the same static predicates as the matcher (including the UA
                            // link's href check). Dynamic conditions can change during the press.
                            let mut key = c.clone();
                            key.pseudos.retain(|p| matches!(p, PseudoClass::AnyLink));
                            self.active_keys.push(key);
                        }
                    }
                    PseudoClass::NthChild { of, .. } => {
                        self.add_structural(c);
                        if let Some(list) = of {
                            // A sibling entering or leaving the filtered list changes ordinals.
                            self.siblings = true;
                            for inner in list {
                                for ic in &inner.compounds {
                                    self.add_relational(ic);
                                }
                                self.add(inner);
                            }
                        }
                    }
                    // Directionality comes from the nearest ancestor's `dir`: a change there
                    // restyles the subtree.
                    PseudoClass::Dir(_) => {
                        self.relational_attrs.insert("dir".to_owned());
                    }
                    PseudoClass::Not(list) | PseudoClass::Is(list) => {
                        for inner in list {
                            // Nested compounds: every feature counts as relational (fail closed).
                            for ic in &inner.compounds {
                                self.add_relational(ic);
                            }
                            self.add(inner);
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

    fn add_structural(&mut self, c: &Compound) {
        if let Some(id) = &c.id {
            self.structural_ids.insert(id.clone());
        } else if let Some(cls) = c.classes.first() {
            self.structural_classes.insert(cls.clone());
        } else if let Some(t) = &c.tag {
            self.structural_tags.insert(t.clone());
        } else {
            self.structural_any = true;
        }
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

    /// Whether a child with this tag / id / classes can match a positional compound: then a
    /// change to its parent's child list restyles every child of that parent.
    pub fn is_structural(&self, tag: &str, id: Option<&str>, classes: &[String]) -> bool {
        self.structural_any
            || self.structural_tags.contains(tag)
            || id.is_some_and(|i| self.structural_ids.contains(i))
            || classes.iter().any(|c| self.structural_classes.contains(c))
    }
}
