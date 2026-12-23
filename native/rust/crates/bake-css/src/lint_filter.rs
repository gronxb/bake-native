//! The build rule for `filter`: native hosts draw none, so a `filter` passes only when it draws
//! nothing with every value its variables can get. A value the build cannot see is refused.
//!
//! Generated CSS shares one `filter` between many classes (`filter: var(--tw-blur,) ...`), and a
//! class only sets a variable. The finding is therefore at the declaration that makes a filter
//! draw: the `filter` itself, or the custom property it reads, in whichever source that is.

use std::collections::{BTreeMap, BTreeSet};

use crate::effects::{self, CssFilterOp};
use crate::lengths;
use crate::lint::native_gate;
use crate::lint_custom_prop::Vars;
use crate::lint_vars::substitutions;
use crate::nesting::{self, BodyItem};
use crate::properties;
use crate::text;
use crate::types::Rgba;

pub(crate) struct FilterFinding {
    /// The refused declaration.
    pub what: String,
    /// The `css.webOnly` entry that leaves this declaration out on native: the Tailwind variable
    /// it sets. `filter` itself is no entry, every filter class shares it.
    pub web_only: Option<String>,
}

/// The findings of one source, by the byte offset of their declaration.
pub(crate) type FilterFindings = BTreeMap<usize, FilterFinding>;

/// Stands in a value for a custom property that has none. A function that holds it draws nothing:
/// CSS drops the declaration.
const UNSET: char = '\u{1}';

struct Declaration {
    name: String,
    value: String,
    /// Source index and byte offset. None: set outside the linted sources.
    at: Option<(usize, usize)>,
}

#[derive(Default)]
struct Sheet {
    filters: Vec<Declaration>,
    variables: BTreeMap<String, Vec<Declaration>>,
    /// `@property` names and what they hold while nothing sets them.
    registered: BTreeMap<String, String>,
    /// Every value a custom property can get, for [`substitutions`].
    values: Vars,
}

/// Findings for each of `sources` (comments blanked), which are read together: a variable set in
/// one can reach a `filter` in another. `outside` holds custom properties set anywhere else.
pub(crate) fn check(sources: &[&[u8]], outside: &Vars) -> Vec<FilterFindings> {
    let mut sheet = Sheet::default();
    for (index, source) in sources.iter().enumerate() {
        sheet.collect(source, index, 0, source.len());
    }
    let mut out: Vec<FilterFindings> = sources.iter().map(|_| FilterFindings::new()).collect();
    if sheet.filters.is_empty() {
        return out;
    }
    for (name, values) in outside {
        for value in values {
            sheet.set(Declaration { name: name.clone(), value: value.clone(), at: None });
        }
    }
    for (name, initial) in &sheet.registered {
        sheet.values.entry(name.clone()).or_default().push(initial.clone());
    }
    for filter in &sheet.filters {
        for refused in sheet.refused(filter) {
            // A variable set outside the sources has no place here: the filter that reads it has.
            let refused = if refused.at.is_some() { refused } else { filter };
            let Some((source, offset)) = refused.at else { continue };
            let decl = format!("`{}: {}`", refused.name, refused.value);
            let is_filter = refused.name == "filter";
            out[source].entry(offset).or_insert_with(|| FilterFinding {
                what: if is_filter { decl } else { format!("{decl} (a `filter` reads it)") },
                web_only: refused.name.starts_with("--tw-").then(|| refused.name.clone()),
            });
        }
    }
    out
}

impl Sheet {
    /// The declarations native reads in `start..end`: rules, nested rules and keyframes, without
    /// `@supports not (-bake-native: true)`.
    fn collect(&mut self, b: &[u8], source: usize, start: usize, end: usize) {
        for item in nesting::split_body(b, start, end) {
            match item {
                BodyItem::Decl(from, to) => {
                    let Some(at) = (from..to).find(|&i| !text::is_ws(b[i])) else { continue };
                    let item = text::decode(&b[at..to]);
                    let Some((name, value)) = item.split_once(':') else { continue };
                    let name = text::trim(name);
                    let mut value = text::trim(value);
                    if let Some((kept, last)) = value.rsplit_once('!')
                        && text::trim(last).eq_ignore_ascii_case("important")
                    {
                        value = text::trim(kept);
                    }
                    let declared = |name: &str| Declaration {
                        name: name.to_owned(),
                        value: value.to_owned(),
                        at: Some((source, at)),
                    };
                    if name.starts_with("--") {
                        self.set(declared(name));
                    } else if name.eq_ignore_ascii_case("filter") {
                        self.filters.push(declared("filter"));
                    }
                }
                BodyItem::Rule { prelude, body } => {
                    let prelude = text::decode(&b[prelude.0..prelude.1]);
                    let prelude = text::trim(&prelude);
                    let rule = prelude.strip_prefix('@').unwrap_or("");
                    let split = rule.find(|c: char| c.is_whitespace() || c == '(').unwrap_or(rule.len());
                    let (name, condition) = rule.split_at(split);
                    if name.eq_ignore_ascii_case("property") {
                        let body = text::decode(&b[body.0..body.1]);
                        if let Some(property) = crate::registered_props::parse_property_rule(condition, &body) {
                            self.registered
                                .insert(property.name, property.initial_value.unwrap_or_else(|| UNSET.to_string()));
                        }
                    } else if !(name.eq_ignore_ascii_case("supports") && native_gate(condition) == Some(false)) {
                        self.collect(b, source, body.0, body.1);
                    }
                }
            }
        }
    }

    fn set(&mut self, declaration: Declaration) {
        self.values.entry(declaration.name.clone()).or_default().push(set_value(&declaration.value));
        self.variables.entry(declaration.name.clone()).or_default().push(declaration);
    }

    /// The declarations that make `filter` draw: itself, or each one that sets a variable it reads.
    fn refused<'a>(&'a self, filter: &'a Declaration) -> Vec<&'a Declaration> {
        if self.at_rest(&filter.value).is_none_or(|value| draws(&value)) {
            return vec![filter];
        }
        let mut found = Vec::new();
        self.setters(&filter.value, &|value| value.to_owned(), &mut found);
        // Values that draw nothing one by one can draw together: `calc(var(--a) * var(--b))`.
        if found.is_empty() && substitutions(&filter.value, &self.values, 0).iter().any(|value| draws(value)) {
            found.push(filter);
        }
        found
    }

    /// `value` while no declaration sets its variables: their fallback, or their registered initial
    /// value. None: a variable the build knows nothing about.
    fn at_rest(&self, value: &str) -> Option<String> {
        let mut out = String::new();
        let mut from = 0;
        for var in vars(value)? {
            out.push_str(&value[from..var.start]);
            out.push(' '); // `var(--a)var(--b)` are two values.
            match (&var.fallback, self.registered.get(&var.name)) {
                (Some(fallback), None) => out.push_str(&self.at_rest(fallback)?),
                (Some(fallback), Some(initial)) if initial.starts_with(UNSET) => out.push_str(&self.at_rest(fallback)?),
                (_, Some(initial)) => out.push_str(initial),
                (None, None) if self.variables.contains_key(&var.name) => out.push(UNSET),
                (None, None) => return None,
            }
            out.push(' ');
            from = var.end;
        }
        out.push_str(&value[from..]);
        Some(out)
    }

    /// Adds the declarations of the variables in `value` that make the filter draw. `place` puts a
    /// text for `value` into that filter.
    fn setters<'a>(&'a self, value: &str, place: &dyn Fn(&str) -> String, found: &mut Vec<&'a Declaration>) {
        for var in vars(value).unwrap_or_default() {
            let (Some(before), Some(after)) = (self.at_rest(&value[..var.start]), self.at_rest(&value[var.end..])) else {
                continue;
            };
            let with = |text: &str| place(&format!("{before} {text} {after}"));
            for declaration in self.variables.get(&var.name).into_iter().flatten() {
                let own = substitutions(&set_value(&declaration.value), &self.values, 0);
                if own.is_empty() || own.iter().any(|text| draws(&with(text))) {
                    found.push(declaration);
                }
            }
            if let Some(fallback) = &var.fallback {
                self.setters(fallback, &with, found);
            }
        }
    }
}

/// What a declaration leaves in its custom property: `--x: initial` unsets it.
fn set_value(value: &str) -> String {
    if properties::wide(&text::lower(value)).is_some() { UNSET.to_string() } else { value.to_owned() }
}

struct VarCall {
    start: usize,
    end: usize,
    name: String,
    fallback: Option<String>,
}

/// The outermost `var()` calls of `value`. None: one is not closed.
fn vars(value: &str) -> Option<Vec<VarCall>> {
    let lower = value.to_ascii_lowercase();
    let mut out = Vec::new();
    let mut from = 0;
    while let Some(found) = lower[from..].find("var(") {
        let start = from + found;
        let close = text::matching_paren(value.as_bytes(), start + 3)?;
        let args = &value[start + 4..close];
        let (name, fallback) = args.split_once(',').map_or((args, None), |(name, rest)| (name, Some(rest)));
        out.push(VarCall {
            start,
            end: close + 1,
            name: text::trim(name).to_owned(),
            fallback: fallback.map(|rest| text::trim(rest).to_owned()),
        });
        from = close + 1;
    }
    Some(out)
}

/// Whether a `filter` value without `var()` changes a pixel. True for one that cannot be read.
fn draws(value: &str) -> bool {
    let value: String = value.chars().map(|c| if c.is_whitespace() { ' ' } else { c }).collect();
    text::split_top_level(&value, b' ')
        .iter()
        .map(|function| text::trim(function))
        .filter(|function| !function.is_empty() && !function.contains(UNSET))
        .any(|function| {
            let lower = text::lower(function);
            lower != "none" && properties::wide(&lower).is_none() && !is_identity(function)
        })
}

/// One filter function that leaves every pixel as it is.
fn is_identity(function: &str) -> bool {
    if let Some((name, args)) = text::function(function)
        && matches!(name.as_str(), "sepia" | "invert" | "hue-rotate")
    {
        let args = text::trim(args);
        return (args.is_empty() && name == "hue-rotate") || text::dimension(args).is_some_and(|(amount, _)| amount == 0.0);
    }
    // Only a zero length and no color matter: a `drop-shadow()` always draws.
    let length = |t: &str| lengths::lin(t).filter(|length| length.is_zero()).map(|_| 0.0);
    effects::filters(function, &length, &|_| None, Rgba::rgb(0.0, 0.0, 0.0)).is_some_and(|ops| {
        ops.iter().all(|op| match *op {
            CssFilterOp::Blur(amount) | CssFilterOp::Grayscale(amount) => amount == 0.0,
            CssFilterOp::Brightness(amount)
            | CssFilterOp::Contrast(amount)
            | CssFilterOp::Opacity(amount)
            | CssFilterOp::Saturate(amount) => amount == 1.0,
            CssFilterOp::DropShadow(_) | CssFilterOp::Unsupported => false,
        })
    })
}

/// The values of `vars` that `own`, the custom properties of the linted source, does not hold.
pub(crate) fn outside(vars: &Vars, own: &Vars) -> Vars {
    let mut out = Vars::new();
    for (name, values) in vars {
        let known: BTreeSet<&String> = own.get(name).into_iter().flatten().collect();
        let rest: Vec<String> = values.iter().filter(|value| !known.contains(value)).cloned().collect();
        if !rest.is_empty() {
            out.insert(name.clone(), rest);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// tw-animate-css: a keyframe that draws nothing until a class sets the variable.
    const ENTER: &str = "@property --tw-enter-blur { syntax: \"*\"; inherits: false; initial-value: 0; }\n\
        @keyframes enter { from { opacity: 0; filter: blur(var(--tw-enter-blur, 0)); } }\n";

    /// `<source>:<refused declaration>` of every finding, with its `css.webOnly` entry.
    fn refused(sources: &[&str], elsewhere: &Vars) -> Vec<String> {
        let bytes: Vec<&[u8]> = sources.iter().map(|s| s.as_bytes()).collect();
        let mut out = Vec::new();
        for (index, findings) in check(&bytes, elsewhere).iter().enumerate() {
            for (offset, finding) in findings {
                let text = sources[index][*offset..].split([';', '}']).next().unwrap().trim();
                let name = text.split(':').next().unwrap().to_lowercase();
                assert!(finding.what.starts_with(&format!("`{name}: ")), "{} at {text}", finding.what);
                let entry = finding.web_only.as_ref().map(|e| format!(" [{e}]")).unwrap_or_default();
                out.push(format!("{index}:{text}{entry}"));
            }
        }
        out
    }

    fn one(css: &str) -> Vec<String> {
        refused(&[css], &Vars::new())
    }

    #[test]
    fn a_filter_without_effect_passes() {
        for value in [
            "none", "NONE", "initial", "unset", "blur(0)", "blur(0px) grayscale(0)", "blur()", "blur(calc(0 * 1px))",
            "brightness(1) contrast(100%) saturate(1) opacity(1)", "sepia(0%) invert(0) hue-rotate(0deg) hue-rotate()",
            "blur(0)\n  contrast(1)",
            "none !important", "brightness(var(--never-set, 1))", "var(--tw-blur,) var(--tw-brightness,)",
            "blur(var(--a, var(--b, 0)))",
        ] {
            assert_eq!(one(&format!(".a {{ filter: {value} }}")), [""; 0], "{value}");
        }
    }

    #[test]
    fn a_filter_that_draws_or_is_unknown_is_refused_where_it_stands() {
        for value in [
            "blur(2px)", "brightness(0.9)", "grayscale()", "sepia(1)", "drop-shadow(0 1px 2px red)", "blur(0) opacity(0.5)",
            "url(#f)", "brightness(var(--x, 0.9))", "blur(var(--set-at-run-time))", "var(--x)", "blur(var(--a, var(--b)))",
        ] {
            assert_eq!(one(&format!(".a {{ filter: {value} }}")), [format!("0:filter: {value}")], "{value}");
        }
        assert_eq!(one("@media (width > 1px) { .a { &:hover { filter:\n blur(0)\n blur(2px) } } }").len(), 1);
        assert_eq!(one(".a { FILTER: blur(0) } .b { --x: blur(2px) } .c { filter: VAR(--x)var(--x) }"), ["0:--x: blur(2px)"]);
    }

    #[test]
    fn the_declaration_that_sets_the_variable_is_refused() {
        assert_eq!(one(ENTER), [""; 0]);
        assert_eq!(one(&format!("{ENTER}.b {{ --tw-enter-blur: 0px }}")), [""; 0]);
        assert_eq!(one(&format!("{ENTER}.b {{ --tw-enter-blur: 20px }}")), ["0:--tw-enter-blur: 20px [--tw-enter-blur]"]);
        // Through another variable, and in another source.
        assert_eq!(
            one(&format!("{ENTER}.b {{ --tw-enter-blur: var(--z) }} .c {{ --z: 4px }}")),
            ["0:--tw-enter-blur: var(--z) [--tw-enter-blur]"]
        );
        assert_eq!(refused(&[ENTER, "x { --tw-enter-blur: 3px }"], &Vars::new()), ["1:--tw-enter-blur: 3px [--tw-enter-blur]"]);
        // Set by the program, so unknown.
        assert_eq!(one(&format!("{ENTER}.b {{ --tw-enter-blur: var(--bake-computed) }}")).len(), 1);
        // Inside a fallback, and a name that is no Tailwind variable.
        assert_eq!(one(".a { filter: blur(var(--a, var(--b, 0))) } .b { --b: 4px }"), ["0:--b: 4px"]);
    }

    #[test]
    fn each_harmful_value_is_named_and_no_harmless_one() {
        let css = ".a { filter: var(--a) var(--b) } .b { --a: blur(2px) } .c { --a: none; --b: none } .d { --b: sepia(1) }";
        assert_eq!(one(css), ["0:--a: blur(2px)", "0:--b: sepia(1)"]);
    }

    /// One class prints one entry, also `drop-shadow-*`, which sets several variables.
    #[test]
    fn tailwind_drop_shadow() {
        let shared = "@property --tw-drop-shadow-size { syntax: \"*\"; inherits: false }\n\
            @property --tw-drop-shadow { syntax: \"*\"; inherits: false }\n\
            .drop { filter: var(--tw-blur,) var(--tw-drop-shadow,) }\n";
        let size = ".sm { --tw-drop-shadow-size: drop-shadow(0 1px 2px var(--tw-drop-shadow-color, red)); --tw-drop-shadow: drop-shadow(0 1px 2px red) }";
        let color = ".red { --tw-drop-shadow-color: red; --tw-drop-shadow: var(--tw-drop-shadow-size) }";
        assert_eq!(one(&format!("{shared}{size}")), ["0:--tw-drop-shadow: drop-shadow(0 1px 2px red) [--tw-drop-shadow]"]);
        assert_eq!(one(&format!("{shared}{color}")), [""; 0]);
        assert_eq!(one(&format!("{shared}{size}{color}")).len(), 2);
    }

    #[test]
    fn values_that_draw_only_together_are_refused_at_the_filter() {
        let css = ".a { filter: blur(calc(var(--n, 0) * var(--u, 0px))) } .b { --n: 2 } .c { --u: 3px }";
        assert_eq!(one(css), ["0:filter: blur(calc(var(--n, 0) * var(--u, 0px)))"]);
    }

    #[test]
    fn web_only_css_and_backdrop_filter_are_left_alone() {
        let web = "@supports not (-bake-native: true) { .w { --tw-enter-blur: 20px; filter: blur(4px) } }";
        assert_eq!(one(&format!("{ENTER}{web}")), [""; 0]);
        assert_eq!(one(".a { backdrop-filter: blur(8px); transition-property: filter }"), [""; 0]);
    }

    #[test]
    fn a_value_set_outside_the_sources_is_reported_at_the_filter() {
        let elsewhere = Vars::from([("--b".to_owned(), vec!["4px".to_owned()])]);
        assert_eq!(refused(&[".a { filter: blur(var(--b, 0)) }"], &elsewhere), ["0:filter: blur(var(--b, 0))"]);
    }

    #[test]
    fn variables_that_name_each_other_end() {
        assert_eq!(one(".a { filter: var(--a, none) } .b { --a: var(--b) } .c { --b: var(--a) }").len(), 1);
    }
}
