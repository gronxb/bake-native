//! A field keeps how its text is cut and how wide the pieces are (#747). For every change that moves a letter, a field
//! that had other values before is as wide as a new one. A test binary of its own, because the fonts of a bundle and
//! the scale belong to the whole process.
#![cfg(any(target_os = "windows", target_os = "macos"))]

use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

use bake_core::tags::Tag;
use bake_host_gpui::BakeDesktopHost;

/// A bundle with the font `Own`, from one of the files in the repository. Its italic is the other file.
fn bundle(file: &str) -> PathBuf {
    let dir = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join(format!("text-field-kept-{file}"));
    // Windows does not let a font be written again while a text engine has it open.
    static WRITTEN: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());
    let mut written = WRITTEN.lock().unwrap_or_else(|e| e.into_inner());
    if written.contains(&dir) {
        return dir;
    }
    std::fs::create_dir_all(dir.join("fonts")).expect("a folder");
    let italic = if file == UNEVEN { EVEN } else { UNEVEN };
    let faces = [(file, "normal"), (italic, "italic")].map(|(file, style)| {
        let source = SOURCES.iter().find(|source| source.rsplit_once('/').is_some_and(|(_, name)| name == file));
        let source = Path::new(env!("CARGO_MANIFEST_DIR")).join(source.expect("a font of the repository"));
        std::fs::copy(source, dir.join("fonts").join(file)).expect("the font");
        let css = format!("font-family: Own; src: url(fonts/{file}); font-weight: 100 900; font-style: {style};");
        serde_json::json!({ "css": css })
    });
    let manifest = serde_json::json!({ "fonts": faces }).to_string();
    std::fs::write(dir.join("manifest.json"), manifest).expect("the manifest");
    written.push(dir.clone());
    dir
}

const UNEVEN: &str = "Geist-Variable.ttf";
const EVEN: &str = "GeistMono-Variable.ttf";
/// Files and not their folder: CI runs the macOS jobs for each file that a test names.
const SOURCES: [&str; 2] =
    ["../../../../packages/core/fonts/Geist-Variable.ttf", "../../../../packages/core/fonts/GeistMono-Variable.ttf"];

const CSS: &str = "
    body { margin: 0 }
    input { box-sizing: border-box; width: 300px; height: 40px; padding: 8px; border: 0; font-size: 20px; font-family: Own }
    .other { font-family: 'Courier New', monospace }
    .large { font-size: 23px }
    .heavy { font-weight: 800 }
    .slanted { font-style: italic }
    .wide { letter-spacing: 1px }
    .tabular { font-variant-numeric: tabular-nums }
";

/// The fonts and the scale are of the process, so one test runs at a time.
fn alone() -> MutexGuard<'static, ()> {
    static ONE: Mutex<()> = Mutex::new(());
    ONE.lock().unwrap_or_else(|e| e.into_inner())
}

struct Field {
    host: BakeDesktopHost,
    scale: f32,
}

impl Field {
    fn new(file: &str, class: &str, value: &str, scale: f32) -> Self {
        let mut host = BakeDesktopHost::new(400.0, 300.0, scale);
        host.set_bundle_dir(Some(bundle(file)));
        host.load_stylesheet(CSS);
        let js = format!(
            "var input = __bn.create({}); __bn.className(input, {class:?}); __bn.attr(input, 'value', {value:?}); __bn.insert(__bn.root(), input, null); __bn.commit(); globalThis.__bnDispatch = function() {{ return 0; }};",
            Tag::TextInput as u32,
        );
        host.boot_hermes_and_eval(js.as_bytes(), "text-field-kept.js").expect("eval the page");
        let mut field = Self { host, scale };
        field.frame();
        field.host.handle_click(20.0, 20.0);
        assert!(field.host.focused_is_text_input(), "the click focuses the field");
        field
    }

    fn frame(&mut self) {
        self.host.commit_current();
        let _ = self.host.build_scene(400.0, 300.0, self.scale);
    }

    fn style(&mut self, class: &str) {
        // SAFETY: the test owns the document and changes it between two commits.
        unsafe {
            let doc = self.host.document_mut();
            let input = (&(*doc.root).children)[0];
            doc.set_class_list(input, class);
        }
        self.frame();
    }

    /// Where some of its letters are, the last one's end included.
    fn places(&self) -> Vec<f32> {
        let end = self.host.focused_text_edit_state().expect("focus").0.encode_utf16().count();
        let x = |at: usize| self.host.ime_bounds_for_utf16_range(at..at).expect("a place").x;
        [end / 3, end / 2, end - 1, end].map(|at| x(at) - x(0)).to_vec()
    }
}

/// More than one piece, with letters that kern and digits.
fn long() -> String {
    "To Wave 1117 iii ".repeat(20)
}

/// `change` moves the letters of a field that was drawn before, and they are where a new field has them.
fn follows(what: &str, field: &mut Field, change: impl FnOnce(&mut Field), new: impl FnOnce() -> Field) {
    let before = field.places();
    assert_eq!(field.places(), before);
    change(field);
    let after = field.places();
    assert_ne!(after, before, "{what}: the letters move");
    assert_eq!(after, new().places(), "{what}: as in a new field");
}

fn follows_style(what: &str, from: &str, to: &str) {
    let _alone = alone();
    let mut field = Field::new(UNEVEN, from, &long(), 1.0);
    follows(what, &mut field, |f| f.style(to), || Field::new(UNEVEN, to, &long(), 1.0));
    follows(what, &mut field, |f| f.style(from), || Field::new(UNEVEN, from, &long(), 1.0));
}

#[test]
fn another_font_list() {
    follows_style("the font list", "", "other");
}

#[test]
fn another_size() {
    follows_style("the size", "", "large");
}

#[test]
fn another_weight() {
    follows_style("the weight", "", "heavy");
}

#[test]
fn another_style() {
    follows_style("the style", "", "slanted");
}

#[test]
fn another_letter_spacing() {
    follows_style("the spacing", "", "wide");
}

#[test]
fn other_digits() {
    follows_style("the digits", "", "tabular");
}

#[test]
fn another_text_of_the_same_length() {
    let _alone = alone();
    let mut field = Field::new(UNEVEN, "", &long(), 1.0);
    let changed = long().replacen("Wave", "iiii", 1);
    let new = || Field::new(UNEVEN, "", &changed, 1.0);
    follows("a letter", &mut field, |f| assert!(f.host.ime_replace_text_in_range(Some(3..7), "iiii")), new);
}

#[test]
fn a_syllable_that_is_composed() {
    let _alone = alone();
    let mut field = Field::new(UNEVEN, "", &long(), 1.0);
    let mut last = 3..7;
    for syllable in ["W", "i", "한"] {
        let changed = long().replacen("Wave", syllable, 1);
        let mark = |f: &mut Field| assert!(f.host.ime_replace_and_mark_text_in_range(Some(last), syllable, None));
        follows(syllable, &mut field, mark, || Field::new(UNEVEN, "", &changed, 1.0));
        last = 3..4;
    }
}

#[test]
fn a_font_that_is_registered_later() {
    let _alone = alone();
    let mut field = Field::new(UNEVEN, "", &long(), 1.0);
    let register = |f: &mut Field| {
        f.host.set_bundle_dir(Some(bundle(EVEN)));
        f.frame();
    };
    follows("the file of the font", &mut field, register, || Field::new(EVEN, "", &long(), 1.0));
}

/// At 5 device px in a CSS px a picture holds 1600 CSS px, so the line is cut at other places.
#[test]
fn another_scale() {
    let _alone = alone();
    let mut field = Field::new(UNEVEN, "", &long(), 1.0);
    field.places();
    for scale in [5.0, 1.0] {
        field.scale = scale;
        field.frame();
        assert_eq!(field.places(), Field::new(UNEVEN, "", &long(), scale).places(), "{scale}");
    }
}
