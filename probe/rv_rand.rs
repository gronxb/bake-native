//! Review probe: random changes; after each commit every element is compared, field by field, with a new document of the same content. Not for merging.
//! RV_APP=1: only what a renderer can pass (no `for`, no `type`). RV_LINES: where the lines of each commit go.
#![allow(unsafe_op_in_unsafe_fn, dangerous_implicit_autorefs)]
mod support;
use bake_core::{a11y::compute_applied_a11y, doc::Doc, node::Node, style_keys::HANDLER_PRESS, tags::{DISPLAY_NONE, Tag}};
use bake_host::{HostCall, MockViewId};
use std::{collections::{BTreeMap, HashMap}, io::Write, panic::{AssertUnwindSafe, catch_unwind}, ptr::null_mut};
use support::{MockDoc, mock_doc};
const CSS: &str = ".fb{width:200px;height:20px}.gn{display:none}.hi{visibility:hidden}.up{text-transform:uppercase}.s::after{content:'*'}.on .s::after{content:'!'}.b::before{content:'B'}.on .h{display:none}.fw:focus-within .s::after{content:'F'}";
type Op = [usize; 5];
struct Dice(u64);
impl Dice { fn roll(&mut self) -> usize { self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407); (self.0 >> 33) as usize } }
fn app() -> bool { std::env::var_os("RV_APP").is_some() }
/// RV_SWITCH: the fields are switches, whose UIKit view keeps the last name that is not empty.
fn field() -> Tag { if std::env::var_os("RV_SWITCH").is_some() { Tag::Switch } else { Tag::TextInput } }
fn flat() -> bool { std::env::var_os("RV_ROOT").is_some() }
unsafe fn body(d: &MockDoc) -> *mut Node { if flat() { d.root } else { (&(*d.root).children)[0] } }
/// The class of the root matches no rule, so the page is in a box.
fn page_doc() -> Box<MockDoc> { let mut d = mock_doc(); if flat() { return d; } unsafe { let b = d.create_node(Tag::View); let root = d.root; d.insert_node(root, b, null_mut()); } d }
unsafe fn nodes(n: *mut Node, out: &mut HashMap<usize, *mut Node>) { out.insert((*n).view as usize, n); for &c in &(*n).children { nodes(c, out); } }
unsafe fn inside(n: *mut Node, what: *mut Node) -> bool { let mut c = n; while !c.is_null() { if c == what { return true; } c = (*c).parent; } false }
unsafe fn shows(d: &MockDoc, n: *mut Node) -> bool { if !d.is_connected(n) { return false; } let mut c = n; while !c.is_null() { if (*c).computed.display == DISPLAY_NONE { return false; } c = (*c).parent; } true }
const ID: [Option<&str>; 5] = [Some("a"), Some("b"), Some("c"), None, Some("a")];
const IDS: [Option<&str>; 7] = [Some("a"), Some("b"), Some("c"), Some("a b"), Some("c a"), Some("a a"), None];
unsafe fn one(d: &mut MockDoc, mine: &mut Vec<*mut Node>, o: &Op) -> String {
    let root = body(d); let [k, x, y, z, q] = *o; let k = k % 33;
    if mine.is_empty() || k < 6 {
        let n = d.create_node([Tag::View, Tag::Text, Tag::Text, field()][x % 4]); let text = (*n).kind == Tag::Text;
        let class = ["fb", "", "fb s", "h", "fb h", "s", "b"][y % 7]; let mut said = format!("n{} = {:?}", mine.len(), (*n).kind);
        if text { d.set_class_list(n, class); said += &format!(" .{class}"); if y % 7 > 0 || x % 3 > 0 { d.set_text(n, "w"); said += " w"; } } else if y % 4 == 0 { d.set_class_list(n, "fw"); said += " .fw"; }
        d.set_attr(n, "id", ID[z % 5]); said += &format!(" id={:?}", ID[z % 5]);
        match q % 6 { 0 if text && !app() => { d.set_attr(n, "for", ID[(q / 6) % 5]); said += &format!(" for={:?}", ID[(q / 6) % 5]) } 1 => { d.set_attr(n, "aria-labelledby", IDS[(q / 6) % 7]); d.set_attr(n, "role", Some("group")); said += &format!(" group by={:?}", IDS[(q / 6) % 7]) } 2 => { d.set_attr(n, "aria-invalid", Some("true")); d.set_attr(n, "aria-errormessage", IDS[(q / 6) % 7]); said += &format!(" error={:?}", IDS[(q / 6) % 7]) } 3 if text => { d.set_handlers(n, HANDLER_PRESS); said += " press" } 4 if !text => { d.set_attr(n, "role", Some("button")); said += " button" } _ => {} }
        let at = z % mine.len().max(1); let p = if y % 3 > 0 || mine.is_empty() { root } else { mine[at] };
        if q % 5 > 0 && !(*p).removed && (p == root || (*p).kind != field()) { d.insert_node(p, n, null_mut()); said += &if p == root { " in root".to_owned() } else { format!(" in n{at}") }; }
        mine.push(n); return said;
    }
    let at = x % mine.len(); let n = mine[at];
    if k == 29 { mine.swap_remove(at); Doc::release_node_async(n); return format!("release n{at} (the last one takes its number)"); }
    if (*n).removed { return "none".into(); }
    let text = (*n).kind == Tag::Text;
    macro_rules! set { ($a:expr, $v:expr) => {{ let (a, v) = ($a, $v); d.set_attr(n, a, v); format!("n{at} {a}={v:?}") }}; }
    match k {
        6..=9 => { let pa = y / 2 % mine.len(); let p = if y % 2 == 0 { root } else { mine[pa] }; if !(*p).removed && (p == root || (*p).kind != field()) && !inside(p, n) { let kids = (&(*p).children).iter().copied().filter(|&c| c != n && (*c).generated.is_none()).collect::<Vec<_>>(); let before = if z % 3 == 0 || kids.is_empty() { null_mut() } else { kids[z / 3 % kids.len()] }; d.insert_node(p, n, before); return format!("n{at} moves into {} before {:?}", if p == root { "root".into() } else { format!("n{pa}") }, mine.iter().position(|&m| m == before)); } "none".into() }
        10 | 11 => { let p = (*n).parent; if p.is_null() { return "none".into(); } d.remove_node(p, n); format!("n{at} leaves") }
        12..=14 => set!("id", ID[y % 5]),
        15 | 16 if text && !app() => set!(["for", "htmlFor"][usize::from(z % 4 == 0)], ID[y % 5]),
        17..=20 if text => { let w = ["x", "y y", "z", "", "w"][y % 5]; d.set_text(n, w); format!("n{at} text {w:?}") }
        21 => set!("aria-labelledby", IDS[y % 7]), 22 => set!("aria-errormessage", IDS[y % 7]),
        23 => { let c = ["", "fb", "gn", "hi", "fb gn", "up", "fb s", "h", "s", "b", "fw"][y % 11]; d.set_class_list(n, c); format!("n{at} class {c:?}") }
        24 => { let c = ["on", ""][y % 2]; d.set_class_list(root, c); format!("root class {c:?}") }
        25 => set!(["aria-hidden", "aria-label"][z % 2], [Some("true"), None, None][y % 3]),
        26 => { d.set_handlers(n, [HANDLER_PRESS, 0][y % 2]); format!("n{at} press {}", y % 2 == 0) }
        27 if z % 2 == 0 && !app() => set!("type", [Some("hidden"), None, Some("text")][y % 3]),
        27 => set!("role", [Some("button"), None, Some("group")][y % 3]),
        28 if y % 3 == 0 => { d.clear_children(n); format!("n{at} loses its children") }
        30 | 31 if y % 3 > 0 && (*n).kind == field() && shows(d, n) && !(*n).view.is_null() => { d.focus_node(n, false); format!("focus n{at}") }
        30 if y % 3 == 0 => { d.focus_node(null_mut(), false); "blur".into() }
        32 if (*n).kind == field() => set!("placeholder", [Some("p"), None][y % 2]),
        _ => "none".into(),
    }
}
/// The same elements in a new document, and where each one is there.
unsafe fn again(d: &MockDoc) -> (Box<MockDoc>, HashMap<*mut Node, *mut Node>) {
    unsafe fn copy(from: *mut Node, to: *mut Node, d: &mut MockDoc, at: &mut HashMap<*mut Node, *mut Node>) { for &old in &(*from).children { if (*old).generated.is_some() { continue; } let new = d.create_node((*old).kind); at.insert(old, new);
        d.set_handlers(new, (*old).handlers); let class = (*old).classes.join(" "); if !class.is_empty() { d.set_class_list(new, &class); } if (*old).id.is_some() { d.set_attr(new, "id", (*old).id.as_deref()); }
        for a in ["for", "htmlFor", "type", "aria-hidden", "aria-label", "role", "aria-labelledby", "aria-invalid", "aria-errormessage", "placeholder"] { if let Some(v) = (*old).get_attr(a) { d.set_attr(new, a, Some(v)); } }
        if let Some(c) = (*old).control.as_ref().filter(|c| !c.placeholder.is_empty()) { d.set_attr(new, "placeholder", Some(&c.placeholder)); }
        if let Some(t) = (*old).text.as_deref() { d.set_text(new, t); } copy(old, new, d, at); d.insert_node(to, new, null_mut()); } }
    let mut f = mock_doc(); f.load_stylesheet(CSS); let root = f.root; let c = (*d.root).classes.join(" "); if !c.is_empty() { f.set_class_list(root, &c); }
    let mut at = HashMap::new(); copy(d.root, root, &mut f, &mut at);
    f.commit(320., 480.);
    if let Some(&n) = at.get(&d.input.focused) { f.focus_node(n, false); f.commit(320., 480.); }
    (f, at)
}
/// What the host and the core have of `n`: name, other data of a screen reader, error, words, box.
unsafe fn fields(d: &MockDoc, n: *mut Node) -> [String; 6] {
    let view = d.host.views.get(&MockViewId((*n).view as usize)); let a = (*n).applied.a11y.as_ref(); let on = (*n).view_attached;
    let text = (*n).effective_view_kind() != 0;
    [view.and_then(|v| v.a11y.as_ref()).map(|a| a.label.clone()).unwrap_or_default(), a.map(|a| format!("{} {} {}", a.role, a.flags, a.heading_level)).unwrap_or_default(), a.map(|a| a.error.clone()).unwrap_or_default(),
     if on && text { view.and_then(|v| v.text_runs.as_ref()).map(|r| r.runs.iter().map(|r| r.text.as_str()).collect::<String>()).unwrap_or_default() } else { String::new() },
     if on { format!("{:?}", d.node_rect(n)) } else { String::new() }, format!("{on}")]
}
const FIELD: [&str; 6] = ["name", "flags", "error", "words", "box", "view"];
/// Every wrong field: "commit/element/field", and the values.
unsafe fn play(ops: &[Op], lines: Option<&mut dyn Write>, seed: u64, count: &mut BTreeMap<String, usize>) -> Vec<(String, String)> {
    let mut d = page_doc(); if ops.first().is_some_and(|o| o[4] % 4 > 0) { d.load_stylesheet(CSS); } else { d.load_stylesheet(".none{}"); }
    let css = ops.first().is_some_and(|o| o[4] % 4 > 0);
    let (mut mine, mut wrong, mut told) = (vec![], vec![], String::new());
    let mut had: HashMap<MockViewId, (String, String)> = HashMap::new(); let mut last: HashMap<String, String> = HashMap::new(); let (mut ios, mut missed): (HashMap<MockViewId, String>, std::collections::HashSet<usize>) = Default::default(); let mut empty: std::collections::HashSet<usize> = Default::default();
    for (i, o) in ops.iter().enumerate() {
        one(&mut d, &mut mine, o);
        if !(o[3] % 7 < 3 || i + 1 == ops.len()) { continue; }
        if o[2] % 2 == 0 { d.drain_release_queue(); }
        d.commit(320., 480.);
        if (*d.root).dirty != 0 { wrong.push((format!("{i}/-/dirty"), "work is left after a commit".into())); }
        // Each call of this update. `n`: a new name or other data. `s`: the host had just that, also the error.
        let (mut kinds, mut times) = (BTreeMap::<String, usize>::new(), HashMap::<MockViewId, usize>::new());
        let mut all = HashMap::new(); nodes(d.root, &mut all); for &n in &mine { all.insert((*n).view as usize, n); }
        for c in std::mem::take(&mut d.host.calls) { if std::env::var_os("RV_LOG").is_some() { println!("CALL {i} {c:?}"); } let name = match &c {
                HostCall::SetA11y { view, a11y } => { if a11y.label.is_empty() { ios.entry(*view).or_default(); } else { ios.insert(*view, a11y.label.clone()); } if format!("{a11y:?}") == "OwnedA11y { role: 0, heading_level: 0, flags: 0, label: \"\", value: \"\", test_id: \"\", hint: \"\" }" { empty.insert(view.0); if all.get(&view.0).is_some_and(|&n| (*n).kind == Tag::View) { *kinds.entry("EmptyView".into()).or_default() += 1; } } else { empty.remove(&view.0); }
                    if all.get(&view.0).is_some_and(|&n| d.is_connected(n) && !shows(&d, n)) { *kinds.entry("HiddenA11y".into()).or_default() += 1; }
                    let error = all.get(&view.0).and_then(|&n| (*n).applied.a11y.as_ref()).map(|a| a.error.clone()).unwrap_or_default(); let now = (format!("{a11y:?}"), error); *times.entry(*view).or_default() += 1; let same = had.get(view) == Some(&now); had.insert(*view, now); if same { "A11ySame".into() } else { "A11yNew".into() } }
                c => { let text = format!("{c:?}"); let name = text.split(|c: char| !c.is_alphanumeric()).next().unwrap().to_owned(); if ["SetVisual", "SetControl", "SetText", "SetHandlers", "SetFrame"].contains(&name.as_str()) { let key = text.split(')').next().unwrap().to_owned(); if last.insert(key, text.clone()) == Some(text) { format!("Same{name}") } else { name } } else { name } } };
            if name != "MeasureText" && name != "OnCommitEnd" { *kinds.entry(name).or_default() += 1; } }
        for k in kinds.keys().filter(|k| k.contains("Same")) { wrong.push((format!("{i}/-/{k}"), "the host has just this".into())); }
        if kinds.contains_key("A11ySame") { *count.entry("the host got the data that it had".into()).or_default() += 1; }
        let twice = times.values().filter(|&&n| n > 1).count(); if twice > 0 { *count.entry("an element heard twice in one update".into()).or_default() += 1; kinds.insert("TWICE".into(), twice); }
        told += &format!("{i}:{} ", kinds.iter().map(|(k, n)| format!("{k}={n}")).collect::<Vec<_>>().join(","));
        d.commit(320., 480.); let idle = d.host.calls.iter().filter(|c| !matches!(c, HostCall::OnCommitEnd)).count(); if idle > 0 { wrong.push((format!("{i}/-/idle"), format!("a commit with nothing to do calls the host {idle} times"))); } d.host.calls.clear();
        if !css { continue; }
        let (f, at) = again(&d);
        for (k, &n) in mine.iter().enumerate() { if !shows(&d, n) || (*n).applied.a11y.is_none() { continue; } let Some(&m) = at.get(&n) else { continue };
            *count.entry("elements compared".into()).or_default() += 1;
            let (a, b) = (fields(&d, n), fields(&f, m));
            let own = (*n).view_attached || (*m).view_attached; let tag = if own { "" } else { "-inline" };
            if a[0] != b[0] { missed.insert(n as usize); } if missed.contains(&(n as usize)) { wrong.push((format!("{i}/{k}/missed"), "its name was wrong at a commit before".into())); }
            if (*n).kind == Tag::Switch && own { let have = ios.get(&MockViewId((*n).view as usize)).cloned().unwrap_or_default(); if have != b[0] { wrong.push((format!("{i}/{k}/ios"), format!("UIKit reads {have:?}, a new page {:?}", b[0]))); } }
            for j in 0..6 { if a[j] != b[j] { wrong.push((format!("{i}/{k}/{}{tag}", FIELD[j]), format!("has {:?}, a new page {:?}", a[j], b[j]))); } }
            let now = compute_applied_a11y(n); let have = (*n).applied.a11y.as_ref().unwrap();
            if *have != now { wrong.push((format!("{i}/{k}/search{tag}"), format!("table {have:?}, search of the page {now:?}"))); } }
    }
    let mut all = HashMap::new(); nodes(d.root, &mut all); let now = all.iter().filter(|(v, n)| empty.contains(v) && (***n).kind == Tag::View && (***n).view_attached).count(); if now > 0 { told += &format!("end:EmptyNow={now}"); }
    if let Some(w) = lines { writeln!(w, "{seed}\t{}\t{told}", wrong.iter().map(|w| w.0.as_str()).collect::<Vec<_>>().join(" ")).unwrap(); }
    wrong
}
fn safe(ops: &[Op], lines: Option<&mut dyn Write>, seed: u64, count: &mut BTreeMap<String, usize>) -> Vec<(String, String)> { catch_unwind(AssertUnwindSafe(|| unsafe { play(ops, lines, seed, count) })).unwrap_or_else(|e| vec![("-/-/PANIC".into(), e.downcast_ref::<String>().cloned().or_else(|| e.downcast_ref::<&str>().map(|s| (*s).to_owned())).unwrap_or_default())]) }
unsafe fn words(ops: &[Op]) -> String { let mut d = page_doc(); d.load_stylesheet(CSS); let (mut mine, mut out) = (vec![], vec![]); for (i, o) in ops.iter().enumerate() { out.push(one(&mut d, &mut mine, o)); if o[3] % 7 < 3 || i + 1 == ops.len() { if o[2] % 2 == 0 { d.drain_release_queue(); } d.commit(320., 480.); out.push("COMMIT".into()); } } out.join("; ") }
fn ops_of(seed: u64) -> Vec<Op> { let mut r = Dice(seed ^ 0x2031_0101); (0..30).map(|_| std::array::from_fn(|_| r.roll())).collect() }
fn smaller(mut small: Vec<Op>, field: &str) -> Vec<Op> { let mut none = BTreeMap::new(); let mut bad = |ops: &[Op]| safe(ops, None, 0, &mut none).iter().any(|w| w.0.rsplit('/').next() == Some(field)); for _ in 0..3 { let mut i = small.len(); while i > 0 { i -= 1; let mut less = small.clone(); less.remove(i); if !less.is_empty() && bad(&less) { small = less; i = i.min(small.len()); } } } small }
fn from_env(name: &str, or: u64) -> u64 { std::env::var(name).ok().and_then(|r| r.parse().ok()).unwrap_or(or) }
#[test]
fn rv_rand() {
    std::panic::set_hook(Box::new(|_| {}));
    let (from, rounds, shrink) = (from_env("RV_FROM", 0), from_env("RV_ROUNDS", 1000), from_env("RV_SHRINK", 0));
    let mut lines = std::env::var("RV_LINES").ok().map(|p| std::io::BufWriter::new(std::fs::File::create(p).unwrap()));
    let (mut count, mut bad, mut kinds) = (BTreeMap::new(), 0, BTreeMap::<String, usize>::new());
    for seed in from..from + rounds {
        let ops = ops_of(seed); let wrong = safe(&ops, lines.as_mut().map(|w| w as &mut dyn Write), seed, &mut count);
        if wrong.is_empty() { continue; } bad += 1;
        if wrong[0].0.ends_with("PANIC") { if let Some(w) = lines.as_mut() { writeln!(w, "{seed}\t-/-/PANIC\t").unwrap(); } }
        let mut fields: Vec<&str> = wrong.iter().map(|w| w.0.rsplit('/').next().unwrap()).collect(); fields.sort(); fields.dedup();
        for f in fields { if f == "missed" { continue; } *kinds.entry(f.into()).or_default() += 1; if bad <= shrink { let small = smaller(ops.clone(), f); let why = safe(&small, None, 0, &mut BTreeMap::new()).into_iter().find(|w| w.0.rsplit('/').next() == Some(f)); println!("SMALL {seed} {f} [{}] {why:?} | {small:?}", unsafe { words(&small) }); } }
    }
    println!("RAND from {from} rounds {rounds}, seeds with a wrong field {bad}, seeds by field {kinds:?}, {count:?}");
}
/// The lines `SMALL ... | ops` of another run: what is wrong here.
#[test]
fn replay() { let Ok(file) = std::env::var("RV_REPLAY") else { return }; std::panic::set_hook(Box::new(|_| {}));
    for l in std::fs::read_to_string(file).unwrap().lines().filter(|l| l.starts_with("SMALL")) { let ops: Vec<Op> = l.rsplit(" | ").next().unwrap().trim_matches(['[', ']']).split("], [").map(|o| { let v: Vec<usize> = o.split(", ").map(|x| x.parse().unwrap()).collect(); v.try_into().unwrap() }).collect();
        let field = l.split(' ').nth(2).unwrap(); let w = safe(&ops, None, 0, &mut BTreeMap::new()); println!("REPLAY {} {field} {}: {:?}", l.split(' ').nth(1).unwrap(), if w.iter().any(|w| w.0.rsplit('/').next() == Some(field)) { "WRONG TOO" } else { "RIGHT" }, w.iter().find(|w| w.0.rsplit('/').next() == Some(field))); } }
/// RV_TRACE: seeds. What each switch of these pages gets at each commit, and the changes.
#[test]
fn trace() { let Ok(seeds) = std::env::var("RV_TRACE") else { return }; for seed in seeds.split(',').map(|s| s.parse::<u64>().unwrap()) { unsafe {
    let ops = ops_of(seed); let mut d = page_doc(); if ops[0][4] % 4 > 0 { d.load_stylesheet(CSS); } else { d.load_stylesheet(".none{}"); } let mut mine = vec![]; let mut ios: HashMap<usize, String> = HashMap::new(); let mut names: HashMap<*mut Node, String> = HashMap::new();
    for (i, o) in ops.iter().enumerate() { let said = one(&mut d, &mut mine, o); println!("TRACE {seed} {i} {said}"); if !(o[3] % 7 < 3 || i + 1 == ops.len()) { continue; } if o[2] % 2 == 0 { d.drain_release_queue(); } d.commit(320., 480.);
        let mut sent: HashMap<usize, Vec<String>> = HashMap::new(); for c in std::mem::take(&mut d.host.calls) { if let HostCall::SetA11y { view, a11y } = c { sent.entry(view.0).or_default().push(a11y.label.clone()); let e = ios.entry(view.0).or_default(); if !a11y.label.is_empty() { *e = a11y.label.clone(); } } }
        let (f, at) = again(&d); for (k, &n) in mine.iter().enumerate() { if (*n).kind != Tag::Switch { continue; } let v = (*n).view as usize; let fresh = at.get(&n).map(|&m| compute_applied_a11y(m).label); let now = format!("sent {:?} UIKit {:?} fresh {fresh:?} in page {} shown {} attached {}", sent.get(&v), ios.get(&v), d.is_connected(n), shows(&d, n), (*n).view_attached); if names.insert(n, now.clone()).as_ref() != Some(&now) { println!("TRACE {seed} {i}    n{k}: {now}"); } } let _ = &f; } } } }
/// RV_ONE: "seed:field,...". The smallest changes with this wrong field.
#[test]
fn one_seed() { let Ok(list) = std::env::var("RV_ONE") else { return }; std::panic::set_hook(Box::new(|_| {})); for l in list.split(',') { let (seed, f) = l.split_once(':').unwrap(); let ops = ops_of(seed.parse().unwrap()); let small = smaller(ops, f); let why = safe(&small, None, 0, &mut BTreeMap::new()); println!("SMALL {seed} {f} [{}] {why:?} | {small:?}", unsafe { words(&small) }); } }
/// RV_OPS: one list of changes, or `seed N`. Prints the line of `RV_LINES` for it, with RV_LOG each host call, and the changes in words.
#[test]
fn one_list() { let Ok(o) = std::env::var("RV_OPS") else { return }; std::panic::set_hook(Box::new(|_| {})); let ops: Vec<Op> = if let Some(s) = o.strip_prefix("seed ") { ops_of(s.parse().unwrap()) } else { o.trim_matches(['[', ']']).split("],[").map(|o| { let v: Vec<usize> = o.split(',').map(|x| x.parse().unwrap()).collect(); v.try_into().unwrap() }).collect() };
    println!("OPS {}", format!("{ops:?}").replace(' ', "")); let mut out = vec![]; let w = safe(&ops, Some(&mut out as &mut dyn Write), 0, &mut BTreeMap::new()); println!("LINE {}", String::from_utf8(out).unwrap().trim_end()); for (k, v) in w { println!("WRONG {k} {v}"); } println!("WORDS {}", unsafe { words(&ops) }); }
