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
    "css-display" => "inline and list-item display roles",
        "native views have no inline formatting context or list markers", "use a flex or grid container";
    "css-mask" => "mask and its longhands",
        "native views do not support CSS masks", "use a transparent image or overflow: hidden with border-radius";
    "css-mix-blend-mode" => "mix-blend-mode",
        "native views do not blend against the backdrop", "use opacity or a translucent color";
    "css-table" => "table layout, border collapsing, border spacing and captions",
        "native views do not implement table layout", "use flex rows with gap and explicit borders";
    "css-vertical-align" => "vertical-align",
        "native views do not participate in inline or table layout", "use align-items or align-self in a flex row";
    "css-property" => "properties the engine does not know", "the engine has no such property, so the declaration would be dropped",
        "a supported property, or wrap web-only declarations in @supports not (-bake-native: true)";
    "css-value" => "values that do not parse", "the engine cannot parse this value, so the declaration would be dropped",
        "a supported value (see the support list)";
    "css-not-declaration" => "text that is not a declaration", "the engine would skip it", "property: value;";
    "css-selector" => "selectors the engine cannot parse", "the whole rule would be dropped", "a supported selector";
    "css-html-overlay" => "[popover], :popover-open, :modal and ::backdrop",
        "native overlays use controlled components", "use Overlay or Modal with visible and backdropColor";
    "css-pseudo-element" => "pseudo-elements other than ::before / ::after / ::placeholder (::first-line, ::first-letter, ::marker, ::selection, ...)",
        "native supports only ::before / ::after / ::placeholder", "a real element";
    "css-placeholder-property" => "properties other than color and opacity inside ::placeholder",
        "native hosts style ::placeholder text color and opacity only", "color or opacity in ::placeholder, or style the input element directly";
    "css-line-clamp" => "the standard line-clamp property", "Chromium (the reference) does not implement it yet: the web would ignore it",
        "display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: N; overflow: hidden";
    "css-line-clamp-overflow" => "-webkit-line-clamp without overflow: hidden / clip in the same rule",
        "Chromium paints the lines after the clamp below the box; native draws only the clamped lines",
        "overflow: hidden in the rule";
    "css-filter-function" => "filter with a value that changes what is drawn, or that the build cannot read",
        "native hosts draw no CSS filter",
        "opacity, box-shadow, a prepared image or backdrop-filter: blur(), or wrap the rule in @supports not (-bake-native: true)";
    "css-pseudo-never" => "pseudo-classes that never match on native (:visited, :lang(), :empty, :invalid, :has() on html / body / :root, ...)",
        "the engine treats them as never matching", "a class you set from state";
    "css-at-rule" => "at-rules other than @media, @layer, @property, @keyframes and @supports", "the engine skips them",
        "wrap web-only rules in @supports not (-bake-native: true)";
    "css-font-face-remote" => "@font-face src: url() of a remote font (http:, https:, //)", "native hosts load fonts only from the app bundle, before the first frame",
        "the font file in the app (url(./fonts/brand.woff2)): bake build bundles it";
    "css-font-face-format" => "@font-face fonts other than TrueType / OpenType / WOFF2 files (WOFF, EOT, SVG, data: URLs, tech()); on android, WOFF2 and local()",
        "native hosts register .ttf, .otf and .woff2 files (android: .ttf / .otf files only)", "a .ttf, .otf or .woff2 file in the app";
    "css-font-face-descriptor" => "@font-face descriptors other than font-family, src, font-weight, font-style, font-stretch, unicode-range, font-display, and invalid values",
        "the host would ignore the descriptor", "remove it, or wrap the rule in @supports not (-bake-native: true)";
    "css-font-face-incomplete" => "@font-face without font-family or src", "the face could never be used", "font-family and src";
    "css-supports" => "@supports conditions other than (-bake-native: true) and backdrop-filter probes", "native evaluates only these feature queries",
        "@supports (-bake-native: true) or @supports not (-bake-native: true)";
    "css-media-feature" => "media features the engine does not evaluate", "an unknown feature evaluates to false silently",
        "width / height / orientation / aspect-ratio / resolution / prefers-color-scheme / prefers-reduced-motion / hover / pointer / any-hover / any-pointer";
    "css-keyframes-property" => "@keyframes properties other than opacity, transform, translate, rotate, scale, background-color, color, border colors, outline-color, box-shadow, height, and filter with a value that draws nothing",
        "native does not animate the other layout properties (width, margins, padding, insets) or the rest", "animate transform / opacity, height, or the paint properties";
    "css-transition-property" => "transitions outside opacity, transform, translate, rotate, scale, background-color, color, border colors, outline-color, box-shadow and height. Names Chromium leaves unchanged and filter are accepted without effect",
        "the property changes at once without a transition. In a list with an animated property or all, fill, stroke, stroke-dasharray and stroke-dashoffset have no effect on the transition",
        "transition a supported property such as color or opacity";
    "css-animation-paused" => "animation-play-state: paused (in the animation shorthand)", "it is ignored: the animation runs",
        "add / remove the animation with a class";
    "css-display-table" => "display: table and table display roles",
        "native views do not implement table layout", "use nested flex rows with explicit column widths";
    "css-display-ruby" => "display: ruby and ruby display roles",
        "native views do not implement ruby layout", "use a separate Text for the annotation";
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
        "auto, a length, width / height: fit-content, or flex / grid sizing";
    "css-text-justify" => "text-align: justify", "lines are not justified: it would lay out as start", "text-align: start";
    "css-clip-path" => "clip-path shapes other than none and empty inset(>=50%)", "native hosts do not clip arbitrary clip-path geometry yet",
        "overflow: hidden with border-radius, or clip-path: inset(50%) for visually hidden boxes";
    "css-font-feature-settings" => "font-feature-settings other than normal", "OpenType feature tags are not forwarded to all native text backends yet",
        "font-feature-settings: normal, or wrap in @supports not (-bake-native: true)";
    "css-font-variation-settings" => "font-variation-settings other than normal", "variable font axes are not forwarded to all native text backends yet",
        "font-variation-settings: normal, or wrap in @supports not (-bake-native: true)";
    "css-font-variant-numeric" => "font-variant-numeric values ordinal, diagonal-fractions or stacked-fractions",
        "native hosts forward tabular-nums, proportional-nums, lining-nums, oldstyle-nums and slashed-zero only",
        "normal, tabular-nums, proportional-nums, lining-nums, oldstyle-nums or slashed-zero";
    "css-outline-style" => "outline-style other than none / solid / dashed / dotted (auto, double, groove, ridge, inset, outset)",
        "native draws only solid, dashed and dotted outlines", "outline-style: solid, dashed or dotted";
    "css-interaction-pseudo" => ":hover, :focus, :focus-visible, :focus-within, :active on a generated box (::before / ::after)",
        "a generated box has no interaction state of its own (the core matches these on elements)", "the pseudo-class on the element: .a:hover::before";
    "css-forgiving-selector" => ":is() / :where() with an entry the engine cannot parse",
        "the unparsable entry would be dropped silently", "remove or fix the entry";
    "css-container" => "@container, container, container-type and container-name",
        "BakeNative keeps a small CSS subset, and container queries are not in it",
        "@media for the size of the window, or onLayout for the size of a box";
    "css-page-effect" => "opacity below 1, transforms, backdrop-filter, clip-path, transitions and animations on html, body, :root and #root (allowed: the value none, also for transforms, and a transition of 0s)",
        "the page is not a view, so nothing can fade, move, clip or animate it",
        "the declaration on a View in #root that holds the page, or @supports not (-bake-native: true)";
    "css-page-overflow" => "overflow other than visible on #root (html and body may set overflow)",
        "the page scrolls as a whole, and #root neither clips nor scrolls",
        "a View in #root with this overflow, or overflow: hidden on html or body for a page that does not scroll";
    "css-appearance" => "appearance values other than none / auto / button", "they would be approximated by auto", "appearance: none or auto";
    "css-cursor" => "cursor values other than auto / default / pointer / text / not-allowed / grab / grabbing / crosshair / col-resize / row-resize / ew-resize / ns-resize / none / copy / alias / context-menu",
        "native desktop hosts map only that cursor set (touch screens have no hover pointer)",
        "auto, default, pointer, text, not-allowed, grab, grabbing, crosshair, col-resize, row-resize, ew-resize, ns-resize, none, copy, alias or context-menu";
    "css-unicode-bidi" => "unicode-bidi other than normal and isolate (embed, bidi-override, isolate-override, plaintext)",
        "embeddings, overrides and plaintext paragraphs are not implemented",
        "unicode-bidi: isolate, or the dir attribute";
    "css-tab-size" => "tab-size with a length value", "native expands tabs in units of space characters (non-negative integer / number), not CSS lengths",
        "a non-negative number (e.g. tab-size: 4)";
    "css-text-indent" => "non-zero text-indent", "first-line text indentation is not implemented on native targets",
        "text-indent: 0, or padding-left on the block";
    "css-text-wrap" => "text-wrap: stable", "editing-stable line wrapping is not implemented on native targets",
        "text-wrap: wrap, nowrap, balance or pretty";
}
