//! The native build gate for CSS (fail closed). `bake build` hands it the app's stylesheets:
//!
//! stdin `[{file, line, css}]` or `{sources, target, androidMinSdk}`; stdout the diagnostics
//! (`[{file, line, column, kind, id, message}]`, see [`bake_css::lint_cli`]). Every rule in
//! `bake_css::RULES` that holds on the target is a build error.
//!
//! `--supported-features`: the support data the docs are generated from (tools/native-support.ts).
//! `--font-faces`: the `@font-face` rules of a stylesheet (stdin), as the bundle's `fonts` entries.
//! `--first-screens`: which baked first screens show nothing before JavaScript runs (rule `first-screen-empty`).
//! `--version`: what the tool was built for (`@bake-native/core`'s compat.json), checked by `bake`.

use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    error::Error,
    io::{self, Read},
};

/// The version table this checkout builds for: the tool reports it so `bake` refuses a linter built
/// from another release (packages/core/src/compat.ts).
const COMPAT: &str = include_str!("../../../../../packages/core/compat.json");

/// The native view profile uses flex layout.
const SUPPORTS_INLINE_FORMATTING_CONTEXT: bool = false;

fn version() -> Result<Value, Box<dyn Error>> {
    let table: Value = serde_json::from_str(COMPAT)?;
    Ok(json!({
        "tool": "bake-css-lint",
        "version": table["@bake-native/core"],
        "schemaDigest": table["schemaDigest"],
        "batchDigest": table["batchDigest"],
    }))
}

/// The support data: CSS rules, properties and their accepted keywords per target.
fn supported_features() -> Value {
    let targets = bake_css::NATIVE_TARGETS;
    let keywords: BTreeMap<&str, BTreeMap<&str, Vec<&str>>> = bake_css::keyword_properties()
        .into_iter()
        .map(|p| (p, targets.iter().map(|&t| (t, bake_css::accepted_values(p, Some(t)))).collect()))
        .collect();
    json!({
        "properties": bake_css::supported_properties(),
        "ignoredHints": bake_css::IGNORED_HINTS,
        "inlineFormattingContext": SUPPORTS_INLINE_FORMATTING_CONTEXT,
        "rules": bake_css::RULES.iter().map(|r| json!({
            "id": r.id, "what": r.what, "why": r.why, "instead": r.instead,
            "targets": bake_css::rule_targets(r.id),
        })).collect::<Vec<_>>(),
        "targets": targets,
        "keywords": keywords,
    })
}

/// The `@font-face` rules native registers from a stylesheet: the descriptors for hosts, and `css`
/// (the canonical body every host parses with `bake_css::parse_font_face`).
fn font_faces(css: &str) -> Value {
    use bake_css::{FontFaceStyle, FontSource};
    let sheet = bake_css::StyleSheet::new(css);
    Value::Array(
        sheet
            .font_faces
            .iter()
            .map(|f| {
                json!({
                    "family": f.family,
                    "sources": f.sources.iter().map(|s| match s {
                        FontSource::Url { url, format } => json!({ "url": url, "format": format.as_str() }),
                        FontSource::Local(name) => json!({ "local": name }),
                    }).collect::<Vec<_>>(),
                    "weight": [f.weight.0, f.weight.1],
                    "style": match f.style {
                        FontFaceStyle::Normal => json!("normal"),
                        FontFaceStyle::Italic => json!("italic"),
                        FontFaceStyle::Oblique(a, b) => json!(["oblique", a, b]),
                    },
                    "stretch": [f.stretch.0, f.stretch.1],
                    "unicodeRange": f.unicode_range.iter().map(|(a, b)| json!([a, b])).collect::<Vec<_>>(),
                    "display": f.display.as_str(),
                    "css": f.to_css(),
                })
            })
            .collect(),
    )
}

/// stdin: one line of JSON, then the stylesheets and the `.baked` files, one after the other. The line is
/// `[[size of each stylesheet], [[size of a file, number of its stylesheet], …]]`, in bytes. Gives for each file whether
/// it certainly shows nothing.
fn first_screens(input: &[u8]) -> Result<Value, Box<dyn Error>> {
    let end = input.iter().position(|&b| b == b'\n').ok_or("no line with the sizes of the files")?;
    let (sheets, screens): (Vec<usize>, Vec<(usize, usize)>) = serde_json::from_slice(&input[..end])?;
    let mut rest = &input[end + 1..];
    let mut next = |size| -> Result<&[u8], Box<dyn Error>> {
        let (part, others) = rest.split_at_checked(size).ok_or("the input is cut off")?;
        rest = others;
        Ok(part)
    };
    let mut styles = Vec::new();
    for size in sheets {
        styles.push(bake_wasm::FirstScreens::new(std::str::from_utf8(next(size)?)?));
    }
    let mut empty = Vec::new();
    for (size, sheet) in screens {
        let mut session = bake_wasm::StudioSession::new();
        session.load_baked(next(size)?, None).map_err(|e| format!("a baked first screen does not load: {e:?}"))?;
        empty.push(styles.get_mut(sheet).ok_or("no such stylesheet")?.is_empty(&mut session));
    }
    Ok(json!(empty))
}

/// The diagnostics for one build input (see the module docs).
fn lint(input: &str) -> Result<String, Box<dyn Error>> {
    let data: Value = serde_json::from_str(input)?;
    if data.is_array() {
        return Ok(bake_css::lint_cli(input)?);
    }
    let target = data["target"].as_str().or(data["preview"]["target"].as_str());
    // `androidMinSdk`: the app's Android minSdk (bake.config.ts `android: { minSdk }`).
    let min_sdk = data["androidMinSdk"]
        .as_u64()
        .map_or(bake_css::ANDROID_DEFAULT_MIN_SDK, |v| v.min(u32::MAX as u64) as u32);
    let sources = if data["sources"].is_null() { json!([]) } else { data["sources"].clone() };
    Ok(bake_css::lint_cli_min_sdk(&sources.to_string(), target, min_sdk)?)
}

fn run() -> Result<(), Box<dyn Error>> {
    match std::env::args().nth(1).as_deref() {
        Some("--version") => {
            println!("{}", version()?);
            return Ok(());
        }
        Some("--supported-features") => {
            println!("{}", supported_features());
            return Ok(());
        }
        Some("--font-faces") => {
            let mut css = String::new();
            io::stdin().read_to_string(&mut css)?;
            println!("{}", font_faces(&css));
            return Ok(());
        }
        Some("--first-screens") => {
            let mut input = Vec::new();
            io::stdin().read_to_end(&mut input)?;
            println!("{}", first_screens(&input)?);
            return Ok(());
        }
        Some(other) => return Err(format!("unknown argument {other}").into()),
        None => {}
    }
    let mut input = String::new();
    io::stdin().read_to_string(&mut input)?;
    println!("{}", lint(&input)?);
    Ok(())
}

fn main() {
    if let Err(e) = run() {
        eprintln!("bake-css-lint: {e}");
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ids(target: &str, css: &str) -> Vec<String> {
        let input = json!({ "target": target, "sources": [{ "file": "a.css", "line": 1, "css": css }] });
        let out: Value = serde_json::from_str(&lint(&input.to_string()).unwrap()).unwrap();
        out.as_array().unwrap().iter().map(|d| d["id"].as_str().unwrap().to_owned()).collect()
    }

    #[test]
    fn unsupported_css_fails_closed_on_every_native_target() {
        for target in bake_css::NATIVE_TARGETS {
            assert_eq!(ids(target, ".a { display: table }"), ["css-display-table"], "{target}");
            assert_eq!(ids(target, "html:has(> svg) { color: red }"), ["css-pseudo-never"]);
            assert!(ids(target, ".a:has(> svg)::before { display: grid }").is_empty());
            assert!(ids(target, "@media (width > 1px) { .a { opacity: 0.5 } }").is_empty());
            assert_eq!(ids(target, "@media (width > 1px) { .a { filter: blur(2px) } }"), ["css-filter-function"]);
            assert_eq!(ids(target, "@container (width > 1px) { .a { opacity: 0.5 } }"), ["css-container"]);
            assert!(ids(target, ".a { display: flex; color: red }").is_empty(), "{target}");
            // Web-only rules behind the native gate are left to the web.
            assert!(ids(target, "@supports not (-bake-native: true) { .a { display: table } }").is_empty(), "{target}");
            // Tailwind puts brackets around the condition in development.
            assert!(ids(target, "@supports (not (-bake-native: true)) { .a { display: table } }").is_empty(), "{target}");
        }
    }

    /// What `bake build` gave this tool for the screens of tests/fail-closed/first-screen-empty.test.ts (React, iOS).
    #[test]
    fn the_first_screens_of_a_real_build_have_their_answers() {
        // The same stylesheet for all. It stands between the line with the sizes and the screens.
        let css = include_bytes!("../tests/fixtures/first-screens.css").as_slice();
        for (name, kept, others) in [
            ("empty", include_bytes!("../tests/fixtures/empty.first-screens").as_slice(), true),
            ("shows", include_bytes!("../tests/fixtures/shows.first-screens").as_slice(), false),
            ("could", include_bytes!("../tests/fixtures/could.first-screens").as_slice(), false),
        ] {
            let (sizes, screens) = kept.split_at(kept.iter().position(|&b| b == b'\n').unwrap() + 1);
            let found = first_screens(&[sizes, css, screens].concat()).unwrap_or_else(|e| {
                panic!("{name}: {e}\nmake the files again: KEEP_FIRST_SCREENS=1 pnpm exec vitest run tests/fail-closed/first-screen-empty.test.ts")
            });
            let found = found.as_array().unwrap();
            assert!(found.len() > 20, "{name}: {}", found.len());
            // The first one is the default screen, which is empty.
            for (i, answer) in found.iter().enumerate() {
                assert_eq!(answer, i == 0 || others, "{name}: screen {i}");
            }
        }
    }

    /// Sources are read together, and the finding names the `css.webOnly` entry that leaves it out.
    #[test]
    fn a_filter_is_refused_where_its_variable_is_set() {
        let input = json!([
            { "file": "tw.css", "css": "@keyframes enter { from { filter: blur(var(--tw-enter-blur, 0)) } }" },
            { "file": "App.css", "line": 7, "css": ".a { opacity: 1 }\n.b { --tw-enter-blur: 3px }\n.c { filter: blur(3px) }" },
        ]);
        let out: Value = serde_json::from_str(&lint(&json!({ "target": "ios", "sources": input }).to_string()).unwrap()).unwrap();
        let found: Vec<_> = out.as_array().unwrap().iter().map(|d| (d["file"].as_str().unwrap(), d["line"].as_i64().unwrap(), d.get("webOnly"))).collect();
        assert_eq!(found, [("App.css", 8, Some(&json!("--tw-enter-blur"))), ("App.css", 9, None)]);
    }

    /// Each rule has a fixture of its name; a further fixture names its rule in `expect:`.
    #[test]
    fn every_rule_has_one_executable_fixture() {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../../tests/fail-closed/css");
        let mut rules: std::collections::BTreeSet<_> = bake_css::RULES.iter().map(|r| r.id).collect();
        let all = rules.clone();
        for entry in std::fs::read_dir(root).unwrap() {
            let path = entry.unwrap().path();
            if path.extension().and_then(|s| s.to_str()) != Some("css") {
                continue;
            }
            let name = path.file_stem().unwrap().to_str().unwrap();
            let css = std::fs::read_to_string(&path).unwrap();
            let expected = if name.starts_with("clean") {
                vec![]
            } else {
                let further = css.split_once("expect: ").and_then(|(_, rest)| rest.split_whitespace().next());
                let rule = if rules.remove(name) { name } else { further.unwrap_or(name) };
                assert!(all.contains(rule), "unexpected fixture {name}");
                vec![rule]
            };
            for target in bake_css::NATIVE_TARGETS {
                let mut actual = ids(target, &css);
                actual.sort();
                actual.dedup();
                assert_eq!(actual, expected, "{name} on {target}");
            }
        }
        assert!(rules.is_empty(), "missing fixtures: {rules:?}");
    }

    #[test]
    fn version_reports_the_compat_table() {
        let v = version().unwrap();
        assert!(v["version"].is_string());
        assert!(v["schemaDigest"].as_str().unwrap().starts_with("0x"));
        assert!(v["batchDigest"].as_str().unwrap().starts_with("0x"));
    }

    #[test]
    fn supported_features_lists_every_rule() {
        let f = supported_features();
        assert_eq!(f["inlineFormattingContext"], false);
        for target in bake_css::NATIVE_TARGETS {
            let display = f["keywords"]["display"][target].as_array().unwrap();
            for value in ["grid", "inline-grid", "flex", "contents", "block", "inline-block", "inline-flex"] {
                assert!(display.contains(&json!(value)), "{value}");
            }
            assert!(!display.contains(&json!("inline")));
            assert!(f["keywords"]["position"][target].as_array().unwrap().contains(&json!("fixed")));
        }
        for name in ["mask-mode", "list-style", "vertical-align", "border-spacing", "float"] {
            assert!(!f["properties"].as_array().unwrap().contains(&json!(name)));
            assert!(f["keywords"].get(name).is_none());
        }
        for name in ["grid-column", "justify-items", "filter", "field-sizing", "outline", "outline-style", "outline-width", "outline-color", "outline-offset"] {
            assert!(f["properties"].as_array().unwrap().contains(&json!(name)), "{name}");
        }
        assert_eq!(f["rules"].as_array().unwrap().len(), bake_css::RULES.len());
    }
}
