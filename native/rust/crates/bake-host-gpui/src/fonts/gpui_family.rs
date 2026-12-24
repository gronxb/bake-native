//! The family to ask GPUI for, where GPUI shapes the text itself and takes one name: text fields, and
//! all text on Windows without DirectWrite. GPUI draws a name it does not know in another font without
//! a word, so only a name from its own list is an answer.

use std::collections::HashMap;

use bake_text::FontFaceSet;
use gpui::{SharedString, WindowTextSystem};

use super::family_order::{Entry, Generics, entries};

#[derive(Default)]
pub(super) struct GpuiFamilies {
    /// GPUI's families, keyed in lower case. Read once, when the first list names a family.
    known: Option<HashMap<String, SharedString>>,
    answers: HashMap<Vec<String>, Option<SharedString>>,
}

fn by_name(names: Vec<String>) -> HashMap<String, SharedString> {
    names.into_iter().map(|name| (name.to_ascii_lowercase(), SharedString::from(name))).collect()
}

/// The first family of the list that `known` has. `None`: the host's default font.
fn pick(
    families: &[String],
    generics: Generics,
    declared: impl Fn(&str) -> bool,
    mut known: impl FnMut(&str) -> Option<SharedString>,
) -> Option<SharedString> {
    entries(families, generics, declared, &mut known).into_iter().find_map(|entry| match entry {
        // GPUI knows a bundled font by the name in its file, which can differ from the `@font-face` one.
        Entry::Bundled(name) => known(&name).map(Some),
        Entry::Installed(name) => Some(Some(name)),
        Entry::HostDefault => Some(None),
    })?
}

impl GpuiFamilies {
    pub(super) fn get(&mut self, set: &FontFaceSet, families: &[String], ts: &WindowTextSystem) -> Option<SharedString> {
        if let Some(answer) = self.answers.get(families) {
            return answer.clone();
        }
        let all = &mut self.known;
        let answer = pick(families, Generics::HOST, |name| set.has_family(name), |name| {
            let all = all.get_or_insert_with(|| by_name(ts.all_font_names()));
            all.get(&name.to_ascii_lowercase()).cloned()
        });
        self.answers.insert(families.to_vec(), answer.clone());
        answer
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn picked(list: &[&str]) -> Option<String> {
        let families: Vec<String> = list.iter().map(|s| (*s).to_owned()).collect();
        let known = by_name(vec!["Georgia".into(), "Times".into(), "Loaded Brand".into()]);
        let declared = |name: &str| name.ends_with("Brand");
        pick(&families, Generics::Mac, declared, |name| known.get(&name.to_ascii_lowercase()).cloned())
            .map(|name| name.to_string())
    }

    #[test]
    fn a_name_gpui_does_not_know_is_passed_over() {
        assert_eq!(picked(&["No Such Font", "georgia"]).as_deref(), Some("Georgia"));
        assert_eq!(picked(&["Renamed Brand", "serif"]).as_deref(), Some("Times"));
        assert_eq!(picked(&["Loaded Brand", "serif"]).as_deref(), Some("Loaded Brand"));
    }

    #[test]
    fn the_default_font_stays_where_the_list_reaches_it() {
        assert_eq!(picked(&[]), None);
        assert_eq!(picked(&["system-ui", "Georgia"]), None);
        assert_eq!(picked(&["No Such Font"]), None);
    }
}
