#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::style_keys::{StyleKey, UNIT_POINT, UNIT_UNSET};
use bake_core::tags::Tag;
use bake_host::HostCall;
use std::{io::Write, ptr::null_mut};
use support::mock_doc;

// Random sequences that Chromium replays word for word. The style object has all five words, as an app writes them, and JS turns
// `clip` into the number of `hidden` and `scroll` into that of `auto`. One line of JSON for each step.
struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e3779b97f4a7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58476d1ce4e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d049bb133111eb);
        z ^ (z >> 31)
    }
    fn to(&mut self, n: usize) -> usize { (self.next() % n as u64) as usize }
}
const W: [&str; 5] = ["visible", "clip", "hidden", "auto", "scroll"];
const NUMBER: [f64; 5] = [0., 1., 1., 2., 2.];
const KEYS: [StyleKey; 3] = [StyleKey::Overflow, StyleKey::OverflowX, StyleKey::OverflowY];

#[test]
fn rv_own() {
    let env = |name: &str| std::env::var(name).unwrap().parse::<u64>().unwrap();
    let mut out = std::io::BufWriter::new(std::fs::File::create(std::env::var("RV_OUT").unwrap()).unwrap());
    for seed in env("RV_FROM")..env("RV_FROM") + env("RV_SEEDS") { unsafe {
        let mut rng = Rng(seed.wrapping_mul(0x2545F4914F6CDD1D) ^ 0xabcdef);
        let tag = [Tag::View, Tag::ScrollView][rng.to(2)];
        let (dir, flow) = (["ltr", "rtl"][rng.to(2)], ["column", "column", "column-reverse"][rng.to(3)]);
        let (sx, sy) = (if dir == "rtl" { -1. } else { 1. }, if flow == "column" { 1. } else { -1. });
        let resizes = seed % 4 == 0;
        let mut doc = mock_doc();
        let mut css = format!("body {{ margin: 0 }} .b {{ width: 100px; height: 100px; flex-shrink: 0; direction: {dir}; flex-direction: {flow} }} ");
        for i in 0..25 { css += &format!(".c{i} {{ overflow: {} {} }} .k{i}:active {{ overflow: {} {} }} ", W[i / 5], W[i % 5], W[i / 5], W[i % 5]); }
        doc.load_stylesheet(&css);
        let (side, node, content) = (doc.create_node(Tag::View), doc.create_node(tag), doc.create_node(Tag::View));
        let root = doc.root;
        doc.insert_node(root, side, null_mut());
        doc.insert_node(root, node, null_mut());
        doc.insert_node(node, content, null_mut());
        let (mut class, mut press, mut pressed, mut own, mut size) = (18usize, rng.to(25), false, [None::<usize>; 3], (300, 250));
        doc.set_attr(content, "style", Some("width: 300px; height: 250px; flex-shrink: 0"));
        doc.set_class_list(node, &format!("b c{class} k{press}"));
        doc.commit(390., 844.);
        let mut told = doc.host.scroll_ranges.last().map(|r| (r.x, r.y));
        for step in 0..9 {
            let layouts = doc.layout_runs;
            let mut scroll = None;
            let now = if pressed { press } else { class };
            let word = |k: usize| { let axis = if k == 1 { now / 5 } else { now % 5 }; W[own[k].or(own[0]).unwrap_or(axis)] };
            let can = [word(1), word(2)].iter().any(|w| ["auto", "scroll"].contains(w));
            let mut op = if step == 0 { 9 } else { rng.to(10) };
            if op == 9 && !can { op = 4; }
            if op == 8 && !resizes { op = 5; }
            match op {
                0..=2 => { class = rng.to(25); if rng.to(3) == 0 { press = rng.to(25); } doc.set_class_list(node, &format!("b c{class} k{press}")); }
                3 => { pressed = !pressed; doc.input.set_active(if pressed { node } else { null_mut() }); }
                4..=7 => { for _ in 0..1 + rng.to(2) { let k = rng.to(3); own[k] = (rng.to(10) < 6).then(|| rng.to(5)); doc.set_style(node, KEYS[k], own[k].map_or(0., |w| NUMBER[w]), if own[k].is_some() { UNIT_POINT } else { UNIT_UNSET }); } }
                8 => { size = [(300, 250), (80, 250), (300, 60), (500, 400), (150, 130)][rng.to(5)]; doc.set_attr(content, "style", Some(&format!("width: {}px; height: {}px; flex-shrink: 0", size.0, size.1))); }
                _ => { let to = if step == 0 { (60. * sx, 70. * sy) } else { (rng.to(260) as f32 * sx, rng.to(200) as f32 * sy) }; scroll = Some(to); doc.scroll_to(node, to.0, to.1, false); }
            }
            if rng.to(3) == 0 { doc.set_attr(side, "style", Some(&format!("width: {}px; height: 9px", 10 + step))); }
            (doc.host.calls.clear(), doc.host.scroll_ranges.clear(), doc.host.scroll_events.clear());
            let at_host = doc.host.views.get(&bake_host::MockViewId((*node).view as usize)).and_then(|v| v.scroll_to);
            doc.commit(390., 844.);
            let (o, r, c) = (doc.scroll_offset(node), doc.node_rect(node), doc.node_rect(content));
            let (mut sends, mut frames, mut other, mut again) = (0, 0, 0, 0);
            let mut last = at_host;
            for call in &doc.host.calls { match call {
                HostCall::SetScrollTo { x, y, animated, .. } => { sends += 1; again += usize::from(last == Some((*x, *y, *animated))); last = Some((*x, *y, *animated)); }
                HostCall::SetFrame { .. } => frames += 1,
                HostCall::OnCommitEnd => {}
                _ => other += 1 } }
            let mut same = 0;
            for range in &doc.host.scroll_ranges { same += usize::from(told == Some((range.x, range.y)) && other == 0); told = Some((range.x, range.y)); }
            let now = if pressed { press } else { class };
            let words = own.map(|w| w.map_or("null".into(), |w| format!("\"{}\"", W[w])));
            writeln!(out, "{{\"s\":{seed},\"i\":{step},\"tag\":\"{tag:?}\",\"dir\":\"{dir}\",\"flow\":\"{flow}\",\"op\":{op},\"c\":[\"{}\",\"{}\"],\"o\":[{}],\"size\":[{},{}],\"to\":{},\"v\":\"{}\",\"at\":[{},{}],\"place\":[{},{}],\"e\":{},\"range\":{},\"send\":{sends},\"frame\":{frames},\"other\":{other},\"again\":{again},\"same\":{same},\"lay\":{},\"k\":{}}}",
                W[now / 5], W[now % 5], words.join(","), size.0, size.1, scroll.map_or("null".into(), |t| format!("[{},{}]", t.0, t.1)), doc.computed_style_prop(node, "overflow"), o.0, o.1, c.x - r.x, c.y - r.y, doc.host.scroll_events.len(), doc.host.scroll_ranges.len(), doc.layout_runs - layouts, (*node).effective_view_kind()).unwrap();
        }
    } }
}
