//! `own_width.rs` for the system font in a window (#1132): on a Mac only a window has GPUI's own measure of that font.
//!
//! The window is real and hidden. It has its own `main`: AppKit wants the window on the main thread, which libtest does
//! not give. `cargo test --test own_width_window`

use bake_core::tags::Tag;
use bake_host_gpui::host::BakeDesktopHost;
use gpui::{App, AppContext, Application, Context, IntoElement, Render, Window, WindowOptions, div};

const SCALES: [f32; 6] = [1., 1.25, 1.5, 2., 2.625, 3.];

struct Empty;

impl Render for Empty {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        div()
    }
}

/// The box of each word, as wide as the word, in one layout at `scale`.
fn boxes(host: &mut BakeDesktopHost, scale: f32, font: &str, words: &[(&str, f32)]) -> Vec<(f32, f32)> {
    host.set_environment(false, scale, false, "en");
    // SAFETY: the document stays in its host, and the nodes belong to it and are used only here.
    unsafe {
        let doc = host.document_mut();
        doc.replace_stylesheet(&format!(
            ".words {{ position: absolute; display: flex; flex-direction: column; align-items: flex-start }}
             .word {{ width: max-content; line-height: 20px; {font} }}"
        ));
        let column = doc.create_node(Tag::View);
        doc.set_class_list(column, "words");
        doc.insert_node(doc.root, column, std::ptr::null_mut());
        let nodes: Vec<_> = words
            .iter()
            .map(|(word, size)| {
                let node = doc.create_node(Tag::Text);
                doc.set_class_list(node, "word");
                doc.set_attr(node, "style", Some(&format!("font-size: {size}px")));
                doc.set_text(node, word);
                doc.insert_node(column, node, std::ptr::null_mut());
                node
            })
            .collect();
        doc.commit(390., 844.);
        let rects = nodes.iter().map(|node| doc.node_rect(*node)).map(|rect| (rect.w, rect.h)).collect();
        doc.remove_node(doc.root, column);
        rects
    }
}

/// How many boxes are broken at the scales that a desktop has. The other scales are only printed.
fn check(host: &mut BakeDesktopHost) -> usize {
    let words: Vec<(&str, f32)> = (900..=2000_u16)
        .flat_map(|hundredths| {
            ["Mina", "Kim", "extraordinary", "Save", "iiii"].map(|word| (word, f32::from(hundredths) / 100.))
        })
        .collect();
    let mut failed = 0;
    for scale in SCALES {
        let rects = boxes(host, scale, "", &words);
        let mut broken = 0;
        for ((word, size), (w, h)) in words.iter().zip(&rects) {
            assert!(*w > 5. && *w < 200., "SETUP: {word} at {size}px is {w}px wide");
            if *h != 20. {
                broken += 1;
                println!("  {word} {size}px at {scale}: {w}px wide, {} lines", h / 20.);
            }
        }
        // Without a text system the host only estimates, and gives whole pixels.
        let whole = rects.iter().filter(|(w, _)| w.fract() == 0.).count();
        assert!(whole * 2 < rects.len(), "SETUP: {whole} of {} widths are whole pixels: no measured font", rects.len());
        println!("the system font at {scale}: {broken} of {} boxes are broken", rects.len());
        if scale == 1. || scale == 2. {
            failed += broken;
        }
    }
    failed
}

fn main() {
    if !cfg!(any(target_os = "macos", target_os = "windows")) {
        return println!("BakeNative has desktop apps on macOS and Windows only");
    }
    Application::new().run(|cx: &mut App| {
        let options = WindowOptions { show: false, focus: false, ..Default::default() };
        let window = cx.open_window(options, |_, cx| cx.new(|_| Empty)).expect("a window");
        let failed = window
            .update(cx, |_, window, _| {
                let mut host = BakeDesktopHost::new(390., 844., 1.);
                host.ensure_text_system(window.text_system().clone());
                check(&mut host)
            })
            .expect("the window is open");
        println!("{} at the scales 1 and 2: {failed} broken", if failed == 0 { "ok  " } else { "FAIL" });
        std::process::exit(i32::from(failed != 0));
    });
}
