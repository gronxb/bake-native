//! Review probe: rv_cost <mode> <rounds>. Work for texts, counted under callgrind and as allocations.
#![allow(unsafe_op_in_unsafe_fn)]
use bake_core::{doc::Doc, node::Node, tags::Tag};
use bake_host::MockHostConfig;
use std::alloc::{GlobalAlloc, Layout, System};
use std::ptr::null_mut;
use std::sync::atomic::{AtomicU64, Ordering::Relaxed};
static N: AtomicU64 = AtomicU64::new(0);
static B: AtomicU64 = AtomicU64::new(0);
struct Count;
unsafe impl GlobalAlloc for Count {
    unsafe fn alloc(&self, l: Layout) -> *mut u8 { N.fetch_add(1, Relaxed); B.fetch_add(l.size() as u64, Relaxed); System.alloc(l) }
    unsafe fn dealloc(&self, p: *mut u8, l: Layout) { System.dealloc(p, l) }
}
#[global_allocator]
static A: Count = Count;
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let (mode, rounds) = (a[1].as_str(), a[2].parse::<usize>().unwrap());
    unsafe {
        let mut doc = Doc::<MockHostConfig>::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        if let Some((what, count)) = mode.strip_prefix("ref-").and_then(|m| m.split_once('-')) {
            // 1,000 texts, 50 boxes deep. `count` groups are named by the first of them.
            doc.load_stylesheet(".fb{width:200px;height:20px}.hi{visibility:hidden}.gn{display:none}.s .t::after{content:'1'}.s.x .t::after{content:'2'}.u .t{text-transform:uppercase}");
            let root = doc.root;
            let add = |doc: &mut Doc<MockHostConfig>, p: *mut Node, tag: Tag| { let n = doc.create_node(tag); doc.insert_node(p, n, null_mut()); n };
            let mut last = root;
            for _ in 0..50 { last = add(&mut doc, last, Tag::View); }
            let fixed = what != "flow";
            let mut texts = vec![];
            for i in 0..1000 { let t = doc.create_node(Tag::Text); doc.set_class_list(t, if fixed { "t fb" } else { "t" }); if i == 0 { doc.set_attr(t, "id", Some("t0")); } doc.set_text(t, "some words"); doc.insert_node(last, t, null_mut()); texts.push(t); }
            for _ in 0..count.parse::<usize>().unwrap() { let g = add(&mut doc, root, Tag::View); doc.set_attr(g, "role", Some("group")); doc.set_attr(g, "aria-labelledby", Some("t0")); }
            if what == "sign" { doc.set_class_list(last, "s"); }
            doc.commit(400., 900.);
            doc.host.calls.clear();
            let (n, b) = (N.load(Relaxed), B.load(Relaxed));
            for k in 0..rounds { let even = k % 2 == 0; match what {
                "fixed" | "flow" => doc.set_text(texts[0], if even { "other word" } else { "some words" }),
                "same" => doc.set_text(texts[0], if even { "some  words" } else { "some words" }),
                "other" => doc.set_text(texts[500], if even { "other word" } else { "some words" }),
                "all" => for &t in &texts { doc.set_text(t, if even { "other word" } else { "some words" }) },
                "unseen" => doc.set_class_list(last, if even { "hi" } else { "" }),
                "gone" => doc.set_class_list(last, if even { "gn" } else { "" }),
                "upper" => doc.set_class_list(last, if even { "u" } else { "" }),
                "sign" => doc.set_class_list(last, if even { "s x" } else { "s" }),
                "move" => for &t in &texts[1..] { doc.insert_node(last, t, null_mut()) },
                _ => unreachable!("{what}"),
            } doc.commit(400., 900.); }
            let told = doc.host.calls.iter().filter(|c| matches!(c, bake_host::HostCall::SetA11y { .. })).count();
            println!("COUNT {mode} rounds {rounds}: allocations {} bytes {} host calls {} set_a11y {told}", N.load(Relaxed) - n, B.load(Relaxed) - b, doc.host.calls.len());
            return;
        }
        let signs = mode.ends_with("-signs");
        if let Some(what) = mode.strip_prefix("deep-") {
            // 1,000 texts, 100 boxes deep, in a button: what changes is the class of the button.
            doc.load_stylesheet(".w .t::after{content:'1'}.w.x .t::after{content:'2'}.c .t::after{content:'1';color:red}.c.x .t::after{content:'1';color:#00f}.p .t{color:red}.p.x .t{color:#00f}");
            let mut last = doc.root;
            for i in 0..100 { let v = doc.create_node(Tag::View); if i == 0 { doc.set_attr(v, "role", Some("button")); } doc.insert_node(last, v, null_mut()); last = v; }
            for _ in 0..1000 { let t = doc.create_node(Tag::Text); doc.set_class_list(t, "t"); doc.set_text(t, "a"); doc.insert_node(last, t, null_mut()); }
            doc.set_class_list(last, what);
            doc.commit(400., 900.);
            doc.host.calls.clear();
            let (n, b) = (N.load(Relaxed), B.load(Relaxed));
            for k in 0..rounds { doc.set_class_list(last, &format!("{what}{}", if k % 2 == 0 { " x" } else { "" })); doc.commit(400., 900.); }
            println!("COUNT {mode} rounds {rounds}: allocations {} bytes {} host calls {}", N.load(Relaxed) - n, B.load(Relaxed) - b, doc.host.calls.len());
            return;
        }
        doc.load_stylesheet(".t{font-size:10px;line-height:20px}.u{color:red}.s::before{content:\"- \"}.s::after{content:\"!\"}");
        let mut all: Vec<*mut Node> = vec![];
        for i in 0..200 {
            let t = doc.create_node(Tag::Text);
            doc.set_class_list(t, if signs { "t s" } else { "t" });
            if i % 2 == 0 { doc.set_attr(t, "role", Some("heading")); }
            if i % 3 == 0 { for w in ["some ", "words"] { let r = doc.create_node(Tag::Text); doc.set_attr(r, "data-bake-text", Some("1")); doc.set_text(r, w); doc.insert_node(t, r, null_mut()); } } else { doc.set_text(t, "some words"); }
            let root = doc.root;
            doc.insert_node(root, t, null_mut());
            all.push(t);
        }
        doc.commit(400., 900.);
        doc.host.calls.clear();
        let (n, b) = (N.load(Relaxed), B.load(Relaxed));
        let mut len = 0;
        for k in 0..rounds {
            match mode.trim_end_matches("-signs") {
                "text" => for (i, &t) in all.iter().enumerate() { if i % 3 != 0 { doc.set_text(t, if k % 2 == 0 { "other word" } else { "some words" }); } },
                "class" => for &t in &all { doc.set_class_list(t, match (k % 2, signs) { (0, false) => "t u", (_, false) => "t", (0, true) => "t s u", _ => "t s" }); },
                "tree" => len += doc.a11y_json().len(),
                _ => {}
            }
            doc.commit(400., 900.);
        }
        println!("COUNT {mode} rounds {rounds}: allocations {} bytes {} host calls {} json {len}", N.load(Relaxed) - n, B.load(Relaxed) - b, doc.host.calls.len());
    }
}
