//! Which elements a changed child list restyles, by what their selectors ask about the position.
//!
//! The rows follow Chromium (`ContainerNode::CheckForSiblingStyleChanges`,
//! `StyleEngine::ScheduleSiblingInvalidationsForElement`), except that `:nth-*` starts at the change
//! where Chromium takes the whole parent: a child before the change keeps its number.

use std::collections::HashMap;

use crate::selectors::{Combinator, ComplexSelector, Compound, PseudoClass};

/// What else restyles with an element whose own position matters.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Reach {
    /// Following siblings (`.a:last-child + .b`: 1). `u32::MAX` is all of them.
    pub siblings: u32,
    /// The subtrees too (`.row:first-child .label`).
    pub subtree: bool,
}

impl Reach {
    pub fn merge(self, other: Self) -> Self {
        Self { siblings: self.siblings.max(other.siblings), subtree: self.subtree || other.subtree }
    }

    /// What is left of it at the next sibling.
    pub fn one_further(self) -> Self {
        let siblings = if self.siblings == u32::MAX { u32::MAX } else { self.siblings.saturating_sub(1) };
        Self { siblings, ..self }
    }

    /// From compound `at` to the subject. `outer` is the reach of the element that the subject is,
    /// inside `:not()` and `:is()`.
    fn after(sel: &ComplexSelector, at: usize, outer: Self) -> Self {
        let mut reach = Self::default();
        for combinator in &sel.combinators[at..] {
            match combinator {
                Combinator::Descendant | Combinator::Child => return Self { subtree: true, ..reach },
                Combinator::NextSibling => reach.siblings = reach.siblings.saturating_add(1),
                Combinator::SubsequentSibling => reach.siblings = u32::MAX,
            }
        }
        Self { siblings: reach.siblings.saturating_add(outer.siblings), subtree: outer.subtree }
    }
}

/// The elements that one question is asked of, by the id, class or tag that the selector names.
#[derive(Clone, Debug, Default)]
pub struct Subjects {
    ids: HashMap<String, Reach>,
    classes: HashMap<String, Reach>,
    tags: HashMap<String, Reach>,
    any: Option<Reach>,
}

impl Subjects {
    pub fn is_empty(&self) -> bool {
        self.any.is_none() && self.ids.is_empty() && self.classes.is_empty() && self.tags.is_empty()
    }

    pub fn reach(&self, tag: &str, id: Option<&str>, classes: &[String]) -> Option<Reach> {
        if self.is_empty() {
            return None;
        }
        let named = [self.tags.get(tag), id.and_then(|id| self.ids.get(id))];
        let classes = classes.iter().map(|class| self.classes.get(class));
        named.into_iter().chain(classes).flatten().copied().chain(self.any).reduce(Reach::merge)
    }

    /// `names`: the compound, and the ones around it for the same element.
    fn add(&mut self, names: &[&Compound], reach: Reach) {
        let (map, name) = if let Some(id) = names.iter().find_map(|c| c.id.as_ref()) {
            (&mut self.ids, id)
        } else if let Some(class) = names.iter().find_map(|c| c.classes.first()) {
            (&mut self.classes, class)
        } else if let Some(tag) = names.iter().find_map(|c| c.tag.as_ref()) {
            (&mut self.tags, tag)
        } else {
            self.any = Some(self.any.map_or(reach, |old| old.merge(reach)));
            return;
        };
        map.entry(name.clone()).and_modify(|old| *old = old.merge(reach)).or_insert(reach);
    }
}

/// One set of elements for each question about the position.
#[derive(Clone, Debug, Default)]
pub struct Positions {
    /// `:first-child`: asks the new and the former first child.
    pub first: Subjects,
    /// `:last-child`: asks the new and the former last child.
    pub last: Subjects,
    /// Right of `+`: asks the child after a change.
    pub adjacent: Subjects,
    /// Right of `~`: asks every child after a change.
    pub following: Subjects,
    /// `:nth-child`, `:first-of-type`: every child from a change onward.
    pub from_start: Subjects,
    /// `:nth-last-child`, `:last-of-type`: every child before a change.
    pub from_end: Subjects,
}

impl Positions {
    pub fn is_empty(&self) -> bool {
        [&self.first, &self.last, &self.adjacent, &self.following, &self.from_start, &self.from_end]
            .iter()
            .all(|subjects| subjects.is_empty())
    }

    pub(super) fn add(&mut self, sel: &ComplexSelector) {
        self.add_nested(sel, &[], Reach::default());
    }

    /// `outer`: the compounds around `sel`, which test the element that is the subject of `sel`.
    fn add_nested(&mut self, sel: &ComplexSelector, outer: &[&Compound], outer_reach: Reach) {
        for (at, compound) in sel.compounds.iter().enumerate() {
            let mut names = vec![compound];
            if at + 1 == sel.compounds.len() {
                names.extend(outer);
            }
            let reach = Reach::after(sel, at, outer_reach);
            match at.checked_sub(1).map(|before| sel.combinators[before]) {
                Some(Combinator::NextSibling) => self.adjacent.add(&names, reach),
                Some(Combinator::SubsequentSibling) => self.following.add(&names, reach),
                _ => {}
            }
            for pseudo in &compound.pseudos {
                match pseudo {
                    PseudoClass::NthChild { a, b, from_end, of_type, of } => {
                        let at_the_end = (*a, *b) == (0, 1) && !of_type && of.is_none();
                        let subjects = match (at_the_end, from_end) {
                            (true, false) => &mut self.first,
                            (true, true) => &mut self.last,
                            (false, false) => &mut self.from_start,
                            (false, true) => &mut self.from_end,
                        };
                        subjects.add(&names, reach);
                        // The siblings that count can themselves depend on their positions, from both ends.
                        if of.iter().flatten().any(crate::resolver::is_structural) {
                            self.from_start.add(&names, reach);
                            self.from_end.add(&names, reach);
                        }
                    }
                    PseudoClass::Not(list) | PseudoClass::Is(list) => {
                        list.iter().for_each(|inner| self.add_nested(inner, &names, reach));
                    }
                    // `:has()` is asked of the ancestors and earlier siblings of a change.
                    _ => {}
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::selectors::parse_list;

    const ONE: Reach = Reach { siblings: 0, subtree: false };
    const DEEP: Reach = Reach { siblings: 0, subtree: true };

    fn positions(selector: &str) -> Positions {
        let mut positions = Positions::default();
        parse_list(selector, false).unwrap().iter().for_each(|sel| positions.add(sel));
        positions
    }

    /// `[first, last, adjacent, following, from_start, from_end]` for a `View` with one class.
    fn asked(selector: &str, class: &str) -> [Option<Reach>; 6] {
        let p = positions(selector);
        [&p.first, &p.last, &p.adjacent, &p.following, &p.from_start, &p.from_end]
            .map(|subjects| subjects.reach("bake-container", None, &[class.to_owned()]))
    }

    #[test]
    fn each_position_asks_its_own_children() {
        let one = Some(ONE);
        for (selector, expected) in [
            (".a:first-child", [one, None, None, None, None, None]),
            (".a:nth-child(1)", [one, None, None, None, None, None]),
            (".a:last-child", [None, one, None, None, None, None]),
            (".a:only-child", [one, one, None, None, None, None]),
            (".x + .a", [None, None, one, None, None, None]),
            (".x ~ .a", [None, None, None, one, None, None]),
            (".a:nth-child(2n)", [None, None, None, None, one, None]),
            (".a:first-of-type", [None, None, None, None, one, None]),
            (".a:nth-last-child(2)", [None, None, None, None, None, one]),
            (".a:last-of-type", [None, None, None, None, None, one]),
            (".a:only-of-type", [None, None, None, None, one, one]),
            (".a:nth-child(1 of .b)", [None, None, None, None, one, None]),
            (".a:nth-child(1 of :last-child)", [None, None, None, None, one, one]),
            (".a .b", [None; 6]),
            (".x .a:has(.b:last-child)", [None; 6]),
        ] {
            assert_eq!(asked(selector, "a"), expected, "{selector}");
            assert_eq!(asked(selector, "other"), [None; 6], "{selector}");
        }
    }

    #[test]
    fn a_position_reaches_from_its_compound_to_the_subject() {
        let siblings = |siblings, subtree| Some(Reach { siblings, subtree });
        for (selector, reach) in [
            (".a:first-child .b", Some(DEEP)),
            (".a:first-child > .b", Some(DEEP)),
            (".a:first-child + .b", siblings(1, false)),
            (".a:first-child + .b + .c", siblings(2, false)),
            (".a:first-child ~ .b", siblings(u32::MAX, false)),
            (".a:first-child + .b .c", siblings(1, true)),
            (".a:first-child .b + .c", Some(DEEP)),
            (".a:not(:first-child)", Some(ONE)),
            (".a:not(:first-child) + .b", siblings(1, false)),
            (":is(.a:first-child + .b) + .c", siblings(2, false)),
            (":is(.a:first-child .b) + .c", Some(DEEP)),
        ] {
            assert_eq!(asked(selector, "a")[0], reach, "{selector}");
        }
    }

    #[test]
    fn a_position_inside_not_keeps_the_name_around_it() {
        assert_eq!(asked(".row:not(:last-child)", "row")[1], Some(ONE));
        assert_eq!(asked(".row:not(:last-child)", "other")[1], None);
        assert_eq!(asked(":not(:last-child)", "other")[1], Some(ONE));
        assert_eq!(asked(".space > :not(:last-child)", "other")[1], Some(ONE));
    }

    #[test]
    fn two_rules_for_one_name_reach_what_either_reaches() {
        assert_eq!(asked(".a:first-child + .b, .a:first-child .c", "a")[0], Some(Reach { siblings: 1, subtree: true }));
        assert!(positions(".a .b > .c:hover").is_empty());
    }
}
