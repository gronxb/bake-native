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

use crate::lengths::{self, LenSpec};
use crate::properties::{self, Prop};
use crate::text;

/// One unsupported input.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rule {
    /// Stable id, also used by `bake build --json` and `/* bake-allow <id> */`.
    pub id: &'static str,
    /// What is not supported, for the docs.
    pub what: &'static str,
    pub why: &'static str,
    pub instead: &'static str,
}

macro_rules! rules {
    ($($id:literal => $what:literal, $why:literal, $instead:literal;)+) => {
        pub const RULES: &[Rule] = &[$(Rule { id: $id, what: $what, why: $why, instead: $instead }),+];
    };
}

rules! {
    "css-property" => "properties the engine does not know", "the engine has no such property, so the declaration would be dropped",
        "a supported property, or wrap web-only declarations in @supports not (-bake-native: true)";
    "css-value" => "values that do not parse", "the engine cannot parse this value, so the declaration would be dropped",
        "a supported value (see the support list)";
    "css-not-declaration" => "text that is not a declaration", "the engine would skip it", "property: value;";
    "css-selector" => "selectors the engine cannot parse", "the whole rule would be dropped", "a supported selector";
    "css-pseudo-element" => "pseudo-elements other than ::before / ::after (::first-line, ::first-letter, ::marker, ::placeholder, ::selection, ...)",
        "native generates only ::before / ::after", "a real element";
    "css-pseudo-native-control" => "::before / ::after content in a natively drawn control (an unstyled <button>)",
        "the generated box would turn the platform button into an author-styled one", "style the button (appearance: none, a background or a border), or a real element";
    "css-appearance-select" => "appearance: none on a <select>",
        "native draws such a select as a plain box: every <option> is laid out as content and a tap opens no picker",
        "keep the platform select (style its font and colors), or a button that opens your own menu";
    "css-line-clamp" => "the standard line-clamp property", "Chromium (the reference) does not implement it yet: the web would ignore it",
        "display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: N; overflow: hidden";
    "css-line-clamp-overflow" => "-webkit-line-clamp without overflow: hidden / clip in the same rule",
        "Chromium paints the lines after the clamp below the box; native draws only the clamped lines",
        "overflow: hidden in the rule";
    "css-line-clamp-content" => "-webkit-line-clamp on a box with block-level, atomic-inline or out-of-flow children",
        "Chromium counts lines through child blocks; native clamps only the box's own text", "put the text directly in the clamped element";
    "css-text-overflow-wrap" => "text-overflow: ellipsis on text that wraps (white-space other than nowrap / pre) outside a line clamp",
        "Chromium ellipsizes every overflowing line of wrapping text; native truncates one unwrapped line or a clamp's last line",
        "white-space: nowrap, or -webkit-line-clamp";
    "css-text-overflow-inline" => "text-overflow: ellipsis or -webkit-line-clamp on an inline formatting context (inline-blocks or other atomic inlines among the text)",
        "truncation is implemented for a block of text only", "only text (and inline elements) in the truncated element";
    "css-line-clamp-align" => "-webkit-line-clamp with text-align other than start / left",
        "Chromium aligns the clamped line before it places the ellipsis (the ellipsis can end up outside the box); native aligns the cut line with its ellipsis",
        "text-align: start on the clamped element";
    "css-overflow-wrap-inline" => "overflow-wrap: break-word / anywhere (or word-break: break-word) in an inline formatting context (inline-blocks or other atomic inlines among the text)",
        "a piece wider than the line is not broken inside inline formatting contexts yet", "only text (and inline elements) in the element";
    "css-outline-style" => "outline-style other than none / solid / dashed / dotted (auto, double, groove, ridge, inset, outset)",
        "native draws only solid, dashed and dotted outlines", "outline-style: solid, dashed or dotted";
    "css-filter-function" => "filter functions other than blur() / brightness() / contrast() / grayscale() / opacity() / saturate() / drop-shadow() (sepia(), invert(), hue-rotate(), url())",
        "native implements only these color matrices, blurs and shadows: the function would be dropped",
        "the supported functions, or wrap the rule in @supports not (-bake-native: true)";
    "css-effects-host" => "filter: blur() / drop-shadow() on Android below minSdk 31",
        "Android draws them with RenderEffect (API 31), which API 29 and 30 do not have: the blur would be dropped there; the color functions are drawn on every API level",
        "raise the app's minSdk to 31 or higher (android: { minSdk: 31 } in bake.config.ts) to use them; or brightness() / contrast() / grayscale() / opacity() / saturate(), a box-shadow, or wrap the rule in @supports not (-bake-native: true)";
    "css-text-overflow-bidi" => "text-overflow: ellipsis or -webkit-line-clamp on right-to-left text",
        "the line is truncated left to right: Chromium cuts and places the ellipsis by visual order", "keep right-to-left text untruncated";
    "css-pseudo-never" => "pseudo-classes that never match on native (:visited, :lang(), :empty, :invalid, :has() on html / body / :root, ...)",
        "the engine treats them as never matching", "a class you set from state";
    "css-interaction-pseudo" => ":hover, :focus, :focus-visible, :focus-within, :active on a generated box (::before / ::after)",
        "a generated box has no interaction state of its own (the core matches these on elements)", "the pseudo-class on the element: .a:hover::before";
    "css-forgiving-selector" => ":is() / :where() with an entry the engine cannot parse",
        "the unparsable entry would be dropped silently", "remove or fix the entry";
    "css-nth-of" => ":nth-child(An+B of S)", "the `of S` filter is ignored", "a class on the elements you count";
    "css-at-rule" => "at-rules other than @media, @container, @keyframes and @supports (-bake-native)", "the engine skips them",
        "wrap web-only rules in @supports not (-bake-native: true)";
    "css-font-face-remote" => "@font-face src: url() of a remote font (http:, https:, //)", "native hosts load fonts only from the app bundle, before the first frame",
        "the font file in the app (url(./fonts/brand.woff2)): bake build bundles it";
    "css-font-face-format" => "@font-face fonts other than TrueType / OpenType / WOFF2 files (WOFF, EOT, SVG, data: URLs, tech()); on android, WOFF2 and local()",
        "native hosts register .ttf, .otf and .woff2 files (android: .ttf / .otf files only)", "a .ttf, .otf or .woff2 file in the app";
    "css-font-face-descriptor" => "@font-face descriptors other than font-family, src, font-weight, font-style, font-stretch, unicode-range, font-display, and invalid values",
        "the host would ignore the descriptor", "remove it, or wrap the rule in @supports not (-bake-native: true)";
    "css-font-face-incomplete" => "@font-face without font-family or src", "the face could never be used", "font-family and src";
    "css-supports" => "@supports conditions other than (-bake-native: true)", "native evaluates no feature queries",
        "@supports (-bake-native: true) or @supports not (-bake-native: true)";
    "css-media-feature" => "media features the engine does not evaluate", "an unknown feature evaluates to false silently",
        "width / height / orientation / aspect-ratio / resolution / prefers-color-scheme / prefers-reduced-motion / hover / pointer";
    "css-container-feature" => "@container queries other than size features (width / inline-size / height / block-size / aspect-ratio / orientation)",
        "style() / scroll-state() and unknown container features evaluate to false silently",
        "width / inline-size / height / block-size / aspect-ratio / orientation";
    "css-keyframes-property" => "@keyframes properties other than opacity, transform, translate, rotate, scale, background-color, color, border colors, outline-color, box-shadow, filter, height",
        "native does not animate the other layout properties (width, margins, padding, insets) or the rest", "animate transform / opacity, height, or the paint properties";
    "css-transition-property" => "transitions of properties other than opacity, transform, translate, rotate, scale, background-color, color, border colors, outline-color, box-shadow, filter, height (and those Chromium does not animate either)",
        "native does not animate the other layout properties (width, margins, padding, insets) or the rest", "transition transform / opacity, height, or the paint properties";
    "css-animation-paused" => "animation-play-state: paused (in the animation shorthand)", "it is ignored: the animation runs",
        "add / remove the animation with a class";
    "css-display-table" => "display: table and the table-* values", "table layout is not implemented: it would lay out as blocks",
        "display: grid (grid-template-columns for the columns)";
    "css-display-ruby" => "display: ruby / ruby-text", "ruby layout is not implemented: it would lay out inline", "nothing yet";
    "css-display-flow-root" => "display: flow-root", "it would lay out as a plain block (margins can collapse through it)",
        "display: flex; flex-direction: column";
    "css-display-legacy-box" => "display: -webkit-box / -webkit-inline-box outside the line clamp idiom",
        "the 2009 flexbox would be approximated by flex",
        "display: flex, or display: -webkit-box with -webkit-box-orient: vertical and -webkit-line-clamp in the same rule";
    "css-overflow-alias" => "overflow: overlay / -webkit-paged-x / -webkit-paged-y", "they would be approximated by auto", "overflow: auto";
    "css-backdrop-filter" => "backdrop-filter / -webkit-backdrop-filter functions other than none and blur()",
        "native hosts draw only blur() for backdrop-filter: other filter functions would be dropped",
        "backdrop-filter: blur(...), an opaque or translucent background-color, or wrap the rule in @supports not (-bake-native: true)";
    "css-align-value" => "space-* in align-items / align-self / justify-items / justify-self, last baseline in align-content, baseline in justify-content",
        "the layout would approximate or ignore them (Chrome treats align-content: last baseline as normal, and justify-content takes no baseline)",
        "start / center / end / stretch / flex-start / flex-end / first or last baseline (items), baseline (align-content)";
    "css-border-style" => "border styles other than none / hidden / solid", "native draws every border solid", "border-style: solid";
    "css-border-radius-elliptical" => "elliptical border radii (`/` or two different radii)", "the vertical radius is ignored", "one radius per corner";
    "css-text-decoration" => "text-decoration-line: overline / blink", "native draws underline and line-through", "an element with a border, or nothing";
    "css-text-transform" => "text-transform: full-width / full-size-kana", "they would be ignored", "transform the text in JS";
    "css-font-style-oblique" => "font-style: oblique", "it would be drawn as italic", "font-style: italic";
    "css-appearance" => "appearance values other than none / auto / button", "they would be approximated by auto", "appearance: none or auto";
    "css-cursor" => "cursor values other than auto / default / pointer / text / not-allowed / grab / grabbing / crosshair / col-resize / row-resize / ew-resize / ns-resize / none / copy / alias / context-menu",
        "native desktop hosts map only that cursor set (touch screens have no hover pointer)",
        "auto, default, pointer, text, not-allowed, grab, grabbing, crosshair, col-resize, row-resize, ew-resize, ns-resize, none, copy, alias or context-menu";
    "css-list-style" => "list-style-type other than none", "native draws no list markers", "list-style: none and draw your own marker";
    "css-background-clip" => "background-clip: content-box / text",
        "native paints a background within the border box or the padding box only (no content-box inset, no glyph mask)",
        "border-box or padding-box (padding on an inner element for content-box)";
    "css-background-repeat" => "background-repeat: space / round", "native tiles repeat only (no spacing or rounding of the tile size)",
        "repeat, no-repeat, repeat-x or repeat-y";
    "css-svg-paint-server" => "fill / stroke: context-fill / context-stroke", "context paints are not drawn (nothing is used)",
        "a color";
    "css-color-p3" => "color(display-p3 ...)", "the components would be read as sRGB", "an sRGB color";
    "css-env" => "env() variables other than safe-area-inset-top / right / bottom / left (keyboard-inset-*, titlebar-area-*, viewport-segment-*, safe-area-max-inset-*, preferred-text-scale), and env() in @media conditions",
        "hosts provide only the four safe-area insets: another variable would take its fallback or drop the declaration",
        "env(safe-area-inset-top | right | bottom | left)";
    "css-unit" => "the units ch, ex, cap, ic, lh, rlh and container units (cq*)",
        "they would be approximated (ch = 0.5em, lh = 1.2em; container units as viewport units)", "px, em, rem, %, vw / vh";
    "css-intrinsic-size" => "stretch / fill-available for width and height, fit-content / stretch for min-width and max-width, and min-content / max-content / fit-content / stretch for min-height, max-height and flex-basis",
        "they would be approximated by auto (or none); width and height size to min-content / max-content / fit-content, and min-width / max-width to min-content / max-content",
        "auto, a length, width / height: fit-content, or flex / grid sizing";
    "css-math-mixed" => "min() / max() / clamp() mixing % with other units", "they cannot be resolved without a basis and would use one argument",
        "the same unit in every argument, or calc()";
    "css-inline-formatting" => "inline boxes sharing a line with text or other boxes next to block-level siblings",
        "a block container that mixes block-level children with inline content gets no anonymous block boxes: the inline boxes would stack vertically",
        "wrap the inline content in its own element (a <p> or <div>), or use display: flex for the row";
    "css-inline-bidi" => "right-to-left text in an inline formatting context (text with inline boxes or atomic inlines)",
        "lines are laid out left to right: bidi reordering across inline boxes and atomic inlines is not implemented",
        "keep right-to-left text in a block of its own text (no inline-blocks, no inline padding / font changes)";
    "css-inline-relative" => "position: relative offsets on inline (non-atomic) elements in an inline formatting context",
        "the element's line fragments would not move", "display: inline-block on the element, or no offset";
    "css-inline-percent-edge" => "percentage inline-axis margins / padding on inline (non-atomic) elements in an inline formatting context",
        "they would be ignored (0)", "px or em";
    "css-inline-static-position" => "absolutely positioned boxes with an automatic (static) position inside an inline formatting context",
        "their static position on the line is not computed: they would sit at the start of the content box",
        "set left / right and top / bottom, or position the box outside the line";
    "css-inline-white-space" => "white-space on inline elements that differs from their block's, other than nowrap / pre inside a block that wraps",
        "lines are broken and white space hangs with the block's white-space", "white-space on the block, or nowrap on the inline element";
    "css-text-justify" => "text-align: justify", "lines are not justified: it would lay out as start", "text-align: start";
    "css-direction" => "direction: rtl on a target whose text backend does not shape right-to-left paragraphs yet",
        "boxes are laid out right to left, but the text backend would shape and draw paragraphs left to right (bidi order, start / end)",
        "leave the default direction (ltr) on this target, or wrap the rule in @supports not (-bake-native: true)";
    "css-inline-isolate" => "an inline element that isolates its content (unicode-bidi: isolate, or a dir attribute) in a paragraph with right-to-left text",
        "its content takes part in the paragraph's bidi order instead of being isolated",
        "put the differently directed text in a block of its own, or drop the dir attribute on the inline element";
    "css-unicode-bidi" => "unicode-bidi other than normal and isolate (embed, bidi-override, isolate-override, plaintext)",
        "embeddings, overrides and plaintext paragraphs are not implemented",
        "unicode-bidi: isolate, or the dir attribute";
    "css-list-marker" => "list items with a marker (display: list-item, list-style-type other than none)", "native draws no list markers",
        "list-style: none on the list, and draw your own marker";
    "css-tab-size" => "tab-size with a length value", "native expands tabs in units of space characters (non-negative integer / number), not CSS lengths",
        "a non-negative number (e.g. tab-size: 4)";
    "css-clip-path" => "clip-path shapes other than none and empty inset(>=50%)", "native hosts do not clip arbitrary clip-path geometry yet",
        "overflow: hidden with border-radius, or clip-path: inset(50%) for visually hidden boxes";
    "css-text-indent" => "non-zero text-indent", "first-line text indentation is not implemented on native targets",
        "text-indent: 0, or padding-left on the block";
    "css-font-feature-settings" => "font-feature-settings other than normal", "OpenType feature tags are not forwarded to all native text backends yet",
        "font-feature-settings: normal, or wrap in @supports not (-bake-native: true)";
    "css-font-variation-settings" => "font-variation-settings other than normal", "variable font axes are not forwarded to all native text backends yet",
        "font-variation-settings: normal, or wrap in @supports not (-bake-native: true)";
    "css-text-wrap" => "text-wrap: stable", "editing-stable line wrapping is not implemented on native targets",
        "text-wrap: wrap, nowrap, balance or pretty";
}

pub fn rule(id: &str) -> &'static Rule {
    RULES.iter().find(|r| r.id == id).unwrap_or_else(|| panic!("no rule {id}"))
}

/// The diagnostic text: "<what> is not supported on native targets: <why>. Instead: <instead>
/// (<id>)".
pub fn message(rule: &Rule, what: &str) -> String {
    format!("{what} is not supported on native targets: {}. Instead: {} ({}).", rule.why, rule.instead, rule.id)
}

/// Interaction pseudo-classes the core matches from raw host input.
pub const INTERACTION_PSEUDOS: [&str; 5] = ["hover", "focus", "focus-visible", "focus-within", "active"];

/// Targets whose host feeds the core's input contract (`PointerInput`, `Key` to the core's
/// focus, the schema README's "Input contract"): interaction pseudo-classes match there.
pub const INPUT_TARGETS: [&str; 4] = ["windows", "mac", "ios", "android"];

/// Targets whose host does not draw `filter: blur()` / `drop-shadow()` on every OS version it
/// supports (Android: `RenderEffect` is API 31, the host's minimum is 29). Every host draws the
/// rest of the `Effects` record, radial / conic gradients, the line-breaking fields and the
/// pass-through flag.
pub const EFFECTS_PENDING_TARGETS: [&str; 1] = ["android"];

/// The native targets that do not lay out `direction: rtl` yet (`css-direction` holds there):
/// their text backend shapes paragraphs left to right ([`bake_text`'s `shape_directed`]).
pub const RTL_PENDING_TARGETS: [&str; 1] = ["windows"];

/// Native targets whose host does not render `backdrop-filter: blur(...)` yet.
pub const BACKDROP_BLUR_PENDING_TARGETS: [&str; 0] = [];

/// The Android API level that draws `filter: blur()` / `drop-shadow()` (`RenderEffect`): an app
/// whose minSdk (`android: { minSdk }` in bake.config.ts) is at least this passes `css-effects-host`.
pub const ANDROID_RENDER_EFFECT_SDK: u32 = 31;

/// The Android host's own minSdk: an app's minSdk when its bake.config.ts does not set one.
pub const ANDROID_DEFAULT_MIN_SDK: u32 = 29;

/// Whether rule `id` holds on `target` for an Android app whose minSdk is `android_min_sdk`
/// (other targets ignore it): `css-effects-host` is lifted from the API level that draws them.
pub fn rule_applies(id: &str, target: Option<&str>, android_min_sdk: u32) -> bool {
    !(id == "css-effects-host" && target == Some("android") && android_min_sdk >= ANDROID_RENDER_EFFECT_SDK)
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
    let len = |t: &str| crate::lengths::lin(t).filter(|l| !l.has_pct).map(|_| 0.0);
    let col = |t: &str| crate::colors::parse(t).map(|_| crate::types::Rgba::rgb(0.0, 0.0, 0.0));
    crate::effects::filters(value, &len, &col, crate::types::Rgba::rgb(0.0, 0.0, 0.0))
        .is_some_and(|ops| ops.iter().any(|o| !o.is_supported()))
}

/// A `filter` value with a non-zero blur() or drop-shadow() (the functions a pending target lacks).
/// A zero-radius `blur(0)` is an identity transform on every OS version.
pub(crate) fn has_blur_filter(value: &str) -> bool {
    use crate::effects::CssFilterOp;
    let len = |t: &str| {
        crate::lengths::lin(t).filter(|l| !l.has_pct).map(|l| {
            if l.is_negative() {
                -1.0
            } else if l.px == 0.0
                && l.em == 0.0
                && l.rem == 0.0
                && l.vw == 0.0
                && l.vh == 0.0
                && l.vmin == 0.0
                && l.vmax == 0.0
            {
                0.0
            } else {
                1.0
            }
        })
    };
    let col = |t: &str| crate::colors::parse(t).map(|_| crate::types::Rgba::rgb(0.0, 0.0, 0.0));
    crate::effects::filters(value, &len, &col, crate::types::Rgba::rgb(0.0, 0.0, 0.0)).is_some_and(|ops| {
        ops.iter()
            .any(|o| matches!(o, CssFilterOp::Blur(r) if *r > 0.0) || matches!(o, CssFilterOp::DropShadow(_)))
    })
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

/// The unsupported input in one parsed longhand declaration (`value` already parses), if any.
/// `target`: the native target being built (None: checks that hold for every target).
pub fn check_longhand(prop: Prop, value: &str, target: Option<&str>) -> Option<(&'static str, String)> {
    let t = text::lower(text::trim(value));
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
            if TABLE_DISPLAYS.contains(&joined.as_str()) {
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
            if words.len() > 1 && words[0] == "legacy" =>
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
        P::Filter if target.is_some_and(|t| EFFECTS_PENDING_TARGETS.contains(&t)) && has_blur_filter(value) => "css-effects-host",
        P::Appearance if !matches!(t.as_str(), "none" | "auto" | "button") => "css-appearance",
        P::Cursor if !matches!(
            t.as_str(),
            "auto" | "default" | "pointer" | "text" | "not-allowed"
            | "grab" | "grabbing" | "crosshair"
            | "col-resize" | "row-resize" | "ew-resize" | "ns-resize"
            | "none" | "copy" | "alias" | "context-menu"
        ) => "css-cursor",
        P::ListStyleType if t != "none" => "css-list-style",
        // Url() paint servers (gradients) are drawn by inline SVG; context paints are not.
        P::Fill | P::Stroke
            if t.starts_with("context-")
                || words.iter().any(|w| *w == "context-fill" || *w == "context-stroke") =>
        {
            "css-svg-paint-server"
        }
        P::BackgroundRepeat if words.iter().any(|w| matches!(*w, "space" | "round")) => "css-background-repeat",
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
        _ => {
            if mixed_math(&t) {
                "css-math-mixed"
            } else {
                return None;
            }
        }
    };
    Some((id, decl()))
}

/// A dimension token with an unsupported unit (`12ch`), outside strings and `#hex` colors.
fn bad_unit(t: &str) -> Option<String> {
    let b = t.as_bytes();
    let mut i = 0;
    while i < b.len() {
        let c = b[i];
        // A URL is no dimension (`url(photo-2ex.png)`).
        if t[i..].starts_with("url(") {
            i += t[i..].find(')').map_or(t.len() - i, |e| e + 1);
            continue;
        }
        if c == b'"' || c == b'\'' {
            i += 1;
            while i < b.len() && b[i] != c {
                i += 1;
            }
            i += 1;
            continue;
        }
        if c == b'#' || c.is_ascii_alphabetic() || c == b'-' && i + 1 < b.len() && b[i + 1].is_ascii_alphabetic() {
            // An identifier or hex color: skip it whole.
            while i < b.len() && (b[i].is_ascii_alphanumeric() || b[i] == b'-' || b[i] == b'_' || b[i] == b'#') {
                i += 1;
            }
            continue;
        }
        if c.is_ascii_digit() || c == b'.' && i + 1 < b.len() && b[i + 1].is_ascii_digit() {
            while i < b.len() && (b[i].is_ascii_digit() || b[i] == b'.') {
                i += 1;
            }
            if i < b.len() && (b[i] == b'e' || b[i] == b'E') && i + 1 < b.len() && (b[i + 1].is_ascii_digit() || b[i + 1] == b'-' || b[i + 1] == b'+') && !t[i..].starts_with("ex") {
                i += 2;
                while i < b.len() && b[i].is_ascii_digit() {
                    i += 1;
                }
            }
            let start = i;
            while i < b.len() && b[i].is_ascii_alphabetic() {
                i += 1;
            }
            let unit = &t[start..i];
            if BAD_UNITS.contains(&unit) {
                return Some(unit.to_owned());
            }
            continue;
        }
        i += 1;
    }
    None
}

/// `min()` / `max()` / `clamp()` whose arguments mix percentages with other units.
fn mixed_math(t: &str) -> bool {
    let Some((name, _)) = text::function(t) else { return false };
    if !matches!(name.as_str(), "min" | "max" | "clamp") {
        return false;
    }
    match lengths::spec(t, lengths::ANY) {
        Some(LenSpec::Fn(_, args)) => {
            let pct = args.iter().any(|a| a.has_pct);
            let other = args.iter().any(|a| a.px != 0.0 || a.em != 0.0 || a.rem != 0.0 || a.vw != 0.0 || a.vh != 0.0 || a.vmin != 0.0 || a.vmax != 0.0);
            let only_pct = args.iter().all(|a| a.has_pct && a.px == 0.0 && a.em == 0.0 && a.rem == 0.0 && a.vw == 0.0 && a.vh == 0.0 && a.vmin == 0.0 && a.vmax == 0.0);
            pct && other && !only_pct
        }
        _ => false,
    }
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
        P::OutlineStyle, P::BackgroundClip, P::BorderCollapse, P::CaptionSide, P::FieldSizing, P::ContainerType,
    ]
    .iter()
    .map(|p| p.name())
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
        assert_eq!(bad_unit("1.5lh"), Some("lh".into()));
        assert_eq!(bad_unit("#1ch2ab 1e3px 2em"), None);
        assert!(mixed_math("min(100%, 600px)"));
        assert!(!mixed_math("min(10px, 2em)"));
        assert!(!mixed_math("clamp(10%, 20%, 30%)"));
    }

    /// The docs' target table reads `rule_targets`: it must say where the lint rejects.
    #[test]
    fn rule_targets_match_the_lint() {
        for (prop, value, id) in [("filter", "blur(2px)", "css-effects-host"), ("filter", "brightness(0.5) drop-shadow(0 1px 2px red)", "css-effects-host")] {
            let p = Prop::by_name(prop).unwrap();
            for t in NATIVE_TARGETS {
                let got = check_longhand(p, value, Some(t)).map(|(i, _)| i);
                let want = rule_targets(id).contains(&t).then_some(id);
                assert_eq!(got, want, "{prop}: {value} on {t}");
            }
        }
        // Drawn by every host now (Android included).
        for (prop, value) in [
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
