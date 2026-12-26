//! How many layouts and host measurements a new text in a box of fixed width and height costs (#1164). A price ticker
//! writes many of them, so the counts are fixed here. Run with `--nocapture` for the table.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{node::Node, tags::Tag};
use bake_host::HostCall;
use std::ptr::null_mut;
use support::{mock_doc, MockDoc as Doc};

const UPDATES: usize = 1000;

unsafe fn node(doc: &mut Doc, parent: *mut Node, tag: Tag, style: &str) -> *mut Node {
    let n = doc.create_node(tag);
    doc.insert_node(parent, n, null_mut());
    doc.set_attr(n, "style", Some(style));
    n
}

/// Of all `texts`, the host measured `measured` and the cache answered `cached` questions, those of a layout too. The
/// last layout answered for the rest.
#[derive(Debug, PartialEq)]
struct Counts { texts: usize, layouts: u64, measured: usize, cached: u64 }

/// Writes `words(update)` to the texts of a list of `rows`, `height` px high, and commits, as often as `UPDATES` says.
unsafe fn count<const N: usize>(height: u32, rows: usize, styles: [&str; N], words: impl Fn(usize, usize) -> [String; N]) -> Counts {
    let mut doc = mock_doc();
    // The host tells how wide the characters of a number are, once for each font. This one draws bold letters 5 % wider.
    doc.word_advances = Some(|_, _, text, size, weight, _, _| {
        let one = 0.6 * size * if weight >= 600 { 1.05 } else { 1. };
        Some(vec![one; text.encode_utf16().count()])
    });
    let root = doc.root;
    let scroll = node(&mut doc, root, Tag::ScrollView, &format!("overflow: scroll; width: 390px; height: {height}px"));
    let mut texts = vec![];
    for row in 0..rows {
        let line = node(&mut doc, scroll, Tag::View, "height: 64px; flex-shrink: 0; align-items: flex-end");
        let cells = styles.map(|style| node(&mut doc, line, Tag::Text, style));
        for (cell, words) in cells.into_iter().zip(words(0, row)) {
            doc.set_text(cell, &words);
        }
        texts.push(cells);
    }
    doc.commit(390., 844.);
    let (layouts, hits) = (doc.layout_runs, doc.text_cache.stats().hits);
    doc.host.calls.clear();
    for update in 1..=UPDATES {
        for (row, cells) in texts.iter().enumerate() {
            for (cell, words) in cells.iter().zip(words(update, row)) {
                doc.set_text(*cell, &words);
            }
        }
        doc.commit(390., 844.);
    }
    let calls = |is: fn(&HostCall) -> bool| doc.host.calls.iter().filter(|call| is(call)).count();
    Counts {
        texts: calls(|call| matches!(call, HostCall::SetText { .. })),
        layouts: doc.layout_runs - layouts,
        measured: calls(|call| matches!(call, HostCall::MeasureText { .. })),
        cached: doc.text_cache.stats().hits - hits,
    }
}

#[test]
fn a_counter_that_fits_runs_no_layout() {
    let style = "font-size: 16px; line-height: 20px; width: 104px; height: 20px";
    let counts = unsafe { count(800, 1, [style], |update, _| [format!("{update}")]) };
    println!("counter that fits: {counts:?}");
    assert_eq!(counts, Counts { texts: UPDATES, layouts: 0, measured: 0, cached: 0 });
}

/// The box around it is so low that more lines could change what it scrolls, so each text is measured. Not one of two
/// digits: in three lines it still ends inside. The cache knows the height of one line, which each measurement asks for.
#[test]
fn a_counter_at_the_end_of_the_content_runs_no_layout() {
    let style = "font-size: 16px; line-height: 20px; width: 104px; height: 20px";
    let counts = unsafe { count(64, 1, [style], |update, _| [format!("{update}")]) };
    println!("counter at the end of the content: {counts:?}");
    assert_eq!(counts, Counts { texts: UPDATES, layouts: 0, measured: UPDATES - 99, cached: UPDATES as u64 - 99 });
}

#[test]
fn a_text_that_does_not_fit_runs_a_layout_only_for_other_lines() {
    let style = "font-size: 16px; line-height: 20px; width: 104px; height: 20px";
    // Two lines, and every tenth time three.
    let words = |update: usize, _| [format!("some more {update:04}{}", if update % 10 == 0 { " and more" } else { "" })];
    let counts = unsafe { count(40, 1, [style], words) };
    println!("text that does not fit: {counts:?}");
    assert_eq!((counts.texts, counts.layouts), (UPDATES, 200));
    assert!(counts.measured <= UPDATES, "{counts:?}");
}

/// The price and the badge of the CoinList bench apps: four rows get a quote in each update.
#[test]
fn the_quotes_of_a_coin_list_run_no_layout() {
    let price = "font-size: 16px; font-weight: 600; width: 104px; height: 20px; text-align: right";
    let badge = "font-size: 12px; font-weight: 600; width: 68px; height: 18px; text-align: center";
    let words = |update: usize, row: usize| {
        let step = (update * 7919 + row * 104_729) % 2003;
        [format!("${}.{:02}", 100 * (row + 1) + step / 100, step % 100), format!("+{}.{:02}%", step / 400, step % 100)]
    };
    let counts = unsafe { count(800, 4, [price, badge], words) };
    println!("coin list, 4 rows: {counts:?}");
    assert_eq!((counts.layouts, counts.measured, counts.cached), (0, 0, 0));
}

/// The same list in won. The sign and "원" can come from another font with higher lines, so only a `line-height` says that
/// the new text ends inside. The host is asked for the new characters once, which is no measure.
#[test]
fn won_prices_with_a_line_height_run_no_layout_and_no_measure() {
    let price = "font-size: 16px; font-weight: 600; line-height: 20px; width: 104px; height: 20px; text-align: right";
    let change = "font-size: 12px; font-weight: 600; line-height: 18px; width: 68px; height: 18px; text-align: center";
    for (before, after) in [("₩", ""), ("", "원")] {
        let words = |update: usize, row: usize| {
            let step = (update * 7919 + row * 104_729) % 2003;
            let price = format!("{before}{},{:03}{after}", 10 * (row + 1) + step / 1000, step % 1000);
            [price, format!("{before}{}{after}", 100 + step)]
        };
        let counts = unsafe { count(800, 4, [price, change], words) };
        println!("coin list in won, 4 rows: {counts:?}");
        assert_eq!((counts.layouts, counts.measured, counts.cached), (0, 0, 0), "{before}{after}");
    }
}

/// A label directly in the page, without a `line-height`. Letters outside ASCII can come from another font with other
/// lines, so the text is measured, and it still ends in its box.
#[test]
fn a_label_in_the_page_runs_no_layout_when_its_letters_come_from_another_script() {
    type Words = fn(usize) -> String;
    let korean: Words = |update| format!("{}원 남음", ["가나", "다라마", "바"][update % 3]);
    let mixed: Words = |update| format!("가격 {}원", update * 7919 % 2003);
    let once: Words = |update| if update < UPDATES / 2 { format!("{update}") } else { format!("{update}원") };
    let each: Words = |update| if update % 2 == 0 { format!("{update}") } else { "품절".into() };
    for (name, words) in [("Korean", korean), ("Korean with digits", mixed), ("one change", once), ("a change each time", each)] {
        unsafe {
            let mut doc = mock_doc();
            let root = doc.root;
            let label = node(&mut doc, root, Tag::Text, "font-size: 16px; width: 104px; height: 24px");
            doc.set_text(label, &words(0));
            doc.commit(390., 844.);
            let before = doc.layout_runs;
            for update in 1..=UPDATES {
                doc.set_text(label, &words(update));
                doc.commit(390., 844.);
            }
            println!("{name}: {} layouts for {UPDATES} texts", doc.layout_runs - before);
            assert_eq!(doc.layout_runs - before, 0, "{name}");
        }
    }
}
