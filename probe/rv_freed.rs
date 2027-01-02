//! Nodes that are freed while a paragraph remembers them. Built with AddressSanitizer: a read after the free ends the program.
//! One test for each case, so each one runs in a process of its own.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, tags::Tag};
use std::{ffi::c_void, ptr::null_mut, sync::atomic::{AtomicUsize, Ordering}};
use support::{MockDoc, mock_doc};

const MEEM: &str = "\u{645}";
const HAH: &str = "\u{62D}\u{645}";
const DAL: &str = "\u{62F}";

unsafe fn page(css: &str) -> Box<MockDoc> {
    let mut doc = mock_doc();
    doc.styled_measure = Some(|_, _, text, size, _, _, _, width, _, _| {
        let all = text.chars().count() as f32 * size * 0.5;
        Some((all.min(width), (all / width.max(size)).ceil().max(1.) * size * 1.25))
    });
    doc.load_stylesheet(css);
    doc
}
/// `baked`: the tree owns the node, so it is freed at once when it goes.
unsafe fn add(doc: &mut MockDoc, parent: *mut Node, tag: Tag, class: &str, text: &str, baked: bool) -> *mut Node {
    let node = if baked { doc.create_baked_node(tag) } else { doc.create_node(tag) };
    doc.set_class_list(node, class);
    if !text.is_empty() { doc.set_text(node, text); }
    doc.insert_node(parent, node, null_mut());
    node
}
unsafe fn word(doc: &mut MockDoc, parent: *mut Node, class: &str) -> (*mut Node, Vec<*mut Node>) {
    let p = add(doc, parent, Tag::Text, class, "", false);
    let parts = [MEEM, HAH, DAL].map(|text| add(doc, p, Tag::Text, "", text, true)).to_vec();
    (p, parts)
}
const CSS: &str = ".p { width: 240px; font-size: 16px; line-height: 24px } .x { background-color: #ff0000 } .gone { display: none } .flex { display: flex }
    .mark::before { content: \"\u{645}\" } .mark::after { content: \"\u{645}\" }";

/// The control: AddressSanitizer has to end this one, whatever the product does.
#[test]
fn control_a_read_after_the_free() {
    let node = Box::into_raw(Box::new([7u8; 64]));
    unsafe { drop(Box::from_raw(node)); println!("{}", std::ptr::read_volatile(node.cast::<u8>())); }
}
#[test]
fn hidden_text_loses_its_generated_box() {
    unsafe {
        let mut doc = page(CSS);
        let root = doc.root;
        let (p, _) = word(&mut doc, root, "p mark");
        for class in ["p mark", "p gone", "p gone x", "p gone", "p mark x"] { doc.set_class_list(p, class); doc.commit(300., 200.); }
    }
}
#[test]
fn hidden_text_loses_a_part() {
    unsafe {
        let mut doc = page(CSS);
        let root = doc.root;
        let (p, parts) = word(&mut doc, root, "p");
        doc.commit(300., 200.);
        doc.set_class_list(p, "p gone");
        doc.commit(300., 200.);
        doc.remove_node(p, parts[0]);
        doc.commit(300., 200.);
        for class in ["p gone x", "p gone", "p x"] { doc.set_class_list(p, class); doc.commit(300., 200.); }
    }
}
#[test]
fn container_hides_the_text_and_takes_its_generated_box() {
    unsafe {
        let mut doc = page(&format!("{CSS} .c {{ container-type: inline-size }} @container (min-width: 250px) {{ .q::before {{ content: \"\u{645}\" }} }} @container (max-width: 249px) {{ .q {{ display: none }} }}"));
        let root = doc.root;
        let c = add(&mut doc, root, Tag::View, "c", "", false);
        let (p, _) = word(&mut doc, c, "p q");
        for (width, class) in [(300., "p q"), (200., "p q"), (200., "p q x"), (200., "p q"), (300., "p q")] { doc.set_class_list(p, class); doc.commit(width, 200.); }
    }
}
/// The one that the parent has too, by reading.
#[test]
fn a_text_that_became_a_part_loses_a_node() {
    unsafe {
        for generated in [true, false] {
            let mut doc = page(CSS);
            let root = doc.root;
            let outer = add(&mut doc, root, Tag::Text, "p flex", "", false);
            let (d, parts) = word(&mut doc, outer, if generated { "mark" } else { "" });
            doc.commit(300., 200.);
            doc.set_class_list(outer, "p");
            doc.commit(300., 200.);
            if generated { doc.set_class_list(d, ""); } else { doc.remove_node(d, parts[0]); }
            doc.commit(300., 200.);
            for class in ["x", ""] { doc.set_class_list(d, class); doc.commit(300., 200.); }
        }
    }
}
/// A part of a hidden text goes to another text and is freed there.
#[test]
fn hidden_text_gives_a_part_to_another_text() {
    unsafe {
        let mut doc = page(CSS);
        let root = doc.root;
        let (p, parts) = word(&mut doc, root, "p");
        let (q, _) = word(&mut doc, root, "p");
        doc.commit(300., 200.);
        doc.set_class_list(p, "p gone");
        doc.commit(300., 200.);
        doc.insert_node(q, parts[0], null_mut());
        doc.commit(300., 200.);
        doc.remove_node(q, parts[0]);
        doc.commit(300., 200.);
        for class in ["p gone x", "p gone", "p x"] { doc.set_class_list(p, class); doc.commit(300., 200.); }
    }
}
/// The list of a text also holds the parts of its parts: all of them leave with the one that is removed.
#[test]
fn hidden_text_loses_a_part_with_parts() {
    unsafe {
        for generated in [false, true] {
            let mut doc = page(CSS);
            let root = doc.root;
            let (p, _) = word(&mut doc, root, "p");
            let outer = add(&mut doc, p, Tag::Text, "", "", true);
            let inner = add(&mut doc, outer, Tag::Text, if generated { "mark" } else { "" }, "", true);
            add(&mut doc, inner, Tag::Text, "", HAH, true);
            doc.commit(300., 200.);
            doc.set_class_list(p, "p gone");
            doc.commit(300., 200.);
            doc.remove_node(p, outer);
            doc.commit(300., 200.);
            for class in ["p gone x", "p gone", "p x"] { doc.set_class_list(p, class); doc.commit(300., 200.); }
        }
    }
}
/// A read between the change and the next commit: the lines of the last layout must not name boxes that are gone.
#[test]
fn a_read_before_the_commit_after_a_part_left() {
    unsafe {
        for way in 0..3 {
            let mut doc = page(".p { width: 60px; font-size: 16px; line-height: 24px }");
            let root = doc.root;
            let p = add(&mut doc, root, Tag::Text, "p", "", false);
            let spans = ["one two three ", "four five six ", "seven"].map(|text| { let span = add(&mut doc, p, Tag::Text, "", "", true); add(&mut doc, span, Tag::Text, "", text, true); span });
            doc.commit(300., 200.);
            std::hint::black_box(doc.offset_box(spans[1]));
            match way { 0 => doc.remove_node(p, spans[0]), 1 => doc.insert_node(root, spans[0], null_mut()), _ => doc.clear_children(spans[0]) }
            for span in &spans[1..] { std::hint::black_box(doc.offset_box(*span)); std::hint::black_box(doc.node_rect(*span)); }
            doc.commit(300., 200.);
            std::hint::black_box(doc.offset_box(spans[2]));
        }
    }
}
/// What a removal costs at a depth, in time, and the calls to the host. Twice the depth shall cost about twice as much.
#[test]
fn cost_of_leaving() {
    unsafe {
        for (name, tag) in [("text", Tag::Text), ("view", Tag::View)] { for depth in [250usize, 500, 1000, 2000] {
            let mut doc = page("");
            let mut up = doc.root;
            let mut chain = vec![];
            for _ in 0..depth { up = add(&mut doc, up, tag, "", "", true); chain.push(up); }
            let leaves: Vec<_> = (0..1000).map(|_| add(&mut doc, up, Tag::Text, "", "a", true)).collect();
            let start = std::time::Instant::now();
            for leaf in leaves { doc.remove_node(up, leaf); }
            let one_by_one = start.elapsed().as_micros();
            let (start, root) = (std::time::Instant::now(), doc.root);
            doc.remove_node(root, chain[0]);
            println!("COST {name} depth {depth}: 1000 leaves {one_by_one} us, the chain {} us, host calls {}", start.elapsed().as_micros(), doc.host.calls.len());
        } }
    }
}
static ENDS: AtomicUsize = AtomicUsize::new(0);
thread_local! { static DOC: std::cell::Cell<*mut MockDoc> = const { std::cell::Cell::new(null_mut()) }; static KNOWN: std::cell::RefCell<Vec<(*mut Node, *mut Node, bool, bool)>> = const { std::cell::RefCell::new(vec![]) }; static TAKE: std::cell::Cell<usize> = const { std::cell::Cell::new(0) }; static TAKEN: std::cell::Cell<usize> = const { std::cell::Cell::new(0) }; }
/// As an app that listens: each second end removes the element, or the one that the generated box is in, and gives it back.
unsafe extern "C" fn ended(_: *mut c_void, node: *mut Node, _: u8, _: *const u8, _: usize, _: f64) {
    std::hint::black_box((*node).removed);
    ENDS.fetch_add(1, Ordering::Relaxed);
    let doc = DOC.get(); if doc.is_null() { return; }
    TAKE.set(TAKE.get() + 1); if TAKE.get() % 2 == 0 { return; }
    let gone = KNOWN.with_borrow_mut(|known| {
        let mut at = node; while !at.is_null() && !known.iter().any(|n| n.0 == at) { at = (*at).parent; }
        let i = known.iter().position(|n| n.0 == at)?; if known[i].1.is_null() { return None; }
        let parent = known[i].1; let mut gone = vec![at]; let mut k = 0;
        while k < gone.len() { let up = gone[k]; gone.extend(known.iter().filter(|n| n.1 == up).map(|n| n.0)); k += 1; }
        let held: Vec<*mut Node> = known.iter().filter(|n| gone.contains(&n.0) && !n.3).map(|n| n.0).collect();
        known.retain(|n| !gone.contains(&n.0)); Some((parent, at, held)) });
    if let Some((parent, at, held)) = gone { (*doc).remove_node(parent, at); for n in held { <bake_core::doc::Doc>::release_node_async(n); } (*doc).drain_release_queue(); TAKEN.set(TAKEN.get() + 1); }
}
/// The one in the motion, which the parent has too, by reading. `ENDS 0` in both halves: the case does not reach it.
#[test]
fn a_generated_box_goes_as_its_transition_ends() {
    unsafe {
        for goes in [false, true] {
            let mut doc = page(".b::before { content: \"\"; display: block; width: 50px; height: 20px; transition: height 100ms linear } .b.open::before { height: 60px }");
            doc.hooks_mut().on_motion_end = Some(ended);
            let root = doc.root;
            let b = add(&mut doc, root, Tag::View, "b", "", false);
            doc.commit(300., 200.);
            doc.set_class_list(b, "b open");
            doc.commit(300., 200.);
            doc.tick_motion_and_flush(0.);
            doc.tick_motion_and_flush(50.);
            if goes { doc.set_class_list(b, ""); }
            doc.tick_motion_and_flush(500.);
            println!("ENDS goes {goes}: {}", ENDS.swap(0, Ordering::Relaxed));
        }
    }
}

struct Rng(u64);
impl Rng {
    fn to(&mut self, n: usize) -> usize { self.0 ^= self.0 << 13; self.0 ^= self.0 >> 7; self.0 ^= self.0 << 17; (self.0 >> 11) as usize % n }
    fn of<'a>(&mut self, all: &[&'a str]) -> &'a str { all[self.to(all.len())] }
}
const LOOKS: &[&str] = &["display: none", "display: none", "display: block", "display: flex", "display: inline-block", "display: inline", "display: grid", "display: contents",
    "background-color: #00ff00", "padding: 0 6px", "color: #ff0000", "font-size: 24px", "container-type: inline-size", "position: relative; left: 3px", "text-overflow: ellipsis; overflow: hidden; white-space: nowrap; width: 40px", "transition: height 80ms; height: 40px", "transition: color 50ms, background-color 50ms", "animation: ink 50ms linear", "animation: ink 110ms linear", "animation: ink 50ms linear; display: inline-block"];
const TEXTS: &[&str] = &[MEEM, HAH, DAL, "\u{645}\u{62D} ", " word ", "a"];
fn class(r: &mut Rng) -> String { (0..r.to(4)).map(|_| format!("c{} ", r.to(8))).collect() }
/// Small pages of texts in texts. A node that leaves for good is given back, so its memory is freed.
unsafe fn random(seed: u64) -> usize {
    let mut r = Rng(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);
    for _ in 0..8 { r.to(2); }
    let mut css = "@keyframes ink { from { color: red } to { color: blue } } .page { font-size: 16px; line-height: 24px }".to_owned();
    for i in 0..8 {
        css += &match r.to(4) {
            0 => format!(" .c{i}::{} {{ content: \"{}\"; {} }}", r.of(&["before", "after"]), r.of(TEXTS), r.of(LOOKS)),
            1 => format!(" @container ({}: {}px) {{ .c{i}{} }}", r.of(&["min-width", "max-width"]), 150 + 50 * r.to(4), if r.to(2) == 0 { format!("::before {{ content: \"{}\" }}", r.of(TEXTS)) } else { format!(" {{ {} }}", r.of(LOOKS)) }),
            2 => format!(" @media (prefers-color-scheme: dark) {{ .c{i} {{ {} }} }}", r.of(LOOKS)),
            _ => format!(" .c{i} {{ {} }}", r.of(LOOKS)),
        };
    }
    let mut doc = page(&css);
    doc.hooks_mut().on_motion_end = Some(ended);
    let root = doc.root;
    let top = add(&mut doc, root, Tag::View, "page", "", false);
    // (node, parent, its own text, owned by the tree)
    let mut live: Vec<(*mut Node, *mut Node, bool, bool)> = vec![(top, null_mut(), false, false)];
    let mut freed = 0;
    DOC.set(std::ptr::from_mut(&mut *doc));
    let (mut width, mut dark, mut now) = (300., false, 0.);
    let fill = |doc: &mut MockDoc, live: &mut Vec<(*mut Node, *mut Node, bool, bool)>, r: &mut Rng, count: usize| for _ in 0..count {
        let boxes: Vec<*mut Node> = live.iter().filter(|n| !n.2).map(|n| n.0).collect();
        let parent = boxes[r.to(boxes.len())];
        let (run, baked) = (r.to(5) > 1, r.to(2) == 0);
        let (c, t) = (if run { String::new() } else { class(r) }, if run { r.of(TEXTS) } else { "" });
        live.push((add(doc, parent, Tag::Text, &c, t, baked), parent, run, baked));
    };
    fill(&mut doc, &mut live, &mut r, 10);
    doc.commit(width, 400.);
    for _ in 0..14 {
        if live.len() < 4 { fill(&mut doc, &mut live, &mut r, 6); }
        for _ in 0..1 + r.to(3) {
            let i = r.to(live.len());
            let (node, parent, run, _) = live[i];
            match r.to(9) {
                0..=3 if !run => { let c = class(&mut r); doc.set_class_list(node, &format!("{}{c}", if i == 0 { "page " } else { "" })); }
                4 | 5 if i > 0 => {
                    let mut gone = vec![node];
                    let mut k = 0;
                    while k < gone.len() { let up = gone[k]; gone.extend(live.iter().filter(|n| n.1 == up).map(|n| n.0)); k += 1; }
                    let held: Vec<*mut Node> = live.iter().filter(|n| gone.contains(&n.0) && !n.3).map(|n| n.0).collect();
                    live.retain(|n| !gone.contains(&n.0));
                    doc.remove_node(parent, node);
                    for n in held { <bake_core::doc::Doc>::release_node_async(n); }
                    freed += gone.len();
                }
                3 if run && i > 0 => {
                    let boxes: Vec<usize> = (0..live.len()).filter(|&k| !live[k].2).collect();
                    let to = live[boxes[r.to(boxes.len())]].0;
                    doc.insert_node(to, node, null_mut());
                    live[i].1 = to;
                }
                6 => { let count = 1 + r.to(2); fill(&mut doc, &mut live, &mut r, count); }
                7 => width = 150. + 50. * r.to(5) as f32,
                8 => { dark = !dark; doc.set_environment(dark, 1., false, "en"); }
                _ if run => { let t = r.of(TEXTS); doc.set_text(node, t); }
                _ => {}
            }
        }
        if r.to(3) == 0 { let n = live[r.to(live.len())].0; std::hint::black_box(doc.offset_box(n)); }
        if r.to(2) == 0 { now += 60.; KNOWN.set(live.clone()); doc.tick_motion_and_flush(now); live = KNOWN.take(); }
        doc.commit(width, 400.);
    }
    DOC.set(null_mut());
    freed
}
#[test]
fn random_pages() {
    let get = |k: &str| std::env::var(k).ok().and_then(|v| v.parse::<u64>().ok()).unwrap_or(0);
    let (from, count) = (get("RV_FROM"), get("RV_SEEDS"));
    let mut freed = 0;
    for seed in from..from + count { eprintln!("SEED {seed}"); freed += unsafe { random(seed) }; }
    println!("PAGES {count} from {from}, freed {freed} nodes, motion ends {}, taken in the listener {}", ENDS.load(Ordering::Relaxed), TAKEN.get());
}
