//! Review probe of the table of ids: random changes in one commit, by pointer only. A debug build compares each look-up with a search of the page. Not for merging.
#![allow(unsafe_op_in_unsafe_fn, dangerous_implicit_autorefs)]
mod support;
use bake_core::{a11y::{compute_applied_a11y, inline_accessibility}, node::Node, style_keys::HANDLER_PRESS, tags::{DISPLAY_NONE, Tag}};
use bake_host::MockViewId;
use std::{collections::{BTreeMap, HashSet}, ptr::null_mut};
use support::{MockDoc, mock_doc};
const CSS: &str = ".fb{width:200px;height:20px}.gn{display:none}.fx{display:flex}.hi{visibility:hidden}.up{text-transform:uppercase}.on .s::after{content:'!'}.on .h{display:none}";
fn flex() -> bool { std::env::var("RV_FLEX").is_ok_and(|v| v == "1") }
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
    if k == 29 { mine.swap_remove(at); bake_core::doc::Doc::release_node_async(n); return "release"; }
    if (*n).removed { return "gone"; }
    match k {
        6..=9 => { let p = if y % 2 == 0 { root } else { mine[y / 2 % mine.len()] }; if !(*p).removed && (p == root || (*p).kind != Tag::TextInput) && !inside(p, n) { let kids = (&(*p).children).iter().copied().filter(|&c| c != n && (*c).generated.is_none()).collect::<Vec<_>>(); let before = if z % 3 == 0 || kids.is_empty() { null_mut() } else { kids[z / 3 % kids.len()] }; d.insert_node(p, n, before); } "insert" }
        10 | 11 => { let p = (*n).parent; if !p.is_null() { d.remove_node(p, n); } "remove" }
        12..=14 => { d.set_attr(n, "id", ID[y % 5]); "id" }
        15 | 16 => { if (*n).kind == Tag::Text { d.set_attr(n, ["for", "htmlFor"][usize::from(z % 4 == 0)], ID[y % 5]); } "for" }
        17..=20 => { if (*n).kind == Tag::Text { d.set_text(n, ["x", "y y", "z", "", "w"][y % 5]); } "text" }
        21 => { d.set_attr(n, "aria-labelledby", IDS[y % 7]); "labelledby" }
        22 if z % 3 == 0 && std::env::var("RV_DESC").is_ok() => { d.set_attr(n, "aria-describedby", IDS[y % 7]); "describedby" }
        22 => { d.set_attr(n, "aria-errormessage", IDS[y % 7]); "errormessage" }
        23 => { if flex() { d.set_class_list(n, ["", "fb", "gn", "hi", "fb gn", "up", "fb s", "h", "fx", "fx fb"][y % 10]) } else { d.set_class_list(n, ["", "fb", "gn", "hi", "fb gn", "up", "fb s", "h"][y % 8]) } "class" }
        24 => { d.set_attr(root, "class", [Some("on"), None][y % 2]); "page class" }
        25 => { d.set_attr(n, ["aria-hidden", "aria-label"][z % 2], [Some("true"), None, None][y % 3]); "aria" }
        26 => { d.set_handlers(n, [HANDLER_PRESS, 0][y % 2]); "press" }
        27 => { if z % 2 == 0 { d.set_attr(n, "type", [Some("hidden"), None, Some("text")][y % 3]); "type" } else { d.set_attr(n, "role", [Some("button"), None, Some("group")][y % 3]); "role" } }
        _ => { if y % 3 == 0 { d.clear_children(n); "clear" } else { "none" } }
    }
}

unsafe fn copy(from: *const Node, d: &mut MockDoc, to: *mut Node, pairs: &mut Vec<(*mut Node, *mut Node)>) {
    for &o in &(*from).children {
        if (*o).generated.is_some() { continue; }
        let n = d.create_node((*o).kind);
        pairs.push((o, n));
        d.set_handlers(n, (*o).handlers);
        d.set_attr(n, "id", (*o).id.as_deref());
        d.set_class_list(n, &(*o).classes.join(" "));
        for a in ["for", "htmlFor", "type", "role"] { if let Some(v) = (*o).get_attr(a) { d.set_attr(n, a, Some(v)); } }
        d.set_attr(n, "aria-labelledby", (*o).a11y.labelled_by.as_deref());
        d.set_attr(n, "aria-errormessage", (*o).a11y.error_message.as_deref());
        d.set_attr(n, "aria-describedby", (*o).a11y.described_by.as_deref());
        d.set_attr(n, "aria-label", (*o).a11y.label.as_deref());
        if (*o).a11y.hidden { d.set_attr(n, "aria-hidden", Some("true")); }
        if (*o).a11y.invalid { d.set_attr(n, "aria-invalid", Some("true")); }
        if let Some(t) = (*o).text.as_deref() { d.set_text(n, t); }
        copy(o, d, n, pairs);
        d.insert_node(to, n, null_mut());
    }
}
/// JSON without what names one document only: the keys of its nodes and of its views.
fn plain(json: &str) -> String {
    fn strip(v: &mut serde_json::Value) { match v { serde_json::Value::Object(m) => { m.retain(|k, _| !k.to_lowercase().contains("key")); m.values_mut().for_each(strip) } serde_json::Value::Array(a) => a.iter_mut().for_each(strip), _ => {} } }
    if json.is_empty() { return String::new(); }
    let mut v: serde_json::Value = serde_json::from_str(json).unwrap(); strip(&mut v); v.to_string()
}
unsafe fn in_text(n: *mut Node) -> bool { let mut c = (*n).parent; while !c.is_null() { if (*c).kind == Tag::Text { return true; } c = (*c).parent; } false }
fn find(t: &bake_core::a11y::AxNodeSnapshot, key: u64) -> Option<String> { if t.node_key == key { return Some(format!("{} | {} | {} | {} | {}", t.role.aria_name(), t.label, t.value, t.text, t.hint)); } t.children.iter().find_map(|c| find(c, key)) }
fn hid(n: &Node) -> bool { n.computed.is_hidden() || n.a11y.hidden }
fn blank(t: Option<&str>) -> bool { t.is_none_or(|t| t.trim().is_empty()) }
/// What a walk from `n` reads, by the written rule. `all`: also what is hidden.
unsafe fn walk(n: *mut Node, skip: *mut Node, all: bool, read: &mut Vec<*mut Node>) {
    let m = &*n;
    if n == skip || (!all && hid(m)) { return; }
    if matches!(m.generated, Some(bake_core::node::GeneratedKind::Before | bake_core::node::GeneratedKind::After)) && m.text.is_none() { return; }
    read.push(n);
    if !blank(m.a11y.label.as_deref()) { return; }
    for &c in &m.children { walk(c, skip, all, read); }
}
unsafe fn by_id(n: *mut Node, id: &str) -> Option<*mut Node> { if (*n).id.as_deref() == Some(id) { return Some(n); } (&(*n).children).iter().find_map(|&c| by_id(c, id)) }
unsafe fn up(n: *mut Node) -> Vec<*mut Node> { let (mut v, mut c) = (vec![], n); while !c.is_null() { v.push(c); c = (*c).parent; } v }
unsafe fn named(root: *mut Node, ids: Option<&str>) -> Vec<*mut Node> { ids.unwrap_or("").split_whitespace().filter_map(|id| by_id(root, id)).collect() }
fn label_of(n: &Node) -> Option<&str> { n.get_attr("for").or_else(|| n.get_attr("htmlFor")) }
fn press_label(n: &Node) -> bool { n.kind == Tag::Text && n.handlers & HANDLER_PRESS != 0 && n.a11y.role_override.is_none() && !n.children.is_empty() }
fn takes_label(n: &Node) -> bool { (n.control.is_some() || n.handlers & HANDLER_PRESS != 0 && label_of(n).is_none() && !press_label(n)) && n.get_attr("type") != Some("hidden") }
unsafe fn first_control(n: *mut Node) -> Option<*mut Node> { (&(*n).children).iter().find_map(|&c| if takes_label(&*c) { Some(c) } else { first_control(c) }) }
// The rule in three steps. `old`, 0: without a field in an `aria-labelledby`. `field`, 1: with it. `final`, 2: and a hidden label around a field gives nothing.
thread_local! { static ASK: std::cell::Cell<Option<u8>> = const { std::cell::Cell::new(None) }; }
fn level() -> u8 { ASK.get().unwrap_or_else(|| match std::env::var("RV_RULE").as_deref() { Ok("old") => 0, Ok("field") => 1, Ok("final") | Err(_) => 2, Ok(other) => panic!("no rule {other}") }) }
fn old_rule() -> bool { level() == 0 }
fn with<T>(rule: u8, f: impl FnOnce() -> T) -> T { let was = ASK.replace(Some(rule)); let v = f(); ASK.set(was); v }
/// The planted words. `guard` checks that no page has them before. "XX", the word before, can be a real name: two texts "x" in upper case.
fn word() -> String { std::env::var("RV_WORD").unwrap_or_else(|_| "QQ".into()) }
/// Stops the run when something on the page already says the planted words, in any case of the letters: then planting them could change nothing.
unsafe fn guard(d: &MockDoc, all: &[*mut Node], pairs: &[(*mut Node, *mut Node)], seed: u64, at: usize) {
    let word = word().to_lowercase(); let has = |s: &str| s.to_lowercase().contains(&word);
    let whole = has(&d.a11y_json());
    let who: Vec<_> = pairs.iter().map(|p| p.0).filter(|&n| has(&inline_accessibility(n, std::ptr::null()))).map(|n| all.iter().rposition(|&m| m == n)).collect();
    if !whole && who.is_empty() { return; }
    println!("GUARD {seed} {at} the page already says {word:?}: whole tree {whole}, elements {who:?}"); tree(d.root, all, 2);
    panic!("the planted words are on the page before they are planted");
}
unsafe fn in_hidden(n: *mut Node) -> bool { up(n).iter().any(|&a| (*a).computed.is_hidden()) }
unsafe fn around(l: *mut Node) -> Option<*mut Node> { if label_of(&*l).is_none() && press_label(&*l) { first_control(l) } else { None } }
/// How `l` is a label of `r`, if it is one. A label that `display` or `visibility` hides, itself or by something around it, names no field, also when
/// an `aria-labelledby` points at the field. The text of AccName 1.2 on hidden content that is referenced may be read the other way. This check
/// follows Chromium 159, which gives no name, and the test `a_label_that_shows_or_hides_renames_its_control`.
unsafe fn labels(l: *mut Node, r: *mut Node) -> Option<&'static str> {
    if label_of(&*l).is_some_and(|f| !f.is_empty() && (*r).id.as_deref() == Some(f)) && !in_hidden(l) { return Some("for of"); }
    (around(l) == Some(r) && (level() < 2 || !in_hidden(l))).then_some("label around,")
}
/// What one element of a name reads, by the written rule: each element once. `done`: what the name has read before, also a hidden element that
/// gave nothing. `quiet`: the words of a pseudo-element do not count, as in a hidden element.
unsafe fn read_once(n: *mut Node, field: *mut Node, all: bool, quiet: bool, again: bool, done: &mut HashSet<*mut Node>, out: &mut Vec<*mut Node>) {
    let m = &*n;
    if n == field || (!done.insert(n) && !again) || (!all && hid(m)) { return; }
    if matches!(m.generated, Some(bake_core::node::GeneratedKind::Before | bake_core::node::GeneratedKind::After)) && (quiet || m.text.is_none()) { return; }
    out.push(n);
    if !blank(m.a11y.label.as_deref()) { return; }
    for &c in &m.children { read_once(c, field, all, quiet, again, done, out); }
}
fn is_field(n: &Node) -> bool { n.control.is_some() && blank(n.a11y.label.as_deref()) }
/// What the labels of the fields read that the `aria-labelledby` of `r` points at. Each with its field and its label.
unsafe fn through_fields(nodes: &[*mut Node], r: *mut Node, targets: &[*mut Node]) -> Vec<(*mut Node, *mut Node, *mut Node)> {
    if old_rule() || !targets.iter().any(|&x| is_field(&*x)) { return vec![]; }
    let (mut done, mut v) = (HashSet::from([r]), vec![]);
    for &x in targets {
        let mut read = vec![];
        if !is_field(&*x) { let all = up(x).iter().any(|&a| hid(&*a)); read_once(x, null_mut(), all, all, true, &mut done, &mut read); continue; }
        if !takes_label(&*x) { continue; }
        for &l in nodes { if labels(l, x).is_some() { let mut read = vec![]; let quiet = up(l)[1..].iter().any(|&a| (*a).a11y.hidden); read_once(l, x, false, quiet, false, &mut done, &mut read); v.extend(read.into_iter().map(|n| (n, x, l))); } }
    }
    v
}
/// The way from `t`, which has no entry, to a reader, by the written rule. No output is asked.
unsafe fn way(root: *mut Node, nodes: &[*mut Node], readers: &[*mut Node], t: *mut Node, name: &dyn Fn(*mut Node) -> String, want: &str) -> Option<(String, *mut Node)> {
    let comes = |from: *mut Node, skip: *mut Node, all: bool| { let mut read = vec![]; walk(from, skip, all, &mut read); read };
    let deep = |x: *mut Node| up(x).iter().any(|&a| hid(&*a));
    for &r in readers {
        let m = &*r;
        let targets = named(root, m.a11y.labelled_by.as_deref());
        if m.a11y.label.is_none() {
            for &x in &targets { if comes(x, null_mut(), deep(x)).contains(&t) { let found = format!("aria-labelledby of {} names {}", name(r), name(x)); if found.starts_with(want) { return Some((found, r)); } } }
            { if let Some(&(_, x, l)) = through_fields(nodes, r, &targets).iter().find(|p| p.0 == t) { let found = format!("aria-labelledby of {} names the field {}, label {}", name(r), name(x), name(l)); if found.starts_with(want) { return Some((found, r)); } } }
            let by_gives = targets.iter().any(|&x| (old_rule() || !is_field(&*x)) && comes(x, null_mut(), deep(x)).iter().any(|&n| (old_rule() || !deep(x) || (*n).generated.is_none_or(|g| !matches!(g, bake_core::node::GeneratedKind::Before | bake_core::node::GeneratedKind::After))) && (!blank((*n).a11y.label.as_deref()) || !blank((*n).text.as_deref()))))
                || (through_fields(nodes, r, &targets).iter().any(|&(n, _, _)| !blank((*n).a11y.label.as_deref()) || !blank((*n).text.as_deref())));
            if takes_label(m) && !by_gives {
                for &l in nodes {
                    let how = labels(l, r);
                    if let Some(how) = how && comes(l, r, false).contains(&t) { let found = format!("{how} {} labels {}", name(l), name(r)); if found.starts_with(want) { return Some((found, r)); } }
                }
            }
        }
        let said = named(root, m.a11y.described_by.as_deref());
        for &x in &said { if comes(x, null_mut(), deep(x)).contains(&t) { let found = format!("aria-describedby of {} names {}", name(r), name(x)); if found.starts_with(want) { return Some((found, r)); } } }
        if m.a11y.invalid { for x in named(root, m.a11y.error_message.as_deref()) { if !up(x).iter().any(|a| said.contains(a)) && comes(x, null_mut(), false).contains(&t) { let found = format!("aria-errormessage of {} names {}", name(r), name(x)); if found.starts_with(want) { return Some((found, r)); } } } }
    }
    None
}
/// With the words already planted: what each element says now, and what it says on a new page that has them from its start.
unsafe fn evidence(d: &MockDoc, css: bool, before: &[String], after: &[String], name: &dyn Fn(*mut Node) -> String) {
    let mut new = mock_doc(); if css { new.load_stylesheet(CSS); }
    let (root, mut now) = (new.root, vec![]);
    if !(*d.root).classes.is_empty() { new.set_attr(root, "class", Some(&(*d.root).classes.join(" "))); }
    copy(d.root, &mut new, root, &mut now); new.commit(320., 480.);
    let (mine, theirs) = (d.a11y_snapshot(), new.a11y_snapshot());
    let mut other = 0;
    for &(o, n) in &now {
        let a = (mine.as_ref().and_then(|t| find(t, o as u64)), plain(&inline_accessibility(o, std::ptr::null())));
        let b = (theirs.as_ref().and_then(|t| find(t, n as u64)), plain(&inline_accessibility(n, std::ptr::null())));
        if a != b { other += 1; println!("EV {} here {a:?} new {b:?}", name(o)); }
    }
    println!("EV changed outputs {} of {}, elements that differ from a new page with the same words {other} of {}", before.iter().zip(after).filter(|(a, b)| a != b).count(), before.len(), now.len());
}
/// Compares `d` with a new page of the same content. `W`: wrong. `O`: only the old comparison calls it wrong.
unsafe fn look(d: &mut MockDoc, css: bool, all: &[*mut Node], seed: u64, at: usize, cal: &str, count: &mut BTreeMap<String, usize>) -> bool {
    let mut new = mock_doc();
    if css { new.load_stylesheet(CSS); }
    let (root, mut pairs) = (new.root, vec![]);
    if !(*d.root).classes.is_empty() { new.set_attr(root, "class", Some(&(*d.root).classes.join(" "))); }
    copy(d.root, &mut new, root, &mut pairs);
    new.commit(320., 480.);
    let mut hurt = null_mut();
    if !cal.is_empty() { guard(d, all, &pairs, seed, at); *count.entry("GUARDED".into()).or_default() += 1; }
    if cal == "page" && let Some(&(n, _)) = pairs.iter().find(|p| seen(d, p.0) && (*p.0).view_attached) { (*n).applied.a11y.as_mut().unwrap().label = word().into(); hurt = n; }
    if ["reach", "through", "ref"].contains(&cal) {
        let only = (cal == "through").then(|| (std::env::var("RV_CALAT").unwrap().parse::<usize>().unwrap(), all.get(std::env::var("RV_CALEL").unwrap().parse::<usize>().unwrap()).copied().unwrap_or(null_mut())));
        if only.is_some_and(|o| o.0 != at) { return false; }
        let tree = d.a11y_snapshot();
        let has = |n: *mut Node| tree.as_ref().and_then(|t| find(t, n as u64)).is_some();
        let nodes: Vec<*mut Node> = pairs.iter().map(|p| p.0).collect();
        let readers: Vec<*mut Node> = nodes.iter().copied().filter(|&n| has(n)).collect();
        let out = |d: &MockDoc| { let mut v = vec![plain(&d.a11y_json())]; v.extend(readers.iter().map(|&n| plain(&inline_accessibility(n, std::ptr::null())))); v };
        for &n in nodes.iter().filter(|&&n| only.map_or(seen(d, n) && !(*n).view_attached && in_text(n) && (*n).kind == Tag::Text && (*n).text.is_some(), |o| o.1 == n)) {
            let way = if has(n) { Some("entry".to_string()) } else { way(d.root, &nodes, &readers, n, &|n| all.iter().rposition(|&m| m == n).map_or("page".into(), |i| i.to_string()), "").map(|w| w.0) };
            if cal == "ref" && way.as_deref() == Some("entry") { continue; }
            let before = out(d);
            let old = (*n).a11y.label.replace(word().into());
            let changes = before != out(d);
            let who = all.iter().rposition(|&m| m == n).unwrap();
            if let Some(way) = way { println!("WAY {cal} {seed} {at} {who} {way} | reader output changes {changes}"); hurt = n; break; }
            println!("NOWAY {cal} {seed} {at} {who} {}", if changes { "CHANGED OUTPUT" } else { "same" });
            if std::env::var("RV_FORCE").is_ok() { hurt = n; break; }
            (*n).a11y.label = old;
        }
    }
    let mut reader = null_mut();
    if cal == "noentry" || cal == "reader" {
        let want = std::env::var("RV_WAY").unwrap();
        let show = std::env::var("RV_SHOW").is_ok();
        let tree = d.a11y_snapshot();
        let has = |n: *mut Node| tree.as_ref().and_then(|t| find(t, n as u64)).is_some();
        let nodes: Vec<*mut Node> = pairs.iter().map(|p| p.0).collect();
        let readers: Vec<*mut Node> = nodes.iter().copied().filter(|&n| has(n)).collect();
        let out = |d: &MockDoc| { let mut v = vec![plain(&d.a11y_json())]; v.extend(readers.iter().map(|&n| plain(&inline_accessibility(n, std::ptr::null())))); v };
        let label = |n: *mut Node| all.iter().rposition(|&m| m == n).map_or("page".into(), |i| i.to_string());
        // What the last step of the rule takes away: a text that had a way to `r` and has none now. What `r` says must be the same with the planted words.
        if level() == 2 && nodes.iter().any(|&l| around(l).is_some() && in_hidden(l)) {
            for &n in nodes.iter().filter(|&&n| (*n).kind == Tag::Text && (*n).text.is_some() && d.is_connected(n)) {
                if cal == "noentry" && (has(n) || !seen(d, n) || (*n).view_attached || !in_text(n)) { continue; }
                for (i, &r) in readers.iter().enumerate() {
                    if r == n { continue; }
                    let Some((path, _)) = with(1, || way(d.root, &nodes, &[r], n, &label, &want)) else { continue };
                    if way(d.root, &nodes, &[r], n, &label, "").is_some() { continue; }
                    let says = |d: &MockDoc| (d.a11y_snapshot().as_ref().and_then(|t| find(t, r as u64)), out(d)[i + 1].clone());
                    let (before, whole) = (says(d), out(d)); let old = (*n).a11y.label.replace(word().into());
                    let alone = !has(n) && way(d.root, &nodes, &readers, n, &label, "").is_none();
                    let differs = before != says(d) || alone && whole != out(d);
                    (*n).a11y.label = old;
                    println!("LEFT {seed} {at} {} {} {} {path}", label(n), label(r), if differs { "DIFFERS" } else { "same" });
                }
            }
        }
        for &n in nodes.iter().filter(|&&n| (*n).kind == Tag::Text && (*n).text.is_some() && d.is_connected(n)) {
            if cal == "noentry" && (has(n) || !seen(d, n) || (*n).view_attached || !in_text(n)) { continue; }
            if let Some((path, r)) = way(d.root, &nodes, &readers, n, &label, &want) && r != n { println!("WAY {cal} {seed} {at} {} {path}", label(n));
                // RV_WHY=1: what the rule with the field says of the same text and the same reader, of this way and of any way.
                if std::env::var("RV_WHY").is_ok() { let (same, any) = with(2, || (way(d.root, &nodes, &[r], n, &label, &want).map(|w| w.0), way(d.root, &nodes, &[r], n, &label, "").map(|w| w.0))); println!("WHY {seed} {at} {} | {} | {} | {path}", label(n), same.unwrap_or("NONE".into()), any.unwrap_or("NONE".into())); }
                let before = out(d); (*n).a11y.label = Some(word().into()); if show { evidence(d, css, &before, &out(d), &label); }
                if std::env::var("RV_NAMES").is_ok() { let i = readers.iter().position(|&x| x == r).unwrap() + 1; println!("NAMES of {} before {}", label(r), before[i]); println!("NAMES of {} planted {}", label(r), out(d)[i]); for &x in &named(d.root, (*r).a11y.labelled_by.as_deref()) { println!("NAMES target {} field {} says {}", label(x), is_field(&*x), plain(&inline_accessibility(x, std::ptr::null()))); } }
                hurt = n; reader = r; break; }
            if cal == "noentry" && way(d.root, &nodes, &readers, n, &label, "").is_none() {
                let before = out(d); let old = (*n).a11y.label.replace(word().into());
                println!("NOWAY {cal} {seed} {at} {} {}", label(n), if before != out(d) { "CHANGED OUTPUT" } else { "same" }); if show && before != out(d) { evidence(d, css, &before, &out(d), &label); for (i, &r) in readers.iter().enumerate() { if before[i + 1] != out(d)[i + 1] { let ids = (*r).a11y.labelled_by.as_deref(); println!("EV reader {} labelledby {ids:?}: {:?}", label(r), named(d.root, ids).iter().map(|&x| (label(x), (*x).kind, nodes.iter().filter(|&&l| labels(l, x).is_some()).map(|&l| label(l)).collect::<Vec<_>>())).collect::<Vec<_>>()); } } } (*n).a11y.label = old;
            }
        }
    }
    // One text at one step: its ways by each step of the rule, and each reader that says something else with the planted words.
    if cal == "ask" && at.to_string() == std::env::var("RV_CALAT").unwrap() {
        let n = all[std::env::var("RV_CALEL").unwrap().parse::<usize>().unwrap()];
        let tree = d.a11y_snapshot();
        let nodes: Vec<*mut Node> = pairs.iter().map(|p| p.0).collect();
        let readers: Vec<*mut Node> = nodes.iter().copied().filter(|&r| tree.as_ref().and_then(|t| find(t, r as u64)).is_some()).collect();
        let label = |n: *mut Node| all.iter().rposition(|&m| m == n).map_or("page".into(), |i| i.to_string());
        let says = |d: &MockDoc| { let t = d.a11y_snapshot(); readers.iter().map(|&r| (t.as_ref().and_then(|t| find(t, r as u64)), plain(&inline_accessibility(r, std::ptr::null())))).collect::<Vec<_>>() };
        println!("ASK {seed} {at} {} connected {} entry {} seen {} own view {} in a text {}", label(n), d.is_connected(n), readers.contains(&n), seen(d, n), (*n).view_attached, in_text(n));
        for (rule, word) in ["old", "field", "final"].iter().enumerate() { for &r in &readers { if r != n && let Some((path, _)) = with(rule as u8, || way(d.root, &nodes, &[r], n, &label, "")) { println!("ASK rule {word}, reader {}: {path}", label(r)); } } }
        let whole = plain(&d.a11y_json()); let before = says(d); let old = (*n).a11y.label.replace(word().into());
        println!("ASK the whole tree changes: {}", whole != plain(&d.a11y_json()));
        for (i, (a, b)) in before.iter().zip(says(d)).enumerate() { if *a != b { let r = readers[i]; println!("ASK reader {} labelledby {:?} says {a:?}, planted {b:?}", label(r), (*r).a11y.labelled_by); for &x in &named(d.root, (*r).a11y.labelled_by.as_deref()) { println!("ASK   target {} field {} hidden {} labels {:?}", label(x), is_field(&*x), in_hidden(x), nodes.iter().filter(|&&l| labels(l, x).is_some()).map(|&l| label(l)).collect::<Vec<_>>()); } } }
        evidence(d, css, &[], &[], &label); (*n).a11y.label = old;
    }
    let mut reported: Vec<*mut Node> = vec![];
    let (mine, theirs) = (d.a11y_snapshot(), new.a11y_snapshot());
    let name = |n: *mut Node| all.iter().rposition(|&m| m == n).unwrap();
    let (mut wrong, mut any_view) = (false, false);
    for &(o, n) in &pairs {
        let snap = [mine.as_ref().and_then(|t| find(t, o as u64)), theirs.as_ref().and_then(|t| find(t, n as u64))];
        let inline = [plain(&inline_accessibility(o, std::ptr::null())), plain(&inline_accessibility(n, std::ptr::null()))];
        let on_page = seen(d, o) && (*o).view_attached;
        let mut why = vec![];
        if snap[0] != snap[1] { why.push(format!("snapshot {:?} new {:?}", snap[0], snap[1])); }
        if inline[0] != inline[1] { why.push("inline data".into()); }
        if on_page {
            let (has, now) = ((*o).applied.a11y.as_ref().unwrap(), (*n).applied.a11y.as_ref());
            if Some(has) != now { why.push(format!("has {has:?} new {now:?}")); }
            let host = d.host.views.get(&MockViewId((*o).view as usize)).and_then(|v| v.a11y.as_ref()).map(|a| a.label.clone()).unwrap_or_default();
            if host != has.label { why.push(format!("host {host:?}, core {:?}", has.label)); }
        }
        *count.entry(format!("LOOKED {}", if on_page { "on the page" } else if in_text(o) { "inside a text" } else { "elsewhere" })).or_default() += 1;
        if !on_page && in_text(o) && snap[0].is_some() { *count.entry("LOOKED inside a text, with an entry in the snapshot".into()).or_default() += 1; }
        if !why.is_empty() { reported.push(o); }
        let old = seen(d, o) && *(*o).applied.a11y.as_ref().unwrap() != compute_applied_a11y(o);
        // A view that the host still has on the page although the text around it draws the element, as a new page shows.
        let stays = in_text(o) && (*o).view_attached && !(*n).view_attached;
        let outer_of_stay = (&(*o).children).iter().any(|&c| pairs.iter().any(|p| p.0 == c && in_text(c) && (*c).view_attached && !(*p.1).view_attached));
        let class = if stays { "STAYS" } else if outer_of_stay && why == ["inline data"] { "STAYS, seen from the text around it" } else if !on_page && why == ["inline data"] { "LEFT, inline data of an element without a view on the page" } else { "" };
        if !why.is_empty() && !class.is_empty() { any_view |= class.starts_with("STAYS"); println!("V {seed} {at} {} {class}", name(o)); *count.entry(format!("CLASS {class}")).or_default() += 1; }
        else if !why.is_empty() { wrong = true; println!("W {seed} {at} {} {} {}", name(o), if on_page { "page" } else if in_text(o) { "inside" } else { "elsewhere" }, why.join("; ").chars().take(300).collect::<String>()); }
        else if old {
            let class = if in_text(o) && !(*o).view_attached { "INSIDE, no view on the page, snapshot and inline data as a new page" } else { "OTHER" };
            println!("O {seed} {at} {} {class}", name(o));
            *count.entry(format!("OLD {class}")).or_default() += 1;
        }
    }
    // The generated boxes of each element, as its children have them: kind, words, entry in the tree, what the host was told.
    for &(o, n) in pairs.iter().chain([&(d.root, root)]) {
        let boxes = |n: *mut Node, t: &Option<bake_core::a11y::AxNodeSnapshot>, host: &bake_host::MockHostConfig| -> Vec<String> {
            (&(*n).children).iter().filter(|&&c| (*c).generated.is_some()).map(|&c| {
                let page = (*c).view_attached;
                let told = if page { host.views.get(&MockViewId((*c).view as usize)).and_then(|v| v.a11y.as_ref()).map(|a| a.label.clone()) } else { None };
                format!("{:?} {:?} entry {:?} view {page} has {:?} told {told:?}", (*c).generated, (*c).text, t.as_ref().and_then(|t| find(t, c as u64)), if page { (*c).applied.a11y.as_ref() } else { None })
            }).collect()
        };
        let (was, now) = (boxes(o, &mine, &d.host), boxes(n, &theirs, &new.host));
        *count.entry("LOOKED generated boxes".into()).or_default() += was.len();
        if was.iter().any(|b| !b.contains("entry None")) { *count.entry("LOOKED generated boxes with an entry".into()).or_default() += 1; }
        if was != now {
            let who = if o == d.root { "page".into() } else { name(o).to_string() };
            // The view of an element that stays, as above, keeps its boxes too.
            if any_view { println!("V {seed} {at} {who} boxes of a page where a view stays"); *count.entry("CLASS boxes, a view stays".into()).or_default() += 1; }
            else { wrong = true; println!("W {seed} {at} {who} boxes {was:?} new {now:?}"); }
        }
    }
    if !any_view && plain(&d.a11y_json()) != plain(&new.a11y_json()) { wrong = true; println!("W {seed} {at} - whole accessibility tree"); }
    if !hurt.is_null() { println!("CAL {cal} {seed} {at} {} {}", name(hurt), if if reader.is_null() { wrong } else { reported.contains(&reader) } { "found" } else { "MISSED" }); return true; }
    false
}
unsafe fn tree(n: *mut Node, mine: &[*mut Node], deep: usize) {
    let a = (*n).applied.a11y.as_ref();
    println!("{:deep$}{}#{:?} {:?} id={:?} for={:?} lb={:?} em={:?} inv={} h={} role={:?} cls={:?} text={:?} | has {:?} {:?} flags {:?} | dirty {} att {}", "", if (*n).a11y.hidden { "HIDDEN " } else { "" }, mine.iter().position(|&m| m == n), (*n).kind, (*n).id, (*n).get_attr("for").or((*n).get_attr("htmlFor")), (*n).a11y.labelled_by, (*n).a11y.error_message, (*n).a11y.invalid, (*n).handlers, (*n).a11y.role_override, (*n).classes, (*n).text, a.map(|a| a.label.clone()), a.map(|a| a.error.clone()), a.map(|a| a.flags), (*n).dirty, (*n).view_attached);
    for &c in &(*n).children { tree(c, mine, deep + 2); }
}
#[test]
fn rv_final() { unsafe {
    let env = |n: &str| std::env::var(n).unwrap_or_default();
    let (from, rounds, cal) = (env("RV_FROM").parse::<u64>().unwrap(), env("RV_ROUNDS").parse::<u64>().unwrap(), env("RV_CAL"));
    let (mut count, mut kinds) = (BTreeMap::new(), BTreeMap::new());
    for seed in from..from + rounds {
        let mut r = Dice(seed ^ 0x2029_0101);
        let ops: Vec<Op> = (0..30).map(|_| std::array::from_fn(|_| r.roll())).collect();
        let css = ops[0][4] % 4 > 0;
        let mut d = mock_doc();
        if css { d.load_stylesheet(CSS); }
        let (mut mine, mut all): (Vec<*mut Node>, Vec<*mut Node>) = (vec![], vec![]);
        for (i, o) in ops.iter().enumerate() {
            if std::env::var("RV_FORS").is_ok() && !mine.is_empty() {
                let mine: &Vec<*mut Node> = &mine; let mut g = Dice(seed.wrapping_mul(104729) ^ i as u64 ^ 0xf05); g.roll();
                let what = g.roll() % 12;
                let texts: Vec<_> = mine.iter().copied().filter(|&n| (*n).kind == Tag::Text && !(*n).removed).collect();
                let fields: Vec<_> = mine.iter().copied().filter(|&n| (*n).kind == Tag::TextInput && !(*n).removed).collect();
                let (t, f, a) = (texts.get(g.roll() % texts.len().max(1)).copied(), fields.get(g.roll() % fields.len().max(1)).copied(), mine[g.roll() % mine.len()]);
                match (what, t, f) {
                    (0 | 1, Some(t), _) => d.set_attr(t, "for", ID[g.roll() % 3]),
                    (2 | 3, _, Some(f)) => d.set_attr(f, "id", ID[g.roll() % 3]),
                    (4 | 5, Some(t), Some(f)) => { d.set_handlers(t, HANDLER_PRESS); d.set_attr(t, "for", None); d.set_attr(t, "htmlFor", None); d.insert_node(t, f, null_mut()); }
                    (6 | 7, _, _) if !(*a).removed => d.set_attr(a, "aria-hidden", [Some("true"), None][g.roll() % 2]),
                    (8, Some(t), _) => { let o = texts[g.roll() % texts.len()]; if !inside(o, t) { d.insert_node(o, t, null_mut()); } }
                    _ => {}
                }
            }
            let before = mine.len();
            let what = one(&mut d, &mut mine, o);
            *kinds.entry(what).or_insert(0) += 1;
            if mine.len() > before { all.push(*mine.last().unwrap()); }
            let commit = o[3] % 7 < 3 || i + 1 == ops.len();
            if commit { if o[2] % 2 == 0 { d.drain_release_queue(); } d.commit(320., 480.); }
            if (*d.root).dirty != 0 { if commit { println!("W {seed} {i} - work is left after a commit"); } continue; }
            // One of the 14 written cases can be at a step without a commit: then the page commits here.
            if !commit { if std::env::var("RV_CALAT").is_ok_and(|at| at == i.to_string()) { d.commit(320., 480.); } else { continue; } }
            *count.entry("LOOKS".into()).or_default() += 1;
            if look(&mut d, css, &all, seed, i, &cal, &mut count) { break; }
            if env("RV_STOP") == i.to_string() {
                println!("TREE"); tree(d.root, &all, 2);
                let mut new = mock_doc(); if css { new.load_stylesheet(CSS); } let (root, mut pairs) = (new.root, vec![]); copy(d.root, &mut new, root, &mut pairs); new.commit(320., 480.);
                println!("NEW"); tree(new.root, &[], 2); break;
            }
        }
    }
    println!("COUNT {count:?} {kinds:?}");
} }
/// The smallest pages: a label and its field in a box, and an element that the field names. What it says before and with the planted words, and if the rule has a way.
#[test] #[ignore]
fn rv_pair() { unsafe {
    let mut bad = 0;
    for (what, class, hidden, of, want) in [
        ("label around, display: none", "gn", false, false, ["", ""]), ("label around, visible", "", false, false, ["w", "QQ"]),
        ("label around, visibility: hidden", "hi", false, false, ["", ""]), ("label around, aria-hidden", "", true, false, ["w", "QQ"]),
        ("label with for, display: none", "gn", false, true, ["", ""]), ("label with for, visible", "", false, true, ["w", "QQ"]),
    ] {
        let mut d = mock_doc(); d.load_stylesheet(CSS); let root = d.root;
        let [b, l, f, r] = [Tag::View, Tag::Text, Tag::TextInput, Tag::View].map(|t| d.create_node(t));
        d.set_class_list(b, class); if hidden { d.set_attr(b, "aria-hidden", Some("true")); }
        d.set_text(l, "w"); d.set_attr(f, "id", Some("b"));
        if of { d.set_attr(l, "for", Some("b")); d.insert_node(b, l, null_mut()); d.insert_node(b, f, null_mut()); } else { d.set_handlers(l, HANDLER_PRESS); d.insert_node(l, f, null_mut()); d.insert_node(b, l, null_mut()); }
        d.set_attr(r, "role", Some("group")); d.set_attr(r, "aria-labelledby", Some("b"));
        d.insert_node(root, b, null_mut()); d.insert_node(root, r, null_mut()); d.commit(320., 480.);
        let name = |d: &MockDoc| find(d.a11y_snapshot().as_ref().unwrap(), r as u64).unwrap().split(" | ").nth(1).unwrap().to_string();
        let before = name(&d); let found = way(root, &[b, l, f, r], &[r], l, &|n| [b, l, f, r].iter().position(|&m| m == n).map_or("page".into(), |i| i.to_string()), "");
        (*l).a11y.label = Some("QQ".into()); let after = name(&d);
        let ok = [before.as_str(), after.as_str()] == want && found.is_some() == (want[1] == "QQ"); bad += usize::from(!ok);
        println!("PAIR {what}: {before:?} / {after:?}, as Chromium {want:?}, the rule has a way: {} {}", found.is_some(), if ok { "ok" } else { "NO" });
    }
    assert_eq!(bad, 0);
} }
