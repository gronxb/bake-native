//! Stable build diagnostics and alternatives for the native CSS profile.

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
    "css-display" => "display values outside flex and none",
        "native views use flex layout", "use display: flex with flex-direction: row or column, or display: none";
    "css-position" => "position values outside static, relative, absolute and sticky",
        "native views do not implement viewport positioning", "use absolute positioning inside a non-scrolling parent";
    "css-grid" => "grid layout, grid placement and grid item alignment",
        "native views use flex layout", "use flex-wrap, gap, align-items and align-self";
    "css-container" => "container, container-name and container-type",
        "native views do not establish query containers", "use @media with viewport dimensions";
    "css-mask" => "mask and its longhands",
        "native views do not support CSS masks", "use a transparent image or overflow: hidden with border-radius";
    "css-mix-blend-mode" => "mix-blend-mode",
        "native views do not blend against the backdrop", "use opacity or a translucent color";
    "css-table" => "table layout, border collapsing, border spacing and captions",
        "native views do not implement table layout", "use flex rows with gap and explicit borders";
    "css-vertical-align" => "vertical-align",
        "native views do not participate in inline or table layout", "use align-items or align-self in a flex row";
    "css-field-sizing" => "field-sizing",
        "native inputs use flex sizing", "set width, height or flex-basis on TextInput";
    "css-property" => "properties outside the native subset",
        "the native style profile excludes this property", "use a supported property or wrap web-only declarations in @supports not (-bake-native: true)";
    "css-value" => "values outside the native grammar", "this value is invalid or outside the native subset",
        "a supported value (see the support list)";
    "css-not-declaration" => "text that is not a declaration", "the engine would skip it", "property: value;";
    "css-selector" => "selectors outside the native subset",
        "native matches simple selectors and their combinators", "use a type, class or ID selector";
    "css-pseudo-element" => "pseudo-elements other than ::placeholder",
        "native views have no generated boxes or text fragments for these selectors", "render a child View or Text, or use ::placeholder on TextInput";
    "css-placeholder-property" => "properties other than color and opacity inside ::placeholder",
        "native hosts style ::placeholder text color and opacity only", "color or opacity in ::placeholder, or style the input element directly";
    "css-line-clamp" => "the standard line-clamp property", "Chromium (the reference) does not implement it yet: the web would ignore it",
        "display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: N; overflow: hidden";
    "css-line-clamp-overflow" => "-webkit-line-clamp without overflow: hidden / clip in the same rule",
        "Chromium paints the lines after the clamp below the box; native draws only the clamped lines",
        "overflow: hidden in the rule";
    "css-filter-function" => "filter and filter functions",
        "native views do not apply CSS filters", "use opacity or box-shadow, or provide a preprocessed image";
    "css-pseudo-never" => "unsupported pseudo-classes",
        "native state selectors are limited to :active, :focus, :disabled and :hover", "set a class from application state";
    "css-at-rule" => "unsupported at-rules including @layer, @container and @property",
        "native uses a single cascade without container queries or registered properties", "use source order, @media or unregistered custom properties with var() fallbacks";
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
    "css-keyframes-property" => "@keyframes properties other than opacity, transform, translate, rotate, scale, background-color, color, border colors, box-shadow, height",
        "native does not animate the other layout properties (width, margins, padding, insets) or the rest", "animate transform / opacity, height, or the paint properties";
    "css-transition-property" => "transitions of properties other than opacity, transform, translate, rotate, scale, background-color, color, border colors, box-shadow, height (and those Chromium does not animate either)",
        "native does not animate the other layout properties (width, margins, padding, insets) or the rest", "transition transform / opacity, height, or the paint properties";
    "css-animation-paused" => "animation-play-state: paused (in the animation shorthand)", "it is ignored: the animation runs",
        "add / remove the animation with a class";
    "css-display-table" => "display: table and table display roles",
        "native views do not implement table layout", "use nested flex rows with explicit column widths";
    "css-display-ruby" => "display: ruby and ruby display roles",
        "native views do not implement ruby layout", "use a separate Text for the annotation";
    "css-display-flow-root" => "display: flow-root",
        "native views use flex layout", "use display: flex with flex-direction: column";
    "css-display-legacy-box" => "display: -webkit-box / -webkit-inline-box outside the line clamp idiom",
        "the 2009 flexbox would be approximated by flex",
        "display: flex, or display: -webkit-box with -webkit-box-orient: vertical and -webkit-line-clamp in the same rule";
    "css-overflow-alias" => "overflow: overlay / -webkit-paged-x / -webkit-paged-y", "they would be approximated by auto", "overflow: auto";
    "css-backdrop-filter" => "backdrop-filter and -webkit-backdrop-filter",
        "native views do not filter the backdrop", "use a translucent background-color";
    "css-align-value" => "space-* in align-items / align-self, last baseline in align-content, baseline in justify-content",
        "the layout would approximate or ignore them (Chrome treats align-content: last baseline as normal, and justify-content takes no baseline)",
        "start / center / end / stretch / flex-start / flex-end / first or last baseline (items), baseline (align-content)";
    "css-border-style" => "border styles other than none / hidden / solid", "native draws every border solid", "border-style: solid";
    "css-border-radius-elliptical" => "elliptical border radii (`/` or two different radii)", "the vertical radius is ignored", "one radius per corner";
    "css-text-decoration" => "text-decoration-line: overline / blink", "native draws underline and line-through", "an element with a border, or nothing";
    "css-text-transform" => "text-transform: full-width / full-size-kana", "they would be ignored", "transform the text in JS";
    "css-font-style-oblique" => "font-style: oblique", "it would be drawn as italic", "font-style: italic";
    "css-list-style" => "list-style and its longhands",
        "native lists have no generated markers", "render a marker in a Text child";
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
        "auto, a length, width / height: fit-content, or flex sizing";
    "css-text-justify" => "text-align: justify", "lines are not justified: it would lay out as start", "text-align: start";
    "css-clip-path" => "clip-path",
        "native views do not support clipping paths", "use overflow: hidden with border-radius";
    "css-font-feature-settings" => "font-feature-settings other than normal", "OpenType feature tags are not forwarded to all native text backends yet",
        "font-feature-settings: normal, or wrap in @supports not (-bake-native: true)";
    "css-font-variation-settings" => "font-variation-settings other than normal", "variable font axes are not forwarded to all native text backends yet",
        "font-variation-settings: normal, or wrap in @supports not (-bake-native: true)";
    "css-font-variant-numeric" => "font-variant-numeric values ordinal, diagonal-fractions or stacked-fractions",
        "native hosts forward tabular-nums, proportional-nums, lining-nums, oldstyle-nums and slashed-zero only",
        "normal, tabular-nums, proportional-nums, lining-nums, oldstyle-nums or slashed-zero";
}
