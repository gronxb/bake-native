//! A new price in a fixed box runs no layout in the page of the iOS bench `testBenchmarkCoinList500Rows`: a List of 500
//! rows with 18 slots, opened from a `.baked` first screen, whose texts have no `line-height`. Its rows are columns that
//! are too low for their three children, so each text is shrunk (#1164).
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::baked::{encode_baked_from_doc, load_baked};
use bake_core::{node::Node, style_keys::{StyleKey, UNIT_POINT}, tags::Tag};
use std::ptr::null_mut;
use support::{mock_doc, MockDoc as Doc};

const SLOTS: usize = 18;
const TICKS: usize = 100;

unsafe fn add(doc: &mut Doc, parent: *mut Node, tag: Tag, styles: &[(StyleKey, f64)]) -> *mut Node {
    let node = doc.create_node(tag);
    for &(key, value) in styles {
        doc.set_style(node, key, value, UNIT_POINT);
    }
    doc.insert_node(parent, node, null_mut());
    node
}

unsafe fn build(doc: &mut Doc) {
    use StyleKey::*;
    let root = doc.root;
    let page = add(doc, root, Tag::View, &[(Width, 390.), (Height, 844.)]);
    let head = add(doc, page, Tag::View, &[(Width, 390.), (Height, 56.)]);
    let title = add(doc, head, Tag::Text, &[(Width, 358.), (Height, 28.), (FontSize, 18.)]);
    doc.set_text(title, "BakeNative iOS CoinList");
    let list = add(doc, page, Tag::List, &[(Width, 390.), (Height, 788.), (ListItemCount, 500.), (ListItemHeight, 64.)]);
    for slot in 0..SLOTS {
        // 1 is a column.
        let row = add(doc, list, Tag::View, &[(FlexDirection, 1.), (Width, 390.), (Height, 64.)]);
        let name = add(doc, row, Tag::Text, &[(Width, 120.), (Height, 22.), (FontSize, 15.)]);
        doc.set_text(name, &format!("BTC-{}", slot + 1));
        add(doc, row, Tag::Custom, &[(Width, 96.), (Height, 32.)]);
        let price = add(doc, row, Tag::Text, &[(Width, 120.), (Height, 22.), (FontSize, 15.)]);
        doc.set_text(price, "$100.00");
    }
}

/// The layouts of each tick of the bench: one commit with a new price in four rows.
unsafe fn layouts(doc: &mut Doc) -> Vec<u64> {
    doc.commit(390., 844.);
    let page = (&(*doc.root).children)[0];
    let list = (&(*page).children)[1];
    let mut cents = [10_000; SLOTS];
    (0..TICKS).map(|tick| {
        let before = doc.layout_runs;
        for slot in (tick..tick + 4).map(|n| n % SLOTS) {
            cents[slot] += 13;
            let row = (&(*list).children)[slot];
            let price = (&(*row).children)[2];
            doc.set_text(price, &format!("${}.{:02}", cents[slot] / 100, cents[slot] % 100));
        }
        doc.commit(390., 844.);
        doc.layout_runs - before
    }).collect()
}

#[test]
fn a_new_price_in_a_first_screen_runs_no_layout() {
    unsafe {
        for scale in [1., 3.] {
            let mut live = mock_doc();
            live.dpr = scale;
            build(&mut live);
            let bytes = encode_baked_from_doc(&live, "", 0, 0, 390., 844.);
            let live = layouts(&mut live);
            let mut opened = mock_doc();
            opened.dpr = scale;
            load_baked(&mut opened, &bytes, None).expect("a first screen");
            assert_eq!((live, layouts(&mut opened)), (vec![0; TICKS], vec![0; TICKS]), "scale {scale}: built live, and opened");
        }
    }
}
