//! What `html`, `body` and `#root` cannot do on native targets. The core draws the box of each and lays the page out
//! in them, but none is a view that a host can fade, move, clip, animate or scroll. The page itself scrolls, as
//! `overflow` on `html` or `body` says.

use crate::lint_vars::substitutions;
use crate::lint_custom_prop::Vars;
use crate::motion;
use crate::properties::{self, Prop};
use crate::selectors::{ComplexSelector, Compound, PseudoClass};
use crate::shorthands;
use crate::text;

/// Which of the three a rule styles by name.
#[derive(Clone, Copy, Default)]
pub(crate) struct PageSubject {
    /// The first one, as the selector writes it.
    first: Option<&'static str>,
    root: bool,
}

impl PageSubject {
    pub(crate) fn of(list: &[ComplexSelector]) -> Self {
        let mut found = Self::default();
        list.iter().for_each(|selector| found.add(selector.subject()));
        found
    }

    fn add(&mut self, compound: &Compound) {
        if compound.pseudo_element.is_some() {
            return;
        }
        let is_root = compound.id.as_deref() == Some("root");
        let tag = ["html", "body"].into_iter().find(|&tag| compound.tag.as_deref() == Some(tag));
        self.root |= is_root;
        self.first = self.first.or(tag).or(is_root.then_some("#root"));
        for pseudo in &compound.pseudos {
            match pseudo {
                PseudoClass::Root => self.first = self.first.or(Some(":root")),
                PseudoClass::Is(list) => list.iter().for_each(|selector| self.add(selector.subject())),
                _ => {}
            }
        }
    }

    /// The rule that `name: value` breaks on the page, and what it asks for. A value that does not parse, or that
    /// changes nothing, breaks none here.
    pub(crate) fn refuses(self, name: &str, value: &str, vars: &Vars) -> Option<(&'static str, String)> {
        let first = self.first?;
        let (id, subject) = substitutions(value, vars, 0).iter().find_map(|value| match change(name, value)? {
            Change::Effect => Some(("css-page-effect", first)),
            Change::Overflow => self.root.then_some(("css-page-overflow", "#root")),
        })?;
        Some((id, format!("`{name}: {value}` on `{subject}`")))
    }
}

enum Change {
    Effect,
    Overflow,
}

fn change(name: &str, value: &str) -> Option<Change> {
    use Prop as P;
    let value = text::lower(text::trim(value));
    let pairs = match Prop::by_name(name) {
        Some(prop) => vec![(prop, value)],
        None if matches!(name, "overflow" | "transition" | "animation") => shorthands::expand(name, &value)?,
        None => return None,
    };
    if pairs.iter().any(|(prop, value)| properties::wide(value).is_some() || properties::parse(*prop, value).is_none()) {
        return None;
    }
    let moves_nothing = pairs.iter().any(|(prop, value)| *prop == P::TransitionProperty && value == "none");
    pairs.iter().find_map(|(prop, value)| {
        let effect = match prop {
            P::Opacity => motion::number(value).is_some_and(|opacity| opacity < 1.),
            P::Transform | P::Translate | P::Rotate | P::Scale | P::ClipPath | P::BackdropFilter => value != "none",
            P::AnimationName => motion::list(value).iter().any(|animation| animation != "none"),
            P::TransitionDuration => {
                !moves_nothing && motion::list(value).iter().any(|time| motion::time(time).is_some_and(|ms| ms > 0.))
            }
            P::OverflowX | P::OverflowY if value != "visible" => return Some(Change::Overflow),
            _ => false,
        };
        effect.then_some(Change::Effect)
    })
}
