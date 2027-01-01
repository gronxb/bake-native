//! Windows: the fonts belong to the process, so a second window can change the font of a text in the first one.
//! A file of its own: the installed engine is shared by every test of a process.
#![cfg(windows)]

use std::path::{Path, PathBuf};

use bake_core::node::BakeNode;
use bake_core::tags::Tag;
use bake_host_gpui::BakeDesktopHost;
use bake_host_gpui::text_measure::measure;

const WORDS: &str = "mmmm iiii";
const SHEET: &str = ".words { font: 400 20px Brand }";

/// A bundle whose family "Brand" is `file`.
fn bundle(name: &str, file: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("bake-two-{name}-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let fonts = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../../tests/e2e/parity5/fonts");
    std::fs::copy(fonts.join(file), dir.join("face.ttf")).unwrap();
    let css = r#"{"fonts":[{"css":"font-family: Brand; src: url(face.ttf); font-weight: 1 1000"}]}"#;
    std::fs::write(dir.join("manifest.json"), css).unwrap();
    dir
}

/// A page with the words in a row, so their box is as wide as they are.
fn open(dir: &Path) -> (BakeDesktopHost, *mut BakeNode) {
    let mut host = BakeDesktopHost::new(600., 400., 1.);
    host.set_bundle_dir(Some(dir.to_owned()));
    // SAFETY: the test owns this live document and changes it between commits.
    let text = unsafe {
        let doc = host.document_mut();
        doc.replace_stylesheet(SHEET);
        let row = doc.create_node(Tag::View);
        doc.set_attr(row, "style", Some("flex-direction: row"));
        doc.insert_node(doc.root, row, std::ptr::null_mut());
        let text = doc.create_node(Tag::Text);
        doc.set_class_list(text, "words");
        doc.set_text(text, WORDS);
        doc.insert_node(row, text, std::ptr::null_mut());
        text
    };
    host.commit_current();
    (host, text)
}

fn width(host: &mut BakeDesktopHost, text: *mut BakeNode) -> f32 {
    // SAFETY: the node is in this live document.
    unsafe { host.document_mut().node_rect(text).w }
}

fn measured() -> f32 {
    measure(WORDS, Some("Brand"), 20., 400, 0, f32::INFINITY).unwrap().0
}

#[test]
fn a_page_has_the_width_of_the_font_that_another_window_brought() {
    let (regular, bold) = (bundle("regular", "BakeParitySans-Regular.ttf"), bundle("bold", "BakeParitySans-Bold.ttf"));
    let (mut first, text) = open(&regular);
    let old = (width(&mut first, text), measured());
    let (mut second, other) = open(&bold);
    let new = (width(&mut second, other), measured());
    println!("TWO BUNDLES box and measure: first page {old:?}, second page {new:?}");
    assert!((old.0 - new.0).abs() > 2., "SETUP: the two fonts are equally wide");
    first.commit_current();
    let commit = width(&mut first, text);
    // SAFETY: the document is live and no commit runs.
    unsafe { first.document_mut().replace_stylesheet(&format!("{SHEET} .later {{ color: red }}")) };
    first.commit_current();
    let sheet = width(&mut first, text);
    println!("TWO BUNDLES first page after the second opened: commit {commit}, sheet {sheet}, the font of the process is {} wide", new.1);
    for dir in [regular, bold] {
        let _ = std::fs::remove_dir_all(dir);
    }
    assert_eq!((commit, sheet), (new.0, new.0), "the first page is drawn in the font of the second and has the width of its own");
}
