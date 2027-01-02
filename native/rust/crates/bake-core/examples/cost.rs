//! cost <kind> <step> <n>: n rounds of one step. same <first> <last>: what the host gets of made-up pages.
#![allow(unsafe_op_in_unsafe_fn)]
use bake_core::{doc::Doc, node::Node, tags::Tag};
use bake_host::{MockHostConfig, NativeHostConfig};
struct Counted;
static LIVE: AtomicUsize = AtomicUsize::new(0);
unsafe impl std::alloc::GlobalAlloc for Counted {
    unsafe fn alloc(&self, l: std::alloc::Layout) -> *mut u8 { LIVE.fetch_add(l.size(), Relaxed); std::alloc::System.alloc(l) }
    unsafe fn dealloc(&self, p: *mut u8, l: std::alloc::Layout) { LIVE.fetch_sub(l.size(), Relaxed); std::alloc::System.dealloc(p, l) }
}
#[global_allocator]
static ALLOC: Counted = Counted;
/// Bytes that 1020 texts of a kind hold, by text: after the first layout, and after others.
unsafe fn memory(kind: &str) {
    let mut d = doc();
    d.commit(320., 900.);
    let base = LIVE.load(Relaxed);
    let mut parts = Vec::with_capacity(1020);
    for _ in 0..17 { parts.extend(page(&mut d, kind)); }
    let mut made = Vec::new();
    for width in [320., 250., 320., 250., 320.] {
        d.commit(width, 900.);
        d.host.calls = Vec::new();
        made.push((LIVE.load(Relaxed) - base) as f64 / 1020.);
    }
    println!("{kind}: bytes for each of 1020 texts {made:.1?}");
}
use std::{ffi::c_void, hash::{DefaultHasher, Hash, Hasher}, ptr::null_mut, sync::atomic::{AtomicUsize, Ordering::Relaxed}};

static MEASURED: AtomicUsize = AtomicUsize::new(0);
unsafe fn measure(_: *mut c_void, _: &[String], text: &str, size: f32, _: u16, _: bool, _: u8, _: f32, _: u8, _: u8) -> Option<(f32, f32)> {
    MEASURED.fetch_add(1, Relaxed);
    Some((text.chars().count() as f32 * (size * 0.5), size * 1.25))
}
type D = Doc<MockHostConfig>;
const CSS: &str = ".w{white-space:pre-wrap}.n{white-space:nowrap}.r{direction:rtl}.c{text-align:center}.e{text-align:right}.b{font-weight:700}.red{color:red}.blue{color:#00f}.big{font-size:20px}.p{padding:2px 4px}.m{margin:0 3px}.bd{border:1px solid red}.bg{background-color:#eee}.i{display:inline-block}.k{display:block}.l2{-webkit-line-clamp:2;overflow:hidden}.l1{-webkit-line-clamp:1;overflow:hidden}.el{text-overflow:ellipsis;overflow:hidden;white-space:nowrap}.s{align-self:flex-start}.h{width:120px}.f{line-height:22px}.ls{letter-spacing:1px}.row{flex-direction:row}";
unsafe fn doc() -> Box<D> {
    let mut d = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    d.styled_measure = Some(measure);
    d.load_stylesheet(CSS);
    d
}
unsafe fn text(d: &mut D, up: *mut Node, class: &str) -> *mut Node {
    let n = d.create_node(Tag::Text);
    if !class.is_empty() { d.set_class_list(n, class); }
    d.insert_node(up, n, null_mut());
    n
}
unsafe fn words(d: &mut D, up: *mut Node, t: &str) -> *mut Node {
    let n = d.create_node(Tag::Text);
    d.set_attr(n, "data-bake-text", Some("1"));
    d.set_text(n, t);
    d.insert_node(up, n, null_mut());
    n
}
/// 60 texts of a kind. Gives the words and the part that the steps change.
unsafe fn page(d: &mut D, kind: &str) -> Vec<(*mut Node, *mut Node)> {
    (0..60).map(|i| {
        if kind == "apart" {
            // The same three rows, and the block is a text of its own in a box.
            let up = d.create_node(Tag::View);
            d.insert_node(d.root, up, null_mut());
            let p = text(d, up, "f");
            d.set_text(p, &format!("Text {i} with "));
            let part = text(d, up, "f p bg red");
            d.set_text(part, "a part of it");
            let rest = text(d, up, "f");
            d.set_text(rest, " and then more words that go over to the next line of it");
            return (part, part);
        }
        let p = text(d, d.root, "f");
        if kind == "plain" {
            d.set_text(p, &format!("A plain text {i} with some more words that go over two lines"));
            return (p, p);
        }
        words(d, p, &format!("Text {i} with "));
        let part = text(d, p, if kind == "parts" { "b red" } else if kind == "atoms" { "i p bg red" } else { "k p bg red" });
        let w = words(d, part, "a part of it");
        words(d, p, " and then more words that go over to the next line of it");
        (w, part)
    }).collect()
}
unsafe fn cost(kind: &str, step: &str, n: usize) {
    let mut d = doc();
    let mut parts = page(&mut d, kind);
    d.commit(320., 900.);
    let count = |d: &D| (MEASURED.load(Relaxed), d.host.calls.len(), d.host.views_created);
    let before = count(&d);
    let mut made = (0, 0, 0);
    for i in 0..n {
        match step {
            "first" => {
                let mut e = doc();
                let m = MEASURED.load(Relaxed);
                parts = page(&mut e, kind);
                e.commit(320., 900.);
                made = (MEASURED.load(Relaxed) - m, e.host.calls.len(), e.host.views_created);
            }
            "words" => { for (j, p) in parts.iter().enumerate() { d.set_text(p.0, &format!("new {i} {j}")); } d.commit(320., 900.); }
            "width" => { d.commit(if i % 2 == 0 { 250. } else { 320. }, 900.); }
            "color" => { for p in &parts { d.set_class_list(p.1, match (kind, i % 2) { ("plain", 0) => "f blue", ("plain", _) => "f red", ("parts", 0) => "b blue", ("parts", _) => "b red", ("apart", 0) => "f p bg blue", ("apart", _) => "f p bg red", ("atoms", 0) => "i p bg blue", ("atoms", _) => "i p bg red", (_, 0) => "k p bg blue", _ => "k p bg red" }); } d.commit(320., 900.); }
            _ => panic!(),
        }
    }
    let after = count(&d);
    if step != "first" { made = (after.0 - before.0, after.1 - before.1, after.2 - before.2); }
    println!("{kind} {step} {n}: measures {} host calls {} views {}", made.0, made.1, made.2);
}

struct R(u64);
impl R {
    fn to(&mut self, n: usize) -> usize { self.0 ^= self.0 << 13; self.0 ^= self.0 >> 7; self.0 ^= self.0 << 17; (self.0 >> 20) as usize % n }
    fn of<'a>(&mut self, all: &[&'a str]) -> &'a str { all[self.to(all.len())] }
}
const PIECES: [&str; 12] = ["a", "word ", " two words", "longerword ", "\n", "  ", "x-y ", "\u{5d0}\u{5d1} ", "end. ", "\u{ac00}\u{ac01} ", "12 ", "unbelievablylongsingleword "];
unsafe fn fill(d: &mut D, up: *mut Node, r: &mut R, deep: usize, wide: bool, all: &mut Vec<*mut Node>) {
    for _ in 0..1 + r.to(4) {
        match r.to(if deep > 2 { 2 } else { 5 }) {
            0 | 1 => { let n = 1 + r.to(4); let t: String = (0..n).map(|_| r.of(&PIECES)).collect(); all.push(words(d, up, &t)); }
            2 if !wide => { let n = text(d, up, r.of(&["i", "i p", "i bd m", "i big"])); words(d, n, r.of(&["ab", "cd e", "x"])); }
            k => {
                let c = if k == 2 { r.of(&["i", "i p", "i c"]) } else { r.of(&["", "b", "red", "p bg", "m", "big", "bd p", "n", "ls", "w", "r"]) };
                let n = text(d, up, c); fill(d, n, r, deep + 1, wide, all);
            }
        }
    }
}
unsafe fn same(first: u64, last: u64, wide: bool) {
    for seed in first..last {
        let mut r = R(seed.wrapping_mul(0x9E3779B97F4A7C15) | 1);
        let mut d = doc();
        let mut all = Vec::new();
        for _ in 0..3 {
            let classes = [r.of(&["f", "", "ls"]), r.of(&["", "", "c", "e", "r", "s", "h"]), r.of(&["", "", "w", "n", "l1", "l2", "el"])].join(" ");
            let up = d.root;
            let p = text(&mut d, up, &classes);
            fill(&mut d, p, &mut r, 0, wide, &mut all);
        }
        let mut out = Vec::new();
        for step in 0..4 {
            if step == 2 && !all.is_empty() { let n = all[r.to(all.len())]; d.set_text(n, r.of(&PIECES)); }
            d.commit(if step == 1 { 180. } else { 320. }, 900.);
            let mut h = DefaultHasher::new();
            format!("{:?} {:?}", d.host.calls, d.host.paint).hash(&mut h);
            out.push(format!("{:x}", h.finish()));
        }
        println!("{seed} {}", out.join(" "));
    }
}
fn main() {
    let a: Vec<String> = std::env::args().collect();
    unsafe {
        match a[1].as_str() {
            "memory" => memory(&a[2]),
            "same" => same(a[2].parse().unwrap(), a[3].parse().unwrap(), false),
            "wide" => same(a[2].parse().unwrap(), a[3].parse().unwrap(), true),
            kind => cost(kind, &a[2], a[3].parse().unwrap()),
        }
    }
    let _ = <MockHostConfig as NativeHostConfig>::null_view();
}
