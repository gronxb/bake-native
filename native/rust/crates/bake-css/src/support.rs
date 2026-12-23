//! Fail closed: what the native engine supports in CSS, as data.
//!
//! The parser and cascade are lenient for web compatibility: they accept many values and then
//! approximate them (`display: table` lays out as a block, ...). Every such input is a rule here,
//! and the lint ([`crate::lint`]) reports it as a build error with the rule's id, why it is not
//! supported and what to write instead. The docs' support
//! list (docs/content/docs/reference/support.mdx) is generated from [`RULES`], [`rule_targets`] and
//! [`accepted_values`] (`bake-css-lint --supported-features`, tools/native-support.ts; `pnpm check`
//! fails when the page differs: run `pnpm support-list`).
//!
//! When a feature becomes supported on every native host, delete its rule (and its fixture in
//! tests/fail-closed): the lint then accepts it and the generated docs list it.

use crate::lengths;
use crate::properties::{self, Prop};
use crate::text;

mod rules;
pub use rules::{RULES, Rule};

pub fn rule(id: &str) -> &'static Rule {
    RULES.iter().find(|r| r.id == id).unwrap_or_else(|| panic!("no rule {id}"))
}

/// The diagnostic text: "<what> is not supported on native targets: <why>. Instead: <instead>
/// (<id>)".
pub fn message(rule: &Rule, what: &str) -> String {
    format!("{what} is not supported on native targets: {}. Instead: {} ({}).", rule.why, rule.instead, rule.id)
}

pub(crate) fn overlay_attribute(name: &str) -> bool {
    name.eq_ignore_ascii_case("popover") || name.eq_ignore_ascii_case("popovertarget")
}

/// Interaction pseudo-classes the core matches from raw host input.
pub const INTERACTION_PSEUDOS: [&str; 5] = ["hover", "focus", "focus-visible", "focus-within", "active"];

/// Targets whose host feeds the core's input contract (`PointerInput`, `Key` to the core's
/// focus, the schema README's "Input contract"): interaction pseudo-classes match there.
pub const INPUT_TARGETS: [&str; 4] = ["windows", "mac", "ios", "android"];

/// Targets whose host does not draw `filter: blur()` / `drop-shadow()` on every OS version it
/// supports (now empty: every host draws them across all supported OS versions, including Android
/// API 28–30 via `bake-core::paint_effects` software rasterization).
pub const EFFECTS_PENDING_TARGETS: [&str; 0] = [];

/// Native targets that do not lay out `direction: rtl` yet (now empty: every native text backend
/// shapes right-to-left paragraphs through [`bake_text`'s `shape_directed`]).
pub const RTL_PENDING_TARGETS: [&str; 0] = [];

/// Native targets whose host does not render `backdrop-filter: blur(...)` yet.
pub const BACKDROP_BLUR_PENDING_TARGETS: [&str; 0] = [];

/// The Android API level where `RenderEffect` was introduced (`filter: blur()` / `drop-shadow()`
/// are now software-rasterized via `bake-core::paint_effects` on every supported API level, 28+).
pub const ANDROID_RENDER_EFFECT_SDK: u32 = 31;

/// The Android host's own minSdk: an app's minSdk when its bake.config.ts does not set one.
pub const ANDROID_DEFAULT_MIN_SDK: u32 = 28;

/// Whether rule `id` holds on `target` for an Android app whose minSdk is `android_min_sdk`.
pub fn rule_applies(_id: &str, _target: Option<&str>, _android_min_sdk: u32) -> bool {
    true
}

/// Every native target `bake build` checks.
pub const NATIVE_TARGETS: [&str; 4] = ["ios", "android", "mac", "windows"];

/// The native targets a rule applies to (where it is a build error). Most rules hold on every
/// native target; the host rules only where that host does not draw the feature yet. The docs'
/// target table (tools/native-support.ts) is generated from this.
pub fn rule_targets(id: &str) -> &'static [&'static str] {
    match id {
        "css-effects-host" => &EFFECTS_PENDING_TARGETS,
        "css-direction" | "css-inline-bidi" => &RTL_PENDING_TARGETS,
        _ => &NATIVE_TARGETS,
    }
}

/// Whether a `clip-path` value is an empty `inset(...)` rectangle (e.g. Tailwind's `.sr-only`
/// `clip-path: inset(50%)`), where `top + bottom >= 100%` or `left + right >= 100%`.
pub(crate) fn clip_path_is_empty_inset(value: &str) -> bool {
    let Some((name, args)) = text::function(value) else { return false };
    if name != "inset" {
        return false;
    }
    let parts = text::split_spaces(args);
    if parts.is_empty() || parts.len() > 4 {
        return false;
    }
    let mut pcts = [0.0f64; 4];
    for (i, part) in parts.iter().enumerate() {
        let p = text::lower(part);
        if let Some(num_s) = p.strip_suffix('%') {
            let Some(v) = crate::lengths::parse_number(num_s) else { return false };
            pcts[i] = v;
        } else if crate::lengths::lin(&p).is_some_and(|l| l.is_zero()) {
            pcts[i] = 0.0;
        } else {
            return false;
        }
    }
    let (top, right, bottom, left) = match parts.len() {
        1 => (pcts[0], pcts[0], pcts[0], pcts[0]),
        2 => (pcts[0], pcts[1], pcts[0], pcts[1]),
        3 => (pcts[0], pcts[1], pcts[2], pcts[1]),
        _ => (pcts[0], pcts[1], pcts[2], pcts[3]),
    };
    top + bottom >= 100.0 || left + right >= 100.0
}

/// A `filter` value with a function native does not draw.
fn has_unsupported_filter(value: &str) -> bool {
    let len = |t: &str| crate::lengths::parse_math_len(t).filter(|e| !e.has_pct()).map(|_| 0.0);
    let col = |t: &str| crate::colors::parse(t).map(|_| crate::types::Rgba::rgb(0.0, 0.0, 0.0));
    crate::effects::filters(value, &len, &col, crate::types::Rgba::rgb(0.0, 0.0, 0.0))
        .is_some_and(|ops| ops.iter().any(|o| !o.is_supported()))
}

const TABLE_DISPLAYS: [&str; 10] = [
    "table", "inline-table", "table-row", "table-cell", "table-row-group", "table-header-group", "table-footer-group",
    "table-column", "table-column-group", "table-caption",
];
const BAD_UNITS: [&str; 18] = [
    "ch", "ex", "cap", "ic", "lh", "rlh", "cqw", "cqh", "cqi", "cqb", "cqmin", "cqmax", "rch", "rex", "rcap", "ric", "vb", "vi",
];

pub(crate) fn is_bad_unit(unit: &str) -> bool {
    BAD_UNITS.contains(&unit)
}

/// Check names before expansion or var() substitution. Even an unresolved variable or
/// CSS-wide reset cannot enable an unsupported property. The support list uses this same gate.
pub(crate) fn property_rule(name: &str) -> Option<&'static str> {
    let name = name.strip_prefix("-webkit-").unwrap_or(name);
    let id = match name {
        "user-select" | "caret-color" | "float" => "css-property",
        "mask-type" => return None,
        "mask" => "css-mask",
        n if n.starts_with("mask-") => "css-mask",
        "mix-blend-mode" => "css-mix-blend-mode",
        "border-collapse" | "border-spacing" | "caption-side" | "table-layout" => "css-table",
        "list-style" => "css-list-style",
        n if n.starts_with("list-style-") => "css-list-style",
        "vertical-align" => "css-vertical-align",
        _ => return None,
    };
    Some(id)
}

/// The unsupported input in one parsed longhand declaration (`value` already parses), if any.
/// `target`: the native target being built (None: checks that hold for every target).
pub fn check_longhand(prop: Prop, value: &str, _target: Option<&str>) -> Option<(&'static str, String)> {
    let t = text::lower(text::trim(value));
    if let Some(id) = property_rule(prop.name()) {
        return Some((id, format!("{}: {value}", prop.name())));
    }
    if properties::wide(&t).is_some() {
        return None;
    }
    let name = prop.name();
    let decl = || format!("`{name}: {}`", text::trim(value));
    if let Some(unit) = bad_unit(&t) {
        return Some(("css-unit", format!("the unit `{unit}` (in {})", decl())));
    }
    if t.contains("display-p3") {
        return Some(("css-color-p3", decl()));
    }
    use Prop as P;
    let words = text::split_spaces(&t);
    let id = match prop {
        P::Display => {
            let joined = words.join(" ");
            if matches!(joined.as_str(), "inline" | "inline flow") || words.contains(&"list-item") {
                "css-display"
            } else if TABLE_DISPLAYS.contains(&joined.as_str()) {
                "css-display-table"
            } else if joined.starts_with("ruby") {
                "css-display-ruby"
            } else if joined == "flow-root" || joined == "inline flow-root" {
                "css-display-flow-root"
            } else if joined == "-webkit-box" || joined == "-webkit-inline-box" {
                "css-display-legacy-box"
            } else {
                return None;
            }
        }
        P::OverflowX | P::OverflowY => match t.as_str() {
            "overlay" | "-webkit-paged-x" | "-webkit-paged-y" => "css-overflow-alias",
            _ => return None,
        },
        P::AlignItems | P::AlignSelf | P::AlignContent | P::JustifyContent | P::JustifyItems | P::JustifySelf
            if words.len() > 1 && words.contains(&"legacy") =>
        {
            "css-align-value"
        }
        P::AlignItems | P::AlignSelf | P::JustifyItems | P::JustifySelf if t.starts_with("space-") || t.contains(" space-") => {
            "css-align-value"
        }
        // `align-content: [first] baseline` packs like `start` (as in Chrome).
        P::AlignContent if t.contains("last") => "css-align-value",
        P::JustifyContent if t.contains("baseline") => "css-align-value",
        P::BorderTopStyle | P::BorderRightStyle | P::BorderBottomStyle | P::BorderLeftStyle
            if !matches!(t.as_str(), "none" | "hidden" | "solid") =>
        {
            "css-border-style"
        }
        P::BorderTopLeftRadius | P::BorderTopRightRadius | P::BorderBottomRightRadius | P::BorderBottomLeftRadius
            if words.len() == 2 && words[0] != words[1] =>
        {
            "css-border-radius-elliptical"
        }
        P::TextDecorationLine if words.iter().any(|w| !matches!(*w, "none" | "underline" | "line-through")) => "css-text-decoration",
        P::TextTransform if t == "full-width" || t == "full-size-kana" => "css-text-transform",
        P::TextAlign if t == "justify" => "css-text-justify",
        P::FontStyle if t.starts_with("oblique") => "css-font-style-oblique",
        // Paint effects.
        P::OutlineStyle if !matches!(t.as_str(), "none" | "solid" | "dashed" | "dotted") => "css-outline-style",
        P::Filter if has_unsupported_filter(value) => "css-filter-function",
        P::Appearance if !matches!(t.as_str(), "none" | "auto" | "button") => "css-appearance",
        P::Cursor if !matches!(
            t.as_str(),
            "auto" | "default" | "pointer" | "text" | "not-allowed"
            | "grab" | "grabbing" | "crosshair"
            | "col-resize" | "row-resize" | "ew-resize" | "ns-resize"
            | "none" | "copy" | "alias" | "context-menu"
        ) => "css-cursor",
        P::FontVariantNumeric
            if properties::parse_font_variant_numeric(&t).is_some_and(|v| v.has_unsupported_native()) =>
        {
            "css-font-variant-numeric"
        }
        // Url() paint servers (gradients) are drawn by inline SVG; context paints are not.
        P::Fill | P::Stroke
            if t.starts_with("context-")
                || words.iter().any(|w| *w == "context-fill" || *w == "context-stroke") =>
        {
            "css-svg-paint-server"
        }
        P::BackgroundRepeat | P::MaskRepeat if words.iter().any(|w| matches!(*w, "space" | "round")) => "css-background-repeat",
        P::BackgroundClip if !matches!(t.as_str(), "border-box" | "padding-box") => "css-background-clip",
        P::TabSize if lengths::parse_number(&t).is_none() => "css-tab-size",
        P::ClipPath if t != "none" && !clip_path_is_empty_inset(&t) => "css-clip-path",
        P::TextIndent if !lengths::lin(&t).is_some_and(|l| l.is_zero()) => "css-text-indent",
        P::FontFeatureSettings if t != "normal" => "css-font-feature-settings",
        P::FontVariationSettings if t != "normal" => "css-font-variation-settings",
        P::TextWrap if t == "stable" => "css-text-wrap",
        P::TextAlign if t == "-internal-th-center" => "css-value",
        // width / height: min-content, max-content and fit-content are laid out (bake-core
        // layout.rs, `css_sizing_keyword_dim`); stretch is not.
        P::Width | P::Height if matches!(t.trim_start_matches("-webkit-"), "stretch" | "fill-available") => "css-intrinsic-size",
        // min-width / max-width: min-content and max-content are measured and laid out (bake-core
        // doc.rs, `resolve_intrinsic_limits`); fit-content needs the available width.
        P::MinWidth | P::MaxWidth if matches!(t.trim_start_matches("-webkit-"), "fit-content" | "stretch" | "fill-available") => {
            "css-intrinsic-size"
        }
        P::MinHeight | P::MaxHeight
            if matches!(
                t.trim_start_matches("-webkit-"),
                "min-content" | "max-content" | "fit-content" | "stretch" | "fill-available"
            ) =>
        {
            "css-intrinsic-size"
        }
        P::FlexBasis if matches!(t.trim_start_matches("-webkit-"), "min-content" | "max-content" | "fit-content" | "stretch" | "fill-available") => {
            "css-intrinsic-size"
        }
        _ => return None,
    };
    Some((id, decl()))
}

/// A dimension token with an unsupported unit (`12ch`), outside strings and `#hex` colors.
pub(crate) fn bad_unit(t: &str) -> Option<String> {
    let b = t.as_bytes();
    let mut i = 0;
    while i < b.len() {
        let c = b[i];
        // A URL is no dimension (`url(photo-2ex.png)`).
        if b[i..].starts_with(b"url(") {
            i = text::matching_paren(b, i + 3).map_or(b.len(), |e| e + 1);
            continue;
        }
        if c == b'"' || c == b'\'' {
            i += 1;
            while i < b.len() && b[i] != c {
                if b[i] == b'\\' {
                    i += 2;
                    continue;
                }
                i += 1;
            }
            if i < b.len() {
                i += 1;
            }
            continue;
        }
        if c == b'#'
            || c.is_ascii_alphabetic()
            || c == b'_'
            || (c == b'-'
                && i + 1 < b.len()
                && (b[i + 1].is_ascii_alphabetic() || b[i + 1] == b'-' || b[i + 1] == b'_'))
        {
            // An identifier, custom property name (`--2ch`), or hex color: skip it whole.
            while i < b.len() && (b[i].is_ascii_alphanumeric() || b[i] == b'-' || b[i] == b'_' || b[i] == b'#') {
                i += 1;
            }
            continue;
        }
        if c.is_ascii_digit() || c == b'.' && i + 1 < b.len() && b[i + 1].is_ascii_digit() {
            while i < b.len() && (b[i].is_ascii_digit() || b[i] == b'.') {
                i += 1;
            }
            if i < b.len()
                && (b[i] == b'e' || b[i] == b'E')
                && i + 1 < b.len()
                && (b[i + 1].is_ascii_digit() || b[i + 1] == b'-' || b[i + 1] == b'+')
                && !b[i..].starts_with(b"ex")
            {
                i += 2;
                while i < b.len() && b[i].is_ascii_digit() {
                    i += 1;
                }
            }
            let start = i;
            while i < b.len() && b[i].is_ascii_alphabetic() {
                i += 1;
            }
            if let Ok(unit) = std::str::from_utf8(&b[start..i])
                && BAD_UNITS.contains(&unit)
            {
                return Some(unit.to_owned());
            }
            continue;
        }
        i += 1;
    }
    None
}

/// Candidate keywords for the support list and the "accepted but not supported" test: every
/// keyword some longhand parser knows, plus common CSS keywords it might start accepting.
pub const KEYWORD_CORPUS: &[&str] = &[
    "auto", "none", "normal", "inherit", "initial", "unset", "block", "inline", "inline-block", "flex", "inline-flex", "grid",
    "inline-grid", "list-item", "contents", "flow-root", "table", "inline-table", "table-row", "table-cell", "table-row-group",
    "table-header-group", "table-footer-group", "table-column", "table-column-group", "table-caption", "-webkit-box",
    "-webkit-inline-box", "-webkit-flex", "-webkit-inline-flex", "ruby", "ruby-text", "math", "block flow", "inline flow",
    "inline flow-root", "block flex", "inline flex", "block grid", "inline grid", "block flow list-item", "list-item block",
    "static", "relative", "absolute", "fixed", "sticky", "-webkit-sticky", "content-box", "border-box", "padding-box", "visible",
    "hidden", "clip", "scroll", "overlay", "-webkit-paged-x", "-webkit-paged-y", "collapse", "solid", "dashed", "dotted", "double",
    "groove", "ridge", "inset", "outset", "start", "end", "left", "right", "center", "justify", "match-parent", "-webkit-left",
    "-webkit-right", "-webkit-center", "-webkit-auto", "-internal-th-center", "justify-all", "underline", "overline",
    "line-through", "blink", "spelling-error", "grammar-error", "uppercase", "lowercase", "capitalize", "full-width",
    "full-size-kana", "nowrap", "pre", "pre-wrap", "pre-line", "break-spaces", "-webkit-nowrap", "italic", "oblique",
    "oblique 10deg", "bold", "bolder", "lighter", "row", "row-reverse", "column", "column-reverse", "wrap", "wrap-reverse",
    "stretch", "baseline", "first baseline", "last baseline", "flex-start", "flex-end", "self-start", "self-end",
    "space-between", "space-around", "space-evenly", "safe center", "unsafe center", "legacy", "legacy left", "disc", "circle",
    "square", "decimal", "decimal-leading-zero", "lower-roman", "upper-roman", "lower-greek", "lower-alpha", "lower-latin",
    "upper-alpha", "upper-latin", "armenian", "georgian", "disclosure-open", "disclosure-closed", "hebrew", "cjk-ideographic",
    "hiragana", "katakana", "hiragana-iroha", "katakana-iroha", "default", "pointer", "text", "move", "grab", "grabbing", "not-allowed",
    "crosshair", "col-resize", "row-resize", "ew-resize", "ns-resize", "copy", "alias", "context-menu", "wait", "help", "button", "textfield", "menulist", "menulist-button", "checkbox", "radio", "searchfield", "fixed", "inline-size", "size",
    "textarea", "push-button", "square-button", "listbox", "meter", "progress-bar", "slider-horizontal", "light", "dark",
    "light dark", "only light", "antialiased", "subpixel-antialiased", "currentcolor", "transparent", "context-fill", "context-stroke", "min-content", "max-content",
    "fit-content", "-webkit-fill-available", "content", "span 2", "span name", "name", "1", "0", "-1", "2", "thin", "medium",
    "thick", "xx-small", "x-small", "small", "large", "x-large", "xx-large", "xxx-large", "larger", "smaller", "auto-fill",
    "sub", "super", "text-top", "text-bottom", "middle", "top", "bottom", "dense", "row dense", "column dense", "dense row",
    "dense column", "pan-x", "pan-y", "pan-x pan-y", "isolate", "manipulation", "pinch-zoom", "pan-left", "ellipsis", "fade", "break-all", "keep-all", "break-word", "anywhere", "auto-phrase", "all", "contain",
    "horizontal", "vertical", "inline-axis", "block-axis", "visiblepainted", "painted", "fill", "stroke",
    "lining-nums", "oldstyle-nums", "proportional-nums", "tabular-nums", "slashed-zero", "ordinal", "diagonal-fractions", "stacked-fractions",
    "match-source", "alpha", "luminance",
];

/// Longhands whose value is one of a closed set of keywords (the docs list their accepted values).
pub fn keyword_properties() -> Vec<&'static str> {
    use Prop as P;
    [
        P::Display, P::Position, P::BoxSizing, P::OverflowX, P::OverflowY, P::Visibility, P::BorderTopStyle, P::TextAlign,
        P::TextDecorationLine, P::TextTransform, P::WhiteSpace, P::FontStyle, P::FlexDirection, P::FlexWrap, P::JustifyContent,
        P::AlignItems, P::AlignSelf, P::AlignContent, P::JustifyItems, P::JustifySelf, P::ListStyleType, P::Cursor, P::Appearance,
        P::ColorScheme, P::FontSynthesisWeight, P::FontSynthesisStyle, P::WebkitFontSmoothing, P::VerticalAlign, P::GridAutoFlow,
        P::TextOverflow, P::WordBreak, P::OverflowWrap, P::PointerEvents, P::UserSelect, P::TouchAction, P::Isolation, P::WebkitBoxOrient,
        P::OutlineStyle, P::BackgroundClip, P::MaskMode, P::BorderCollapse, P::CaptionSide, P::FieldSizing, P::ContainerType,
        P::FontVariantNumeric,
    ]
    .iter()
    .map(|p| p.name())
    .filter(|name| property_rule(name).is_none())
    .collect()
}

/// The corpus keywords `prop` accepts on `target` (they parse and the lint passes them): the
/// support list in the docs.
pub fn accepted_values(prop_name: &str, target: Option<&str>) -> Vec<&'static str> {
    let Some(prop) = Prop::by_name(prop_name) else { return Vec::new() };
    KEYWORD_CORPUS
        .iter()
        .copied()
        .filter(|v| properties::wide(v).is_none())
        // color-scheme ignores custom idents (as browsers do): list only the keywords.
        .filter(|v| prop != Prop::ColorScheme || text::split_spaces(v).iter().all(|w| matches!(*w, "normal" | "light" | "dark" | "only")))
        .filter(|v| properties::parse(prop, v).is_some() && check_longhand(prop, v, target).is_none())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::properties::Spec;

    /// Inputs the runtime accepts and normalizes to a different keyword are approximations. Each
    /// must be rejected by the lint or be a true alias listed here (same behavior in Chrome).
    const TRUE_ALIASES: &[(&str, &str)] = &[
        ("-webkit-flex", "flex"), ("-webkit-inline-flex", "inline-flex"), ("block flow", "block"), ("inline flow", "inline"),
        ("block flex", "flex"), ("inline flex", "inline-flex"), ("block grid", "grid"), ("inline grid", "inline-grid"),
        ("block flow list-item", "list-item"), ("list-item block", "list-item"), ("-webkit-nowrap", "nowrap"),
        ("-webkit-left", "left"), ("-webkit-right", "right"), ("-webkit-center", "center"), ("-webkit-auto", "start"),
        ("auto", "start"), ("first baseline", "baseline"), ("legacy", "normal"), ("safe center", "center"),
        ("unsafe center", "center"), ("italic", "italic"), ("-webkit-sticky", "sticky"),
        ("last baseline", "last-baseline"), ("dense", "row dense"),
        ("dense row", "row dense"), ("dense column", "column dense"),
        ("inline-axis", "horizontal"), ("block-axis", "vertical"), ("button", "auto"),
    ];

    #[test]
    fn every_approximation_is_rejected() {
        let mut silent = Vec::new();
        for &prop in Prop::ALL {
            for &v in KEYWORD_CORPUS {
                if properties::wide(v).is_some() {
                    continue;
                }
                let Some(Spec::Kw(k)) = properties::parse(prop, v) else { continue };
                if k == v || TRUE_ALIASES.contains(&(v, k.as_str())) {
                    continue;
                }
                if check_longhand(prop, v, None).is_none() {
                    silent.push(format!("{}: {v} -> {k}", prop.name()));
                }
            }
        }
        assert!(silent.is_empty(), "accepted by the runtime, approximated, and not rejected by the lint: {silent:#?}");
    }

    #[test]
    fn units_and_math() {
        assert_eq!(bad_unit("calc(100% - 2ch)").as_deref(), Some("ch"));
        assert_eq!(bad_unit("min(10ch, 20px)").as_deref(), Some("ch"));
        assert_eq!(bad_unit("1.5lh"), Some("lh".into()));
        assert_eq!(bad_unit("#1ch2ab 1e3px 2em"), None);
    }

    /// The docs' target table reads `rule_targets`: it must say where the lint rejects.
    #[test]
    fn rule_targets_match_the_lint() {
        assert!(EFFECTS_PENDING_TARGETS.is_empty());
        assert!(RTL_PENDING_TARGETS.is_empty());
        // Drawn by every host now (Android API 28+ and Windows included).
        for (prop, value) in [
            ("filter", "blur(2px)"),
            ("filter", "brightness(0.5) drop-shadow(0 1px 2px red)"),
            ("pointer-events", "none"),
            ("word-break", "break-all"),
            ("overflow-wrap", "anywhere"),
            ("box-shadow", "0 1px 2px red, inset 0 0 4px 1px blue"),
            ("text-shadow", "0 1px 2px red"),
            ("outline-style", "dashed"),
            ("filter", "brightness(0.5) grayscale(1)"),
            ("background-image", "radial-gradient(circle, red, blue)"),
            ("background-image", "conic-gradient(red, blue)"),
        ] {
            let p = Prop::by_name(prop).unwrap();
            for t in NATIVE_TARGETS {
                assert_eq!(check_longhand(p, value, Some(t)).map(|(i, _)| i), None, "{prop}: {value} on {t}");
            }
        }
    }

    #[test]
    fn rules_are_unique_and_complete() {
        let mut ids: Vec<_> = RULES.iter().map(|r| r.id).collect();
        ids.sort_unstable();
        let n = ids.len();
        ids.dedup();
        assert_eq!(ids.len(), n, "duplicate rule ids");
        for r in RULES {
            assert!(r.id.starts_with("css-") && !r.why.is_empty() && !r.instead.is_empty(), "{r:?}");
        }
    }

    #[test]
    fn cursor_values_supported_by_core_and_desktop_hosts() {
        let p = Prop::Cursor;
        for supported in [
            "auto", "default", "pointer", "text", "not-allowed",
            "grab", "grabbing", "crosshair", "col-resize", "row-resize",
            "ew-resize", "ns-resize", "none", "copy", "alias", "context-menu",
        ] {
            for t in NATIVE_TARGETS {
                assert_eq!(
                    check_longhand(p, supported, Some(t)).map(|(id, _)| id),
                    None,
                    "cursor: {supported} on {t} should be supported"
                );
            }
        }
        for unsupported in ["wait", "progress", "help", "zoom-in", "zoom-out", "move", "cell"] {
            for t in NATIVE_TARGETS {
                assert_eq!(
                    check_longhand(p, unsupported, Some(t)).map(|(id, _)| id),
                    Some("css-cursor"),
                    "cursor: {unsupported} on {t} must fail closed"
                );
            }
        }
    }

    #[test]
    fn field_sizing_accepts_fixed_and_content_only() {
        let p = Prop::FieldSizing;
        for supported in ["fixed", "content"] {
            for t in NATIVE_TARGETS {
                assert_eq!(check_longhand(p, supported, Some(t)).map(|(id, _)| id), None);
            }
        }
        assert!(crate::properties::parse(p, "auto").is_none());
    }

    #[test]
    fn tab_size_clip_path_text_indent_and_font_settings_fail_closed() {
        // tab-size: non-negative number supported; lengths fail closed
        assert!(crate::lint::lint("pre { tab-size: 4; }").is_empty());
        assert!(crate::lint::lint("pre { tab-size: 0; }").is_empty());
        assert_eq!(
            crate::lint::lint("pre { tab-size: 16px; }").into_iter().map(|d| d.id).collect::<Vec<_>>(),
            vec!["css-tab-size"]
        );

        // clip-path: none and empty inset(>=50%) supported; non-empty shapes fail closed
        assert!(crate::lint::lint(".a { clip-path: none; }").is_empty());
        assert!(crate::lint::lint(".sr { clip-path: inset(50%); }").is_empty());
        assert!(crate::lint::lint(".sr2 { clip-path: inset(50% 0 50% 0); }").is_empty());
        assert_eq!(
            crate::lint::lint(".b { clip-path: inset(10px); }").into_iter().map(|d| d.id).collect::<Vec<_>>(),
            vec!["css-clip-path"]
        );
        assert_eq!(
            crate::lint::lint(".c { clip-path: circle(50%); }").into_iter().map(|d| d.id).collect::<Vec<_>>(),
            vec!["css-clip-path"]
        );

        // text-indent: 0 supported; non-zero fails closed
        assert!(crate::lint::lint("table { text-indent: 0; }").is_empty());
        assert!(crate::lint::lint("table { text-indent: 0px; }").is_empty());
        assert_eq!(
            crate::lint::lint("p { text-indent: 16px; }").into_iter().map(|d| d.id).collect::<Vec<_>>(),
            vec!["css-text-indent"]
        );

        // font-feature-settings / font-variation-settings: normal/inherit supported; tags fail closed
        assert!(crate::lint::lint("html { font-feature-settings: var(--x, normal); font-variation-settings: var(--y, normal); }").is_empty());
        assert!(crate::lint::lint("code { font-feature-settings: inherit; font-variation-settings: inherit; }").is_empty());
        assert_eq!(
            crate::lint::lint("p { font-feature-settings: \"tnum\"; }").into_iter().map(|d| d.id).collect::<Vec<_>>(),
            vec!["css-font-feature-settings"]
        );
        assert_eq!(
            crate::lint::lint("p { font-variation-settings: \"wght\" 600; }").into_iter().map(|d| d.id).collect::<Vec<_>>(),
            vec!["css-font-variation-settings"]
        );

        // appearance: button is CSS UI 4 compat-auto (identical to auto in Chromium); others fail closed
        assert!(crate::lint::lint("button { appearance: button; }").is_empty());
        assert_eq!(
            crate::lint::lint("input { appearance: textfield; }").into_iter().map(|d| d.id).collect::<Vec<_>>(),
            vec!["css-appearance"]
        );

        // text-wrap: wrap/nowrap/balance/pretty supported; stable fails closed
        for ok in ["wrap", "nowrap", "balance", "pretty"] {
            assert!(crate::lint::lint(&format!("p {{ text-wrap: {ok}; }}")).is_empty(), "text-wrap: {ok}");
        }
        assert_eq!(
            crate::lint::lint("p { text-wrap: stable; }").into_iter().map(|d| d.id).collect::<Vec<_>>(),
            vec!["css-text-wrap"]
        );
    }
}
