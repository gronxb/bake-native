//! Font matching and system fallback.
#![cfg(windows)]

use std::path::PathBuf;
use std::sync::Arc;

use bake_text::{ShapeRun, TextBackend, TextStyle};
use bake_text_windows::DirectWriteBackend;

fn style(families: &[&str]) -> TextStyle {
    TextStyle { font_family: Arc::new(families.iter().map(|s| s.to_string()).collect()), ..Default::default() }
}

#[test]
fn generic_families_map_to_chromium_windows_defaults() {
    let b = DirectWriteBackend::new().unwrap();
    assert_eq!(b.resolved_family(&style(&["sans-serif"])), "Arial");
    assert_eq!(b.resolved_family(&style(&["system-ui"])), "Segoe UI");
    assert_eq!(b.resolved_family(&style(&["\"No Such Family\"", "monospace"])), "Consolas");
    assert_eq!(b.resolved_family(&style(&["No Such Family"])), "Times New Roman");
}

#[test]
fn characters_missing_from_the_face_use_system_fallback() {
    let font = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../bake-text/corpus/fonts/BakeCorpusSans-Regular.ttf");
    let b = DirectWriteBackend::with_font_files(&[font]).unwrap();
    let s = style(&["Bake Corpus Sans"]);
    // Thai is not in the corpus face.
    let text: Vec<u16> = "ok สวัสดี".encode_utf16().collect();
    let shaped = b.shape(&text, &[ShapeRun { range: 0..text.len(), style: &s }]);
    assert!(b.fallback_runs() > 0);
    assert!(shaped.advances[3..].iter().sum::<f64>() > 20.0, "{:?}", shaped.advances);
    assert!(shaped.advances[..2].iter().all(|&a| a > 0.0));
}

/// The app's own font files take the face Chromium draws for the weight, not the nearest one.
#[test]
fn default_family_takes_the_face_the_css_rule_picks() {
    let numbers = |v: &serde_json::Value| -> Vec<i64> { v.as_array().unwrap().iter().map(|n| n.as_i64().unwrap()).collect() };
    let record: serde_json::Value = serde_json::from_str(include_str!("../../bake-text/corpus/font-weights.json")).unwrap();
    let file = |weight: &i64| {
        let name = match weight {
            400 => "Regular",
            500 => "Medium",
            700 => "Bold",
            _ => panic!("no parity face of weight {weight}"),
        };
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(format!("../../../../tests/e2e/parity5/fonts/BakeParitySans-{name}.ttf"))
    };
    let text: Vec<u16> = "BakeNative scaffold a cat".encode_utf16().collect();
    let advances = |b: &DirectWriteBackend, weight: i64| {
        let s = TextStyle { font_weight: weight, ..style(&["Bake Parity Sans"]) };
        assert_eq!(b.resolved_family(&s), "Bake Parity Sans");
        b.shape(&text, &[ShapeRun { range: 0..text.len(), style: &s }]).advances
    };
    let asked = numbers(&record["asked"]);
    for family in record["families"].as_array().unwrap() {
        let weights = numbers(&family["faces"]);
        // A backend with one file can draw no other face.
        let alone: Vec<_> =
            weights.iter().map(|w| (*w, advances(&DirectWriteBackend::with_font_files(&[file(w)]).unwrap(), *w))).collect();
        let b = DirectWriteBackend::with_font_files(&weights.iter().map(file).collect::<Vec<_>>()).unwrap();
        let drawn: Vec<Vec<i64>> = asked
            .iter()
            .map(|&w| {
                let got = advances(&b, w);
                alone.iter().filter(|(_, a)| *a == got).map(|(w, _)| *w).collect()
            })
            .collect();
        let expected: Vec<Vec<i64>> = numbers(&family["drawn"]).into_iter().map(|w| vec![w]).collect();
        assert_eq!(drawn, expected, "faces {weights:?}");
    }
}

/// A copy of the regular parity file that calls itself bold and has the OS/2 `usWidthClass` `width`.
/// Its advances tell it from the real bold file.
fn bold_of_width(width: u16) -> PathBuf {
    let fonts = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../../tests/e2e/parity5/fonts");
    let mut font = std::fs::read(fonts.join("BakeParitySans-Regular.ttf")).unwrap();
    let tables = usize::from(u16::from_be_bytes([font[4], font[5]]));
    let record = (0..tables).map(|i| 12 + i * 16).find(|&at| &font[at..at + 4] == b"OS/2").unwrap();
    let os2 = u32::from_be_bytes(font[record + 8..record + 12].try_into().unwrap()) as usize;
    font[os2 + 4..os2 + 6].copy_from_slice(&700u16.to_be_bytes());
    font[os2 + 6..os2 + 8].copy_from_slice(&width.to_be_bytes());
    let file = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join(format!("bold-of-width-{width}.ttf"));
    std::fs::write(&file, font).unwrap();
    file
}

/// A condensed and an expanded file, because the collection has an order of its own.
#[test]
fn a_file_of_another_width_never_replaces_the_normal_one() {
    let bold = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../../tests/e2e/parity5/fonts/BakeParitySans-Bold.ttf");
    let text: Vec<u16> = "BakeNative scaffold a cat".encode_utf16().collect();
    let advances = |files: &[PathBuf]| {
        let s = TextStyle { font_weight: 700, ..style(&["Bake Parity Sans"]) };
        let b = DirectWriteBackend::with_font_files(files).unwrap();
        assert_eq!(b.resolved_family(&s), "Bake Parity Sans");
        b.shape(&text, &[ShapeRun { range: 0..text.len(), style: &s }]).advances
    };
    let normal = advances(&[bold.clone()]);
    for width in [3, 7] {
        let other = bold_of_width(width);
        assert_ne!(advances(&[other.clone()]), normal, "SETUP: the files are told apart by their advances");
        for files in [[bold.clone(), other.clone()], [other, bold.clone()]] {
            assert_eq!(advances(&files), normal, "width class {width}, files {files:?}");
        }
    }
}

/// Bahnschrift is part of Windows: one variable file with bold instances at 100, 87.5 and 75 percent
/// and one OS/2 table. The system's own match, which is asked for normal width, is the reference.
#[test]
fn an_instance_of_another_width_never_replaces_the_normal_one() {
    let file = PathBuf::from(std::env::var_os("WINDIR").unwrap()).join("Fonts/bahnschrift.ttf");
    assert!(file.exists(), "SETUP: {}", file.display());
    let text: Vec<u16> = "BakeNative scaffold a cat".encode_utf16().collect();
    let app = DirectWriteBackend::with_font_files(&[file]).unwrap();
    let system = DirectWriteBackend::new().unwrap();
    for font_weight in [400, 700] {
        let s = TextStyle { font_weight, ..style(&["Bahnschrift"]) };
        let advances = |b: &DirectWriteBackend| {
            assert_eq!(b.resolved_family(&s), "Bahnschrift");
            b.shape(&text, &[ShapeRun { range: 0..text.len(), style: &s }]).advances
        };
        assert_eq!(advances(&app), advances(&system), "weight {font_weight}");
    }
}
