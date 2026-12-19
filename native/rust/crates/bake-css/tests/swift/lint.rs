//! Port of `LintTests.swift` (4 tests), plus the fail-closed rules.

use bake_css::*;

fn messages(css: &str) -> Vec<String> {
    lint(css).iter().map(|d| format!("{}:{} {}", d.line, d.column, d.kind.as_str())).collect()
}

fn ids(css: &str) -> Vec<&'static str> {
    lint(css).iter().map(|d| d.id).collect()
}

fn ids_for(css: &str, target: &str) -> Vec<&'static str> {
    let mut vars = Vars::new();
    collect_vars(css, &mut vars);
    lint_with(css, Some(target), &vars).iter().map(|d| d.id).collect()
}

#[test]
fn supported_sheet_is_clean() {
    let css = ":root { --gap: 8px }
.a, .b > .c:first-child { display: flex; gap: var(--gap); margin: 0 auto !important; border: 1px solid red }
@supports not (-bake-native: true) { a:hover, button:focus-visible { color: blue } }
@media (max-width: 600px) { .a { flex-direction: column } }
@media (width >= 600px) and (prefers-color-scheme: dark) { .a { flex-direction: row } }
button { appearance: auto; -webkit-font-smoothing: antialiased; cursor: pointer }
ul { list-style: none } .g { grid-column: 1 / span 2; width: calc(100% - 2em); max-width: min(100%, 50%) }";
    assert!(lint(css).is_empty(), "{:?}", lint(css));
}

#[test]
fn escaped_characters_in_a_class_name_are_not_selector_syntax() {
    // Tailwind's `[&>[data-slot]:not(:has(~[data-slot]))]:rounded-r-lg` without the `:has()`.
    let css = r".\[\&\>\[data-slot\]\:not\(\:has\(\~\[data-slot\]\)\)\]\:rounded-r-lg > [data-slot] { color: red }
.\:dir\(x\) { color: red }";
    assert!(lint(css).is_empty(), "{:?}", lint(css));
    assert!(lint(r".\:has\(x\):has(.y) { color: red }").is_empty());
    assert_eq!(ids(r"html.\:has\(x\):has(.y) { color: red }"), ["css-pseudo-never"]);
}

#[test]
fn has_is_matched_except_on_the_document_element() {
    for css in [".a:has(.b) { color: red }", ".a:has(> .b, + .c, ~ .d) { color: red }", ".a:not(:has(.b)) .c { color: red }"] {
        assert!(lint(css).is_empty(), "{css}: {:?}", lint(css));
    }
    for css in ["html:has(.b) { color: red }", ":root:has(.b) { color: red }", "body:has(.b) { color: red }", "#root:has(.b) { color: red }"] {
        assert_eq!(ids(css), ["css-pseudo-never"], "{css}");
    }
    // Nested `:has()` and pseudo-elements inside it are invalid selectors in Chromium.
    for css in [".a:has(.b:has(.c)) { color: red }", ".a:has(.b::before) { color: red }"] {
        assert_eq!(ids(css), ["css-selector"], "{css}");
    }
}

#[test]
fn reports_what_the_engine_would_drop() {
    let css = ".a {
  backdrop-filter: blur(2px);
  display: contents-ish;
}
.b::first-line { color: red }
html:has(.d) { color: red }
@font-face { font-family: x }
.e { & .f { color: red } @starting-style { color: red } }";
    assert_eq!(messages(css), ["2:3 property", "3:3 value", "5:1 selector", "6:1 selector", "7:1 at-rule", "8:26 at-rule"]);
    assert_eq!(ids(css), ["css-backdrop-filter", "css-value", "css-pseudo-element", "css-pseudo-never", "css-font-face-incomplete", "css-at-rule"]);
}

#[test]
fn comments_keep_line_numbers() {
    assert_eq!(messages("/* one\n two */\n.a { backdrop-filter: blur(1px) }"), ["3:6 property"]);
}

#[test]
fn native_gate() {
    // Web-only blocks are neither linted nor applied; native-only blocks are both.
    let css = "@supports not (-bake-native: true) { .a { box-shadow: none } }
@supports (-bake-native:true) { .a { mix-blend-mode: multiply } }
@supports (display: grid) { .a { color: red } }";
    let blend_column = css.lines().nth(1).unwrap().find("mix-blend-mode:").unwrap() + 1;
    assert_eq!(messages(css), [format!("2:{blend_column} property"), "3:1 at-rule".to_owned()]);
    let sheet = StyleSheet::new(
        "@supports not (-bake-native: true) { .a { color: red } } @supports (-bake-native: true) { .a { color: blue } }",
    );
    assert_eq!(sheet.rule_count(), 1);
}

#[test]
fn mask_properties_positive_and_fail_closed() {
    let ok = r#"
.icon {
  mask-image: url("data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%3E%3C/svg%3E");
  -webkit-mask-image: url("data:image/svg+xml,%3Csvg/%3E");
  mask-size: contain;
  -webkit-mask-size: 24px 24px;
  mask-position: center;
  -webkit-mask-position: 50% 50%;
  mask-repeat: no-repeat;
  -webkit-mask-repeat: repeat-x;
  mask-mode: alpha;
  -webkit-mask-mode: luminance;
}
.grad {
  mask-image: linear-gradient(to right, black, transparent);
}
.short {
  mask: url("icon.svg") center / contain no-repeat alpha;
  -webkit-mask: url("icon.svg") center / cover no-repeat;
}
.reset {
  mask-image: none;
  mask: none;
}
"#;
    assert_eq!(messages(ok), Vec::<String>::new());
    assert_eq!(ids(".a { mask-repeat: space }"), ["css-background-repeat"]);
    assert_eq!(ids(".a { -webkit-mask-repeat: round }"), ["css-background-repeat"]);
    assert_eq!(ids(".a { mask-image: url(a.svg), url(b.svg) }"), ["css-value"]);
    assert_eq!(ids(".a { mask-mode: bogus }"), ["css-value"]);
}

/// One input per approximation the runtime would make silently.
#[test]
fn approximations_are_errors() {
    let cases: &[(&str, &str)] = &[
        (".a { display: table }", "css-display-table"),
        (".a { display: table-cell }", "css-display-table"),
        (".a { display: ruby }", "css-display-ruby"),
        (".a { display: flow-root }", "css-display-flow-root"),
        (".a { display: -webkit-box }", "css-display-legacy-box"),
        (".a { overflow: overlay }", "css-overflow-alias"),
        (".a { align-content: last baseline }", "css-align-value"),
        (".a { justify-items: legacy left }", "css-align-value"),
        (".a { justify-content: baseline }", "css-value"),
        (".a { border: 1px dashed red }", "css-border-style"),
        (".a { border-radius: 10px / 20px }", "css-border-radius-elliptical"),
        (".a { text-decoration: blink }", "css-text-decoration"),
        (".a { text-decoration-line: overline }", "css-text-decoration"),
        (".a { text-transform: full-width }", "css-text-transform"),
        (".a { font-style: oblique 10deg }", "css-font-style-oblique"),
        (".a { appearance: textfield }", "css-appearance"),
        (".a { cursor: wait }", "css-cursor"),
        (".a { list-style: hebrew }", "css-list-style"),
        (".a { list-style: disc inside }", "css-list-style"),
        (".a { list-style: url(bullet.png) }", "css-list-style"),
        (".a { font-variant-numeric: ordinal }", "css-font-variant-numeric"),
        (".a { font-variant-numeric: diagonal-fractions }", "css-font-variant-numeric"),
        (".a { font-variant-numeric: stacked-fractions }", "css-font-variant-numeric"),
        (".a::placeholder { background-color: red }", "css-placeholder-property"),
        (".a::placeholder { padding: 4px }", "css-placeholder-property"),
        (".a { fill: context-fill }", "css-svg-paint-server"),
        (".a { stroke: context-stroke }", "css-svg-paint-server"),
        (".a { color: color(display-p3 1 0 0) }", "css-color-p3"),
        (".a { max-width: 60ch }", "css-unit"),
        (".a { margin: 1lh }", "css-unit"),
        (".a { width: 50cqw }", "css-unit"),
        (".a { max-width: fit-content }", "css-intrinsic-size"),
        (".a { max-height: max-content }", "css-intrinsic-size"),
        (".a { flex-basis: max-content }", "css-intrinsic-size"),
        (".a { min-height: fit-content }", "css-intrinsic-size"),
        (".a { width: stretch }", "css-intrinsic-size"),
        (".a { height: -webkit-fill-available }", "css-intrinsic-size"),
        (".a { animation: spin 1s paused }", "css-animation-paused"),
        (".a { transition: width 1s }", "css-transition-property"),
        ("@keyframes k { from { width: 0 } }", "css-keyframes-property"),
        (".a:where(.b, :bogus) { color: red }", "css-forgiving-selector"),
        (":host-context(.b) { color: red }", "css-pseudo-never"),
        (":dir(auto) { color: red }", "css-pseudo-never"),
        (".a { unicode-bidi: plaintext }", "css-unicode-bidi"),
        ("@media (inverted-colorz: none) { .a { color: red } }", "css-media-feature"),
        ("@media (min-widht: 10px) { .a { color: red } }", "css-media-feature"),
        ("@container style(--x: 1) { .a { color: red } }", "css-container-feature"),
        ("@scope (.card) { .a { color: red } }", "css-at-rule"),
        ("@supports (display: grid) { .a { color: red } }", "css-supports"),
        // var() is checked with every value the custom property is declared with.
        (":root { --d: table } .a { display: var(--d) }", "css-display-table"),
    ];
    for (css, id) in cases {
        assert_eq!(ids(css), [*id], "{css}");
        let d = &lint(css)[0];
        assert!(d.message.contains("Instead:") && d.message.ends_with(&format!("({id}).")), "{}", d.message);
    }
}

#[test]
fn right_to_left_is_a_target_rule() {
    // `:dir()`, `direction: rtl`, and `unicode-bidi: isolate` are supported on every native target.
    for css in [
        ":dir(rtl) { color: red }",
        ":dir(ltr) { color: red }",
        ".a { unicode-bidi: isolate }",
        ".a { direction: ltr }",
        ".a { direction: rtl }",
        ":root { --d: rtl } .a { direction: var(--d) }",
    ] {
        for target in ["ios", "mac", "windows", "android"] {
            assert!(ids_for(css, target).is_empty(), "{css} {target}");
        }
        assert!(ids(css).is_empty(), "{css}");
    }
    assert!(bake_css::RTL_PENDING_TARGETS.is_empty());
    assert_eq!(bake_css::rule_targets("css-direction"), bake_css::RTL_PENDING_TARGETS);
}

#[test]
fn transform_origin_is_supported_on_every_target() {
    // bake-core resolves it against the laid-out border box (css_bridge::tests::transform_origin_*).
    for css in [
        ".a { transform-origin: top left }",
        ".a { transform-origin: left top }",
        ".a { transform-origin: 0 0 }",
        ".a { transform-origin: 10px 75% }",
        ".a { transform-origin: right 2em }",
        ".a { transform-origin: center bottom 4px }",
        // Radix sets the variable on the content at runtime; the stylesheet never declares it.
        ".a { transform-origin: var(--radix-popover-content-transform-origin) }",
        ":root { --o: 50% 0px } .a { transform-origin: var(--o) }",
    ] {
        for target in ["ios", "mac", "windows", "android"] {
            assert!(ids_for(css, target).is_empty(), "{css} {target}: {:?}", ids_for(css, target));
        }
    }
    // What the core cannot resolve fails closed.
    for css in [
        ".a { transform-origin: left right }",
        ".a { transform-origin: 10vw 0 }",
        ".a { transform-origin: left 10px top 5px }",
        ".a { transform-origin: 0 0 10% }",
        ":root { --o: left right } .a { transform-origin: var(--o) }",
    ] {
        assert_eq!(ids(css), ["css-value"], "{css}");
    }
}

#[test]
fn intrinsic_width_and_height_are_supported_on_every_target() {
    // The core lays width / height min-content, max-content and fit-content out (bake-core
    // layout.rs; css_bridge::tests::intrinsic_size_keywords_match_chromium), and min-width /
    // max-width min-content and max-content (doc.rs resolve_intrinsic_limits;
    // css_bridge::tests::intrinsic_width_limits_match_chromium).
    for css in [
        ".a { width: fit-content }",
        ".a { width: -webkit-fit-content }",
        ".a { width: max-content }",
        ".a { width: min-content }",
        ".a { height: fit-content }",
        ".a { max-width: max-content }",
        ".a { max-width: -webkit-min-content }",
        ".a { min-width: max-content }",
        ".a { min-width: min-content }",
    ] {
        for target in ["ios", "mac", "windows", "android"] {
            assert!(ids_for(css, target).is_empty(), "{css} {target}");
        }
        assert!(ids(css).is_empty(), "{css}");
    }
}

#[test]
fn sticky_and_fixed_are_supported_on_every_target() {
    // Every host applies sticky positioning (UIKit, Android, GPUI desktop).
    for css in [
        ".a { position: sticky; top: 0 }",
        ".a { position: -webkit-sticky; top: 0 }",
        ".a { position: fixed; bottom: 0 }",
        ".a { inset: 0; position: fixed }",
        ".a { position: var(--undeclared, sticky) }",
    ] {
        for target in ["ios", "mac", "windows", "android"] {
            assert!(ids_for(css, target).is_empty(), "{css} {target}");
        }
        assert!(ids(css).is_empty(), "{css}");
    }
}

#[test]
fn interaction_pseudos_match_where_the_host_feeds_input() {
    // The core matches :hover / :active / :focus* from raw input; every host feeds it.
    for css in [".a:hover { color: red }", ".a:focus-within { color: red }", ".a:active { color: red }", "button:focus-visible { color: blue }", ".a:not(:hover) .b { color: red }"] {
        assert!(ids(css).is_empty(), "{css}");
        for target in ["windows", "ios", "mac", "android"] {
            assert!(ids_for(css, target).is_empty(), "{css} {target}");
        }
    }
    // A generated box has no interaction state of its own.
    for target in ["windows", "ios", "mac", "android"] {
        assert_eq!(ids_for(".a::before:hover { color: red }", target), ["css-interaction-pseudo"], "{target}");
    }
}

#[test]
fn inner_scroll_is_supported_on_every_target() {
    // Every host scrolls inner `overflow: auto / scroll` containers (UIScrollView,
    // NSScrollView, the Windows compositor, Android ScrollingGroup).
    let css = ".list { overflow-y: auto } .strip { overflow: scroll hidden }";
    for target in ["ios", "mac", "windows", "android"] {
        assert!(ids_for(css, target).is_empty(), "{target}");
    }
    assert!(ids_for(".a { overflow: hidden }", "ios").is_empty());
}

#[test]
fn undeclared_custom_properties_are_not_guessed() {
    // Set at run time (inline style): nothing to check statically.
    assert!(lint(".a { display: var(--from-js) }").is_empty());
    assert!(lint(":root { --w: 10px } .a { width: var(--w) }").is_empty());
}

/// What the core now supports lints clean; every value or combination it does not
/// handle stays an exact error.
#[test]
fn css_c1_supported() {
    for css in [
        ".a { overflow: hidden; white-space: nowrap; text-overflow: ellipsis }",
        ".a { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden }",
        ".a { display: -webkit-box; -webkit-box-orient: block-axis; -webkit-line-clamp: 3; overflow-y: clip }",
        ".a { word-break: break-all } .b { word-break: keep-all } .c { word-break: break-word } .d { word-break: normal }",
        ".a { overflow-wrap: anywhere } .b { overflow-wrap: break-word } .c { word-wrap: break-word }",
        ".a { aspect-ratio: 16 / 9 } .b { aspect-ratio: 1 } .c { aspect-ratio: auto 4/3 } .d { aspect-ratio: auto }",
        ".a::before { content: \"\\2022  \"; color: red } .a::after { content: attr(data-x) \" !\" } .b:before { content: '' }",
        ".a { pointer-events: none } .b { pointer-events: auto } .c { user-select: none; -webkit-user-select: none }",
        ".d { user-select: all } .e { user-select: text }",
    ] {
        assert!(lint(css).is_empty(), "{css}: {:?}", lint(css));
    }
}

#[test]
fn css_c1_errors() {
    let cases: &[(&str, &str)] = &[
        (".a { line-clamp: 2 }", "css-line-clamp"),
        (".a { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2 }", "css-line-clamp-overflow"),
        (".a { display: -webkit-box; -webkit-line-clamp: 2; overflow: hidden }", "css-display-legacy-box"),
        (".a { display: -webkit-inline-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden }", "css-display-legacy-box"),
        (".a { text-overflow: \"…\" }", "css-value"),
        (".a { text-overflow: clip ellipsis }", "css-value"),
        (".a { text-overflow: fade }", "css-value"),
        (".a { -webkit-line-clamp: 0 }", "css-value"),
        (".a { word-break: auto-phrase }", "css-value"),
        (".a { overflow-wrap: normal anywhere }", "css-value"),
        (".a { aspect-ratio: -1 }", "css-value"),
        (".a { aspect-ratio: 1 / 2 / 3 }", "css-value"),
        (".a { aspect-ratio: auto auto }", "css-value"),
        (".a::before { content: counter(x) }", "css-value"),
        (".a::before { content: open-quote }", "css-value"),
        (".a::before { content: url(a.png) }", "css-value"),
        (".a::before { content: \"x\" / \"alt\" }", "css-value"),
        (".a::marker { color: red }", "css-pseudo-element"),
        (".a::first-letter { color: red }", "css-pseudo-element"),
        (".a::selection { color: red }", "css-pseudo-element"),
        (".a:placeholder { color: red }", "css-selector"),
        (".a { text-underline-offset: from-font }", "css-value"),
        (".a { text-underline-offset: 2ch }", "css-unit"),
        (".a { font-variant-numeric: normal tabular-nums }", "css-value"),
        (".a { font-variant-numeric: tabular-nums proportional-nums }", "css-value"),
        (".a::before:hover { color: red }", "css-interaction-pseudo"),
        (".a::before .b { color: red }", "css-selector"),
        (".a { pointer-events: visiblePainted }", "css-value"),
        (".a { user-select: contain }", "css-value"),
    ];
    for (css, id) in cases {
        assert_eq!(ids(css), [*id], "{css}");
    }
}

/// Custom properties declared inside nested rules (un-optimized Tailwind v4 output) are checked
/// where they are used, as top-level ones are.
#[test]
fn nested_custom_properties_are_linted() {
    assert!(lint(".a { &:hover { --x: 4px; translate: var(--x) 0 } }").is_empty());
    assert!(!lint(".a { &:hover { --x: red; translate: var(--x) 0 } }").is_empty());
}

#[test]
fn typography_placeholder_and_list_style_positive_and_fail_closed() {
    // Supported text-underline-offset values.
    assert!(lint(".a { text-underline-offset: auto; }").is_empty());
    assert!(lint(".a { text-underline-offset: 3px; }").is_empty());
    assert!(lint(".a { text-underline-offset: -2px; }").is_empty());
    assert!(lint(".a { text-underline-offset: 0.25em; }").is_empty());
    assert!(lint(".a { text-underline-offset: 25%; }").is_empty());
    assert!(lint(".a { text-underline-offset: calc(2px + 10%); }").is_empty());

    // Supported font-variant-numeric values + Tailwind v4 composed var() pattern.
    assert!(lint(".a { font-variant-numeric: normal; }").is_empty());
    assert!(lint(".a { font-variant-numeric: tabular-nums; }").is_empty());
    assert!(lint(".a { font-variant-numeric: oldstyle-nums proportional-nums slashed-zero; }").is_empty());
    assert!(lint(
        "*, ::before, ::after, ::backdrop, ::placeholder { --tw-ordinal: initial; --tw-slashed-zero: initial; --tw-numeric-figure: initial; --tw-numeric-spacing: initial; --tw-numeric-fraction: initial; }
         .tabular-nums { --tw-numeric-spacing: tabular-nums; font-variant-numeric: var(--tw-ordinal,) var(--tw-slashed-zero,) var(--tw-numeric-figure,) var(--tw-numeric-spacing,) var(--tw-numeric-fraction,); }"
    ).is_empty());
    assert_eq!(
        ids("*, ::before, ::after { --tw-ordinal: initial; --tw-numeric-spacing: initial; }
             .bad { --tw-ordinal: ordinal; font-variant-numeric: var(--tw-ordinal,) var(--tw-numeric-spacing,); }"),
        ["css-font-variant-numeric"]
    );
    // 5 sequential var() slots with a nested var() on the 5th slot must NOT fail open on depth limit.
    assert_eq!(
        ids("*, ::before, ::after { --tw-ordinal: initial; --tw-slashed-zero: initial; --tw-numeric-figure: initial; --tw-numeric-spacing: initial; --tw-numeric-fraction: initial; }
             :root { --frac: diagonal-fractions; }
             .nested-bad { --tw-numeric-fraction: var(--frac); font-variant-numeric: var(--tw-ordinal,) var(--tw-slashed-zero,) var(--tw-numeric-figure,) var(--tw-numeric-spacing,) var(--tw-numeric-fraction,); }"),
        ["css-font-variant-numeric"]
    );
    // Bare Tailwind composed utility (all optional var() slots unset -> empty fallback -> unset in Chromium).
    assert!(lint(
        "*, ::before, ::after { --tw-blur: initial; --tw-brightness: initial; --tw-contrast: initial; --tw-grayscale: initial; --tw-hue-rotate: initial; --tw-invert: initial; --tw-saturate: initial; --tw-sepia: initial; --tw-drop-shadow: initial; }
         .filter { filter: var(--tw-blur,) var(--tw-brightness,) var(--tw-contrast,) var(--tw-grayscale,) var(--tw-hue-rotate,) var(--tw-invert,) var(--tw-saturate,) var(--tw-sepia,) var(--tw-drop-shadow,); }"
    ).is_empty());
    // Cartesian product > 64 combinations (3^4 = 81 valid prefix combos) must still catch an
    // unsupported value in the 5th slot without failing open past the 64-entry cap.
    assert_eq!(
        ids(".a1 { --f1: blur(1px); --f2: brightness(1); --f3: contrast(1); --f4: saturate(1); }
             .a2 { --f1: blur(2px); --f2: brightness(2); --f3: contrast(2); --f4: saturate(2); }
             .a3 { --f5: sepia(1); }
             .many { filter: var(--f1,) var(--f2,) var(--f3,) var(--f4,) var(--f5,); }"),
        ["css-filter-function"]
    );

    // Supported ::placeholder + CSS Color 5 color-mix() (currentcolor + transparent or concrete color).
    assert!(lint("::placeholder { opacity: 1; color: color-mix(in oklab, currentcolor 50%, transparent); }").is_empty());
    assert!(lint("::placeholder { color: color-mix(in oklab, currentcolor 50%, red); }").is_empty());
    assert!(lint("input::placeholder, textarea::placeholder { color: #64748b; opacity: 0.8; }").is_empty());
    assert_eq!(ids("::placeholder { color: color-mix(in bogus, currentcolor 50%, red); }"), ["css-value"]);
    assert_eq!(ids("input::placeholder { font-size: 12px; }"), ["css-placeholder-property"]);

    // Supported list-style-type values.
    for kw in [
        "none", "disc", "circle", "square", "decimal", "decimal-leading-zero",
        "lower-alpha", "lower-latin", "upper-alpha", "upper-latin", "lower-roman", "upper-roman",
    ] {
        assert!(lint(&format!("ul {{ list-style-type: {kw}; }}")).is_empty(), "{kw}");
    }
    assert_eq!(ids("ul { list-style-type: armenian; }"), ["css-list-style"]);
    assert_eq!(ids("ul { list-style-type: \"-\"; }"), ["css-list-style"]);
}

/// Every property in `SVG_PROPERTIES` is value-validated against the subset `bake-svg` parses
/// and renders, failing closed on unsupported/invalid values while accepting CSS-wide keywords,
/// `var(...)`, and supported SVG values.
#[test]
fn svg_properties_validate_values_fail_closed() {
    let table: &[(&str, &[&str], &[(&str, &str)])] = &[
        (
            "clip-rule",
            &["nonzero", "evenodd", "EvenOdd"],
            &[("bogus", "css-value"), ("auto", "css-value"), ("none", "css-value"), ("nonzero evenodd", "css-value")],
        ),
        (
            "dominant-baseline",
            &[
                "auto",
                "alphabetic",
                "middle",
                "central",
                "hanging",
                "text-before-edge",
                "text-top",
                "text-after-edge",
                "text-bottom",
                "ideographic",
                "mathematical",
            ],
            &[
                ("use-script", "css-value"),
                ("no-change", "css-value"),
                ("reset-size", "css-value"),
                ("baseline", "css-value"),
                ("bogus", "css-value"),
            ],
        ),
        (
            "fill",
            &[
                "none",
                "currentColor",
                "transparent",
                "#ff0000",
                "#0f8",
                "rebeccapurple",
                "rgb(255 0 0 / 50%)",
                "hsl(120, 100%, 50%)",
                "url(#grad)",
                "url('#grad')",
                r##"url("#grad") none"##,
                "url(#grad) red",
                "url(#grad) currentColor",
            ],
            &[
                ("context-fill", "css-svg-paint-server"),
                ("context-stroke", "css-svg-paint-server"),
                ("url(#grad) context-fill", "css-svg-paint-server"),
                ("color(display-p3 1 0 0)", "css-color-p3"),
                ("url(https://example.com/a.svg#grad)", "css-value"),
                ("url(other.svg#grad)", "css-value"),
                ("url(#)", "css-value"),
                ("url()", "css-value"),
                ("url(#grad) bogus", "css-value"),
                ("url(#grad) red blue", "css-value"),
                ("bogus", "css-value"),
                ("12px", "css-value"),
            ],
        ),
        (
            "fill-opacity",
            &["0", "0.5", ".25", "1", "0%", "50%", "100%"],
            &[("none", "css-value"), ("auto", "css-value"), ("10px", "css-value"), ("opaque", "css-value"), ("0.5 0.5", "css-value")],
        ),
        (
            "fill-rule",
            &["nonzero", "evenodd", "NONZERO"],
            &[("bogus", "css-value"), ("winding", "css-value"), ("auto", "css-value"), ("none", "css-value")],
        ),
        (
            "mask-type",
            &["luminance", "alpha", "ALPHA"],
            &[("auto", "css-value"), ("none", "css-value"), ("match-source", "css-value"), ("bogus", "css-value")],
        ),
        (
            "stop-color",
            &[
                "currentColor",
                "transparent",
                "#10b981",
                "#fff",
                "#11223380",
                "red",
                "rgb(16, 185, 129)",
                "rgba(16, 185, 129, 0.5)",
                "hsl(160 84% 39% / 50%)",
            ],
            &[
                ("color(display-p3 1 0 0)", "css-color-p3"),
                ("none", "css-value"),
                ("url(#grad)", "css-value"),
                ("context-fill", "css-value"),
                ("hwb(0 0% 0%)", "css-value"),
                ("light-dark(red, blue)", "css-value"),
                ("Canvas", "css-value"),
                ("bogus", "css-value"),
                ("12px", "css-value"),
            ],
        ),
        (
            "stop-opacity",
            &["0", "0.45", ".5", "1", "0%", "45%", "100%"],
            &[("none", "css-value"), ("auto", "css-value"), ("5px", "css-value"), ("50%%", "css-value"), ("bogus", "css-value")],
        ),
        (
            "stroke",
            &[
                "none",
                "currentColor",
                "#14111c",
                "blue",
                "rgb(0 0 255)",
                "url(#coil)",
                "url('#coil') #ffb347",
                "url(#coil) none",
            ],
            &[
                ("context-stroke", "css-svg-paint-server"),
                ("context-fill", "css-svg-paint-server"),
                ("url(#coil) context-stroke", "css-svg-paint-server"),
                ("url(https://example.com/a.svg#coil)", "css-value"),
                ("url(#)", "css-value"),
                ("url(#coil) bogus", "css-value"),
                ("bogus", "css-value"),
            ],
        ),
        (
            "stroke-dasharray",
            &["none", "0", "0 0", "4", "4 2", "4, 2", "4,2", "4, 2, 1", "4px 2.5px", "10% 5%", "1em 0.5rem", "1pt 2pc 0.1in 1cm 2mm 4q"],
            &[
                ("solid", "css-value"),
                ("dashed", "css-value"),
                ("auto", "css-value"),
                ("-4 2", "css-value"),
                ("4 -2px", "css-value"),
                (",4", "css-value"),
                ("4,", "css-value"),
                ("4,,2", "css-value"),
                ("none 4", "css-value"),
                ("4vw 2vw", "css-value"),
                ("calc(4px + 2px)", "css-value"),
                ("2ex 2px", "css-unit"),
                ("2ch 1ch", "css-unit"),
            ],
        ),
        (
            "stroke-dashoffset",
            &["0", "4", "-4", "4.5px", "-2.5px", "10%", "-50%", "1em", "0.5rem", "1pt", "1pc", "0.1in", "1cm", "2mm", "4q"],
            &[
                ("none", "css-value"),
                ("auto", "css-value"),
                ("bogus", "css-value"),
                ("4 2", "css-value"),
                ("10vw", "css-value"),
                ("calc(4px)", "css-value"),
                ("2ch", "css-unit"),
                ("2ex", "css-unit"),
            ],
        ),
        (
            "stroke-linecap",
            &["butt", "round", "square", "ROUND"],
            &[("miter", "css-value"), ("bevel", "css-value"), ("flat", "css-value"), ("none", "css-value"), ("bogus", "css-value")],
        ),
        (
            "stroke-linejoin",
            &["miter", "miter-clip", "round", "bevel", "BEVEL"],
            &[("arcs", "css-value"), ("butt", "css-value"), ("square", "css-value"), ("none", "css-value"), ("bogus", "css-value")],
        ),
        (
            "stroke-miterlimit",
            &["1", "1.0", "4", "10.5", "+4"],
            &[("0", "css-value"), ("0.5", "css-value"), ("0.99", "css-value"), ("-4", "css-value"), ("4px", "css-value"), ("4%", "css-value"), ("auto", "css-value"), ("bogus", "css-value")],
        ),
        (
            "stroke-opacity",
            &["0", "0.8", ".5", "1", "0%", "80%", "100%"],
            &[("none", "css-value"), ("auto", "css-value"), ("2px", "css-value"), ("bogus", "css-value")],
        ),
        (
            "stroke-width",
            &["0", "1", "1.5", "2px", "0.5em", "1rem", "10%", "1pt"],
            &[
                ("-1", "css-value"),
                ("-2px", "css-value"),
                ("none", "css-value"),
                ("auto", "css-value"),
                ("thin", "css-value"),
                ("bogus", "css-value"),
                ("2ch", "css-unit"),
                ("2ex", "css-unit"),
            ],
        ),
        (
            "text-anchor",
            &["start", "middle", "end", "MIDDLE"],
            &[("left", "css-value"), ("right", "css-value"), ("center", "css-value"), ("justify", "css-value"), ("bogus", "css-value")],
        ),
    ];

    let mut tested: Vec<&str> = table.iter().map(|(p, _, _)| *p).collect();
    tested.sort_unstable();
    let mut expected: Vec<&str> = SVG_PROPERTIES.to_vec();
    expected.sort_unstable();
    assert_eq!(tested, expected, "test table must cover every property in SVG_PROPERTIES");

    for (prop, ok_values, bad_values) in table {
        // CSS-wide keywords and undeclared custom properties always pass.
        for wide in ["inherit", "initial", "unset", "revert", "revert-layer", "var(--runtime-svg)"] {
            let css = format!(".icon {{ {prop}: {wide}; }}");
            assert!(lint(&css).is_empty(), "{css}: {:?}", lint(&css));
        }
        // Supported values pass directly and through var().
        for val in *ok_values {
            let css = format!(".icon {{ {prop}: {val}; }}");
            assert!(lint(&css).is_empty(), "{css}: {:?}", lint(&css));
            let via_var = format!(":root {{ --v: {val}; }} .icon {{ {prop}: var(--v); }}");
            assert!(lint(&via_var).is_empty(), "{via_var}: {:?}", lint(&via_var));
        }
        // Unsupported/invalid values fail closed directly and through var().
        for (val, want_id) in *bad_values {
            let css = format!(".icon {{ {prop}: {val}; }}");
            assert_eq!(ids(&css), [*want_id], "{css}");
            let via_var = format!(":root {{ --v: {val}; }} .icon {{ {prop}: var(--v); }}");
            assert_eq!(ids(&via_var), [*want_id], "{via_var}");
        }
    }

    // Unclosed paint server url() at end of declaration block also fails closed.
    assert_eq!(ids(".icon { fill: url(#grad }"), ["css-value"]);
    assert_eq!(ids(".icon { stroke: url(#grad }"), ["css-value"]);
}

#[test]
fn minified_adjacent_vars_preserve_token_boundaries() {
    let css = r#"
        :root {
            --tw-duration: .1s;
            --tw-ease: cubic-bezier(.4, 0, .2, 1);
        }
        .anim {
            animation: accordion-up var(--tw-animation-duration,var(--tw-duration,.2s))var(--tw-ease,ease-out)var(--tw-animation-delay,0s)var(--tw-animation-iteration-count,1)var(--tw-animation-direction,normal)var(--tw-animation-fill-mode,none);
        }
    "#;
    assert!(lint(css).is_empty(), "expected no diagnostics, got: {:?}", lint(css));
}

#[test]
fn custom_property_values_validate_unreadable_syntax_and_unsupported_functions() {
    // Valid custom properties (including shadcn channel triples, fonts, shadows, calc, var, safe-area env) pass.
    let valid = r#"
        x {
            --gap: 8px;
            --offset: -4;
            --fg: #111;
            --alpha: 0.5;
            --radius: 0.625rem;
            --hsl-channels: 222.2 84% 4.9%;
            --font-sans: 'Geist', sans-serif;
            --font-ko: 맑은고딕, sans-serif;
            --sep: —;
            --ref-unit-like: var(--2ch);
            --ref-lh-like: var(--10lh);
            --ref-ex-like: var(--1ex);
            --ref-under-like: var(--_2ch);
            --data-uri: url(data:image/svg+xml;base64,PHN2Zz4=);
            --label-env: "env(foo)";
            --shadow: 0 1px 2px rgba(0, 0, 0, 0.1), 0 2px 4px #000;
            --normal-bg: var(--popover);
            --radius-sm: calc(var(--radius) * 0.6);
            --safe-top: env(safe-area-inset-top, 0px);
            --mix-ok: color-mix(in oklab, currentcolor 50%, transparent);
            --mix-srgb: color-mix(in srgb, red, blue);
            --mix-current-red: color-mix(in oklab, currentcolor 50%, red);
            --oklch-ok: oklch(0.6 0.2 250);
            --oklab-ok: oklab(0.5 0.1 0.1);
            --lab-ok: lab(50% 20 30);
            --lch-ok: lch(50% 40 200);
            --color-srgb: color(srgb 0.2 0.4 0.6 / 0.8);
            --color-srgb-linear: color(srgb-linear 0.2 0.4 0.6);
            --light-dark-ok: light-dark(oklch(0.6 0.2 250), #eee);
            --transform-ok: translateX(-50%) scale(1.1);
            --ratio: 16 / 9;
            --quoted: "a; b { c } (unbalanced";
            --tw-empty: ;
            --reset: initial;
        }
    "#;
    assert!(lint(valid).is_empty(), "expected valid custom properties to pass, got: {:?}", lint(valid));

    // Unreadable syntax and runtime-unsupported functions inside custom properties fail closed.
    let bad_cases: &[(&str, &str)] = &[
        ("x { --bg: oklch(bogus); }", "css-value"),
        ("x { --bg: color-mix(in bogus, red, blue); }", "css-value"),
        ("x { --bg: color(rec2020 1 0 0); }", "css-value"),
        ("x { --bg: color(display-p3 1 0 0); }", "css-color-p3"),
        ("x { --w: 10ch; }", "css-unit"),
        ("x { --f: sepia(1); }", "css-filter-function"),
        ("x { --x: unknown-fn(1); }", "css-value"),
        (r#"x { --x: (\") unknown-fn(1); }"#, "css-value"),
        ("x { --x: light-dark(unknown-fn(1), #fff); }", "css-value"),
        ("x { --x: rgb(1, 2; }", "css-value"),
        ("x { --x: calc(10px)); }", "css-value"),
        ("x { --x: [1fr; }", "css-value"),
        (r#"x { --x: "unterminated; }"#, "css-value"),
        ("x { --x: 10px \\\n; }", "css-value"),
        (r"x { --a: 10px \", "css-value"),
        (r#"x { --x: var(--a\", unknown-fn(1)); }"#, "css-value"),
        ("x { --x: var(); }", "css-value"),
        ("x { --x: var(not-custom); }", "css-value"),
        ("x { --x: env(keyboard-inset-height); }", "css-env"),
    ];
    for (css, expected_id) in bad_cases {
        assert_eq!(ids(css), [*expected_id], "{css}");
    }

    // Inline custom properties collected across sources validate var() usages in stylesheets.
    let json_in = r#"[
        {"file": "src/styles.css", "line": 1, "css": ".box { background-color: var(--bg); display: var(--d); }"},
        {"file": "src/App.tsx", "line": 10, "css": "x { --bg: not-a-color; --d: table }"}
    ]"#;
    let out = lint_cli(json_in).expect("lint_cli should succeed");
    assert!(out.contains("css-value"), "expected css-value for invalid inline --bg substitution: {out}");
    assert!(out.contains("css-display-table"), "expected css-display-table for invalid inline --d substitution: {out}");
}

#[test]
fn nested_and_mixed_percent_math_lints_clean_and_rejects_invalid() {
    for css in [
        ".a { width: min(200px, 100%) }",
        ".a { width: clamp(100px, 50%, 180px) }",
        ".a { width: calc(100% - min(40px, 20%)) }",
        ".a { padding-left: max(12px, min(10%, 32px)) }",
        ".a { max-width: clamp(16px, calc(2vw + 8px), 32px) }",
        ".a { width: min(100px, max(40px, 10%)) }",
        ".a { padding-bottom: max(16px, env(safe-area-inset-bottom)) }",
        ".a { width: calc(100% - max(16px, env(safe-area-inset-left))) }",
        ".a { background-position: min(10px, 2rem) 50% }",
        ".a { background-position: calc(100% - 20px) 50% }",
        ".a { background-size: min(200px, 50vw) auto }",
    ] {
        assert!(lint(css).is_empty(), "{css}: {:?}", lint(css));
        for target in ["ios", "mac", "windows", "android"] {
            assert!(ids_for(css, target).is_empty(), "{css} on {target}: {:?}", ids_for(css, target));
        }
    }
    let bad: &[(&str, &str)] = &[
        (".a { width: clamp(10px) }", "css-value"),
        (".a { width: clamp(10px, 20px) }", "css-value"),
        (".a { width: clamp(10px, 20px, 30px, 40px) }", "css-value"),
        (".a { width: min() }", "css-value"),
        (".a { width: min(10px, ) }", "css-value"),
        (".a { width: min(10px, 5) }", "css-value"),
        (".a { width: calc(10px / 0) }", "css-value"),
        (".a { width: calc(10px / 2px) }", "css-value"),
        (".a { width: calc(10px * 20px) }", "css-value"),
        (".a { width: calc(1e308px * 10) }", "css-value"),
        (".a { background-position: min(20px, 10%) 50% }", "css-value"),
        (".a { object-position: clamp(10px, 50%, 40px) center }", "css-value"),
        (".a { background-size: min(200px, 50%) auto }", "css-value"),
        (".a { background-size: -10px }", "css-value"),
        (".a { background-size: -50% auto }", "css-value"),
        (".a { width: min(10ch, 20px) }", "css-unit"),
        (".a { width: calc(100% - min(20px, 5lh)) }", "css-unit"),
    ];
    for (css, want) in bad {
        assert_eq!(ids(css), [*want], "{css}");
    }
}
