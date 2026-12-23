#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{style_keys::{StyleKey, UNIT_POINT}, tags::Tag};
use support::mock_doc;
#[test]
fn probe() { unsafe {
    for dpr in [1.0f32, 2.0, 2.625, 3.0] {
        let (mut wrapped, mut n, mut first) = (0, 0, vec![]);
        for a in 1..=60u32 { for b in 1..=60u32 {
            // whole device px, as Blink's ceil gives
            let (wa, wb) = ((180 + a) as f32 / dpr, (120 + b) as f32 / dpr);
            let mut d = mock_doc(); d.set_environment(false, dpr, false, "en");
            d.load_stylesheet(".l{align-items:flex-start}.r{flex-direction:row;flex-wrap:wrap;gap:6px}.k{height:20px}");
            let l = d.create_node(Tag::View); d.set_class_list(l, "l"); let root = d.root; d.insert_node(root, l, std::ptr::null_mut());
            let r = d.create_node(Tag::View); d.set_class_list(r, "r"); d.insert_node(l, r, std::ptr::null_mut());
            let mut k = vec![];
            for w in [wa, wb] { let c = d.create_node(Tag::View); d.set_class_list(c, "k"); d.set_style(c, StyleKey::Width, w as f64, UNIT_POINT); d.insert_node(r, c, std::ptr::null_mut()); k.push(c) }
            d.commit(390., 844.); n += 1;
            if (*k[1]).applied.frame.unwrap().y > 1. { wrapped += 1; if first.len() < 3 { first.push((wa, wb)) } }
        } }
        println!("PROBE dpr {dpr}: {wrapped}/{n} wrap {first:?}");
    }
} }
