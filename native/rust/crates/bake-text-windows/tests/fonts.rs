//! Font matching, system fallback and the kerning between two runs.
#![cfg(windows)]

use std::path::PathBuf;
use std::sync::Arc;

use bake_text::faces::FontFaceSet;
use bake_text::inline::{InlineItem, InlineParagraph};
use bake_text::{BlockStyle, ShapeRun, TextBackend, TextLayout, TextRun, TextStyle};
use bake_text_windows::DirectWriteBackend;
use font::{find_app, slant_axis, wide};
use windows::Win32::Graphics::DirectWrite::*;
use windows::core::{Interface, PCWSTR};

// The slant of a face shows in no result of the backend.
#[allow(dead_code)]
#[path = "../src/font.rs"]
mod font;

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

/// `line-height: normal` is that of the first font, whatever font the letters come from. So bake-core takes the line of
/// the last ASCII text in a box of fixed size for the next one (`doc/fixed_text.rs`).
#[test]
fn letters_of_a_taller_font_leave_the_line_as_high_as_the_first_font_says() {
    let css = r#"@font-face { font-family: "Digits"; src: url("BakeParitySans-Regular.ttf"); unicode-range: U+20, U+30-39; }
        @font-face { font-family: "Tall"; src: url("../../../../native/rust/crates/bake-text/corpus/fonts/BakeCorpusSans-Regular.ttf"); }"#;
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../../tests/e2e/parity5/fonts");
    let sheet = bake_css::StyleSheet::new(css);
    let b = Arc::new(DirectWriteBackend::with_faces(FontFaceSet::from_rules(&sheet.font_faces, &dir)).unwrap());
    let layout = |text: &str, families: &[&str]| {
        let style = style(families);
        TextLayout::new(b.clone(), vec![TextRun::new(text, style.clone())], BlockStyle { text: style, ..Default::default() })
    };
    let both = ["Digits", "Tall"];
    let line = layout("1", &both).measure(None).1;
    let tall = layout("1", &["Tall"]).measure(None).1;
    assert!(tall > 1.3 * line, "SETUP: a line of the second font is {tall}, of the first {line}");
    for text in ["words", "12 words", "12 words 34 and more of them"] {
        let (width, height) = layout(text, &both).measure(None);
        assert_eq!(height, line, "{text}");
        let (_, wrapped) = layout(text, &both).measure(Some(width / 2.0));
        assert_eq!(wrapped, layout(text, &both).lines(Some(width / 2.0)).len() as f64 * line, "{text}");
    }
    let drawn = |text: &str, families: &[&str]| {
        let units: Vec<u16> = text.encode_utf16().collect();
        b.drawn_families(&b.shape(&units, &[ShapeRun { range: 0..units.len(), style: &style(families) }]).paragraph)
    };
    assert_eq!(drawn("words", &both), drawn("words", &["Tall"]), "the letters are those of the second font");
    assert_ne!(drawn("12", &both), drawn("12", &["Tall"]), "the digits are those of the first");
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

/// Geist with its weight axis renamed to `slnt`: the nine instances have the slants 0 to -8.
fn slanted_instances() -> (IDWriteFontCollection, PathBuf) {
    let source = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../../packages/core/fonts/Geist-Variable.ttf");
    let mut font = std::fs::read(source).unwrap();
    let short = |font: &[u8], at: usize| usize::from(u16::from_be_bytes([font[at], font[at + 1]]));
    let long = |font: &[u8], at: usize| u32::from_be_bytes(font[at..at + 4].try_into().unwrap()) as usize;
    let table = |font: &[u8], tag: &[u8]| {
        let record = (0..short(font, 4)).map(|i| 12 + i * 16).find(|&at| &font[at..at + 4] == tag).unwrap();
        long(font, record + 8)
    };
    let (fvar, stat) = (table(&font, b"fvar"), table(&font, b"STAT"));
    let axis = fvar + short(&font, fvar + 4);
    let (axis_size, count, size) = (short(&font, fvar + 10), short(&font, fvar + 12), short(&font, fvar + 14));
    font[axis..axis + 4].copy_from_slice(b"slnt");
    for (i, value) in [-10i32, 0, 0].into_iter().enumerate() {
        font[axis + 4 + i * 4..axis + 8 + i * 4].copy_from_slice(&(value << 16).to_be_bytes());
    }
    for i in 0..count {
        let at = axis + axis_size + i * size + 4;
        font[at..at + 4].copy_from_slice(&(-(i as i32) << 16).to_be_bytes());
    }
    let design_axis = stat + long(&font, stat + 8);
    font[design_axis..design_axis + 4].copy_from_slice(b"slnt");
    let file = std::env::temp_dir().join(format!("bake-text-windows-slanted-instances-{}.ttf", std::process::id()));
    std::fs::write(&file, font).unwrap();
    unsafe {
        let factory: IDWriteFactory5 = DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED).unwrap();
        let path = wide(&file.to_string_lossy());
        let reference = factory.CreateFontFileReference(PCWSTR(path.as_ptr()), None).unwrap();
        let builder = factory.CreateFontSetBuilder().unwrap();
        builder.AddFontFile(&reference).unwrap();
        let set = builder.CreateFontSet().unwrap();
        (factory.CreateFontCollectionFromFontSet(&set).unwrap().cast().unwrap(), file)
    }
}

/// DirectWrite calls an instance that is slanted by its axis normal.
#[test]
fn a_slanted_instance_draws_italic_text_only() {
    let (fonts, file) = slanted_instances();
    // DirectWrite puts the name of an axis value into the family name.
    let mut name = [0; 64];
    let count = unsafe {
        let family = fonts.GetFontFamily(0).unwrap();
        family.GetFamilyNames().unwrap().GetString(0, &mut name).unwrap();
        family.GetFontCount()
    };
    let name = String::from_utf16_lossy(&name);
    let name = name.trim_end_matches('\0');
    assert!(count >= 9, "SETUP: {count} instances");
    let slant = |italic| {
        let font = find_app(&fonts, name, 400, italic).expect("SETUP: the family is found");
        (slant_axis(&font.face.cast().unwrap()), font.synthetic)
    };
    assert_eq!(slant(false), (0.0, DWRITE_FONT_SIMULATIONS_NONE), "upright text");
    let (axis, synthetic) = slant(true);
    assert!(axis < 0.0, "italic text draws the slant {axis}");
    assert_eq!(synthetic, DWRITE_FONT_SIMULATIONS_NONE, "a slanted face is not slanted again");
    drop(fonts);
    // DirectWrite may still hold the file.
    let _ = std::fs::remove_file(file);
}

/// What the layout dump reports: the faces that draw, not the families the style asks for.
#[test]
fn a_paragraph_names_the_faces_that_draw_it() {
    let font = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../bake-text/corpus/fonts/BakeCorpusSans-Regular.ttf");
    let b = DirectWriteBackend::with_font_files(&[font]).unwrap();
    let names = |text: &str, families: &[&str]| {
        let text: Vec<u16> = text.encode_utf16().collect();
        let s = style(families);
        b.drawn_families(&b.shape(&text, &[ShapeRun { range: 0..text.len(), style: &s }]).paragraph)
    };
    assert_eq!(names("ok", &["Bake Corpus Sans"]), ["Bake Corpus Sans"]);
    assert_eq!(names("ok", &["No Such Family"]), ["Times New Roman"]);
    // Thai is not in the corpus face: another font draws it, and the report has its name.
    let mixed = names("ok สวัสดี", &["Bake Corpus Sans"]);
    assert_eq!(mixed[0], "Bake Corpus Sans", "{mixed:?}");
    assert!(mixed.iter().any(|name| !name.is_empty() && name != "Bake Corpus Sans"), "{mixed:?}");
}

fn arial(red: f64) -> TextStyle {
    let mut style = TextStyle { font_size: 44., ..style(&["Arial"]) };
    style.color.r = red;
    style
}

/// The width of `texts`, each in a run and a color of its own.
fn shaped(backend: &DirectWriteBackend, texts: &[&str]) -> f64 {
    let units: Vec<u16> = texts.concat().encode_utf16().collect();
    let styles: Vec<TextStyle> = (0..texts.len()).map(|i| arial(i as f64)).collect();
    let mut start = 0;
    let runs: Vec<ShapeRun<'_>> = texts
        .iter()
        .zip(&styles)
        .map(|(text, style)| {
            let end = start + text.encode_utf16().count();
            let run = ShapeRun { range: start..end, style };
            start = end;
            run
        })
        .collect();
    backend.shape(&units, &runs).advances.iter().sum()
}

/// DirectWrite shapes each run apart, so "A" and a red "V" lose their kerning. The backend says so, and the kerning a
/// caller adds makes the text as wide as in one color. Chromium 159.0.8154.6 (Arial at 44px, 26 December 2026): "AV" is
/// 55.44px wide, 55.45px with a red "V" and 58.70px without kerning.
#[test]
fn a_red_letter_keeps_its_kerning() {
    let backend = Arc::new(DirectWriteBackend::new().expect("DirectWrite"));
    let (whole, apart) = (shaped(&backend, &["AV"]), shaped(&backend, &["A", "V"]));
    assert!((whole - 55.44).abs() < 0.1, "SETUP: \"AV\" in one run: {whole}");
    assert!((apart - 58.70).abs() < 0.1, "SETUP: two runs are shaped apart: {apart}");

    let item = |text: &str, red: f64| InlineItem::Text { text: text.into(), style: arial(red), parent: None, nowrap: false };
    let items = vec![item("A", 0.), item("V", 1.)];
    let seams: Vec<_> = InlineParagraph::seams(&*backend, &items, &[], None).map(|seam| (seam.at, seam.letters)).collect();
    assert_eq!(seams, [(1, ["A", "V"])], "the backend leaves the kerning to its caller");
    let block = BlockStyle { text: arial(0.), ..Default::default() };
    let kerning = shaped(&backend, &["AV"]) - shaped(&backend, &["A"]) - shaped(&backend, &["V"]);
    let layout = InlineParagraph::new(backend, items, vec![], block).with_kerning(vec![(1, kerning)]).layout(None, &[]);
    assert!((layout.width - 55.45).abs() < 0.1, "the paragraph: {}", layout.width);
    assert!((layout.fragments[1].x - (whole - layout.fragments[1].width)).abs() < 0.1, "\"V\": {:?}", layout.fragments[1]);
}
