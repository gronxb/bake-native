//! Review probe of the table of ids: random changes in one commit, by pointer only. A debug build compares each look-up with a search of the page. Not for merging.
#![allow(unsafe_op_in_unsafe_fn, dangerous_implicit_autorefs)]
mod support;
use bake_core::{a11y::compute_applied_a11y, node::{DIRTY_A11Y, Node, mark_dirty}, style_keys::HANDLER_PRESS, tags::{DISPLAY_NONE, Tag}};
use bake_host::{HostCall, MockViewId};
use std::{collections::{BTreeMap, HashMap}, panic::{AssertUnwindSafe, catch_unwind}, ptr::null_mut};
use support::{MockDoc, mock_doc};
const CSS: &str = ".fb{width:200px;height:20px}.gn{display:none}.hi{visibility:hidden}.up{text-transform:uppercase}.on .s::after{content:'!'}.on .h{display:none}";
type Op = [usize; 5];
struct Dice(u64);
impl Dice { fn roll(&mut self) -> usize { self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407); (self.0 >> 33) as usize } }
unsafe fn inside(n: *mut Node, what: *mut Node) -> bool { let mut c = n; while !c.is_null() { if c == what { return true; } c = (*c).parent; } false }
unsafe fn seen(d: &MockDoc, n: *mut Node) -> bool { if !d.is_connected(n) || (*n).view.is_null() || (*n).applied.a11y.is_none() { return false; } let mut c = n; while !c.is_null() { if (*c).computed.display == DISPLAY_NONE { return false; } c = (*c).parent; } true }
const ID: [Option<&str>; 5] = [Some("a"), Some("b"), Some("c"), None, Some("a")];
const IDS: [Option<&str>; 7] = [Some("a"), Some("b"), Some("c"), Some("a b"), Some("c a"), Some("a a"), None];
unsafe fn one(d: &mut MockDoc, mine: &mut Vec<*mut Node>, o: &Op) -> &'static str {
    let root = d.root;
    let [k, x, y, z, q] = *o;
    let k = k % 30;
    if mine.is_empty() || k < 6 {
        let n = d.create_node([Tag::View, Tag::Text, Tag::Text, Tag::TextInput][x % 4]);
        if (*n).kind == Tag::Text { d.set_class_list(n, ["fb", "", "fb s", "h", "fb h"][y % 5]); if y % 7 > 0 { d.set_text(n, "w"); } }
        d.set_attr(n, "id", ID[z % 5]);
        match q % 6 { 0 if (*n).kind == Tag::Text => d.set_attr(n, "for", ID[(q / 6) % 5]), 1 => { d.set_attr(n, "aria-labelledby", IDS[(q / 6) % 7]); d.set_attr(n, "role", Some("group")) } 2 => { d.set_attr(n, "aria-invalid", Some("true")); d.set_attr(n, "aria-errormessage", IDS[(q / 6) % 7]) } 3 if (*n).kind == Tag::Text => d.set_handlers(n, HANDLER_PRESS), _ => {} }
        let p = if y % 3 > 0 || mine.is_empty() { root } else { mine[z % mine.len()] };
        if q % 5 > 0 && !(*p).removed && (p == root || (*p).kind != Tag::TextInput) { d.insert_node(p, n, null_mut()); }
        mine.push(n);
        return "create";
    }
    let at = x % mine.len();
    let n = mine[at];
    // RV_SKIP: a node that never came into a tree and holds others stays with its owner, to look for other faults.
    if k == 29 && !(*n).attached_to_tree && !(*n).removed && !(&(*n).children).is_empty() && std::env::var_os("RV_SKIP").is_some() { return "none"; }
    if k == 29 { mine.swap_remove(at); bake_core::doc::Doc::release_node_async(n); return "release"; }
    if (*n).removed { return "gone"; }
    match k {
        6..=9 => { let p = if y % 2 == 0 { root } else { mine[y / 2 % mine.len()] }; if !(*p).removed && (p == root || (*p).kind != Tag::TextInput) && !inside(p, n) { let kids = (&(*p).children).iter().copied().filter(|&c| c != n && (*c).generated.is_none()).collect::<Vec<_>>(); let before = if z % 3 == 0 || kids.is_empty() { null_mut() } else { kids[z / 3 % kids.len()] }; d.insert_node(p, n, before); } "insert" }
        10 | 11 => { let p = (*n).parent; if !p.is_null() { d.remove_node(p, n); } "remove" }
        12..=14 => { d.set_attr(n, "id", ID[y % 5]); "id" }
        15 | 16 => { if (*n).kind == Tag::Text { d.set_attr(n, ["for", "htmlFor"][usize::from(z % 4 == 0)], ID[y % 5]); } "for" }
        17..=20 => { if (*n).kind == Tag::Text { d.set_text(n, ["x", "y y", "z", "", "w"][y % 5]); } "text" }
        21 => { d.set_attr(n, "aria-labelledby", IDS[y % 7]); "labelledby" }
        22 => { d.set_attr(n, "aria-errormessage", IDS[y % 7]); "errormessage" }
        23 => { d.set_class_list(n, ["", "fb", "gn", "hi", "fb gn", "up", "fb s", "h"][y % 8]); "class" }
        24 => { d.set_attr(root, "class", [Some("on"), None][y % 2]); "page class" }
        25 => { d.set_attr(n, ["aria-hidden", "aria-label"][z % 2], [Some("true"), None, None][y % 3]); "aria" }
        26 => { d.set_handlers(n, [HANDLER_PRESS, 0][y % 2]); "press" }
        27 => { if z % 2 == 0 { d.set_attr(n, "type", [Some("hidden"), None, Some("text")][y % 3]); "type" } else { d.set_attr(n, "role", [Some("button"), None, Some("group")][y % 3]); "role" } }
        _ => { if y % 3 == 0 { d.clear_children(n); "clear" } else { "none" } }
    }
}
/// What `n` has in a new document with the same elements.
unsafe fn new_page(d: &MockDoc, n: *mut Node) -> Option<(String, String)> {
    unsafe fn copy(from: *mut Node, to: *mut Node, d: &mut MockDoc, n: *mut Node, at: &mut *mut Node) { for &old in &(*from).children { if (*old).generated.is_some() { continue; } let new = d.create_node((*old).kind); if old == n { *at = new; }
        d.set_handlers(new, (*old).handlers); let class = (*old).classes.join(" "); if !class.is_empty() { d.set_class_list(new, &class); } d.set_attr(new, "id", (*old).id.as_deref());
        for a in ["for", "htmlFor", "type", "aria-hidden", "aria-label", "role", "aria-labelledby", "aria-invalid", "aria-errormessage"] { if let Some(v) = (*old).get_attr(a) { d.set_attr(new, a, Some(v)); } }
        if let Some(t) = (*old).text.as_deref() { d.set_text(new, t); } copy(old, new, d, n, at); d.insert_node(to, new, null_mut()); } }
    let mut f = mock_doc(); f.load_stylesheet(CSS); let root = f.root; if let Some(c) = (*d.root).get_attr("class") { f.set_attr(root, "class", Some(c)); } else { let c = (*d.root).classes.join(" "); if !c.is_empty() { f.set_attr(root, "class", Some(&c)); } }
    let mut at = null_mut(); copy(d.root, root, &mut f, n, &mut at); f.commit(320., 480.); if at.is_null() { return None; } (*at).applied.a11y.as_ref().map(|a| (a.label.clone(), a.error.clone()))
}
unsafe fn mark_all(n: *mut Node) { mark_dirty(n, DIRTY_A11Y); for &c in &(*n).children { mark_all(c); } }
/// What is wrong first, if something is.
unsafe fn play(ops: &[Op], count: &mut BTreeMap<&'static str, usize>) -> Option<String> {
    let mut d = mock_doc();
    if ops.first().is_some_and(|o| o[4] % 4 > 0) { d.load_stylesheet(CSS); }
    let mut mine = vec![];
    let mut had: HashMap<MockViewId, String> = HashMap::new();
    for (i, o) in ops.iter().enumerate() {
        let what = one(&mut d, &mut mine, o);
        *count.entry(what).or_default() += 1;
        let commit = o[3] % 7 < 3 || i + 1 == ops.len();
        if commit { if o[2] % 2 == 0 { d.drain_release_queue(); } d.commit(320., 480.); }
        let mut told: HashMap<MockViewId, usize> = HashMap::new();
        for c in std::mem::take(&mut d.host.calls) { if let HostCall::SetA11y { view, a11y } = &c { let now = format!("{a11y:?}"); *told.entry(*view).or_default() += 1; if had.get(view) == Some(&now) { *count.entry("SENT WHAT IT HAD (or a new error)").or_default() += 1; } had.insert(*view, now); } }
        if commit && told.values().any(|&n| n > 1) { *count.entry("SENT TWICE since the last look").or_default() += 1; }
        if (*d.root).dirty != 0 { if commit { return Some(format!("op {i} {what}: work is left after a commit")); } continue; }
        for &n in &mine { if seen(&d, n) { *count.entry("names looked at").or_default() += 1; let have = (*n).applied.a11y.as_ref().unwrap(); let now = compute_applied_a11y(n); if *have != now {
                // Does an ask of every element give another answer? Only then is the one that the host has an old one.
                let was = have.clone(); let what = format!("op {i} {what}{}: has {was:?}, new {now:?}", if commit { "" } else { " (no commit needed)" });
                mark_all(d.root); d.commit(320., 480.);
                let fresh = new_page(&d, n);
                let what = format!("{what}, NEW DOCUMENT {fresh:?}, told {told:?}");
                let asked = seen(&d, n) && (*n).applied.a11y.as_ref() != Some(&was);
                if asked { return Some(format!("OLD {what}")); }
                *count.entry("another answer than a new look, also after an ask of all").or_default() += 1; return None; }
            let host = d.host.views.get(&MockViewId((*n).view as usize)).and_then(|v| v.a11y.as_ref()).map(|a| a.label.clone()).unwrap_or_default(); if host != have.label { return Some(format!("op {i} {what}: host {host:?}, core {:?}", have.label)); } } }
    }
    None
}
fn safe(ops: &[Op], count: &mut BTreeMap<&'static str, usize>) -> Option<String> { catch_unwind(AssertUnwindSafe(|| unsafe { play(ops, count) })).unwrap_or_else(|e| Some(format!("PANIC {}", e.downcast_ref::<String>().cloned().or_else(|| e.downcast_ref::<&str>().map(|s| (*s).to_owned())).unwrap_or_default()))) }
#[test]
fn rv_table() {
    let said = std::sync::atomic::AtomicUsize::new(0); std::panic::set_hook(Box::new(move |p| if said.fetch_add(1, std::sync::atomic::Ordering::Relaxed) < 5 { eprintln!("TABLE PANIC {p}") }));
    let rounds: u64 = std::env::var("RV_ROUNDS").ok().and_then(|r| r.parse().ok()).unwrap_or(20000);
    let (mut count, mut bad, mut kinds) = (BTreeMap::new(), 0, BTreeMap::<String, (usize, Vec<Op>, String)>::new());
    let from: u64 = std::env::var("RV_FROM").ok().and_then(|r| r.parse().ok()).unwrap_or(0);
    for seed in from..from + rounds {
        let mut r = Dice(seed ^ 0x2029_0101);
        let ops: Vec<Op> = (0..30).map(|_| std::array::from_fn(|_| r.roll())).collect();
        if let Some(_) = safe(&ops, &mut count) {
            bad += 1; if bad <= 300 { print!("SEED{seed} "); }
            if bad > 400 { continue; }
            let (mut small, mut none) = (ops, BTreeMap::new());
            let mut i = small.len();
            while i > 0 { i -= 1; let mut less = small.clone(); less.remove(i); if !less.is_empty() && safe(&less, &mut none).is_some() { small = less; i = i.min(small.len()); } }
            let again = (0..20).filter(|_| safe(&small, &mut none).is_some()).count(); let why = format!("again {again} of 20, {}", safe(&small, &mut none).unwrap_or_default());
            let mut names = vec![]; let _ = catch_unwind(AssertUnwindSafe(|| unsafe { let mut d = mock_doc(); if small[0][4] % 4 > 0 { d.load_stylesheet(CSS); } let mut mine = vec![]; for o in &small { names.push(one(&mut d, &mut mine, o)); if o[3] % 7 < 3 { d.commit(320., 480.); names.push("COMMIT"); } } }));
            let key = names.join(" ");
            let e = kinds.entry(key).or_insert((0, small.clone(), why)); e.0 += 1;
        }
    }
    println!("TABLE rounds {rounds}, wrong {bad} {count:?}");
    let mut all: Vec<_> = kinds.into_iter().collect(); all.sort_by_key(|k| (k.1.1.len(), std::cmp::Reverse(k.1.0)));
    for (k, (n, ops, why)) in all.iter().take(25) { println!("TABLE KIND {n}x [{k}] {why} | {ops:?}"); }
}
/// The smallest inputs of another run (lines `TABLE KIND ... | ops`), 20 times each.
#[test]
fn replay() { let Ok(file) = std::env::var("RV_REPLAY") else { return }; let mut none = BTreeMap::new();
    for l in std::fs::read_to_string(file).unwrap().lines().filter(|l| l.contains("TABLE KIND")) { let ops: Vec<Op> = l.rsplit(" | ").next().unwrap().trim_matches(['[', ']']).split("], [").map(|o| { let v: Vec<usize> = o.split(", ").map(|x| x.parse().unwrap()).collect(); v.try_into().unwrap() }).collect();
        let bad = (0..20).filter(|_| safe(&ops, &mut none).is_some()).count(); println!("REPLAY bad {bad} of 20: {:?}", safe(&ops, &mut none)); } }
/// A label with a text in it that never came into the page is freed, as the finalizer of a renderer's handle does it.
unsafe fn freed(with_for: bool, text_only: bool) { let mut d = mock_doc(); let root = d.root;
    let f = d.create_node(Tag::TextInput); d.set_attr(f, "id", Some("f")); d.insert_node(root, f, null_mut());
    let shown = d.create_node(Tag::Text); d.load_stylesheet(CSS); d.set_class_list(shown, "fb"); d.set_attr(shown, "for", Some("f")); d.set_text(shown, "Name"); d.insert_node(root, shown, null_mut()); d.commit(320., 480.);
    let label = d.create_node(Tag::Text); let text = d.create_node(Tag::Text); d.set_text(text, "word"); d.insert_node(label, text, null_mut());
    if with_for { d.set_attr(label, "for", Some("f")); } else { d.set_handlers(label, HANDLER_PRESS); }
    d.commit(320., 480.);
    bake_core::doc::Doc::release_node_async(label); let n = d.drain_release_queue(); println!("freed {n}");
    if text_only { d.set_text(shown, "Other"); } else { d.commit(320., 480.); }
    println!("no fault");
}
#[test] fn freed_for_commit() { unsafe { freed(true, false) } }
#[test] fn freed_for_text() { unsafe { freed(true, true) } }
#[test] fn freed_press_commit() { unsafe { freed(false, false) } }
/// What the host is told for new words in a label, for the same words again, and on a page without a label.
#[test]
fn counts() { unsafe {
    for (what, labels, class) in [("label in a fixed box", 1, "fb"), ("label", 1, ""), ("100 labels in fixed boxes", 100, "fb"), ("text without a field, fixed", 0, "fb"), ("text without a field", 0, "")] {
        let mut d = mock_doc(); d.load_stylesheet(CSS); let root = d.root; let mut texts = vec![];
        for i in 0..labels.max(1) { let t = d.create_node(Tag::Text); d.set_class_list(t, class); if labels > 0 { d.set_attr(t, "for", Some(&format!("f{i}"))); } d.set_text(t, "one"); d.insert_node(root, t, null_mut()); let f = d.create_node(Tag::TextInput); d.set_attr(f, "id", Some(&format!("f{i}"))); d.insert_node(root, f, null_mut()); texts.push(t); }
        d.commit(320., 480.);
        for words in ["two", "two", "six"] { d.host.calls.clear(); for &t in &texts { d.set_text(t, words); } d.commit(320., 480.); let mut kinds: BTreeMap<String, usize> = BTreeMap::new(); for c in &d.host.calls { *kinds.entry(format!("{c:?}").split(|c: char| !c.is_alphanumeric()).next().unwrap().to_owned()).or_default() += 1; } println!("COUNT {what}, {words}: {kinds:?}"); }
    }
} }
