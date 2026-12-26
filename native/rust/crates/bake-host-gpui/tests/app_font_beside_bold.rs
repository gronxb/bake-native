//! Windows: the piece after a change of style starts where the text before it ends in the app's own font (#1170).
//! A file of its own: the installed engine is shared by every test of a process.
#![cfg(windows)]

use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

use bake_core::tags::Tag;
use bake_host_gpui::text_measure::{install, measure};
use bake_host_gpui::{BakeDesktopHost, PaintContent};

const LEAD: &str = "The redirect loop came from the ";
const WORD: &str = "session cookie";
/// Where Chromium 159.0.8154.6 on Windows starts `WORD` at 16px, with `LEAD` in BakeParitySans-Bold.ttf from
/// `@font-face`, at a device scale of 1 and of 2. In Segoe UI it starts it at 232.359375.
const CHROMIUM_X: f32 = 255.515625;

static ENGINE: Mutex<()> = Mutex::new(());

/// The engine of a process without app fonts.
fn no_app_fonts() -> MutexGuard<'static, ()> {
    let guard = ENGINE.lock().unwrap_or_else(|e| e.into_inner());
    install(None);
    guard
}

/// A bundle with two families of one file each, as `bake build` writes it. "App Body" has the bold file:
/// it is far wider than Segoe UI.
fn bundle(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("bake-{name}-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    // The bold file is not in the parity5 folder: other tests load every font there and expect no bold one.
    let crate_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
    for (folder, file) in [
        ("tests/fixtures/app-font-beside-bold", "BakeParitySans-Bold.ttf"),
        ("../../../../tests/e2e/parity5/fonts", "BakeParitySans-Regular.ttf"),
    ] {
        std::fs::copy(crate_dir.join(folder).join(file), dir.join(file)).unwrap();
    }
    std::fs::write(
        dir.join("manifest.json"),
        r#"{"fonts":[
            {"css":"font-family: 'App Body'; src: url(BakeParitySans-Bold.ttf)"},
            {"css":"font-family: 'App Word'; src: url(BakeParitySans-Regular.ttf)"}
        ]}"#,
    )
    .unwrap();
    dir
}

/// `<Text style={{ fontFamily: 'App Body', fontSize: 16 }}>LEAD<Text style={{ fontFamily: 'App Word' }}>WORD</Text></Text>`
fn show_line(host: &mut BakeDesktopHost) {
    // SAFETY: the test owns this live document and changes it between commits.
    unsafe {
        let doc = host.document_mut();
        let line = doc.create_node(Tag::Text);
        doc.set_attr(line, "style", Some("font-family: 'App Body'; font-size: 16px"));
        doc.insert_node(doc.root, line, std::ptr::null_mut());
        let lead = doc.create_node(Tag::Text);
        doc.set_attr(lead, "data-bake-text", Some("1"));
        doc.set_text(lead, LEAD);
        doc.insert_node(line, lead, std::ptr::null_mut());
        let word = doc.create_node(Tag::Text);
        doc.set_attr(word, "style", Some("font-family: 'App Word'"));
        doc.set_text(word, WORD);
        doc.insert_node(line, word, std::ptr::null_mut());
    }
}

/// Each piece that is drawn: its text, the families it is drawn in, and its left edge.
fn pieces(host: &mut BakeDesktopHost) -> Vec<(String, Vec<String>, f32)> {
    let scene = host.build_scene(600.0, 400.0, 1.0);
    let fragments = scene.records.into_iter().find_map(|record| match record.content {
        PaintContent::Text { fragments, .. } if !fragments.is_empty() => Some(fragments),
        _ => None,
    });
    let fragments = fragments.expect("the line is drawn in pieces");
    fragments.iter().map(|f| (f.run.text.clone(), f.families.to_vec(), f.frame.x)).collect()
}

fn check(host: &mut BakeDesktopHost) {
    let pieces = pieces(host);
    let (word, before) = pieces.split_last().unwrap();
    assert!(!before.is_empty() && before.iter().all(|(_, families, _)| families == &["App Body"]), "{pieces:?}");
    assert_eq!((word.0.as_str(), word.1.as_slice()), (WORD, &["App Word".to_owned()][..]), "{pieces:?}");
    assert!((word.2 - CHROMIUM_X).abs() <= 0.05, "the word starts at {}, in Chromium at {CHROMIUM_X}: {pieces:?}", word.2);
    // The painter measures with this engine: the text before ends where the word starts.
    let (drawn, _) = measure(LEAD, Some("App Body"), 16.0, 400, 0, f32::INFINITY).unwrap();
    assert!((word.2 - drawn).abs() <= 0.05, "the word starts at {}, the text before is {drawn} wide", word.2);
}

#[test]
fn a_word_in_another_app_font_starts_where_the_text_before_it_ends() {
    let _engine = no_app_fonts();
    let dir = bundle("app-font");
    let mut host = BakeDesktopHost::new(600.0, 400.0, 1.0);
    host.set_bundle_dir(Some(dir.clone()));
    show_line(&mut host);
    check(&mut host);
    drop(host);
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn the_word_moves_when_the_app_fonts_come_after_the_first_layout() {
    let _engine = no_app_fonts();
    let dir = bundle("late-app-font");
    let mut host = BakeDesktopHost::new(600.0, 400.0, 1.0);
    show_line(&mut host);
    let early = pieces(&mut host).last().unwrap().2;
    assert!((early - CHROMIUM_X).abs() > 5.0, "without the app's fonts the word starts at {early}: this proves nothing");
    host.set_bundle_dir(Some(dir.clone()));
    check(&mut host);
    drop(host);
    let _ = std::fs::remove_dir_all(dir);
}
