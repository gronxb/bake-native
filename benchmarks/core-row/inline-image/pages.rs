//! Texts without an image, and images outside of a text. See rules.md.
use crate::{
    Page,
    support::{MockDoc, mock_doc},
};
use bake_core::{
    node::Node,
    style_keys::{StyleKey, UNIT_POINT},
    tags::Tag,
};
use std::{ptr::null_mut, time::Instant};

#[path = "../support/mono.rs"]
mod mono;

const TEXTS: usize = 300;
const IMAGES: usize = 1000;

pub const PAGES: &[Page] = &[
    Page { name: "span-300", items: TEXTS, times: || unsafe { texts("span", 4, 60) } },
    Page { name: "pill-300", items: TEXTS, times: || unsafe { texts("pill", 4, 60) } },
    Page { name: "images-1000", items: IMAGES, times: || unsafe { images(4, 120) } },
];

/// Each letter is 9.6px wide. "Hello one and some more words" with the padding is 290.4px, and 194.4px up to "some".
const SHEET: &str = ".wide { width: 400px } .narrow { width: 200px } .p { font: 16px/24px FixtureMono }
.span { padding: 0 6px } .pill { padding: 0 6px; display: inline-block } .img { width: 20px; height: 20px }";

unsafe fn page() -> (Box<MockDoc>, *mut Node) {
    let mut doc = mock_doc();
    mono::install(&mut doc);
    doc.load_stylesheet(SHEET);
    let list = doc.create_node(Tag::View);
    doc.set_class_list(list, "wide");
    doc.insert_node(doc.root, list, null_mut());
    (doc, list)
}

/// The ms from the first line of `change` out to the end of the commit. What the host noted is dropped before.
unsafe fn timed(doc: &mut MockDoc, change: impl FnOnce(&mut MockDoc)) -> f64 {
    doc.host.calls.clear();
    let start = Instant::now();
    change(doc);
    doc.commit(400., 60_000.);
    start.elapsed().as_secs_f64() * 1e3
}

/// The list gets the other width, and each text one line more or one less.
unsafe fn texts(inner: &str, warm: usize, times: usize) -> Vec<f64> {
    let (mut doc, list) = page();
    let texts: Vec<*mut Node> = (0..TEXTS)
        .map(|_| {
            let text = doc.create_node(Tag::Text);
            doc.set_class_list(text, "p");
            for (class, words) in [("", "Hello "), (inner, "one"), ("", " and some more words")] {
                let run = doc.create_node(Tag::Text);
                doc.set_class_list(run, class);
                doc.set_text(run, words);
                doc.insert_node(text, run, null_mut());
            }
            doc.insert_node(list, text, null_mut());
            text
        })
        .collect();
    doc.commit(400., 60_000.);
    (0..warm + times)
        .map(|n| {
            let (class, height) = if n % 2 == 0 { ("narrow", 48.) } else { ("wide", 24.) };
            let ms = timed(&mut doc, |doc| doc.set_class_list(list, class));
            for (i, &text) in texts.iter().enumerate() {
                assert_eq!((*text).applied.frame.unwrap().h, height, "WRONG LINES: {class}, text {i}");
            }
            ms
        })
        .skip(warm)
        .collect()
}

/// Each image gets another opacity and another width.
unsafe fn images(warm: usize, times: usize) -> Vec<f64> {
    let (mut doc, list) = page();
    let images: Vec<*mut Node> = (0..IMAGES)
        .map(|_| {
            let image = doc.create_node(Tag::Image);
            doc.set_class_list(image, "img");
            doc.insert_node(list, image, null_mut());
            image
        })
        .collect();
    doc.commit(400., 60_000.);
    (0..warm + times)
        .map(|n| {
            let (opacity, width) = if n % 2 == 0 { (0.5, 24.) } else { (0.75, 20.) };
            let ms = timed(&mut doc, |doc| {
                for &image in &images {
                    doc.set_style(image, StyleKey::Opacity, opacity, UNIT_POINT);
                    doc.set_style(image, StyleKey::Width, width, UNIT_POINT);
                }
            });
            for (i, &image) in images.iter().enumerate() {
                let got = ((*image).computed.opacity, (*image).applied.frame.unwrap().w);
                assert_eq!(got, (opacity as f32, width as f32), "WRONG STYLES: image {i}");
            }
            ms
        })
        .skip(warm)
        .collect()
}

/// No count decides here.
pub unsafe fn count() {}

/// Nothing to say about `main` alone.
pub unsafe fn once() {}
