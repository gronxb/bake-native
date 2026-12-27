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
    Page { name: "span-300", items: TEXTS, times: || unsafe { texts("span", false, 4, 60).ms } },
    Page { name: "pill-300", items: TEXTS, times: || unsafe { texts("pill", false, 4, 60).ms } },
    Page { name: "words-300", items: TEXTS, times: || unsafe { texts("pill", true, 4, 60).ms } },
    Page { name: "images-1000", items: IMAGES, times: || unsafe { images(4, 120).ms } },
];

/// The programs that count have the counter of row.mjs here: layouts of a paragraph, preparations of one, painted views.
const REACHED: fn() -> [u64; 3] = || [0; 3];

/// The changes after the warm-up: the ms of each, and what each reached.
struct Changes {
    ms: Vec<f64>,
    reached: Vec<[u64; 3]>,
}

/// The two ends of the last run: with the first a text of 400px has two lines (568.8px), with the second one (290.4px).
const WORDS: [&str; 2] = [" and some more words, and then a few more of them", " and some more words"];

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
unsafe fn timed(doc: &mut MockDoc, change: impl FnOnce(&mut MockDoc)) -> (f64, [u64; 3]) {
    doc.host.calls.clear();
    let before = REACHED();
    let start = Instant::now();
    change(doc);
    doc.commit(400., 60_000.);
    let ms = start.elapsed().as_secs_f64() * 1e3;
    let after = REACHED();
    (ms, [0, 1, 2].map(|at| after[at] - before[at]))
}

/// Each text gets one line more or one less: from the other width of the list, or with `words` from other words in its last run.
unsafe fn texts(inner: &str, words: bool, warm: usize, times: usize) -> Changes {
    let (mut doc, list) = page();
    let texts: Vec<[*mut Node; 2]> = (0..TEXTS)
        .map(|_| {
            let text = doc.create_node(Tag::Text);
            doc.set_class_list(text, "p");
            let mut last = null_mut();
            for (class, words) in [("", "Hello "), (inner, "one"), ("", " and some more words")] {
                let run = doc.create_node(Tag::Text);
                doc.set_class_list(run, class);
                doc.set_text(run, words);
                doc.insert_node(text, run, null_mut());
                last = run;
            }
            doc.insert_node(list, text, null_mut());
            [text, last]
        })
        .collect();
    doc.commit(400., 60_000.);
    let (ms, reached) = (0..warm + times)
        .map(|n| {
            let (class, height) = if n % 2 == 0 { ("narrow", 48.) } else { ("wide", 24.) };
            let found = timed(&mut doc, |doc| {
                if words {
                    for &[_, last] in &texts {
                        doc.set_text(last, WORDS[n % 2]);
                    }
                } else {
                    doc.set_class_list(list, class);
                }
            });
            for (i, &[text, _]) in texts.iter().enumerate() {
                assert_eq!((*text).applied.frame.unwrap().h, height, "WRONG LINES: change {n}, text {i}");
            }
            found
        })
        .skip(warm)
        .unzip();
    Changes { ms, reached }
}

/// Each image gets another opacity and another width.
unsafe fn images(warm: usize, times: usize) -> Changes {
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
    let (ms, reached) = (0..warm + times)
        .map(|n| {
            let (opacity, width) = if n % 2 == 0 { (0.5, 24.) } else { (0.75, 20.) };
            let found = timed(&mut doc, |doc| {
                for &image in &images {
                    doc.set_style(image, StyleKey::Opacity, opacity, UNIT_POINT);
                    doc.set_style(image, StyleKey::Width, width, UNIT_POINT);
                }
            });
            for (i, &image) in images.iter().enumerate() {
                let got = ((*image).computed.opacity, (*image).applied.frame.unwrap().w);
                assert_eq!(got, (opacity as f32, width as f32), "WRONG STYLES: image {i}");
            }
            found
        })
        .skip(warm)
        .unzip();
    Changes { ms, reached }
}

/// How often one change reaches the measured code. The other two numbers of a page have a name with a stroke.
pub unsafe fn count() {
    let say = |page: &str, Changes { reached, .. }: Changes, main: usize, least: usize| {
        assert!(reached.iter().all(|one| one[main] >= least as u64), "NOT REACHED: {page} {reached:?}");
        for (at, name) in ["layouts", "prepared", "painted"].into_iter().enumerate() {
            let all = || reached.iter().map(|one| one[at]);
            let page = if at == main { page.to_string() } else { format!("{page}/{name}") };
            println!("COUNT {page} {} {}", all().max().unwrap(), all().min().unwrap());
        }
    };
    say("span-300", texts("span", false, 4, 6), 0, TEXTS);
    say("pill-300", texts("pill", false, 4, 6), 0, TEXTS);
    say("words-300", texts("pill", true, 4, 6), 1, TEXTS);
    say("images-1000", images(4, 6), 2, IMAGES);
}

/// Nothing to say about `main` alone.
pub unsafe fn once() {}
