#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::node::{Node, RV_VISITS};
use bake_core::style_keys::{StyleKey, UNIT_POINT, UNIT_UNSET};
use bake_core::tags::{Tag, VIEW_KIND_SCROLL};
use bake_host::{HostCall, MockViewId};
use std::collections::{BTreeMap, hash_map::DefaultHasher};
use std::hash::{Hash, Hasher};
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::{ptr::null_mut, sync::atomic::Ordering::Relaxed};
use support::{MockDoc, mock_doc};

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
    fn one(&mut self, percent: usize) -> bool { self.to(100) < percent }
    fn of<'a>(&mut self, v: &[&'a str]) -> &'a str { v[self.to(v.len())] }
}

const PAIRS: [&str; 17] = ["hidden hidden", "clip clip", "hidden clip", "clip hidden", "auto hidden", "auto clip", "hidden auto", "clip auto", "scroll clip", "clip scroll", "auto auto", "scroll hidden",
    "visible visible", "visible clip", "clip visible", "auto scroll", "hidden scroll"];
const TEXTS: [&str; 5] = ["12", "34 5", "one two three", "a", "some longer words here"];

#[derive(Clone)]
struct Item { tag: Tag, parent: usize, css: String, class: Option<usize>, pseudo: [Option<usize>; 3], own: [Option<f64>; 3], attr: Option<String>, text: usize, tint: bool }
#[derive(Clone)]
struct State { items: Vec<Item>, active: Option<usize>, hover: Option<usize>, focus: Option<usize>, side: u32 }

fn pair(rng: &mut Rng, clips: bool) -> usize { loop { let i = rng.to(PAIRS.len()); if clips || !PAIRS[i].contains("clip") { return i; } } }

fn generate(rng: &mut Rng, clips: bool) -> State {
    let n = 3 + rng.to(9);
    let mut items: Vec<Item> = Vec::new();
    for i in 0..n {
        let tag = if i == 0 { [Tag::View, Tag::ScrollView][rng.to(2)] } else { match rng.to(10) { 0 | 1 => Tag::ScrollView, 2 | 3 => Tag::Text, _ => Tag::View } };
        let parent = if i == 0 { usize::MAX } else { loop { let p = if rng.one(50) { i - 1 } else { rng.to(i) }; if items[p].tag != Tag::Text { break p; } } };
        let mut css = format!("width: {}px; height: {}px; flex-shrink: 0;", 20 + rng.to(300), 20 + rng.to(300));
        if i == 0 { css = format!("width: {}px; height: {}px; flex-shrink: 0;", 60 + rng.to(60), 60 + rng.to(60)); }
        if tag == Tag::Text {
            css = match rng.to(3) {
                0 => format!("position: absolute; left: {}px; top: {}px; font-size: 10px; line-height: 12px; direction: ltr;", rng.to(30), rng.to(60)),
                1 => "font-size: 10px; line-height: 12px; flex-shrink: 0;".into(),
                _ => format!("width: {}px; height: 30px; font-size: 10px; line-height: 12px; flex-shrink: 0;", 30 + rng.to(200)),
            };
        } else {
            css += rng.of(&["", "", "direction: rtl;", "direction: rtl;", "direction: ltr;"]);
            css += rng.of(&["", "", "flex-direction: column-reverse;", "flex-direction: row;", "flex-direction: row-reverse;"]);
            css += rng.of(&["", "", "position: relative;", "position: relative;", "position: sticky; top: 4px; left: 6px;", "position: sticky; bottom: 3px;", "position: absolute; left: 12px; top: 130px;", "position: absolute; right: 5px; bottom: 6px;"]);
            css += rng.of(&["", "", "border: 2px solid;", "padding: 3.3px;", "margin-left: 7.3px;", "z-index: 1;", "align-items: flex-start;"]);
        }
        let boxy = tag != Tag::Text;
        let wants = |rng: &mut Rng, p: usize| (boxy && rng.one(p)).then(|| pair(rng, clips));
        let item = Item { tag, parent, css, class: wants(rng, if i == 0 { 95 } else { 45 }), pseudo: [wants(rng, 40), wants(rng, 25), wants(rng, 15)], own: [None; 3], attr: None, text: rng.to(TEXTS.len()), tint: false };
        items.push(item);
    }
    State { items, active: None, hover: None, focus: None, side: 10 }
}

struct Live { doc: Box<MockDoc>, nodes: Vec<*mut Node>, side: *mut Node }

fn classes(i: usize, item: &Item) -> String {
    format!("n{i}{}{}", item.class.map_or(String::new(), |c| format!(" o{c}")), if item.tint { " tint" } else { "" })
}

unsafe fn build(state: &State) -> Live {
    let mut doc = mock_doc();
    let mut css = String::from("body { margin: 0 } .tint { background-color: red } ");
    for (i, p) in PAIRS.iter().enumerate() { css += &format!(".o{i} {{ overflow: {p} }} "); }
    for (i, item) in state.items.iter().enumerate() {
        css += &format!(".n{i} {{ {} }} ", item.css);
        for (k, name) in ["active", "hover", "focus"].iter().enumerate() { if let Some(p) = item.pseudo[k] { css += &format!(".n{i}:{name} {{ overflow: {} }} ", PAIRS[p]); } }
    }
    doc.load_stylesheet(&css);
    let root = doc.root;
    let side = doc.create_node(Tag::View);
    doc.set_attr(side, "style", Some(&format!("width: {}px; height: 10px; flex-shrink: 0", state.side)));
    doc.insert_node(root, side, null_mut());
    let mut nodes: Vec<*mut Node> = vec![];
    for (i, item) in state.items.iter().enumerate() {
        let node = doc.create_node(item.tag);
        doc.set_class_list(node, &classes(i, item));
        if item.tag == Tag::Text { doc.set_text(node, TEXTS[item.text]); }
        doc.set_attr(node, "style", item.attr.as_deref());
        for (k, key) in [StyleKey::Overflow, StyleKey::OverflowX, StyleKey::OverflowY].into_iter().enumerate() { if let Some(v) = item.own[k] { doc.set_style(node, key, v, UNIT_POINT); } }
        let parent = if i == 0 { root } else { nodes[item.parent] };
        doc.insert_node(parent, node, null_mut());
        nodes.push(node);
    }
    let at = |o: Option<usize>| o.map_or(null_mut(), |i| nodes[i]);
    let (active, hover, focus) = (at(state.active), at(state.hover), at(state.focus));
    doc.input.set_active(active);
    doc.input.set_hover(hover);
    if !focus.is_null() { doc.focus_node(focus, false); }
    doc.commit(390., 844.);
    Live { doc, nodes, side }
}

fn overflow(doc: &MockDoc, n: *mut Node) -> bool {
    let v = unsafe { doc.computed_style_prop(n, "overflow") };
    v.contains("auto") || v.contains("scroll") || v.contains("hidden")
}
// The words that a browser computes, from the page itself: the same on both commits.
fn words(state: &State, i: usize) -> [&'static str; 2] {
    let holds = |o: Option<usize>| { let mut at = o; while let Some(k) = at { if k == i { return true; } at = (k != 0).then(|| state.items[k].parent); } false };
    let item = &state.items[i];
    let two = |p: usize| { let mut w = PAIRS[p].split(' '); [w.next().unwrap(), w.next().unwrap()] };
    let mut v = if item.tag == Tag::ScrollView { ["auto", "auto"] } else { ["visible", "visible"] };
    if let Some(c) = item.class { v = two(c); }
    for (k, on) in [holds(state.active), holds(state.hover), state.focus == Some(i)].into_iter().enumerate() { if let (true, Some(p)) = (on, item.pseudo[k]) { v = two(p); } }
    if let Some(a) = &item.attr { v = two(PAIRS.iter().position(|p| a.ends_with(&format!(": {p}"))).unwrap()); }
    for (k, own) in item.own.iter().enumerate() { if let Some(n) = own { let w = ["visible", "hidden", "auto"][*n as usize]; if k != 2 { v[0] = w; } if k != 1 { v[1] = w; } } }
    let scrolls = |w: &str| !["visible", "clip"].contains(&w);
    let (a, b) = (scrolls(v[0]), scrolls(v[1]));
    if v[0] == "visible" && b { v[0] = "auto"; }
    if v[1] == "visible" && a { v[1] = "auto"; }
    v
}
fn clean(s: String) -> String { s.replace("-0.00", "0.00") }

// (ranges and values, frames and sticky of the core, frames and sticky of the host)
unsafe fn dump(live: &Live) -> [Vec<String>; 3] {
    let doc = &live.doc;
    let (mut a, mut b, mut c) = (vec![], vec![], vec![]);
    for &n in &live.nodes {
        let kind = (*n).effective_view_kind();
        a.push(clean(format!("{} {:.2?}", doc.computed_style_prop(n, "overflow"), doc.node_scroll_metrics(n))));
        let ap = &(*n).applied;
        b.push(clean(format!("{kind} {:.2?} {:.2?} {:.2?}", ap.frame, ap.snapped_frame, ap.sticky)));
        let view = doc.host.views.get(&MockViewId((*n).view as usize));
        c.push(clean(format!("{:.2?}", view.map(|v| (v.frame, v.sticky)))));
    }
    [a, b, c]
}

fn trace(live: &Live, h: &mut DefaultHasher) {
    for call in &live.doc.host.calls {
        match call {
            HostCall::SetFrame { .. } | HostCall::SetSticky { .. } | HostCall::SetScrollTo { .. } => format!("{call:?}").hash(h),
            _ => format!("{call:?}").split([' ', '{', '(']).next().unwrap().hash(h),
        }
    }
    format!("{:?} {:?} {:?}", live.doc.host.scroll_ranges, live.doc.host.scroll_events, live.doc.layout_runs).hash(h);
}

const NAMES: [&str; 9] = ["value or range", "frame or sticky", "host frame", "range told", "offset", "event", "stale after layout", "place in the parent", "place in the page"];

fn show(state: &State) -> String {
    let p = |o: Option<usize>| o.map_or("-", |i| PAIRS[i]);
    state.items.iter().enumerate().map(|(i, t)| format!("\n    {i} {:?} in {} {{{}}} class {} active {} hover {} focus {} own {:?} attr {:?} text {:?}", t.tag, t.parent as isize, t.css, p(t.class), p(t.pseudo[0]), p(t.pseudo[1]), p(t.pseudo[2]), t.own, t.attr, if t.tag == Tag::Text { TEXTS[t.text] } else { "" })).collect::<String>()
        + &format!("\n    active {:?} hover {:?} focus {:?}", state.active, state.hover, state.focus)
}

// Marks with the old model (Chromium for every box) and with the decision: a ScrollView without a scrolling axis keeps range and offset.
unsafe fn sequence(seed: u64, clips: bool, log: &mut Vec<String>, counts: &mut [u64; 13]) -> (Vec<u8>, Vec<u16>, u64) {
    let list = std::env::var("RV_LIST").is_ok();
    let mut rng = Rng(seed.wrapping_mul(0x2545F4914F6CDD1D) ^ u64::from(clips));
    let mut state = generate(&mut rng, clips);
    let mut live = build(&state);
    let mut told: BTreeMap<MockViewId, (f32, f32)> = live.doc.host.scroll_ranges.iter().map(|r| (r.view, (r.x, r.y))).collect();
    let mut kept: Vec<(f32, f32)> = vec![(0., 0.); live.nodes.len()];
    let mut kept_b = kept.clone();
    let mut marks_b: Vec<u16> = vec![];
    let (mut marks, mut h) = (vec![], DefaultHasher::new());
    let boxes: Vec<usize> = (0..state.items.len()).filter(|&i| state.items[i].tag != Tag::Text).collect();
    let texts: Vec<usize> = (0..state.items.len()).filter(|&i| state.items[i].tag == Tag::Text).collect();
    for step in 0..8 {
        // A scroll of the user or of the app, outside a commit.
        for _ in 0..rng.to(3) {
            let i = boxes[rng.to(boxes.len())];
            let (n, s) = (live.nodes[i], (rng.to(300) as f32 - 150., rng.to(300) as f32 - 150.));
            live.doc.scroll_to(n, s.0, s.1, false);
            live.doc.commit(390., 844.);
            if overflow(&live.doc, n) { kept[i] = live.doc.scroll_offset(n); }
            let w = words(&state, i); let some = w.iter().any(|w| !["visible", "clip"].contains(w)); if some || (*n).kind == Tag::ScrollView { let at = live.doc.scroll_offset(n); kept_b[i] = if some { (if w[0] == "clip" { 0. } else { at.0 }, if w[1] == "clip" { 0. } else { at.1 }) } else { at }; }
        }
        let was: Vec<(bool, (f32, f32))> = live.nodes.iter().map(|&n| (overflow(&live.doc, n), live.doc.scroll_offset(n))).collect();
        (live.doc.host.calls.clear(), live.doc.host.scroll_ranges.clear(), live.doc.host.scroll_events.clear());
        let held: Vec<bool> = (0..live.nodes.len()).map(|i| words(&state, i).iter().any(|w| !["visible", "clip"].contains(w))).collect();
        let visits = RV_VISITS.load(Relaxed);
        let layouts = live.doc.layout_runs;
        let mut what = String::new();
        for _ in 0..1 + rng.to(2) {
            let i = boxes[rng.to(boxes.len())];
            let someone = |rng: &mut Rng| rng.one(70).then(|| boxes[rng.to(boxes.len())]);
            match rng.to(13) {
                0..=3 => { state.active = someone(&mut rng); let n = state.active.map_or(null_mut(), |i| live.nodes[i]); live.doc.input.set_active(n); what += &format!("active {:?}; ", state.active); }
                4 | 5 => { state.hover = someone(&mut rng); let n = state.hover.map_or(null_mut(), |i| live.nodes[i]); live.doc.input.set_hover(n); what += &format!("hover {:?}; ", state.hover); }
                6 => { state.focus = someone(&mut rng); let n = state.focus.map_or(null_mut(), |i| live.nodes[i]); live.doc.focus_node(n, false); what += &format!("focus {:?}; ", state.focus); }
                7 | 8 => { state.items[i].class = Some(pair(&mut rng, clips)); live.doc.set_class_list(live.nodes[i], &classes(i, &state.items[i])); what += &format!("class {i} {}; ", PAIRS[state.items[i].class.unwrap()]); }
                9 => { state.items[i].tint ^= true; live.doc.set_class_list(live.nodes[i], &classes(i, &state.items[i])); what += &format!("tint {i}; "); }
                10 => {
                    let p = pair(&mut rng, clips);
                    state.items[i].attr = rng.one(60).then(|| format!("overflow: {}", PAIRS[p]));
                    live.doc.set_attr(live.nodes[i], "style", state.items[i].attr.as_deref());
                    what += &format!("attr {i} {:?}; ", state.items[i].attr);
                    // The attribute replaces what the style object said.
                    for (k, key) in [StyleKey::Overflow, StyleKey::OverflowX, StyleKey::OverflowY].into_iter().enumerate() { if let Some(v) = state.items[i].own[k] { live.doc.set_style(live.nodes[i], key, v, UNIT_POINT); } }
                }
                11 => {
                    let k = rng.to(3);
                    let v = rng.one(70).then(|| rng.to(3) as f64);
                    state.items[i].own[k] = v;
                    live.doc.set_style(live.nodes[i], [StyleKey::Overflow, StyleKey::OverflowX, StyleKey::OverflowY][k], v.unwrap_or(0.), if v.is_some() { UNIT_POINT } else { UNIT_UNSET });
                    what += &format!("own {i} {k} {v:?}; ");
                }
                _ => if seed % 2 == 0 && !texts.is_empty() { let i = texts[rng.to(texts.len())]; state.items[i].text = rng.to(TEXTS.len()); live.doc.set_text(live.nodes[i], TEXTS[state.items[i].text]); what += &format!("text {i}; "); },
            }
        }
        live.doc.commit(390., 844.);
        trace(&live, &mut h);
        (RV_VISITS.load(Relaxed) - visits).hash(&mut h);
        for r in &live.doc.host.scroll_ranges { told.insert(r.view, (r.x, r.y)); }
        let events = live.doc.host.scroll_events.clone();
        let before = if list { show(&state) } else { String::new() };
        let mut fresh = build(&state);
        let (now, new) = (dump(&live), dump(&fresh));
        let (mut wrong, mut wrong_b) = (0u8, 0u16);
        let say = |log: &mut Vec<String>, bit: usize, wrong: &mut u8, text: String| { if *wrong & (1 << bit) == 0 { *wrong |= 1 << bit; if log.len() < if list { 1_000_000 } else { 400 } { log.push(format!("{}: seed {seed} step {step} [{what}] {text}", NAMES[bit])); } } };
        if now[0] != new[0] { let i = (0..now[0].len()).find(|&i| now[0][i] != new[0][i]).unwrap(); say(log, 0, &mut wrong, format!("node {i}: {} not {}", now[0][i], new[0][i])); }
        // A box that was scrolled and hides now keeps its scroll view, which a new document does not have.
        let same_kinds = live.nodes.iter().zip(&fresh.nodes).all(|(&a, &b)| (*a).effective_view_kind() == (*b).effective_view_kind());
        counts[9] += u64::from(same_kinds);
        if same_kinds {
            for k in [1, 2] { if now[k] != new[k] { let i = (0..now[k].len()).find(|&i| now[k][i] != new[k][i]).unwrap(); say(log, k, &mut wrong, format!("node {i}: {} not {}", now[k][i], new[k][i])); } }
        }
        let dpr = live.doc.dpr;
        for (i, &n) in live.nodes.iter().enumerate() {
            let range = live.doc.node_scroll_metrics(n).1;
            if (*n).effective_view_kind() == VIEW_KIND_SCROLL && !(*n).view.is_null() {
                let host = told.get(&MockViewId((*n).view as usize)).copied().unwrap_or((-1., -1.));
                if (host.0 - range.0).abs() > 1. / dpr || (host.1 - range.1).abs() > 1. / dpr { say(log, 3, &mut wrong, format!("node {i}: host {host:?}, range {range:?}")); }
            }
            if state.items[i].tag == Tag::Text { continue; }
            let (holds, offset) = (overflow(&live.doc, n), live.doc.scroll_offset(n));
            let end = live.doc.scroll_end(n, range);
            let live_end = end;
            if holds { kept[i] = (kept[i].0.clamp(end.0.min(0.), end.0.max(0.)), kept[i].1.clamp(end.1.min(0.), end.1.max(0.))); }
            let want = if holds { kept[i] } else { (0., 0.) };
            if (offset.0 - want.0).abs() > 0.02 || (offset.1 - want.1).abs() > 0.02 { say(log, 4, &mut wrong, format!("node {i}: {offset:?} not {want:?}, end {end:?}")); if holds { kept[i] = offset; } }
            let w = words(&state, i);
            let some = w.iter().any(|w| !["visible", "clip"].contains(w));
            let holds_b = some || (*n).kind == Tag::ScrollView;
            let end = (if some && w[0] == "clip" { 0. } else { end.0 }, if some && w[1] == "clip" { 0. } else { end.1 });
            let said = live.doc.computed_style_prop(n, "overflow"); let mut q = said.split(' '); let (x, y) = { let x = q.next().unwrap(); (x, q.next().unwrap_or(x)) };
            if [x, y] != w { counts[6 + 5] += 1; if [x, y].iter().zip(&w).any(|(x, w)| x != w && !(*x == "visible" && *w == "auto")) { counts[6 + 6] += 1; if list { log.push(format!("WORDS seed {seed} step {step} node {i} {:?}: {said} not {w:?}", (*n).kind)); } } }
            if holds_b { kept_b[i] = (kept_b[i].0.clamp(end.0.min(0.), end.0.max(0.)), kept_b[i].1.clamp(end.1.min(0.), end.1.max(0.))); }
            let want_b = if holds_b { kept_b[i] } else { (0., 0.) };
            let heard = events.iter().filter(|e| e.0 == (*n).view as usize).count();
            let mut say_b = |bit: u16, text: String| { if wrong_b & (1 << bit) == 0 { wrong_b |= 1 << bit; if list || log.len() < 400 { log.push(format!("B {}: seed {seed} step {step} [{what}] node {i} {:?} {}: {text}", NAMES[bit as usize], (*n).kind, live.doc.computed_style_prop(n, "overflow"))); } } };
            if (offset.0 - want_b.0).abs() > 0.02 || (offset.1 - want_b.1).abs() > 0.02 { say_b(4, format!("{offset:?} not {want_b:?}, end {end:?}, was {:?}", was[i])); if holds_b { kept_b[i] = offset; } }
            if (held[i] || (*n).kind == Tag::ScrollView) && holds_b {
                let moved = (was[i].1.0 - offset.0).abs() > 0.02 || (was[i].1.1 - offset.1).abs() > 0.02;
                if heard != usize::from(moved) { say_b(5, format!("{heard} events, {:?} to {offset:?}", was[i].1)); }
            }
            let _ = live_end;
            let told = events.iter().filter(|e| e.0 == (*n).view as usize).count();
            if was[i].0 && holds {
                let moved = (was[i].1.0 - offset.0).abs() > 0.02 || (was[i].1.1 - offset.1).abs() > 0.02;
                if told != usize::from(moved) { say(log, 5, &mut wrong, format!("node {i}: {told} events, {:?} to {offset:?}", was[i].1)); }
            }
        }
        // Where each box is in its parent, and in the page once the new document is scrolled to the same places.
        let differ = |a: bake_core::style::Frame, b: bake_core::style::Frame| (a.x - b.x).abs() > 0.02 || (a.y - b.y).abs() > 0.02;
        for i in 0..live.nodes.len() {
            let (a, b) = (live.doc.node_layout_frame(live.nodes[i]), fresh.doc.node_layout_frame(fresh.nodes[i]));
            if wrong_b & (1 << 7) == 0 && differ(a, b) { wrong_b |= 1 << 7; if list || log.len() < 400 { log.push(format!("B {}: seed {seed} step {step} [{what}] node {i}: {a:?} not {b:?}", NAMES[7])); } }
        }
        for i in 0..live.nodes.len() { let at = live.doc.scroll_offset(live.nodes[i]); if at != fresh.doc.scroll_offset(fresh.nodes[i]) { fresh.doc.scroll_to(fresh.nodes[i], at.0, at.1, false); } }
        fresh.doc.commit(390., 844.);
        if same_kinds && (0..live.nodes.len()).all(|i| { let (a, b) = (live.doc.scroll_offset(live.nodes[i]), fresh.doc.scroll_offset(fresh.nodes[i])); (a.0 - b.0).abs() < 0.01 && (a.1 - b.1).abs() < 0.01 }) {
            counts[10] += 1;
            for i in 0..live.nodes.len() {
                let (a, b) = (live.doc.node_rect(live.nodes[i]), fresh.doc.node_rect(fresh.nodes[i]));
                if wrong_b & (1 << 8) == 0 && differ(a, b) { wrong_b |= 1 << 8; if list || log.len() < 400 { log.push(format!("B {}: seed {seed} step {step} [{what}] node {i}: {a:?} not {b:?}", NAMES[8])); } }
            }
        }
        if list { for (i, &n) in live.nodes.iter().enumerate() {
            let (o, m, r, f) = (live.doc.scroll_offset(n), live.doc.node_scroll_metrics(n), live.doc.node_rect(n), (*n).applied.snapped_frame);
            log.push(clean(format!("OBS {seed} {step} {i} {:?} | {} | {o:.2?} | {m:.2?} | {r:.2?} | {f:.2?} | {} | layouts {} | kind {}", (*n).kind, live.doc.computed_style_prop(n, "overflow"), events.iter().filter(|e| e.0 == (*n).view as usize).count(), live.doc.layout_runs - layouts, (*n).effective_view_kind())));
        } }
        if live.doc.layout_runs == layouts { counts[8] += 1; }
        // What a layout of the same page changes was stale.
        let offsets: Vec<_> = live.nodes.iter().map(|&n| live.doc.scroll_offset(n)).collect();
        if rng.one(50) {
            (live.doc.host.scroll_ranges.clear(), live.doc.host.scroll_events.clear());
            state.side += 1;
            live.doc.set_attr(live.side, "style", Some(&format!("width: {}px; height: 10px; flex-shrink: 0", state.side)));
            live.doc.commit(390., 844.);
            let after = dump(&live);
            let moved: Vec<_> = live.nodes.iter().map(|&n| live.doc.scroll_offset(n)).collect();
            if after != now || moved != offsets || !live.doc.host.scroll_ranges.is_empty() || !live.doc.host.scroll_events.is_empty() {
                let d = (0..3).find_map(|k| (0..now[k].len()).find(|&i| now[k][i] != after[k][i]).map(|i| format!("node {i}: {} then {}", now[k][i], after[k][i])));
                say(log, 6, &mut wrong, format!("{d:?} ranges {:?}", live.doc.host.scroll_ranges));
            }
            for r in &live.doc.host.scroll_ranges { told.insert(r.view, (r.x, r.y)); }
        }
        wrong_b |= u16::from(wrong & !(1 << 4 | 1 << 5));
        marks_b.push(wrong_b);
        if list && (u16::from(wrong) | wrong_b) != 0 { log.push(format!("STATE seed {seed} step {step} marks {wrong} {wrong_b} [{what}]{before}")); }
        marks.push(wrong);
        counts[7] += 1;
        for bit in 0..7 { counts[bit] += u64::from(wrong >> bit & 1); }
    }
    (marks, marks_b, h.finish())
}

#[test]
fn rv_random() {
    let env = |name: &str, or: u64| std::env::var(name).ok().and_then(|v| v.parse().ok()).unwrap_or(or);
    let (from, n, clips, secs) = (env("RV_FROM", 0), env("RV_SEEDS", 200), env("RV_CLIPS", 1) == 1, env("RV_SECS", 60));
    if std::env::var("RV_BATCH").is_err() {
        // Small processes one after the other, since a document of a test is not freed in full.
        let (start, mut k, mut sums, mut cases, mut out) = (std::time::Instant::now(), env("RV_BATCH0", 0), BTreeMap::<String, u64>::new(), vec![], String::new());
        while start.elapsed().as_secs() < secs {
            let path = format!("{}.part", std::env::var("RV_OUT").unwrap());
            let run = std::process::Command::new(std::env::current_exe().unwrap()).args(["rv_random", "--nocapture"])
                .env("RV_BATCH", "1").env("RV_FROM", (k * 200).to_string()).env("RV_SEEDS", "200").env("RV_SECS", "1000").env("RV_OUT", &path).output().unwrap();
            if !run.status.success() { println!("RANDOM batch {k} failed {:?}", run.status); break; }
            out += &std::fs::read_to_string(&path).unwrap();
            for line in String::from_utf8_lossy(&run.stdout).lines() {
                if let Some(rest) = line.strip_prefix("SUM ") { let (name, v) = rest.rsplit_once(' ').unwrap(); *sums.entry(name.into()).or_default() += v.parse::<u64>().unwrap(); }
                else if line.starts_with("RANDOM-CASE") && cases.len() < 3000 { cases.push(line.to_owned()); }
            }
            k += 1;
        }
        std::fs::write(std::env::var("RV_OUT").unwrap(), out).unwrap();
        println!("RANDOM clips {clips}, {k} batches: {sums:?}");
        for name in NAMES { for line in cases.iter().filter(|l| l[12..].starts_with(name)).take(6) { println!("{line}"); } }
        return;
    }
    std::panic::set_hook(Box::new(|_| {}));
    let (start, mut log, mut counts, mut panics, mut done, mut all) = (std::time::Instant::now(), vec![], [0u64; 13], 0, 0, DefaultHasher::new());
    let mut lines = String::new();
    let chosen: Vec<u64> = std::env::var("RV_LIST").ok().map_or_else(|| (from..from + n).collect(), |p| std::fs::read_to_string(p).unwrap().lines().map(|l| l.parse().unwrap()).collect());
    for seed in chosen {
        if start.elapsed().as_secs() >= secs { break; }
        match catch_unwind(AssertUnwindSafe(|| unsafe { sequence(seed, clips, &mut log, &mut counts) })) {
            Ok((marks, marks_b, hash)) => { hash.hash(&mut all); lines += &format!("{seed} {hash:016x} {marks:?} {marks_b:?}\n"); }
            Err(_) => { panics += 1; lines += &format!("{seed} panic\n"); }
        }
        done += 1;
    }
    if let Ok(path) = std::env::var("RV_OUT") { std::fs::write(path, lines).unwrap(); }
    println!("RANDOM clips {clips} from {from}: {done} sequences, {} changes, {} without a layout, {} compared box by box, {panics} panics, trace {:016x}, {:.0} s", counts[7], counts[8], counts[9], all.finish(), start.elapsed().as_secs_f32());
    println!("SUM sequences {done}\nSUM panics {panics}\nSUM changes {}\nSUM without layout {}\nSUM box by box {}\nSUM page places compared {}\nSUM words without the last step {}\nSUM words wrong {}", counts[7], counts[8], counts[9], counts[10], counts[11], counts[12]);
    for bit in 0..7 { println!("SUM wrong {} {}", NAMES[bit], counts[bit]); }
    for bit in 0..7 { println!("RANDOM   wrong {}: {}", NAMES[bit], counts[bit]); }
    for name in NAMES { for line in log.iter().filter(|l| l.starts_with(name)).take(3) { println!("RANDOM-CASE {line}"); } }
    for line in log.iter().filter(|l| l.starts_with("B ")).take(3) { println!("RANDOM-CASE {line}"); }
    if std::env::var("RV_LIST").is_ok() { for line in &log { println!("LIST {line}"); } }
}
