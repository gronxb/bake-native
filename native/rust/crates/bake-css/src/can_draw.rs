//! What a stylesheet cannot be proven to hide. Only the build asks for it (the rule `first-screen-empty`); an app does
//! not contain it.
//!
//! [`says`] sorts each declaration. A property that shows nothing by itself goes. A value that certainly hides, or
//! that the engine computes the same on every device, stays. Everything else, also a name or a value that nobody
//! knows here, puts a [`MARKS`] name on the element, whatever other rules say. So nobody has to read a computed value
//! that can also mean "not known": [`Doubts`] says what may draw, and only what is left can be empty.
//!
//! A rule with a condition of the device or a state (`@media (…)`, `@container`, `:dir()`, `:hover`) can hold or not
//! hold, so it proves nothing: what it hides goes, and what it shows is a mark.

use std::collections::{BTreeSet, HashMap};

use crate::colors::{named_colors, parse_color};
use crate::nesting::{BodyItem, split_body};
use crate::stylesheet::split_important;
use crate::syntax::split_declarations;
use crate::text;
use crate::types::ColorScheme;

/// What may be so on some device. The default is: nothing of it.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Doubts {
    /// It draws something, even when its other styles hide it: an animation, or a property that nobody knows here.
    pub draws: bool,
    /// It draws something besides its background color and its letters, when nothing hides it.
    pub paints: bool,
    /// Its letters have a color.
    pub colored: bool,
    /// `display: none` does not hide it.
    pub displayed: bool,
    /// `visibility: hidden` does not hide it.
    pub visible: bool,
    /// `opacity: 0` does not hide it.
    pub opaque: bool,
}

/// The custom properties that carry the doubts to the elements.
const MARKS: [(&str, Doubts); 6] = [
    ("--bake-draws", Doubts::DRAWS),
    ("--bake-paints", Doubts::PAINTS),
    ("--bake-colored", Doubts::COLORED),
    ("--bake-displayed", Doubts::DISPLAYED),
    ("--bake-visible", Doubts::VISIBLE),
    ("--bake-opaque", Doubts::OPAQUE),
];

impl Doubts {
    const NONE: Doubts =
        Doubts { draws: false, paints: false, colored: false, displayed: false, visible: false, opaque: false };
    pub const DRAWS: Doubts = Doubts { draws: true, ..Doubts::NONE };
    pub const PAINTS: Doubts = Doubts { paints: true, ..Doubts::NONE };
    pub const COLORED: Doubts = Doubts { colored: true, ..Doubts::NONE };
    pub const DISPLAYED: Doubts = Doubts { displayed: true, ..Doubts::NONE };
    pub const VISIBLE: Doubts = Doubts { visible: true, ..Doubts::NONE };
    pub const OPAQUE: Doubts = Doubts { opaque: true, ..Doubts::NONE };
    /// Nothing that hides it is certain to hide it.
    pub const SHOWN: Doubts = Doubts { displayed: true, visible: true, opaque: true, ..Doubts::NONE };

    pub const fn or(self, other: Doubts) -> Doubts {
        Doubts {
            draws: self.draws || other.draws,
            paints: self.paints || other.paints,
            colored: self.colored || other.colored,
            displayed: self.displayed || other.displayed,
            visible: self.visible || other.visible,
            opaque: self.opaque || other.opaque,
        }
    }

    /// The doubts of an element with the styles of [`PossibleSheet::css`].
    pub fn of(custom_property: impl Fn(&str) -> bool) -> Doubts {
        MARKS.iter().filter(|(name, _)| custom_property(name)).fold(Doubts::NONE, |all, (_, one)| all.or(*one))
    }

    fn marks(self) -> impl Iterator<Item = &'static str> {
        MARKS.iter().filter(move |(_, one)| self.or(*one) == self).map(|(name, _)| *name)
    }
}

/// The look of `html`, `body` and `#root`, which are no elements of the tree.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct PageDoubts {
    pub doubts: Doubts,
    /// Its background color is not certain.
    pub background: bool,
}

pub struct PossibleSheet {
    /// The styles for the engine.
    pub css: String,
    pub page: PageDoubts,
}

/// The styles that an element may have on some device.
pub fn possible_styles(css: &str) -> PossibleSheet {
    let css = text::strip_comments(css);
    let mut sheet = Sheet { css: &css, colors: HashMap::new(), page: PageDoubts::default(), backgrounds: BTreeSet::new() };
    sheet.read_colors((0, css.len()), false, false);
    let mut out = String::with_capacity(css.len() + 400);
    // A box says nothing about the boxes in it.
    for (mark, _) in MARKS {
        out.extend(["@property ", mark, "{syntax:'*';inherits:false}"]);
    }
    sheet.block((0, css.len()), Place::default(), &mut out);
    // Two boxes of the page can have two colors.
    let one_box = match sheet.backgrounds.iter().next() {
        Some(selector) => sheet.backgrounds.len() == 1 && PAGE_BOXES.contains(&selector.as_str()),
        None => true,
    };
    sheet.page.doubts.draws |= sheet.page.background && !one_box;
    PossibleSheet { css: out, page: sheet.page }
}

/// The doubts about an element with this `style` attribute. What is certain in it, the engine computes.
pub fn inline_doubts(style: &str) -> Doubts {
    let style = text::strip_comments(style);
    split_declarations(&style).into_iter().filter_map(declaration).fold(Doubts::default(), |all, (name, value, important)| {
        // What is inside can use a custom property.
        let says = if name.starts_with("--") { Says::Maybe(Doubts::DRAWS) } else { says(&name, value) };
        match says {
            Says::Nothing | Says::Certain(None) => all,
            Says::Certain(Some(_)) if !important => all,
            Says::Certain(Some(doubt)) | Says::Maybe(doubt) => all.or(doubt),
        }
    })
}

const PAGE_BOXES: [&str; 4] = [":root", "html", "body", "#root"];

#[derive(Clone, Copy, Default)]
struct Place<'a> {
    conditional: bool,
    /// The selector, when it can match a box of the page.
    page: Option<&'a str>,
}

struct Sheet<'a> {
    css: &'a str,
    /// The custom properties that are one certain color everywhere. None: this name is something else, too.
    colors: HashMap<String, Option<&'a str>>,
    page: PageDoubts,
    /// The selectors that give the page a background.
    backgrounds: BTreeSet<String>,
}

impl<'a> Sheet<'a> {
    fn read_colors(&mut self, (start, end): (usize, usize), everywhere: bool, conditional: bool) {
        for item in split_body(self.css.as_bytes(), start, end) {
            match item {
                BodyItem::Decl(start, end) => {
                    let Some((name, value, _)) = declaration(&self.css[start..end]) else { continue };
                    if name.starts_with("--") {
                        let color = (everywhere && !conditional && color_alpha(&text::lower(value)).is_some()).then_some(value);
                        self.colors.entry(name).and_modify(|old| *old = None).or_insert(color);
                    }
                }
                BodyItem::Rule { prelude: (start, end), body } => {
                    let prelude = text::trim(&self.css[start..end]);
                    if let Some(name) = prelude.strip_prefix("@property") {
                        self.colors.insert(text::trim(name).to_owned(), None);
                    }
                    let everywhere = if prelude.starts_with('@') {
                        everywhere
                    } else {
                        prelude.split(',').all(|one| [":root", "html", ":host"].contains(&text::trim(one)))
                    };
                    match at_rule(prelude) {
                        At::Data => {}
                        at => self.read_colors(body, everywhere, conditional || at == At::Condition),
                    }
                }
            }
        }
    }

    fn block(&mut self, (start, end): (usize, usize), place: Place<'a>, out: &mut String) {
        for item in split_body(self.css.as_bytes(), start, end) {
            match item {
                BodyItem::Decl(start, end) => self.declaration(&self.css[start..end], place, out),
                BodyItem::Rule { prelude: (start, end), body } => {
                    let prelude = text::trim(&self.css[start..end]);
                    let at = at_rule(prelude);
                    if at == At::Data {
                        continue;
                    }
                    let mut conditional = place.conditional || at == At::Condition;
                    if prelude.starts_with('@') {
                        out.push_str(if at == At::Condition { "@media all" } else { prelude });
                    } else {
                        let (selector, certain) = without_states(prelude);
                        conditional |= !certain;
                        out.push_str(&selector);
                    }
                    out.push('{');
                    let page = if prelude.starts_with('@') {
                        place.page
                    } else if !can_be_page(prelude, place.page.is_some()) {
                        None
                    } else if prelude.starts_with('&') {
                        place.page
                    } else {
                        Some(prelude)
                    };
                    self.block(body, Place { conditional, page }, out);
                    out.push('}');
                }
            }
        }
    }

    fn declaration(&mut self, item: &str, Place { conditional, page }: Place, out: &mut String) {
        let rule = text::trim(item);
        if rule.starts_with('@') {
            // `@layer a, b;`. Any other one can bring styles from somewhere else.
            self.page.doubts.draws |= !["@layer", "@charset", "@namespace"].iter().any(|name| rule.starts_with(name));
            out.push_str(rule);
            out.push(';');
            return;
        }
        let Some((name, value, important)) = declaration(item) else { return };
        let value = variable(value).and_then(|name| self.colors.get(name).copied().flatten()).unwrap_or(value);
        let is_background = matches!(name.as_str(), "background" | "background-color");
        if let (true, Some(selector)) = (is_background, page) {
            // `inside`: `&` is the box around it, which is not known here.
            let boxes = text::split_top_level(selector, b',').into_iter().filter(|one| can_be_page(one, true));
            self.backgrounds.extend(boxes.map(|one| text::trim(&one).to_ascii_lowercase().replace(":root", "html")));
        }
        let keep = |out: &mut String, value: &str, important: bool| {
            for part in [name.as_str(), ":", value, if important { "!important;" } else { ";" }] {
                out.push_str(part);
            }
        };
        let doubt = match says(&name, value) {
            Says::Nothing => return,
            Says::Certain(None) if !conditional => return keep(out, value, important),
            // It takes away what another rule shows.
            Says::Certain(None) => {
                self.page.background |= is_background && page.is_some();
                return;
            }
            Says::Certain(Some(_)) if !conditional && !important => return keep(out, value, false),
            // It loses to the same rules as the real color.
            Says::Maybe(Doubts::COLORED) if !conditional && !important => return keep(out, "#000", false),
            Says::Certain(Some(doubt)) | Says::Maybe(doubt) => doubt,
        };
        if name == "content" {
            // Without one, the box before or after the element is not there.
            return keep(out, "'x'", true);
        }
        // An element would take the mark of the page over.
        if !page.is_some_and(is_only_page) {
            for mark in doubt.marks() {
                out.push_str(mark);
                out.push_str(":1!important;");
            }
        }
        if page.is_some() {
            if is_background {
                self.page.background = true;
                // `background` can be a picture.
                self.page.doubts.draws |= name == "background" && says(&name, value) == Says::Maybe(doubt);
            } else {
                self.page.doubts = self.page.doubts.or(doubt);
            }
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum At {
    /// The device decides whether what is in it holds. Also a rule that nobody knows here.
    Condition,
    /// A style rule, or a rule that only groups others.
    Group,
    /// Its block has no styles of elements.
    Data,
}

fn at_rule(prelude: &str) -> At {
    let low = prelude.to_ascii_lowercase();
    let Some(rest) = low.strip_prefix('@') else { return At::Group };
    let end = rest.find(|c: char| !(c.is_ascii_alphanumeric() || c == '-')).unwrap_or(rest.len());
    match (&rest[..end], text::trim(&rest[end..])) {
        ("media", "all" | "screen" | "print") | ("layer", _) => At::Group,
        // The engine answers this one for itself.
        ("supports", condition)
            if ["(-bake-native:true)", "not(-bake-native:true)"].contains(&condition.replace(char::is_whitespace, "").as_str()) =>
        {
            At::Group
        }
        ("keyframes" | "-webkit-keyframes" | "font-face" | "property" | "counter-style" | "page" | "font-feature-values", _) => At::Data,
        _ => At::Condition,
    }
}

/// What each selector of a list says about the element itself, without the elements around it.
fn subjects(list: &str) -> Vec<String> {
    let subject = |one: &String| {
        let one = text::trim(one);
        let (mut start, mut depth, mut quote, mut skip) = (0, 0, None, false);
        for (i, c) in one.char_indices() {
            match (c, quote) {
                _ if skip => skip = false,
                ('\\', _) => skip = true,
                (_, Some(end)) => quote = (c != end).then_some(end),
                ('"' | '\'', None) => quote = Some(c),
                ('(' | '[', None) => depth += 1,
                (')' | ']', None) => depth -= 1,
                (' ' | '\t' | '\n' | '>' | '+' | '~', None) if depth == 0 => start = i + 1,
                _ => {}
            }
        }
        one[start..].to_ascii_lowercase()
    };
    text::split_top_level(list, b',').iter().map(subject).collect()
}

/// Whether a selector can match `html`, `body` or `#root`. Also true when unsure. `inside`: `&` can be one of them.
fn can_be_page(list: &str, inside: bool) -> bool {
    /// What belongs to an element, and the states that only a control has.
    const OTHERS: [&str; 9] =
        ["before", "after", "first-line", "first-letter", "focus", "focus-visible", "disabled", "enabled", "checked"];
    const ENDS: [char; 5] = ['.', '#', '[', ':', '('];
    subjects(list).iter().any(|subject| {
        let (name, mut rest) = subject.split_at(subject.find(ENDS).unwrap_or(subject.len()));
        match name {
            "" | "*" | "html" | "body" => {}
            "&" if inside => {}
            _ if name.contains(['\\', '|']) => return true,
            _ => return false,
        }
        let named = !matches!(name, "" | "*") || subject.contains(":root") || subject.contains("#root");
        while let Some(kind) = rest.chars().next() {
            let (name, next) = rest[1..].split_at(rest[1..].find(ENDS).unwrap_or(rest.len() - 1));
            rest = next;
            match kind {
                // The others have no class and no attribute here.
                '.' | '[' => return named,
                '#' if name == "root" => {}
                '#' => return name.contains('\\'),
                ':' if name.is_empty() || OTHERS.contains(&name) => return false,
                ':' if next.starts_with('(') => {
                    let Some(end) = text::matching_paren(next.as_bytes(), 0) else { return true };
                    if matches!(name, "is" | "where") && !can_be_page(&next[1..end], inside) {
                        return false;
                    }
                    rest = &next[end + 1..];
                }
                ':' => {}
                _ => return true,
            }
        }
        true
    })
}

/// Whether a selector matches nothing but `html`, `body` and `#root`.
fn is_only_page(list: &str) -> bool {
    subjects(list).iter().all(|subject| {
        PAGE_BOXES.iter().any(|name| {
            subject.strip_prefix(name).is_some_and(|rest| !rest.starts_with(|c: char| c.is_ascii_alphanumeric() || c == '-' || c == '_'))
        })
    })
}

/// The selector without the states in it, so it matches whatever it can match in one of them. False: it had some.
///
/// Only what the tree alone decides is certain. Any other name is a state, also one that nobody knows here.
fn without_states(selector: &str) -> (String, bool) {
    const ANY: &str = ":not(#--bake-nothing)";
    const CERTAIN: [&str; 13] = ["root", "host", "empty", "first-child", "last-child", "only-child", "first-of-type", "last-of-type",
        "only-of-type", "before", "after", "first-line", "first-letter"];
    let (mut out, mut certain) = (String::with_capacity(selector.len()), true);
    let (mut rest, mut inside, mut quote) = (selector, false, None);
    while let Some(c) = rest.chars().next() {
        let mut end = c.len_utf8();
        match (c, quote) {
            ('\\', _) => end += rest[1..].chars().next().map_or(0, char::len_utf8),
            (_, Some(close)) => quote = (c != close).then_some(close),
            ('"' | '\'', None) => quote = Some(c),
            ('[' | ']', None) => inside = c == '[',
            (':', None) if !inside => {
                let name_at = if rest[1..].starts_with(':') { 2 } else { 1 };
                let name_end = rest[name_at..]
                    .find(|c: char| !(c.is_ascii_alphanumeric() || c == '-'))
                    .map_or(rest.len(), |n| name_at + n);
                let name = rest[name_at..name_end].to_ascii_lowercase();
                end = name_end;
                let mut args = None;
                if rest[name_end..].starts_with('(') {
                    let Some(close) = text::matching_paren(rest.as_bytes(), name_end) else { return (ANY.to_owned(), false) };
                    args = Some(without_states(&rest[name_end + 1..close]));
                    end = close + 1;
                }
                let known = name_at == 2
                    || match &args {
                        Some((inner, sure)) if matches!(name.as_str(), "is" | "where" | "has") => {
                            out.push_str(&format!("{}({inner})", &rest[..name_end]));
                            certain &= sure;
                            rest = &rest[end..];
                            continue;
                        }
                        // Without the state, a `:not()` would match less.
                        Some((_, sure)) => *sure && (name == "not" || name.starts_with("nth-")),
                        None => CERTAIN.contains(&name.as_str()),
                    };
                if !known {
                    out.push_str(ANY);
                    certain = false;
                    rest = &rest[end..];
                    continue;
                }
            }
            _ => {}
        }
        out.push_str(&rest[..end]);
        rest = &rest[end..];
    }
    (out, certain)
}

fn declaration(item: &str) -> Option<(String, &str, bool)> {
    let (name, value) = item.split_once(':')?;
    let name = text::trim(name);
    let name = if name.starts_with("--") { name.to_owned() } else { name.to_ascii_lowercase() };
    let (value, important) = split_important(text::trim(value));
    Some((name, value, important))
}

/// The name in a value that is one `var(--name)` and nothing else.
fn variable(value: &str) -> Option<&str> {
    let name = text::trim(value.strip_prefix("var(")?.strip_suffix(')')?);
    (name.starts_with("--") && name.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')).then_some(name)
}

/// What a declaration says about its element.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Says {
    /// The property shows nothing by itself, and hides nothing that [`Doubts`] need.
    Nothing,
    /// The engine computes the same on every device: a value that shows nothing (None), or one that can show this.
    Certain(Option<Doubts>),
    /// It may be this.
    Maybe(Doubts),
}

/// No answer rests on what these set. What has no size, is cut off or is outside of the screen counts as drawn, and a
/// letter counts in every font and size, so a size, a place or a font is no matter. A color alone draws no line. The
/// color scheme changes only colors that are not certain anyway. A shape of an SVG counts in every color.
///
/// A name that is not here, also one that the engine gets later, may draw.
const NOTHING: &[&str] = &[
    "accent-color", "align-content", "align-items", "align-self", "anchor-name", "appearance", "aspect-ratio",
    "background-clip", "background-position", "background-repeat", "background-size", "block-size",
    "border-block-color", "border-block-end-color", "border-block-start-color", "border-bottom-color",
    "border-bottom-left-radius", "border-bottom-right-radius", "border-color", "border-end-end-radius",
    "border-end-start-radius", "border-inline-color", "border-inline-end-color", "border-inline-start-color",
    "border-left-color", "border-radius", "border-right-color", "border-start-end-radius", "border-start-start-radius",
    "border-top-color", "border-top-left-radius", "border-top-right-radius", "bottom", "box-orient", "box-sizing",
    "color-scheme", "column-gap", "cursor", "direction", "field-sizing", "fill", "fill-opacity", "flex", "flex-basis",
    "flex-direction", "flex-flow", "flex-grow", "flex-shrink", "flex-wrap", "font", "font-family",
    "font-feature-settings", "font-size", "font-smooth", "font-smoothing", "font-style", "font-synthesis",
    "font-synthesis-style", "font-synthesis-weight", "font-variant-numeric", "font-variation-settings", "font-weight",
    "gap", "grid-area", "grid-auto-columns", "grid-auto-flow", "grid-auto-rows", "grid-column", "grid-column-end",
    "grid-column-gap", "grid-column-start", "grid-gap", "grid-row", "grid-row-end", "grid-row-gap", "grid-row-start",
    "grid-template", "grid-template-areas", "grid-template-columns", "grid-template-rows", "height", "inline-size",
    "inset", "inset-block", "inset-block-end", "inset-block-start", "inset-inline", "inset-inline-end",
    "inset-inline-start", "isolation", "justify-content", "justify-items", "justify-self", "left", "letter-spacing",
    "line-clamp", "line-height", "margin", "margin-after", "margin-before", "margin-block", "margin-block-end",
    "margin-block-start", "margin-bottom", "margin-end", "margin-inline", "margin-inline-end", "margin-inline-start",
    "margin-left", "margin-right", "margin-start", "margin-top", "max-block-size", "max-height", "max-inline-size",
    "max-width", "min-block-size", "min-height", "min-inline-size", "min-width", "object-fit", "object-position", "order",
    "osx-font-smoothing", "outline-color", "outline-offset", "overflow", "overflow-wrap", "overflow-x", "overflow-y",
    "padding", "padding-block", "padding-block-end", "padding-block-start", "padding-bottom", "padding-end",
    "padding-inline", "padding-inline-end", "padding-inline-start", "padding-left", "padding-right", "padding-start",
    "padding-top", "place-content", "place-items", "place-self", "pointer-events", "position", "position-anchor",
    "position-try-fallbacks", "right", "rotate", "row-gap", "scale", "scroll-margin", "scroll-margin-block",
    "scroll-margin-block-end", "scroll-margin-block-start", "scroll-margin-bottom", "scroll-margin-inline",
    "scroll-margin-inline-end", "scroll-margin-inline-start", "scroll-margin-left", "scroll-margin-right",
    "scroll-margin-top", "scroll-padding", "scroll-padding-block", "scroll-padding-block-end",
    "scroll-padding-block-start", "scroll-padding-bottom", "scroll-padding-inline", "scroll-padding-inline-end",
    "scroll-padding-inline-start", "scroll-padding-left", "scroll-padding-right", "scroll-padding-top", "stroke",
    "stroke-opacity", "stroke-width", "tab-size", "tap-highlight-color", "text-align", "text-indent", "text-overflow",
    "text-rendering", "text-size-adjust", "text-transform", "text-underline-offset", "text-wrap", "top", "touch-action",
    "transform", "transform-origin", "transition-delay", "transition-timing-function", "translate", "unicode-bidi",
    "white-space", "width", "word-break", "word-wrap", "z-index",
];

/// A part of a border or an outline that can draw a line: a width, a style, or both.
fn is_line(name: &str) -> bool {
    let Some(rest) = name.strip_prefix("border").or_else(|| name.strip_prefix("outline")) else { return false };
    let rest = rest.strip_suffix("-width").or_else(|| rest.strip_suffix("-style")).unwrap_or(rest);
    matches!(rest, "" | "-top" | "-right" | "-bottom" | "-left")
        || ["-block", "-inline"].iter().any(|axis| matches!(rest.strip_prefix(axis), Some("" | "-start" | "-end")))
}

fn says(name: &str, value: &str) -> Says {
    use Says::{Certain, Maybe, Nothing};
    let name = ["-webkit-", "-moz-"].iter().find_map(|prefix| name.strip_prefix(prefix)).unwrap_or(name);
    // `var()` is not known here, so nobody uses one.
    if name.starts_with("--") || NOTHING.contains(&name) {
        return Nothing;
    }
    let low = text::lower(value);
    let words = text::components(&low);
    let is = |one_of: &[&str]| one_of.contains(&low.as_str());
    let has_none = || words.iter().any(|word| word == "none" || word == "hidden");
    let unless = |hides: bool, doubt: Doubts| if hides { Certain(None) } else { Maybe(doubt) };
    match name {
        "display" if is(&["none"]) => Certain(None),
        "display" if is(&["flex", "block", "grid", "inline", "inline-block", "inline-flex", "inline-grid", "flow-root", "-webkit-box"]) => {
            Certain(Some(Doubts::DISPLAYED))
        }
        // The opacity of a box that is not there hides nothing.
        "display" if is(&["contents"]) => Maybe(Doubts::DISPLAYED.or(Doubts::OPAQUE)),
        "visibility" if is(&["hidden", "collapse"]) => Certain(None),
        "visibility" if is(&["visible"]) => Certain(Some(Doubts::VISIBLE)),
        "visibility" => Maybe(Doubts::VISIBLE),
        "opacity" => match text::dimension(&low) {
            Some((0.0, unit)) if unit.is_empty() || unit == "%" => Certain(None),
            Some((_, unit)) if unit.is_empty() || unit == "%" => Certain(Some(Doubts::OPAQUE)),
            _ => Maybe(Doubts::OPAQUE),
        },
        "content" if is(&["none", "normal"]) => Certain(None),
        "content" if is_plain_text(value) => Certain(Some(Doubts::PAINTS)),
        "content" => Maybe(Doubts::PAINTS),
        "color" => match color_alpha(&low) {
            Some(0.0) => Certain(None),
            Some(_) => Certain(Some(Doubts::COLORED)),
            _ => Maybe(Doubts::COLORED),
        },
        // `0 0` is how a minifier writes `none`.
        "background" if is(&["none", "0 0"]) => Certain(None),
        "background" | "background-color" => match color_alpha(&low) {
            Some(0.0) => Certain(None),
            Some(_) => Certain(Some(Doubts::PAINTS)),
            _ => Maybe(Doubts::PAINTS),
        },
        "background-image" | "border-image" | "border-image-source" => unless(is(&["none"]), Doubts::PAINTS),
        "box-shadow" | "text-shadow" => unless(is(&["none"]) || is_clear_shadow(&low), Doubts::PAINTS),
        "text-decoration" | "text-decoration-line" => unless(is(&["none"]), Doubts::PAINTS),
        "animation" | "animation-name" | "filter" | "backdrop-filter" | "list-style" | "list-style-type" | "list-style-image" => {
            unless(is(&["none"]), Doubts::DRAWS)
        }
        "transition" | "transition-property" => unless(is(&["none"]), Doubts::SHOWN),
        "transition-duration" => unless(is(&["0s", "0ms"]), Doubts::SHOWN),
        _ if is_line(name) => {
            let hides = if name.ends_with("-width") {
                !words.is_empty() && words.iter().all(|word| is_zero(word))
            } else if name.ends_with("-style") {
                !words.is_empty() && words.iter().all(|word| word == "none" || word == "hidden")
            } else {
                !low.contains("var(") && (has_none() || words.iter().any(|word| is_zero(word)))
            };
            unless(hides, Doubts::PAINTS)
        }
        _ => Maybe(Doubts::DRAWS),
    }
}

/// A text in quotes, without an escape.
fn is_plain_text(value: &str) -> bool {
    let quote = value.chars().next().filter(|c| matches!(c, '"' | '\''));
    quote.is_some_and(|quote| {
        value.len() > 1 && value.ends_with(quote) && !value[1..value.len() - 1].contains([quote, '\\'])
    })
}

fn is_zero(word: &str) -> bool {
    text::dimension(word).is_some_and(|(number, unit)| number == 0.0 && unit != "%")
}

/// The opacity of a color that is the same on every device: written in numbers, or one of the named ones.
fn color_alpha(low: &str) -> Option<f64> {
    const FUNCTIONS: [&str; 9] = ["rgb", "rgba", "hsl", "hsla", "hwb", "lab", "lch", "oklab", "oklch"];
    let certain = low.starts_with('#')
        || low == "transparent"
        || named_colors().contains_key(low)
        || text::function(low).is_some_and(|(name, args)| {
            FUNCTIONS.contains(&name.as_str())
                && args.split([' ', ',', '/']).filter(|part| !part.is_empty()).all(|part| text::dimension(part).is_some())
        });
    parse_color(low, ColorScheme::Light).filter(|_| certain).map(|color| color.a.max(0.0))
}

/// `0 0 #0000`, also some of them.
fn is_clear_shadow(low: &str) -> bool {
    text::split_top_level(low, b',').iter().all(|shadow| {
        let words = text::components(shadow);
        words.len() > 2 && words.iter().all(|word| word == "inset" || text::dimension(word).is_some() || color_alpha(word) == Some(0.0))
            && words.iter().any(|word| color_alpha(word) == Some(0.0))
    })
}

#[cfg(test)]
#[path = "can_draw_tests.rs"]
mod tests;
