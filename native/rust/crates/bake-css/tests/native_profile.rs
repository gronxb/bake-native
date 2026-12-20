//! The same native profile governs declarations, motion and advertised capabilities.

use bake_css::{NATIVE_TARGETS, collect_vars, lint_with, supported_properties, Vars};

fn check(css: &str, expected: &[&str]) {
    let mut vars = Vars::new();
    collect_vars(css, &mut vars);
    for target in NATIVE_TARGETS {
        let diagnostics = lint_with(css, Some(target), &vars);
        let ids: Vec<_> = diagnostics.iter().map(|d| d.id).collect();
        assert_eq!(ids, expected, "{target} {css}: {diagnostics:?}");
    }
}

#[test]
fn primitive_styles_pass_on_every_host() {
    check(
        r#"
        :root { --space: 8px; }
        @media (min-width: 320px) {
            #app > .card:hover {
                display: flex; flex-flow: row wrap; flex: 1 1 auto; order: 1;
                align-items: center; align-self: stretch; align-content: normal;
                justify-content: space-between; gap: var(--space);
                width: 100%; max-height: 320px; min-width: 0; aspect-ratio: 2 / 1;
                padding: 8px; margin: 0 auto; box-sizing: border-box;
                border: 1px solid red; border-radius: 4px;
                position: sticky; inset: 0 auto auto 0; z-index: 1; overflow: hidden;
                background: linear-gradient(to right, red, blue);
                box-shadow: 0 1px 4px black; opacity: 0.8; visibility: visible;
                pointer-events: auto; transform: translateX(3px); transform-origin: center;
                translate: 1px 2px; rotate: 45deg; scale: 1;
                animation: fade 1s; transition: transform 200ms;
            }
        }
        @keyframes fade { from { opacity: 0 } to { opacity: 1 } }
        .title { font: 16px system-ui; line-height: 1.5; letter-spacing: 1px;
            text-align: start; text-decoration: underline; text-transform: uppercase;
            text-overflow: ellipsis; white-space: nowrap; word-break: normal; overflow-wrap: anywhere; }
        .title:active { color: red }
        .hidden { display: none }
        input:focus { border-color: blue }
        input:disabled { opacity: 0.5 }
        input::placeholder { color: gray }
        .photo { object-fit: cover; object-position: center }
        .icon { fill: red; stroke: blue; stroke-width: 2px; fill-opacity: 1; stroke-opacity: 0.5 }
        "#,
        &[],
    );
}

#[test]
fn unsupported_properties_are_never_advertised_or_deferred() {
    let names = supported_properties();
    for (rule, properties) in [
        ("css-mask", "mask mask-size mask-image mask-position mask-repeat mask-mode mask-composite -webkit-mask"),
        ("css-mix-blend-mode", "mix-blend-mode"),
        ("css-table", "table-layout border-collapse border-spacing caption-side"),
        ("css-list-style", "list-style list-style-type list-style-image list-style-position"),
        ("css-vertical-align", "vertical-align"),
    ] {
        for name in properties.split_whitespace() {
            assert!(!names.contains(&name), "{name}");
            check(&format!(".a {{ {name}: var(--runtime); {name}: initial }}"), &[rule, rule]);
        }
    }
}

#[test]
fn display_gate_checks_aliases_and_substitutions() {
    for value in ["inline", "inline flow", "list-item"] {
        check(&format!(".a {{ display: {value} }}"), &["css-display"]);
    }
    check(":root { --a: INLINE } .x { display: var(--a) }", &["css-display"]);
    check(".x { display: var(--unset, inline-table) }", &["css-display-table"]);
    check(".x { position: fixed }", &[]);
}

#[test]
fn layers_registrations_and_outlines_use_the_native_profile() {
    check(
        r#"
        @layer theme, utilities;
        @layer theme {
            @property --ring { syntax: "<length>"; inherits: false; initial-value: 2px }
        }
        @layer utilities {
            .ring:focus { outline: var(--ring) solid blue; outline-offset: -1px }
            @layer { .other { outline-color: red; outline-width: 1px; outline-style: dashed } }
        }
        .a { @layer theme { outline: none } }
        "#,
        &[],
    );
    check("@layer base { .a { display: inline } }", &["css-display"]);
    check(".a { @layer base { filter: invert(1) } }", &["css-filter-function"]);
    check("@property --x { syntax: '<length>'; inherits: false }", &["css-at-rule"]);
    check(".a { @property --x { syntax: '*'; inherits: false } }", &["css-at-rule"]);
    check(".a { outline-unknown: var(--x) }", &["css-property"]);
}

#[test]
fn unsupported_at_rules_fail_at_every_depth_except_the_web_gate() {
    for rule in ["@scope (.a) {}", "@unknown theme;"] {
        check(rule, &["css-at-rule"]);
        check(&format!("@media (width > 10px) {{ {rule} }}"), &["css-at-rule"]);
        check(&format!(".a {{ {rule} }}"), &["css-at-rule"]);
        check(&format!("@supports not (-bake-native: true) {{ {rule} }}"), &[]);
    }
}

#[test]
fn invalid_background_colors_and_alignment_do_not_override_valid_values() {
    for css in [".a { background: red, green }", ".a { text-align: auto }"] {
        check(css, &["css-value"]);
        assert_eq!(bake_css::StyleSheet::new(css).rule_count(), 0);
    }
}

#[test]
fn backdrop_probes_and_declarations_share_the_blur_subset() {
    for property in ["backdrop-filter", "-webkit-backdrop-filter"] {
        for value in ["blur(2px)", "none", "var(--tw)"] {
            check(&format!("@supports ({property}: {value}) {{ .a {{ display: inline }} }}"), &["css-display"]);
            check(&format!("@supports not ({property}: {value}) {{ .a {{ display: inline }} }}"), &[]);
        }
        for value in ["blur(-5px)", "blur(25%)", "blur(2px) grayscale(1)", "url(#a)"] {
            check(&format!(".a {{ {property}: {value} }}"), &["css-backdrop-filter"]);
            check(&format!("@supports ({property}: {value}) {{ .a {{ display: inline }} }}"), &[]);
        }
    }
}
