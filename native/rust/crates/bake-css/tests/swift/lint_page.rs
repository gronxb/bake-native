//! What `html`, `body` and `#root` cannot do on native targets, and container queries.

use bake_css::*;

fn ids(css: &str) -> Vec<&'static str> {
    lint(css).iter().map(|d| d.id).collect()
}

const PAGE: [&str; 5] = ["html", "body", ":root", "#root", "html.dark > body"];

/// Each works on a view, or has a rule of its own that holds everywhere.
const EFFECTS: [&str; 15] = [
    "opacity: 0.5",
    "opacity: 40%",
    "transform: translateX(10px)",
    "-webkit-transform: scale(0.9)",
    "translate: 0 4px",
    "rotate: 3deg",
    "scale: 1.1",
    "backdrop-filter: blur(4px)",
    "-webkit-backdrop-filter: blur(4px)",
    "clip-path: inset(50%)",
    "transition: opacity 200ms",
    "transition-duration: 0s, 150ms",
    "animation: enter 1s",
    "animation-name: none, enter",
    "opacity: var(--half)",
];

#[test]
fn an_effect_on_the_page_itself_is_an_error() {
    for effect in EFFECTS {
        for page in PAGE {
            let css = format!(".x {{ --half: 0.5 }}\n{page} {{\n  color: red;\n  {effect};\n}}");
            let found = lint(&css);
            assert_eq!(found.iter().map(|d| (d.id, d.line)).collect::<Vec<_>>(), [("css-page-effect", 4)], "{css}");
            let subject = page.rsplit(' ').next().unwrap().trim_end_matches(".dark");
            assert!(found[0].message.starts_with(&format!("`{effect}` on `{subject}`")), "{}", found[0].message);
        }
        assert!(ids(&format!(":root {{ --half: 0.5 }} .card {{ {effect} }}")).is_empty(), "{effect} on a view");
    }
}

#[test]
fn what_no_target_draws_keeps_its_own_rule_on_the_page() {
    for (css, id) in [
        ("body { filter: blur(2px) }", "css-filter-function"),
        ("body { mask-image: linear-gradient(red, blue) }", "css-mask"),
        ("body { mix-blend-mode: multiply }", "css-mix-blend-mode"),
        ("body { clip-path: circle(50%) }", "css-page-effect"),
        ("body { backdrop-filter: saturate(2) }", "css-page-effect"),
        ("body { opacity: red }", "css-value"),
        ("body { transition: width 1s }", "css-page-effect"),
    ] {
        assert_eq!(ids(css), [id], "{css}");
    }
}

#[test]
fn a_value_that_changes_nothing_is_allowed_on_the_page() {
    for page in PAGE {
        for value in [
            "opacity: 1", "opacity: 100%", "opacity: inherit", "transform: none", "translate: none", "rotate: none",
            "scale: none", "filter: none", "backdrop-filter: none", "clip-path: none", "transition: none",
            "transition: opacity 0s", "transition-property: opacity", "animation: none", "animation-name: none",
            "animation-duration: 1s", "transform-origin: top left", "overflow: visible", "overflow: inherit",
        ] {
            let css = format!("{page} {{ {value} }}");
            assert!(lint(&css).is_empty(), "{css}: {:?}", lint(&css));
        }
    }
}

/// The window scrolls as `html` or `body` says. `#root` has no scroll view.
#[test]
fn overflow_is_for_html_and_body_and_not_for_root() {
    for value in ["overflow: hidden", "overflow: auto", "overflow-y: scroll", "overflow: visible clip"] {
        for page in ["html", "body", ":root", "html, body"] {
            assert!(ids(&format!("{page} {{ {value} }}")).is_empty(), "{page} {value}");
        }
        for root in ["#root", "div#root", "body > #root", "html, body, #root", ":is(body, #root)"] {
            let found = lint(&format!("{root} {{ {value} }}"));
            assert_eq!(found.iter().map(|d| d.id).collect::<Vec<_>>(), ["css-page-overflow"], "{root} {value}");
            assert!(found[0].message.starts_with(&format!("`{value}` on `#root`")), "{}", found[0].message);
        }
    }
}

/// The rule is for a selector that names one of the three, wherever the declaration stands.
#[test]
fn a_page_rule_is_found_in_every_place() {
    for css in [
        "@media (min-width: 1px) { body { opacity: 0.5 } }",
        "@layer base { body { opacity: 0.5 } }",
        "@supports (-bake-native: true) { body { opacity: 0.5 } }",
        "html { body { opacity: 0.5 } }",
        "body { &.dark { opacity: 0.5 } }",
        "body { @media (min-width: 1px) { opacity: 0.5 } }",
        ".dark body { opacity: 0.5 !important }",
        ":where(html, .a) { opacity: 0.5 }",
        "HTML { opacity: 0.5 }",
    ] {
        assert_eq!(ids(css), ["css-page-effect"], "{css}");
    }
    for css in [
        "* { opacity: 0.5; transition: opacity 1s; overflow: hidden }",
        "div { opacity: 0.5; overflow: hidden }",
        "body .card, #root > .card, :root .card { opacity: 0.5; overflow: hidden }",
        "#root > div { overflow: auto }",
        ":not(body) { opacity: 0.5 }",
        "body::before { opacity: 0.5 }",
        ".body, .html, #rooted { opacity: 0.5; overflow: hidden }",
        "@supports not (-bake-native: true) { body { opacity: 0.5 } #root { overflow: hidden } }",
    ] {
        assert!(lint(css).is_empty(), "{css}: {:?}", lint(css));
    }
}

#[test]
fn container_queries_are_an_error() {
    for (css, what) in [
        ("@container (min-width: 10px) { .a { width: 50cqw } }", "`@container (min-width: 10px)`"),
        ("@container card style(--x: 1) { .a { color: red } }", "`@container card style(--x: 1)`"),
        (".a { @container (width > 1px) { color: red } }", "`@container (width > 1px)`"),
        (".a { container: card / inline-size }", "`container: card / inline-size`"),
        (".a { container-type: inline-size }", "`container-type: inline-size`"),
        (".a { container-type: normal }", "`container-type: normal`"),
        (".a { container-name: card }", "`container-name: card`"),
    ] {
        let found = lint(css);
        assert_eq!(found.iter().map(|d| d.id).collect::<Vec<_>>(), ["css-container"], "{css}");
        assert!(found[0].message.starts_with(what), "{}", found[0].message);
        assert!(found[0].message.contains("@media") && found[0].message.contains("onLayout"), "{}", found[0].message);
    }
    assert!(lint("@supports not (-bake-native: true) { @container (width > 1px) { .a { container-type: size } } }").is_empty());
    assert!(!supported_properties().iter().any(|name| name.starts_with("container")));
}
