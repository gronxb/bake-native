//! `@supports` with brackets around the whole condition, as Tailwind writes it in development: the
//! build check and the cascade read it alike.

#[path = "support/mod.rs"]
mod support;

use bake_css::*;
use support::*;

const WEB_ONLY: [&str; 3] =
    ["not (-bake-native: true)", "(not (-bake-native: true))", "not ((-bake-native: true))"];
const NATIVE_ONLY: [&str; 3] =
    ["(-bake-native: true)", "((-bake-native: true))", "(not (not (-bake-native: true)))"];

/// The rule at the top level, inside `@layer`, and nested in a style rule.
fn sheets(condition: &str, declaration: &str) -> [String; 3] {
    [
        format!(".a {{ color: green }} @supports {condition} {{ .a {{ {declaration} }} }}"),
        format!("@layer base {{ .a {{ color: green }} @supports {condition} {{ .a {{ {declaration} }} }} }}"),
        format!(".a {{ color: green; @supports {condition} {{ {declaration} }} }}"),
    ]
}

fn color(css: &str) -> Rgba {
    style(css, n("div").cls("a")).color
}

#[test]
fn a_web_only_rule_is_not_applied() {
    for condition in WEB_ONLY {
        for css in sheets(condition, "color: red") {
            assert_eq!(color(&css), rgb(0.0, 128.0, 0.0), "{css}");
        }
    }
}

#[test]
fn a_native_only_rule_is_applied() {
    for condition in NATIVE_ONLY {
        for css in sheets(condition, "color: red") {
            assert_eq!(color(&css), rgb(255.0, 0.0, 0.0), "{css}");
        }
    }
}

#[test]
fn a_joined_condition_is_read_alike_by_the_check_and_the_cascade() {
    let supported = "(-webkit-backdrop-filter: blur(4px)) or (backdrop-filter: blur(4px))";
    let refused = "(not (-bake-native: true)) and (backdrop-filter: blur(4px))";
    for (condition, applied) in [(supported, true), (refused, false)] {
        for css in sheets(condition, "color: red") {
            assert_eq!(color(&css) == rgb(255.0, 0.0, 0.0), applied, "{css}");
        }
        for css in sheets(condition, "vertical-align: baseline") {
            let ids: Vec<_> = lint(&css).iter().map(|d| d.id).collect();
            assert_eq!(ids, if applied { vec!["css-vertical-align"] } else { vec![] }, "{css}");
        }
    }
}

#[test]
fn the_build_checks_what_native_applies() {
    let ids = |css: &str| lint(css).iter().map(|d| d.id).collect::<Vec<_>>();
    for condition in WEB_ONLY {
        for css in sheets(condition, "vertical-align: baseline") {
            assert_eq!(ids(&css), [""; 0], "{css}");
        }
    }
    for condition in NATIVE_ONLY {
        for css in sheets(condition, "vertical-align: baseline") {
            assert_eq!(ids(&css), ["css-vertical-align"], "{css}");
        }
    }
    // A condition native cannot answer is still refused, never read as one half of it.
    for css in sheets("(not (-bake-native: true)) and (display: grid)", "color: red") {
        assert_eq!(ids(&css), ["css-supports"], "{css}");
    }
}
