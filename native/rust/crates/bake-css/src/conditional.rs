//! A stylesheet as it can look at its most visible, whatever the device. Only the build asks for it (the rule
//! `first-screen-empty`); an app does not contain it.
//!
//! A conditional rule (`@media (…)`, `@container`) can hold or not hold. [`Conditions::most_visible`] lets each one
//! hold, but keeps only what can make something visible, with `!important`. So whatever shows with the real answers
//! of a device also shows here. `@supports` keeps its answer: it is the engine's, the same on every device.

use std::collections::HashMap;

use crate::colors::parse_color;
use crate::nesting::{BodyItem, split_body};
use crate::stylesheet::split_important;
use crate::syntax::split_declarations;
use crate::text;
use crate::types::ColorScheme;

/// The ARGB color of what only some devices paint. Who compares colors must take it for unknown.
pub const SOME_COLOR: u32 = 0xff_fe_01_fd;
const SOME: &str = "#fe01fd";

/// The custom properties of a stylesheet whose value is not the same on every device.
#[derive(Debug, Default)]
pub struct Conditions {
    css: String,
    /// Each custom property: whether it depends on the device, and whether a value of it is an image.
    vars: HashMap<String, (bool, bool)>,
}

impl Conditions {
    pub fn new(css: &str) -> Conditions {
        let css = text::strip_comments(css);
        let mut values = Vec::new();
        each_custom_property(css.as_bytes(), (0, css.len()), false, &mut values);
        let mut this = Conditions { css, vars: HashMap::new() };
        // A property that uses a changing one changes too.
        loop {
            let mut changed = false;
            for (name, value, conditional) in &values {
                let now = (*conditional || this.depends(value), this.has_image(value));
                let old = this.vars.entry(name.clone()).or_default();
                let next = (old.0 || now.0, old.1 || now.1);
                changed |= *old != next;
                *old = next;
            }
            if !changed {
                return this;
            }
        }
    }

    /// The styles, and whether some device can take away the color of the page.
    pub fn most_visible(&self) -> (String, bool) {
        let mut out = String::with_capacity(self.css.len());
        let changes = self.block((0, self.css.len()), false, false, &mut out);
        (out, changes)
    }

    /// Whether a `style` attribute has a value that can show something on some device only.
    pub fn decide(&self, style: &str) -> bool {
        split_declarations(style).into_iter().filter_map(declaration).any(|(name, value)| {
            self.depends(value) && (name.starts_with("--") || reveal(&name, value, true, &mut String::new()))
        })
    }

    /// `page`: its declarations can be for the page. True when one of them takes away its color on some devices.
    fn block(&self, (start, end): (usize, usize), conditional: bool, page: bool, out: &mut String) -> bool {
        let mut clears = false;
        for item in split_body(self.css.as_bytes(), start, end) {
            match item {
                BodyItem::Decl(start, end) => {
                    clears |= self.declaration(text::trim(&self.css[start..end]), conditional, out) && page;
                }
                BodyItem::Rule { prelude: (start, end), body } => {
                    let prelude = text::trim(&self.css[start..end]);
                    let at = at_rule(prelude);
                    out.push_str(if at == At::Condition { "@media all" } else { prelude });
                    out.push('{');
                    if at == At::Data {
                        out.push_str(&self.css[body.0..body.1]);
                    } else {
                        let page = if prelude.starts_with('@') { page } else { can_be_page(prelude) };
                        clears |= self.block(body, conditional || at == At::Condition, page, out);
                    }
                    out.push('}');
                }
            }
        }
        clears
    }

    fn declaration(&self, item: &str, conditional: bool, out: &mut String) -> bool {
        if let Some((name, value)) = declaration(item) {
            let depends = self.depends(value);
            let before = out.len();
            if (conditional || depends) && reveal(&name, value, depends || value.contains("var("), out) {
                if name == "background" && self.has_image(value) {
                    put("background-image", "linear-gradient(red, red)", out);
                }
                return out.len() == before && matches!(name.as_str(), "background" | "background-color");
            }
            if conditional {
                return false;
            }
        }
        out.push_str(item);
        out.push(';');
        false
    }

    /// Whether the value is not the same on every device.
    fn depends(&self, value: &str) -> bool {
        let value = value.to_ascii_lowercase();
        value.contains("env(")
            || value.contains("light-dark(")
            || has_device_unit(&value)
            || used_vars(&value).any(|name| self.vars.get(name).is_some_and(|var| var.0))
    }

    fn has_image(&self, value: &str) -> bool {
        let value = value.to_ascii_lowercase();
        ["url(", "gradient(", "image"].iter().any(|word| value.contains(word))
            || used_vars(&value).any(|name| self.vars.get(name).is_some_and(|var| var.1))
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum At {
    /// The device decides whether what is in it holds.
    Condition,
    /// A style rule, or a rule that only groups others.
    Group,
    /// Its block has no styles of elements.
    Data,
}

/// Whether a selector can match `html`, `body` or `#root`, which have no class and no attribute. Also true when unsure.
fn can_be_page(selector: &str) -> bool {
    selector.split(',').any(|one| {
        let last = text::trim(one).rsplit([' ', '>', '+', '~']).next().unwrap_or("").to_ascii_lowercase();
        ["html", "body", "root", ":not("].iter().any(|word| last.contains(word))
            || !(last.contains(['.', '#', '[']) || last.starts_with(|c: char| c.is_ascii_alphabetic()))
    })
}

fn at_rule(prelude: &str) -> At {
    let Some(rest) = prelude.strip_prefix('@') else { return At::Group };
    let end = rest.find(|c: char| !(c.is_ascii_alphanumeric() || c == '-')).unwrap_or(rest.len());
    match rest[..end].to_ascii_lowercase().as_str() {
        "container" => At::Condition,
        // `@media print` has one answer.
        "media" if rest.contains('(') => At::Condition,
        "media" | "layer" | "supports" | "-webkit-supports" | "document" | "-moz-document" => At::Group,
        _ => At::Data,
    }
}

fn declaration(item: &str) -> Option<(String, &str)> {
    let (name, value) = item.split_once(':')?;
    let name = text::trim(name);
    let name = if name.starts_with("--") { name.to_owned() } else { name.to_ascii_lowercase() };
    Some((name, split_important(text::trim(value)).0))
}

fn each_custom_property(css: &[u8], (start, end): (usize, usize), conditional: bool, out: &mut Vec<(String, String, bool)>) {
    for item in split_body(css, start, end) {
        match item {
            BodyItem::Decl(start, end) => {
                let item = text::decode(&css[start..end]);
                if let Some((name, value)) = declaration(text::trim(&item)).filter(|(name, _)| name.starts_with("--")) {
                    // `var()` is searched in lower case.
                    out.push((name.to_ascii_lowercase(), value.to_owned(), conditional));
                }
            }
            BodyItem::Rule { prelude, body } => {
                let at = at_rule(text::trim(&text::decode(&css[prelude.0..prelude.1])));
                if at != At::Data {
                    each_custom_property(css, body, conditional || at == At::Condition, out);
                }
            }
        }
    }
}

/// The names in the `var()` of a value, also the ones in a fallback.
fn used_vars(value: &str) -> impl Iterator<Item = &str> {
    value.split("var(").skip(1).map(|rest| {
        let rest = text::trim(rest);
        &rest[..rest.find(|c: char| c == ',' || c == ')' || c.is_whitespace()).unwrap_or(rest.len())]
    })
}

/// A unit of the window, or one of the text size inside of a calculation, which can then pass zero.
fn has_device_unit(value: &str) -> bool {
    const WINDOW: [&str; 12] = ["vw", "vh", "vi", "vb", "vmin", "vmax", "cqw", "cqh", "cqi", "cqb", "cqmin", "cqmax"];
    let calculated = value.contains('(');
    let bytes = value.as_bytes();
    let starts = (1..bytes.len()).filter(|&i| bytes[i].is_ascii_alphabetic() && matches!(bytes[i - 1], b'0'..=b'9' | b'.'));
    starts.into_iter().any(|i| {
        let end = bytes[i..].iter().position(|b| !b.is_ascii_alphabetic()).map_or(bytes.len(), |n| i + n);
        let unit = &value[i..end];
        WINDOW.contains(&unit)
            || unit.strip_prefix(['s', 'l', 'd']).is_some_and(|unit| WINDOW[..6].contains(&unit))
            || (calculated && matches!(unit, "em" | "rem" | "ex" | "ch" | "lh" | "rlh"))
    })
}

fn put(name: &str, value: &str, out: &mut String) {
    for part in [name, ":", value, "!important;"] {
        out.push_str(part);
    }
}

fn is_zero(value: &str) -> bool {
    let digits = value.trim_end_matches(|c: char| c.is_ascii_alphabetic() || c == '%');
    digits.parse::<f64>().is_ok_and(|number| number <= 0.0)
}

fn is_clear(value: &str) -> bool {
    parse_color(value, ColorScheme::Light).is_some_and(|color| color.a <= 0.0)
}

/// Writes what this declaration can show, if anything. False: the property shows and hides nothing by itself.
/// `unknown`: the value is not known, so it can be a visible one.
fn reveal(name: &str, value: &str, unknown: bool, out: &mut String) -> bool {
    let low = text::lower(value);
    let words = text::components(&low);
    let all = |hides: fn(&str) -> bool| !unknown && words.iter().all(|word| hides(word) || word == ",");
    let any = |hides: fn(&str) -> bool| !unknown && words.iter().any(|word| hides(word));
    let none = |word: &str| matches!(word, "none" | "hidden");
    let line = name.strip_prefix("border").filter(|rest| !["-radius", "-image", "-spacing", "-collapse"].iter().any(|other| rest.contains(other)));
    let line = line.or_else(|| name.strip_prefix("outline").filter(|rest| *rest != "-offset"));
    let mut set = |name: &str, value: &str| put(name, value, out);
    match name {
        "display" if !all(|word| word == "none") => set(name, "flex"),
        "visibility" if !all(|word| matches!(word, "hidden" | "collapse")) => set(name, "visible"),
        "opacity" if !all(is_zero) => set(name, "1"),
        "content" if !all(|word| matches!(word, "none" | "normal")) => set(name, "'x'"),
        "color" | "background-color" if !all(is_clear) => set(name, SOME),
        "background" if !all(|word| word == "none" || is_clear(word)) => set("background-color", SOME),
        "background-image" if !all(none) => set(name, "linear-gradient(red, red)"),
        "box-shadow" | "text-shadow" if !all(none) => set(name, &format!("0 0 1px {SOME}")),
        "text-decoration" | "text-decoration-line" if !any(none) => set("text-decoration-line", "underline"),
        // Any keyframe can show something.
        "animation" | "animation-name" | "animation-duration" if !all(|word| word == "none" || is_zero(word)) => {
            set("background-color", SOME);
        }
        "transition" | "transition-property" | "transition-duration" | "transition-delay"
            if !all(|word| word == "none" || is_zero(word)) =>
        {
            set("transition", "all 1s");
        }
        "all" => {
            for (name, value) in [("display", "flex"), ("visibility", "visible"), ("opacity", "1"), ("color", SOME)] {
                set(name, value);
            }
        }
        // It can change the color of what is behind the box.
        "backdrop-filter" | "-webkit-backdrop-filter" if !all(none) => set("backdrop-filter", "blur(1px)"),
        "display" | "visibility" | "opacity" | "content" | "color" | "background-color" | "background" | "background-image"
        | "box-shadow" | "text-shadow" | "text-decoration" | "text-decoration-line" | "animation" | "animation-name"
        | "animation-duration" | "transition" | "transition-property" | "transition-duration" | "transition-delay" => {}
        "backdrop-filter" | "-webkit-backdrop-filter" => {}
        _ => {
            let Some(rest) = line else { return false };
            if rest.ends_with("-width") {
                if !all(is_zero) {
                    set(name, "1px");
                }
            } else if rest.ends_with("-style") {
                if !all(none) {
                    set(name, "solid");
                }
            } else if rest.ends_with("-color") {
                if !all(is_clear) {
                    set(name, SOME);
                }
            } else {
                // Another rule can set the part that is missing here.
                if !any(is_zero) {
                    set(&format!("{name}-width"), "1px");
                }
                if !any(none) {
                    set(&format!("{name}-style"), "solid");
                }
                if !any(is_clear) {
                    set(&format!("{name}-color"), SOME);
                }
            }
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    fn visible(css: &str) -> String {
        Conditions::new(css).most_visible().0.replace("!important", "!").replace(SOME, "SOME")
    }

    #[test]
    fn a_conditional_rule_keeps_only_what_can_show_something() {
        let on = |body: &str| {
            let css = visible(&format!("@media (min-width: 9px) {{ .a {{ {body} }} }}"));
            css.strip_prefix("@media all{.a{").and_then(|css| css.strip_suffix("}}")).expect(&css).to_owned()
        };
        for (body, wanted) in [
            ("display: none; visibility: hidden; opacity: 0; content: none", ""),
            ("display: block", "display:flex!;"),
            ("display: none !important", ""),
            ("visibility: inherit; opacity: 50%; content: 'a b'", "visibility:visible!;opacity:1!;content:'x'!;"),
            ("content: ''", "content:'x'!;"),
            ("background: url(a.png) no-repeat", "background-color:SOME!;background-image:linear-gradient(red, red)!;"),
            ("box-shadow: none; text-decoration: none; border: 0 none transparent", ""),
            ("color: red; background-color: #fff", "color:SOME!;background-color:SOME!;"),
            ("color: transparent; background-color: rgb(0 0 0 / 0)", ""),
            ("border: 2px solid red", "border-width:1px!;border-style:solid!;border-color:SOME!;"),
            // Another rule can give the style.
            ("border: none", "border-width:1px!;border-color:SOME!;"),
            ("border-width: 0 0 1px; border-top-color: red; border-radius: 9px", "border-width:1px!;border-top-color:SOME!;"),
            ("border-left: 2px solid transparent", "border-left-width:1px!;border-left-style:solid!;"),
            ("width: 9px; transform: none; outline-offset: 2px", ""),
            ("animation: none; transition: none; transition-duration: 0s", ""),
            ("animation: in 1s", "background-color:SOME!;"),
            ("transition-property: opacity", "transition:all 1s!;"),
            ("opacity: var(--a); display: var(--b)", "opacity:1!;display:flex!;"),
        ] {
            assert_eq!(on(body), wanted, "{body}");
        }
    }

    #[test]
    fn a_rule_without_a_condition_stays_as_it_is() {
        for css in [
            ".a{display: none;opacity: 0 !important;}",
            "@media print{.a{display: block;}}",
            "@supports not (-bake-native: true){.a{color: red;}}",
            "@layer a, b;@layer a{.a{color: red;}}",
            "@keyframes in{from { opacity: 0 } 50.5% { width: 9vw }}",
            "@font-face{font-family: A; src: url(a.woff2)}",
            ".a{width: 9vw;padding: env(safe-area-inset-top);}",
            ".a{border-width: 1rem;color: var(--a);}:root{--a: red;}",
        ] {
            assert_eq!(Conditions::new(css).most_visible(), (css.to_owned(), false));
        }
        assert_eq!(visible(".a { color: red; /* } */ } "), ".a{color: red;}");
    }

    #[test]
    fn a_condition_in_or_around_another_rule_counts() {
        assert_eq!(visible(".a { display: none; @media (hover) { display: block } }"), ".a{display: none;@media all{display:flex!;}}");
        assert_eq!(visible("@layer x { @container (width > 9px) { .a { opacity: 1 } } }"), "@layer x{@media all{.a{opacity:1!;}}}");
        assert_eq!(visible("@media (hover) { @media print { .a { opacity: 1 } } }"), "@media all{@media print{.a{opacity:1!;}}}");
    }

    #[test]
    fn the_page_has_no_certain_color_when_a_condition_changes_one() {
        for body in ["background: rgb(0 0 0 / 0)", "background: none", "background-color: #0000", "background-color: transparent"] {
            let css = format!("@media (hover) {{ body {{ {body} }} }}");
            assert_eq!(Conditions::new(&css).most_visible(), ("@media all{body{}}".to_owned(), true));
        }
        for (selector, page) in [("*", true), (":root", true), ("html.dark", true), (".a, .b > body", true), (":not(.a)", true),
            ("&", true), (".a", false), ("body .a", false), (":where(.a)", false), ("button:active", false), ("#a", false)]
        {
            let css = format!("@media (hover) {{ {selector} {{ background: none }} }}");
            assert_eq!(Conditions::new(&css).most_visible().1, page, "{selector}");
            let css = format!("{selector} {{ @media (hover) {{ background: none }} }}");
            assert_eq!(Conditions::new(&css).most_visible().1, page, "{selector}");
        }
    }

    #[test]
    fn a_value_that_follows_the_device_counts_as_conditional() {
        let css = ":root { --a: 0; --b: var(--a); --c: 1 } @media (hover) { :root { --a: 1 } }";
        for (body, wanted) in [
            ("opacity: var(--b)", "opacity:1!;"),
            ("opacity: var(--c)", "opacity: var(--c);"),
            ("opacity: var(--none, var( --a ))", "opacity:1!;"),
            ("background: light-dark(transparent, red)", "background-color:SOME!;"),
            ("border-width: env(safe-area-inset-top)", "border-width:1px!;"),
            ("border-width: calc(100vw - 500px)", "border-width:1px!;"),
            ("border-width: max(0px, 2rem - 32px)", "border-width:1px!;"),
            ("outline-width: 1dvh", "outline-width:1px!;"),
        ] {
            let css = visible(&format!("{css} .a {{ {body} }}"));
            assert!(css.ends_with(&format!(".a{{{}}}", if wanted.ends_with(';') { wanted.to_owned() } else { format!("{wanted};") })), "{css}");
        }
        let css = ":root { --bg: red } @media (hover) { :root { --bg: url(a.png) } } body { background: var(--bg) }";
        assert!(visible(css).ends_with("body{background-color:SOME!;background-image:linear-gradient(red, red)!;}"));
    }

    #[test]
    fn a_style_attribute_can_follow_the_device() {
        let conditions = Conditions::new("@media (hover) { .a { --a: 1 } }");
        for style in ["opacity: var(--a)", "color: light-dark(red, transparent)", "--b: 9vw", "border-width: 1vw"] {
            assert!(conditions.decide(style), "{style}");
        }
        for style in ["", "opacity: 0", "width: 100vw", "opacity: var(--b)", "width: var(--a)", "color: red"] {
            assert!(!conditions.decide(style), "{style}");
        }
    }
}
