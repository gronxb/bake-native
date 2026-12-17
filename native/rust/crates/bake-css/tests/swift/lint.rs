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
@supports (-bake-native:true) { .a { mask: none } }
@supports (display: grid) { .a { color: red } }";
    let mask_column = css.lines().nth(1).unwrap().find("mask:").unwrap() + 1;
    assert_eq!(messages(css), [format!("2:{mask_column} property"), "3:1 at-rule".to_owned()]);
    let sheet = StyleSheet::new(
        "@supports not (-bake-native: true) { .a { color: red } } @supports (-bake-native: true) { .a { color: blue } }",
    );
    assert_eq!(sheet.rule_count(), 1);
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
        (".a { justify-content: baseline }", "css-align-value"),
        (".a { border: 1px dashed red }", "css-border-style"),
        (".a { border-radius: 10px / 20px }", "css-border-radius-elliptical"),
        (".a { text-decoration: blink }", "css-text-decoration"),
        (".a { text-decoration-line: overline }", "css-text-decoration"),
        (".a { text-transform: full-width }", "css-text-transform"),
        (".a { font-style: oblique 10deg }", "css-font-style-oblique"),
        (".a { appearance: textfield }", "css-appearance"),
        (".a { cursor: wait }", "css-cursor"),
        (".a { list-style: disc }", "css-list-style"),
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
        (".a { width: min(100%, 600px) }", "css-math-mixed"),
        (".a { animation: spin 1s paused }", "css-animation-paused"),
        (".a { transition: width 1s }", "css-transition-property"),
        ("@keyframes k { from { width: 0 } }", "css-keyframes-property"),
        (".a:where(.b, :bogus) { color: red }", "css-forgiving-selector"),
        (":nth-child(2 of .b) { color: red }", "css-nth-of"),
        (":host-context(.b) { color: red }", "css-pseudo-never"),
        (":dir(auto) { color: red }", "css-pseudo-never"),
        (".a { unicode-bidi: plaintext }", "css-unicode-bidi"),
        ("@media (inverted-colorz: none) { .a { color: red } }", "css-media-feature"),
        ("@media (min-widht: 10px) { .a { color: red } }", "css-media-feature"),
        ("@container style(--x: 1) { .a { color: red } }", "css-container-feature"),
        ("@layer base { .a { color: red } }", "css-at-rule"),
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
    // `:dir()` matches on every target (the shared cascade), and `unicode-bidi: isolate` is the
    // UA's for `[dir]`; `direction: rtl` holds only where the text backend shapes rtl.
    for css in [":dir(rtl) { color: red }", ":dir(ltr) { color: red }", ".a { unicode-bidi: isolate }", ".a { direction: ltr }"] {
        for target in ["ios", "mac", "windows", "android"] {
            assert!(ids_for(css, target).is_empty(), "{css} {target}");
        }
        assert!(ids(css).is_empty(), "{css}");
    }
    for target in bake_css::RTL_PENDING_TARGETS {
        assert_eq!(ids_for(".a { direction: rtl }", target), ["css-direction"], "{target}");
        assert_eq!(ids_for(":root { --d: rtl } .a { direction: var(--d) }", target), ["css-direction"], "{target}");
    }
    assert_eq!(bake_css::rule_targets("css-direction"), bake_css::RTL_PENDING_TARGETS);
    assert!(ids(".a { direction: rtl }").is_empty(), "a target rule");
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
        (".a::placeholder { color: red }", "css-pseudo-element"),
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
