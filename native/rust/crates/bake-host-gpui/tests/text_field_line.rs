//! Which line a one-line text field has, and where (#1159). The input method box of the caret is that line.
//!
//! The numbers of one-line fields are measured with the value `H`: Chromium 159.0.8154.6 on Windows at scale 1, the font Geist at 15px (a normal
//! line is 19px high), an `<input>` with a border of 1px and a padding of 7px above and below.
#![cfg(any(target_os = "windows", target_os = "macos"))]

use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use bake_core::tags::Tag;
use bake_host_gpui::BakeDesktopHost;

fn bundle() -> PathBuf {
    static DIR: OnceLock<PathBuf> = OnceLock::new();
    DIR.get_or_init(|| {
        let dir = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join("text-field-line");
        std::fs::create_dir_all(dir.join("fonts")).expect("a folder");
        let font = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../../packages/core/fonts/Geist-Variable.ttf");
        std::fs::copy(font, dir.join("fonts/Geist-Variable.ttf")).expect("the font");
        let css = "font-family: Geist; src: url(fonts/Geist-Variable.ttf); font-weight: 100 900;";
        let manifest = serde_json::json!({ "fonts": [{ "css": css }] }).to_string();
        std::fs::write(dir.join("manifest.json"), manifest).expect("the manifest");
        dir
    })
    .clone()
}

const CSS: &str = "
    body { margin: 0 }
    .parent { width: 300px }
    .field { box-sizing: border-box; width: 200px; border: 1px solid #ccc; padding: 7px 0;
        font-family: Geist; font-size: 15px; line-height: 20px }
";

/// The top of the caret's line in the window and the height of that line, for a focused field with the value `value`.
fn line(multiline: bool, parent: &str, field: &str, value: &str) -> (f32, f32) {
    let mut host = BakeDesktopHost::new(400.0, 300.0, 1.0);
    host.set_bundle_dir(Some(bundle()));
    host.load_stylesheet(&format!(
        "{CSS} .parent {{ {parent} }} .field {{ {field} }}"
    ));
    let js = format!(
        "var p = __bn.create({view}); __bn.className(p, 'parent');
         var f = __bn.create({tag}); __bn.className(f, 'field'); {multiline} __bn.attr(f, 'value', {value:?});
         __bn.insert(p, f, null); __bn.insert(__bn.root(), p, null); __bn.commit();
         globalThis.__bnDispatch = function() {{ return 0; }};",
        view = Tag::View as u32,
        multiline = if multiline { "__bn.attr(f, 'multiline', 'true');" } else { "" },
        tag = Tag::TextInput as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "text-field-line.js")
        .expect("eval the page");
    let _ = host.build_scene(400.0, 300.0, 1.0);
    host.handle_click(20.0, 12.0);
    assert!(host.focused_is_text_input(), "the click focuses the field");
    let (at, _) = host.ime_selected_text_range().expect("focus");
    let caret = host
        .ime_bounds_for_utf16_range(at.end..at.end)
        .expect("the caret");
    (caret.y, caret.h)
}

/// An empty field has the same line, so that its caret does not move with the first letter.
fn check(parent: &str, field: &str, chromium: (f32, f32)) {
    for value in ["H", ""] {
        let got = line(false, parent, field, value);
        let near = (got.0 - chromium.0).abs() < 0.05 && (got.1 - chromium.1).abs() < 0.05;
        assert!(
            near,
            "parent {{ {parent} }} field {{ {field} }} value {value:?}: Chromium {chromium:?}, here {got:?}"
        );
    }
}

/// The text of `inbox-settings` stands 1px too high because its line is 20px high and not a normal one.
#[test]
fn a_field_with_a_height_has_the_normal_line_of_its_font() {
    for line_height in ["normal", "18px", "20px", "30px"] {
        check(
            "",
            &format!("height: 36px; line-height: {line_height}"),
            (8.5, 19.0),
        );
    }
    check("height: 36px", "height: 100%", (8.5, 19.0));
    // Without a height to take a part of, the field is as high as its line, and that is the normal one.
    check("", "height: 100%", (8.0, 19.0));
}

/// The property counts and not the height that layout gives the field.
#[test]
fn flex_may_give_a_field_with_a_height_another_one() {
    let column = |height: u32| format!("display: flex; flex-direction: column; height: {height}px");
    check(&column(44), "flex: 1; height: 36px", (12.5, 19.0));
    check(&column(36), "flex: 1", (8.0, 20.0));
}

/// The field of `ui`, which must not move, and the other heights that are not the property `height`.
#[test]
fn a_field_without_a_height_has_the_line_of_its_line_height() {
    check("", "", (8.0, 20.0));
    check("", "min-height: 36px", (8.0, 20.0));
    check(
        "flex-direction: row; align-items: stretch; height: 36px",
        "",
        (8.0, 20.0),
    );
}

/// The box is as high as the line that is drawn in it, also when the default font of the window has a higher one
/// (Segoe UI: 20px).
#[test]
fn a_field_with_a_normal_line_is_as_high_as_the_line_of_its_own_font() {
    check("", "line-height: normal", (8.0, 19.0));
}

#[test]
fn a_line_height_of_the_font_size_is_too_low_and_one_px_more_is_not() {
    check("", "line-height: 15px", (8.0, 19.0));
    check("", "line-height: 1", (8.0, 19.0));
    check("", "line-height: 16px", (8.0, 16.0));
}

/// A `<textarea>` keeps its lines at the CSS `line-height`, whatever its height (Chromium: 4 rows of
/// 14px lines are 56px high).
#[test]
fn a_field_with_several_lines_keeps_its_line_height() {
    for height in ["", "height: 60px"] {
        let (_, h) = line(
            true,
            "",
            &format!("font-size: 16px; line-height: 14px; {height}"),
            "H",
        );
        assert_eq!(h, 14.0, "{height}");
    }
}
