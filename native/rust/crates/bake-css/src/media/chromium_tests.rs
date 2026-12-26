//! Every media query of `tests/conformance/css/media-queries.json` against the answer that Chromium gave
//! (`tools/conformance/media-queries/record.ts` asks it again).

use serde_json::Value;

use super::{matches, matches_container, media_text};
use crate::types::{ColorScheme, DeviceMedia, MediaEnvironment, Pointing};

fn environment(of: &Value) -> MediaEnvironment {
    let scheme = if of["dark"] == true { ColorScheme::Dark } else { ColorScheme::Light };
    let size = |key: &str| of[key].as_f64().expect(key);
    let mut env = MediaEnvironment::new(scheme, size("width"), size("height"));
    env.device_pixel_ratio = size("scale");
    let pointer = if of["mouse"] == true { Pointing::MOUSE } else { Pointing::TOUCH };
    env.device = DeviceMedia { reduced_motion: of["reducedMotion"] == true, primary: pointer, any: pointer };
    env
}

fn table() -> Value {
    let table = include_str!("../../../../../../tests/conformance/css/media-queries.json");
    serde_json::from_str(table).expect("media-queries.json")
}

/// `MediaQueryList.media`. A sum that Chromium simplifies keeps its text here: five rows.
#[test]
fn every_query_is_written_as_chromium_writes_it() {
    let table = table();
    let (mut wrong, mut sums) = (Vec::new(), 0);
    for case in table["cases"].as_array().expect("cases") {
        let query = case[0].as_str().expect("query");
        let chromium = case.as_array().and_then(|c| c.last()).and_then(Value::as_str).expect("media");
        if media_text(query) == chromium {
            continue;
        }
        if chromium.contains("calc(") {
            sums += 1;
        } else {
            wrong.push(format!("`{query}` is `{chromium}` in Chromium, `{}` here", media_text(query)));
        }
    }
    assert!(wrong.is_empty(), "{} texts differ:\n{}", wrong.len(), wrong.join("\n"));
    assert_eq!(sums, 5);
}

#[test]
fn every_query_gets_the_answer_of_chromium() {
    let table = table();
    let environments = table["environments"].as_array().expect("environments");
    let cases = table["cases"].as_array().expect("cases");
    assert!(cases.len() >= 300, "only {} cases", cases.len());
    let mut wrong = Vec::new();
    for case in cases {
        let query = case[0].as_str().expect("query");
        for (i, of) in environments.iter().enumerate() {
            let chromium = case[i + 1].as_bool().expect("an answer per environment");
            if matches(query, &environment(of)) != chromium {
                wrong.push(format!("`{query}` is {chromium} in Chromium ({})", of["name"].as_str().expect("name")));
            }
        }
    }
    assert!(wrong.is_empty(), "{} answers differ:\n{}", wrong.len(), wrong.join("\n"));
}

/// Containers read lengths and ratios as `@media` does. The answers are those of Chromium 159.0.8154.6 for a
/// container of 200 x 100 px with `container-type: size`.
#[test]
fn a_container_reads_lengths_and_ratios_as_chromium_does() {
    let env = MediaEnvironment::new(ColorScheme::Light, 400.0, 800.0);
    for (condition, chromium) in [
        ("(min-width: min(10px, 20px))", true),
        ("(max-width: clamp(1px, 2000px, 3000px))", true),
        ("(aspect-ratio: 1//2)", false),
        ("(min-aspect-ratio: -1)", false),
        ("(min-aspect-ratio: -1/2)", false),
        ("(min-aspect-ratio: 1/0)", false),
        ("(max-aspect-ratio: 1/0)", true),
        ("(min-aspect-ratio: 0/0)", false),
        ("(max-aspect-ratio: 0/0)", true),
        ("(aspect-ratio > 0/0)", false),
        ("(aspect-ratio < 1/0)", true),
    ] {
        assert_eq!(matches_container(condition, 200.0, 100.0, true, &env), chromium, "{condition}");
    }
}
