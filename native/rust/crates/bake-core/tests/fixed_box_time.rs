//! The core's part of one update of a coin list: four rows, each with a price and a badge in a fixed box, and the commit.
//! `cargo test --release -p bake-core --test fixed_box_time -- --ignored --nocapture --test-threads=1`
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{doc::DocHooks, node::Node, tags::Tag};
use std::{ffi::c_void, ptr::null_mut, time::Instant};
use support::{mock_doc, MockDoc as Doc};

unsafe fn node(doc: &mut Doc, parent: *mut Node, tag: Tag, style: &str) -> *mut Node {
    let n = doc.create_node(tag);
    doc.insert_node(parent, n, null_mut());
    doc.set_attr(n, "style", Some(style));
    n
}

unsafe extern "C" fn measure(
    _: *mut c_void, _: *const u8, len: usize, size: f32, _: u16, _: u8, _: f32, w: *mut f32, h: *mut f32,
) {
    *w = len as f32 * size * 0.6;
    *h = (size * 1.2).ceil();
}

#[test]
#[ignore = "a timed run"]
fn quotes() {
    unsafe {
        let mut doc = mock_doc();
        doc.set_hooks(DocHooks { measure_text: Some(measure), ..Default::default() });
        let root = doc.root;
        let list = node(&mut doc, root, Tag::ScrollView, "overflow: scroll; width: 390px; height: 800px");
        let mut texts = vec![];
        for _ in 0..12 {
            let row = node(&mut doc, list, Tag::View, "height: 64px; flex-shrink: 0; align-items: flex-end");
            for style in [
                "font-size: 16px; font-weight: 600; width: 104px; height: 20px; text-align: right",
                "font-size: 12px; font-weight: 600; width: 68px; height: 18px; text-align: center",
            ] {
                let text = node(&mut doc, row, Tag::Text, style);
                doc.set_text(text, "$1.00");
                texts.push(text);
            }
        }
        doc.commit(390., 844.);
        const UPDATES: usize = 20_000;
        let words: Vec<[String; 2]> = (0..UPDATES * 4)
            .map(|i| [format!("${}.{:02}", 100 + i / 100, i % 100), format!("+{}.{:02}%", i / 100 % 100, i % 100)])
            .collect();
        for _ in 0..9 {
            let start = Instant::now();
            for (update, words) in words.chunks(4).enumerate() {
                for (row, words) in words.iter().enumerate() {
                    doc.set_text(texts[row * 2], &words[0]);
                    doc.set_text(texts[row * 2 + 1], &words[1]);
                }
                doc.commit(390., 844.);
                if update % 64 == 0 {
                    doc.host.calls.clear();
                }
            }
            println!("{:.0} ns per update of 8 texts, {} layouts", start.elapsed().as_nanos() as f64 / UPDATES as f64, doc.layout_runs);
        }
    }
}

/// A counter in the last line of what a scroll view holds: more lines of it would change the scroll range.
#[test]
#[ignore = "a timed run"]
fn a_counter_at_the_end() {
    unsafe {
        let mut doc = mock_doc();
        doc.set_hooks(DocHooks { measure_text: Some(measure), ..Default::default() });
        let root = doc.root;
        let scroll = node(&mut doc, root, Tag::ScrollView, "overflow: scroll; width: 390px; height: 64px");
        let row = node(&mut doc, scroll, Tag::View, "height: 64px; flex-shrink: 0; align-items: flex-end");
        let text = node(&mut doc, row, Tag::Text, "font-size: 16px; width: 104px; height: 20px");
        doc.set_text(text, "$1.00");
        doc.commit(390., 844.);
        const UPDATES: usize = 20_000;
        let words: Vec<String> = (0..UPDATES).map(|i| format!("${}.{:02}", 100 + i / 100, i % 100)).collect();
        for _ in 0..9 {
            let start = Instant::now();
            for (update, words) in words.iter().enumerate() {
                doc.set_text(text, words);
                doc.commit(390., 844.);
                if update % 64 == 0 {
                    doc.host.calls.clear();
                }
            }
            println!("{:.3} us per update of 1 text, {} layouts", start.elapsed().as_nanos() as f64 / 1e3 / UPDATES as f64, doc.layout_runs);
        }
    }
}

#[test]
#[ignore = "a timed run"]
fn a_new_letter_spacing_for_a_thousand_texts() {
    unsafe {
        let mut doc = mock_doc();
        doc.set_hooks(DocHooks { measure_text: Some(measure), ..Default::default() });
        let root = doc.root;
        let column = node(&mut doc, root, Tag::View, "flex-shrink: 0; letter-spacing: 1px");
        for i in 0..1000 {
            let text = node(&mut doc, column, Tag::Text, "font-size: 16px; width: 104px; height: 20px; flex-shrink: 0");
            doc.set_text(text, &format!("${i}.00"));
        }
        doc.commit(390., 844.);
        const COMMITS: usize = 100;
        for _ in 0..9 {
            let start = Instant::now();
            for i in 0..COMMITS {
                let spacing = 2 + i % 2;
                doc.set_attr(column, "style", Some(&format!("flex-shrink: 0; letter-spacing: {spacing}px")));
                doc.commit(390., 844.);
                doc.host.calls.clear();
            }
            println!("{:.1} us per commit of 1,000 texts, {} layouts", start.elapsed().as_nanos() as f64 / 1e3 / COMMITS as f64, doc.layout_runs);
        }
    }
}
