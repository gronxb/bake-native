//! Every media query of `tests/conformance/css/media-queries.json` against the answer that Chromium gave
//! (`tools/conformance/media-queries/record.ts` asks it again).

use serde_json::Value;

use super::matches;
use crate::types::{ColorScheme, MediaEnvironment};

fn environment(of: &Value) -> MediaEnvironment {
    let scheme = if of["dark"] == true { ColorScheme::Dark } else { ColorScheme::Light };
    let size = |key: &str| of[key].as_f64().expect(key);
    let mut env = MediaEnvironment::new(scheme, size("width"), size("height"));
    env.device_pixel_ratio = size("scale");
    env.has_fine_pointer = of["mouse"] == true;
    env.prefers_reduced_motion = of["reducedMotion"] == true;
    env
}

#[test]
fn every_query_gets_the_answer_of_chromium() {
    let table = include_str!("../../../../../../tests/conformance/css/media-queries.json");
    let table: Value = serde_json::from_str(table).expect("media-queries.json");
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
