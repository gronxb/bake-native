//! How wide each measure of this host says a text is: CSS fit-content, the smaller of the space there is
//! and the text's own width without a soft line break. The cases are Chromium's: a `pre-line` text in a
//! column with `align-self: flex-start`, with and without `-webkit-line-clamp: 1`.

use super::*;

const LONG: &str = "One two three four five six seven";

fn check(name: &str, mut measure: impl FnMut(&str, u8, f32) -> (f32, f32)) {
    let (long, line) = measure(LONG, 0, f32::INFINITY);
    let (short, _) = measure("One two", 0, f32::INFINITY);
    let (word, _) = measure("One", 0, f32::INFINITY);
    let space = long * 0.6;
    assert!(word < short && short < space);
    let mut wrong = Vec::new();
    for (text, max_lines, max_w, width, lines) in [
        // It wraps.
        (LONG, 0, space, space, None),
        (LONG, 1, space, space, Some(1.)),
        // It wraps, and the author broke lines too.
        ("One\nOne two three four five six seven\ntwo", 0, space, space, None),
        ("One\nOne two three four five six seven", 1, space, space, Some(1.)),
        ("One two three four five six seven\n", 0, space, space, None),
        // It does not wrap.
        ("One two", 0, space, short, Some(1.)),
        ("One two", 1, space, short, Some(1.)),
        (LONG, 0, long, long, Some(1.)),
        // It does not wrap, but the author broke lines. A line that the limit cuts off counts too.
        ("One\nOne two\ntwo", 0, space, short, Some(3.)),
        ("One\nOne two\ntwo", 0, f32::INFINITY, short, Some(3.)),
        ("One\nOne two", 1, space, short, Some(1.)),
        ("\nOne two", 0, space, short, Some(2.)),
        ("\nOne two three four five six seven", 0, space, space, None),
        // The space at the end of the line hangs.
        ("One ", 0, word + 0.5, word, Some(1.)),
    ] {
        let (w, h) = measure(text, max_lines, max_w);
        if w != width || lines.map_or(h < 2. * line, |n| h != n * line) {
            wrong.push(format!("{text:?}, {max_lines} lines, {max_w}: {w} x {h}, not {width} x {lines:?} lines of {line}"));
        }
    }
    if measure("\n", 0, space).0 != 0. {
        wrong.push("a line break alone has a width".into());
    }
    assert!(wrong.is_empty(), "{name}:\n{}", wrong.join("\n"));
}

#[cfg(target_os = "macos")]
#[test]
fn an_app_font_on_macos_is_as_wide_as_in_chromium() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../../tests/e2e/parity5");
    let css = r#"font-family: "Sample"; src: url("fonts/BakeParitySans-Regular.ttf");"#;
    let mut fonts = AppFontRegistry::from_manifest_css(&[css.into()], &dir);
    check("macOS", |text, max_lines, max_w| {
        fonts.measure_wrapped(text, &["Sample".into()], None, 16., 400, false, max_lines, max_w, 0, 0).unwrap()
    });
}

#[test]
fn an_app_font_on_windows_is_as_wide_as_in_chromium() {
    let cache = bake_text::TextCache::new(std::sync::Arc::new(bake_text::FixedBackend));
    check("Windows, app font", |text, max_lines, max_w| {
        backend::measure_wrapped_with_backend(
            &cache, text, &["Sample".into()], None, 16., 400, false, max_lines, max_w, 0, 0, 1.,
        )
    });
}

#[test]
fn the_default_font_on_windows_is_as_wide_as_in_chromium() {
    let cache = bake_text::TextCache::new(std::sync::Arc::new(bake_text::FixedBackend));
    check("Windows, default font", |text, max_lines, max_w| {
        crate::text_measure::measure_cached(&cache, text, None, 16., 400, max_lines, max_w, 1.)
    });
}

/// GPUI's own fonts go through [`crate::host::measure_lines`] too; a shaper needs a window.
#[test]
fn the_rule_that_every_measure_shares_is_chromiums() {
    check("shared rule", |text, max_lines, max_w| {
        let width = |s: &str| Some(s.chars().count() as f32 * 10.);
        let (w, lines) = crate::host::measure_lines(text, max_w, max_lines, 0, 1., width).unwrap();
        (w, lines as f32 * 20.)
    });
    assert_eq!(crate::host::measure_lines("One\ntwo", 100., 0, 0, 1., |_| None), None);
}

#[test]
fn the_estimate_without_any_font_follows_the_same_rule() {
    let space = 100.;
    let size = |text, max_lines, max_w| crate::host::estimate_text_size(text, 16., 400, max_lines, max_w);
    let (short, line) = size("One two", 0, f32::INFINITY);
    assert!(short < space);
    assert_eq!(size(LONG, 0, space).0, space);
    assert_eq!(size(LONG, 1, space), (space, line));
    assert_eq!(size("One\nOne two\ntwo", 0, space), (short, 3. * line));
    assert_eq!(size("One\nOne two", 1, space), (short, line));
}

/// The core asks for many words at once, one on each line. A word may not come out narrower there than alone.
const SEVERAL: [&str; 9] = ["سلام", "مستشفيات", "שָׁלוֹם", "สวัสดีครับ", "हिन्दी", "سلام😀", "ب\u{301}", "abcب", "10\u{A0}km"];

/// The width of all of `SEVERAL`, and of each two of them in both orders, is the one of the widest word alone.
fn check_several(name: &str, mut width: impl FnMut(&str) -> f32) {
    let mut wrong = Vec::new();
    let pairs = SEVERAL.iter().flat_map(|first| SEVERAL.iter().map(move |second| vec![*first, *second]));
    for words in pairs.chain([SEVERAL.to_vec()]) {
        let alone = words.iter().map(|word| width(word)).fold(0., f32::max);
        let together = width(&words.join("\n"));
        if together != alone {
            wrong.push(format!("{words:?}: {together}, alone {alone}"));
        }
    }
    assert!(wrong.is_empty(), "{name}:\n{}", wrong.join("\n"));
}

/// Every measure on macOS uses this rule, the one of the system's font too.
#[test]
fn several_lines_are_as_wide_as_the_widest_one_alone() {
    check_several("shared rule", |text| {
        let width = |line: &str| Some(line.chars().count() as f32 * 10.);
        crate::host::measure_lines(text, f32::INFINITY, 0, 0, 1., width).unwrap().0
    });
}

#[cfg(target_os = "macos")]
#[test]
fn several_lines_in_app_fonts_on_macos_are_as_wide_as_the_widest_one_alone() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../../tests/e2e/parity5");
    let css = ["Sans", "Arabic", "Hebrew"]
        .map(|name| format!(r#"font-family: "{name}"; src: url("fonts/BakeParity{name}-Regular.ttf");"#));
    let mut fonts = AppFontRegistry::from_manifest_css(&css, &dir);
    // Without the other two, the system's fonts draw the letters that "Sans" lacks.
    for families in [vec!["Sans"], vec!["Sans", "Arabic", "Hebrew"], vec!["Arabic", "Sans"]] {
        let names: Vec<String> = families.iter().map(|name| (*name).to_owned()).collect();
        check_several(&format!("{families:?}"), |text| {
            fonts.measure_wrapped(text, &names, None, 16., 400, false, 0, f32::INFINITY, 0, 0).unwrap().0
        });
    }
}
