//! A text field draws and measures in the fonts of its own `font-family` list, as `<Text>` does: the value, the
//! placeholder, the caret and a click (#747). A test binary of its own, because the fonts of a bundle belong to the
//! whole process on Windows.
#![cfg(any(target_os = "windows", target_os = "macos"))]

use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use bake_core::tags::Tag;
use bake_host_gpui::BakeDesktopHost;

/// A bundle with one font whose letters are all equally wide, and one whose letters are not.
fn bundle() -> PathBuf {
    static DIR: OnceLock<PathBuf> = OnceLock::new();
    DIR.get_or_init(|| {
        let dir = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join("text-field-font");
        std::fs::create_dir_all(dir.join("fonts")).expect("a folder");
        let mut faces = Vec::new();
        // Files and not their folder: CI runs the macOS jobs for each file that a test names.
        for (family, source) in [
            ("Even", "../../../../packages/core/fonts/GeistMono-Variable.ttf"),
            ("Uneven", "../../../../packages/core/fonts/Geist-Variable.ttf"),
        ] {
            let (_, file) = source.rsplit_once('/').expect("a file in a folder");
            let source = Path::new(env!("CARGO_MANIFEST_DIR")).join(source);
            std::fs::copy(source, dir.join("fonts").join(file)).expect("the font");
            let css = format!("font-family: {family}; src: url(fonts/{file}); font-weight: 100 900;");
            faces.push(serde_json::json!({ "css": css }));
        }
        let manifest = serde_json::json!({ "fonts": faces }).to_string();
        std::fs::write(dir.join("manifest.json"), manifest).expect("the manifest");
        dir
    })
    .clone()
}

// The browser gives a field its own font; `inherit` takes the one of the page, as Tailwind's base styles do.
const CSS: &str = "
    body { margin: 0 }
    .page { display: flex; flex-direction: column; align-items: flex-start }
    input, .text { font-size: 20px; line-height: 24px }
    input { box-sizing: border-box; width: 300px; height: 40px; padding: 8px; border: 0;
        font-family: inherit; font-weight: inherit; letter-spacing: inherit }
    .plain { font-family: system-ui }
    .behind { font-family: system-ui, Even }
    .generic { font-family: sans-serif, Even }
    .even { font-family: 'No Such Font', Even }
    .uneven { font-family: Uneven }
    .wide { letter-spacing: 3px }
    .heavy { font-weight: 700 }
";

/// A page with a focused field, and the same text in a `<Text>` below it, both in `class`.
fn page(class: &str, field: &str) -> BakeDesktopHost {
    let mut host = BakeDesktopHost::new(400.0, 300.0, 1.0);
    host.set_bundle_dir(Some(bundle()));
    host.load_stylesheet(CSS);
    let js = format!(
        r#"
        var page = __bn.create({view});
        __bn.className(page, "page {class}");
        var input = __bn.create({input});
        {field}
        __bn.insert(page, input, null);
        __bn.insert(__bn.root(), page, null);
        __bn.commit();
        globalThis.__bnDispatch = function() {{ return 0; }};
        "#,
        view = Tag::View as u32,
        input = Tag::TextInput as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "text-field-font.js").expect("eval the page");
    let _ = host.build_scene(400.0, 300.0, 1.0);
    host.handle_click(20.0, 20.0);
    assert!(host.focused_is_text_input(), "the click focuses the field");
    host
}

/// The page takes another class, as after a change of state.
fn restyle(host: &mut BakeDesktopHost, class: &str) {
    // SAFETY: the test owns the document and changes it between two commits.
    unsafe {
        let doc = host.document_mut();
        let page = (&(*doc.root).children)[0];
        doc.set_class_list(page, &format!("page {class}"));
    }
    host.commit_current();
    let _ = host.build_scene(400.0, 300.0, 1.0);
}

fn with_value(class: &str, value: &str) -> BakeDesktopHost {
    let mut host = page(class, &format!("__bn.attr(input, 'value', {value:?});"));
    assert!(host.handle_key_down("End", false));
    let _ = host.build_scene(400.0, 300.0, 1.0);
    host
}

/// How wide the field takes its value to be: from its left padding to the caret at the end.
fn width(host: &BakeDesktopHost) -> f32 {
    let (at, _) = host.ime_selected_text_range().expect("focus");
    host.ime_bounds_for_utf16_range(at.end..at.end).expect("the caret").x - 8.0
}

#[test]
fn the_caret_stands_where_the_fonts_of_the_list_put_it() {
    let even = ["iiiiiiii", "WWWWWWWW"].map(|text| width(&with_value("even", text)));
    assert!(even[0] > 40.0);
    assert!((even[0] - even[1]).abs() < 0.1, "all letters of this font are equally wide: {even:?}");
    let uneven = ["iiiiiiii", "WWWWWWWW"].map(|text| width(&with_value("uneven", text)));
    assert!(uneven[0] * 2.0 < uneven[1], "{uneven:?}");
}

#[test]
fn a_font_face_behind_a_font_of_the_system_does_not_draw_ascii() {
    for class in ["behind", "generic"] {
        let widths = ["iiiiiiii", "WWWWWWWW"].map(|text| width(&with_value(class, text)));
        assert!(widths[0] * 1.5 < widths[1], "{class}: not the font with equally wide letters: {widths:?}");
    }
}

#[test]
fn a_family_that_changes_later_moves_the_caret() {
    let mut host = with_value("uneven", "iiiiiiii");
    let before = width(&host);
    for (class, wider) in [("even", true), ("uneven", false)] {
        restyle(&mut host, class);
        let now = width(&host);
        assert_eq!(now > before + 20.0, wider, "{class}: {before} -> {now}");
        assert!(wider || (now - before).abs() < 0.1, "as at the start: {before} -> {now}");
    }
}

#[test]
fn spacing_and_weight_count_for_the_caret_and_a_click() {
    let text = "Wave iii";
    let plain = width(&with_value("uneven", text));
    let spaced = width(&with_value("uneven wide", text));
    assert!((spaced - plain - 8.0 * 3.0).abs() < 0.5, "{plain} -> {spaced}");
    assert!(width(&with_value("uneven heavy", text)) > plain + 1.0);

    for class in ["even", "uneven", "uneven wide", "uneven heavy"] {
        let mut host = with_value(class, text);
        for at in (0..=text.len()).rev() {
            let x = host.ime_bounds_for_utf16_range(at..at).expect("a place").x;
            host.handle_click(x + 0.5, 20.0);
            let cursor = host.focused_text_edit_state().expect("focus").1.cursor;
            assert_eq!(cursor, at, "{class}: a click at {x}");
        }
    }
}

/// The default font is drawn by GPUI and `Even` by our own engine, so the engine changes under a focused field.
#[test]
fn a_change_between_the_default_font_and_another_keeps_the_value_the_caret_and_the_selection() {
    let mut host = with_value("plain", "Wave iii");
    for _ in 0..3 {
        assert!(host.handle_key_down("ArrowLeft", true));
    }
    let edit = |host: &BakeDesktopHost| {
        let (value, state) = host.focused_text_edit_state().expect("focus");
        (value, state.anchor, state.cursor)
    };
    let before = (edit(&host), width_of(&host, 0..5));
    assert_eq!(before.0, ("Wave iii".to_owned(), 8, 5));
    for class in ["even", "plain"] {
        restyle(&mut host, class);
        assert_eq!(edit(&host), before.0, "{class}");
        assert_eq!(width_of(&host, 0..5) == before.1, class == "plain", "{class}: the place of the caret is of its font");
        assert!(host.insert_text_at_cursor("x"));
        assert_eq!(edit(&host), ("Wave x".to_owned(), 6, 6), "{class}: the selection is replaced");
        assert!(host.handle_key_down_with_modifiers("z", false, cfg!(not(target_os = "macos")), false, cfg!(target_os = "macos")));
        host.handle_key_down("End", false);
        for _ in 0..3 {
            assert!(host.handle_key_down("ArrowLeft", true));
        }
    }
}

/// How far the end of a range of the text is from its start.
fn width_of(host: &BakeDesktopHost, range: std::ops::Range<usize>) -> f32 {
    let x = |at: usize| host.ime_bounds_for_utf16_range(at..at).expect("a place").x;
    x(range.end) - x(range.start)
}

/// GPUI draws ASCII in the default font. On Windows our own engine draws the whole text with the first other letter,
/// because the `@font-face` behind the default may have that letter.
#[test]
fn a_letter_that_is_not_ascii_changes_the_engine_while_it_is_composed() {
    let mut host = with_value("behind", "Wave iii!");
    let gpui = width_of(&host, 0..8);
    assert_eq!(gpui, width_of(&with_value("plain", "Wave iii!"), 0..8), "as without the `@font-face`");
    assert!(host.handle_key_down("ArrowLeft", false));
    let state = |host: &BakeDesktopHost| {
        let (value, edit) = host.focused_text_edit_state().expect("focus");
        (value, host.ime_marked_text_range(), edit.anchor, edit.cursor)
    };
    let mut own = Vec::new();
    for syllable in ["ㅎ", "하", "한"] {
        assert!(host.ime_replace_and_mark_text_in_range(None, syllable, None));
        host.commit_current();
        let _ = host.build_scene(400.0, 300.0, 1.0);
        assert_eq!(state(&host), (format!("Wave iii{syllable}!"), Some(8..9), 11, 11), "{syllable}");
        own.push(width_of(&host, 0..8));
        assert!(width_of(&host, 0..9) > own[0] + 1.0, "the caret is behind the syllable");
    }
    // On macOS our engine cannot draw the system's font, so the letters before the syllable would jump to `Even`.
    let changes = cfg!(target_os = "windows");
    assert_eq!(own[0] != gpui, changes, "whether another engine measures now: {gpui} -> {}", own[0]);
    assert_eq!(own, [own[0]; 3]);

    assert!(host.ime_replace_text_in_range(None, "한"));
    assert_eq!(state(&host), ("Wave iii한!".to_owned(), None, 11, 11));
    assert!(host.handle_key_down("Backspace", false));
    assert_eq!(state(&host), ("Wave iii!".to_owned(), None, 8, 8));
    assert_eq!(width_of(&host, 0..8), gpui, "ASCII alone is GPUI's again");
}
