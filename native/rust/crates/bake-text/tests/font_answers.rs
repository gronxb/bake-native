//! The answers of the core's font matching for the Kotlin tests, which run without the native
//! library. The file is written from the core, never by hand:
//!
//!   BAKE_WRITE_FONT_ANSWERS=1 cargo test -p bake-text --test font_answers

use bake_text::face_match::{FaceDescriptors, FaceSlant, match_faces};

const FILE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../android/bakenative/src/test/resources/font-answers.json");

/// The families the Kotlin tests use: weight and italic of each face.
const FAMILIES: &[&[(u16, bool)]] = &[
    &[(400, false), (700, false)],
    &[(700, false), (400, false)],
    &[(400, false), (500, false), (700, false)],
    &[(700, false), (500, false), (400, false)],
    &[(400, false), (400, true)],
    &[(400, false), (400, false)],
];

/// One line per family: weight and italic of each face, then for each weight asked the index of
/// the face that draws it upright and in italic.
fn answers() -> String {
    let asked: Vec<u16> = serde_json::from_str::<serde_json::Value>(include_str!("../corpus/font-weights.json")).unwrap()["asked"]
        .as_array()
        .unwrap()
        .iter()
        .map(|w| w.as_u64().unwrap() as u16)
        .collect();
    let families: Vec<String> = FAMILIES
        .iter()
        .map(|family| {
            let faces: Vec<FaceDescriptors> = family
                .iter()
                .map(|&(weight, italic)| FaceDescriptors {
                    stretch: (100.0, 100.0),
                    slant: if italic { FaceSlant::Italic } else { FaceSlant::Upright },
                    weight: (f32::from(weight), f32::from(weight)),
                })
                .collect();
            let drawn = |italic| asked.iter().map(|&w| match_faces(&faces, f32::from(w), italic, 100.0)[0]).collect::<Vec<_>>();
            let numbers: Vec<u16> = family.iter().flat_map(|&(w, i)| [w, w, u16::from(i)]).collect();
            format!("    {{ \"faces\": {numbers:?}, \"upright\": {:?}, \"italic\": {:?} }}", drawn(false), drawn(true))
        })
        .collect();
    format!("{{\n  \"asked\": {asked:?},\n  \"families\": [\n{}\n  ]\n}}\n", families.join(",\n"))
}

#[test]
fn the_kotlin_tests_have_the_answers_of_the_core() {
    let answers = answers();
    if std::env::var_os("BAKE_WRITE_FONT_ANSWERS").is_some() {
        std::fs::write(FILE, &answers).unwrap();
    }
    let file = std::fs::read_to_string(FILE).unwrap_or_default().replace("\r\n", "\n");
    assert_eq!(file, answers, "write it again, see the top of this test");
}
