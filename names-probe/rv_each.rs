//! Review probe of the table of ids: random changes in one commit, by pointer only. A debug build compares each look-up with a search of the page. Not for merging.
#![allow(unsafe_op_in_unsafe_fn, dangerous_implicit_autorefs)]
mod support;
use bake_core::{a11y::{compute_applied_a11y, inline_accessibility}, node::Node, style_keys::HANDLER_PRESS, tags::{DISPLAY_NONE, Tag}};
use bake_host::MockViewId;
use std::{collections::BTreeMap, ptr::null_mut};
use support::{MockDoc, mock_doc};
const CSS: &str = ".fb{width:200px;height:20px}.gn{display:none}.fx{display:flex}.hi{visibility:hidden}.up{text-transform:uppercase}.on .s::after{content:'!'}.on .h{display:none}";
fn sheet() -> String { if std::env::var("RV_GEN").is_ok() { format!("{CSS}.b::before{{content:'B'}}.d::after{{content:''}}.on .b::before{{content:none}}{}", if std::env::var("RV_GEN").is_ok_and(|g| g == "show") { ".c::before{content:'C'}" } else { "" }) } else { CSS.into() } }
fn flex() -> bool { std::env::var("RV_FLEX").is_ok_and(|v| v == "1") }
/// Only what the build checks of the renderers take: no `for`, `htmlFor` or `type`, no press on a field. The same random numbers.
fn app() -> bool { std::env::var("RV_APP").is_ok_and(|v| v == "1") }
type Op = [usize; 5];
struct Dice(u64);
impl Dice { fn roll(&mut self) -> usize { self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407); (self.0 >> 33) as usize } }
unsafe fn inside(n: *mut Node, what: *mut Node) -> bool { let mut c = n; while !c.is_null() { if c == what { return true; } c = (*c).parent; } false }
unsafe fn seen(d: &MockDoc, n: *mut Node) -> bool { if !d.is_connected(n) || (*n).view.is_null() || (*n).applied.a11y.is_none() { return false; } let mut c = n; while !c.is_null() { if (*c).computed.display == DISPLAY_NONE { return false; } c = (*c).parent; } true }
const ID: [Option<&str>; 5] = [Some("a"), Some("b"), Some("c"), None, Some("a")];
const IDS: [Option<&str>; 7] = [Some("a"), Some("b"), Some("c"), Some("a b"), Some("c a"), Some("a a"), None];
/// The box that holds everything. An app cannot give a class to the root of the page, so `on` goes here.
unsafe fn page(d: &MockDoc) -> *mut Node { (&(*d.root).children)[0] }
unsafe fn one(d: &mut MockDoc, mine: &mut Vec<*mut Node>, o: &Op) -> &'static str {
    let root = page(d);
    let [k, x, y, z, q] = *o;
    let k = k % 30;
    if mine.is_empty() || k < 6 {
        let n = d.create_node([Tag::View, Tag::Text, Tag::Text, Tag::TextInput][x % 4]);
        if (*n).kind == Tag::Text { d.set_class_list(n, ["fb", "", "fb s", "h", "fb h"][y % 5]); if y % 7 > 0 { d.set_text(n, "w"); } }
        d.set_attr(n, "id", ID[z % 5]);
        match q % 6 { 0 if (*n).kind == Tag::Text && app() => {} 0 if (*n).kind == Tag::Text => d.set_attr(n, "for", ID[(q / 6) % 5]), 1 => { d.set_attr(n, "aria-labelledby", IDS[(q / 6) % 7]); d.set_attr(n, "role", Some("group")) } 2 => { d.set_attr(n, "aria-invalid", Some("true")); d.set_attr(n, "aria-errormessage", IDS[(q / 6) % 7]) } 3 if (*n).kind == Tag::Text => d.set_handlers(n, HANDLER_PRESS), _ => {} }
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
        15 | 16 => { if (*n).kind == Tag::Text && !app() { d.set_attr(n, ["for", "htmlFor"][usize::from(z % 4 == 0)], ID[y % 5]); } "for" }
        17..=20 => { if (*n).kind == Tag::Text { d.set_text(n, ["x", "y y", "z", "", "w"][y % 5]); } "text" }
        21 => { d.set_attr(n, "aria-labelledby", IDS[y % 7]); "labelledby" }
        22 => { d.set_attr(n, "aria-errormessage", IDS[y % 7]); "errormessage" }
        23 => { if flex() { d.set_class_list(n, ["", "fb", "gn", "hi", "fb gn", "up", "fb s", "h", "fx", "fx fb"][y % 10]) } else { d.set_class_list(n, ["", "fb", "gn", "hi", "fb gn", "up", "fb s", "h"][y % 8]) } "class" }
        24 => { d.set_attr(root, "class", [Some("on"), None][y % 2]); "page class" }
        25 => { d.set_attr(n, ["aria-hidden", "aria-label"][z % 2], [Some("true"), None, None][y % 3]); "aria" }
        26 => { if !app() || (*n).kind != Tag::TextInput { d.set_handlers(n, [HANDLER_PRESS, 0][y % 2]); } "press" }
        27 => { if z % 2 == 0 { if !app() { d.set_attr(n, "type", [Some("hidden"), None, Some("text")][y % 3]); } "type" } else { d.set_attr(n, "role", [Some("button"), None, Some("group")][y % 3]); "role" } }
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
        if let Some(c) = (*o).control.as_ref().filter(|_| (*o).kind == Tag::TextInput) { if !c.placeholder.is_empty() { d.set_attr(n, "placeholder", Some(&c.placeholder)); } if !c.value.is_empty() { d.set_attr(n, "value", Some(&c.value)); } }
        d.set_attr(n, "aria-labelledby", (*o).a11y.labelled_by.as_deref());
        d.set_attr(n, "aria-errormessage", (*o).a11y.error_message.as_deref());
        d.set_attr(n, "aria-label", (*o).a11y.label.as_deref());
        if (*o).a11y.hidden { d.set_attr(n, "aria-hidden", Some("true")); }
        if (*o).a11y.invalid { d.set_attr(n, "aria-invalid", Some("true")); }
        if let Some(t) = (*o).text.as_deref() { d.set_text(n, t); }
        copy(o, d, n, pairs);
        d.insert_node(to, n, null_mut());
    }
}
thread_local! { static SHOWN: std::cell::Cell<*mut Node> = const { std::cell::Cell::new(null_mut()) }; }
thread_local! { static RULE: std::cell::Cell<(usize, usize, usize, usize)> = const { std::cell::Cell::new((0, 0, 0, 0)) }; }
/// The boxes that say "something below changed" while one above them does not.
unsafe fn broken(n: *const Node, clean_above: bool) -> (usize, usize) {
    let has = (*n).dirty & (1 << 8) != 0;
    (*n).children.iter().map(|&c| broken(c, clean_above || !has)).fold((1, usize::from(has && clean_above)), |a, b| (a.0 + b.0, a.1 + b.1))
}
unsafe fn commit_and_check(d: &mut MockDoc) {
    d.commit(320., 480.);
    let ((boxes, wrong), had) = (broken(d.root, false), RULE.get());
    RULE.set((had.0 + 1, had.1 + boxes, had.2 + usize::from(wrong > 0), had.3 + wrong));
}
/// JSON without what names one document only: the keys of its nodes and of its views.
fn plain(json: &str) -> String {
    fn strip(v: &mut serde_json::Value) { match v { serde_json::Value::Object(m) => { m.retain(|k, _| !k.to_lowercase().contains("key")); m.values_mut().for_each(strip) } serde_json::Value::Array(a) => a.iter_mut().for_each(strip), _ => {} } }
    if json.is_empty() { return String::new(); }
    let mut v: serde_json::Value = serde_json::from_str(json).unwrap(); strip(&mut v); v.to_string()
}
unsafe fn in_text(n: *mut Node) -> bool { let mut c = (*n).parent; while !c.is_null() { if (*c).kind == Tag::Text { return true; } c = (*c).parent; } false }
fn find(t: &bake_core::a11y::AxNodeSnapshot, key: u64) -> Option<String> { if t.node_key == key { return Some(format!("{} | {} | {} | {} | {}", t.role.aria_name(), t.label, t.value, t.text, t.hint)); } t.children.iter().find_map(|c| find(c, key)) }
/// Writes the new page and the name of each element in it: another commit has the same page under the same seed and step.
unsafe fn new_page(to: &str, css: bool, seed: u64, at: usize, class: &str, pairs: &[(*mut Node, *mut Node)]) {
    use std::io::Write;
    thread_local! { static OUT: std::cell::RefCell<Option<std::io::BufWriter<std::fs::File>>> = const { std::cell::RefCell::new(None) }; }
    let nodes: Vec<serde_json::Value> = pairs.iter().map(|&(_, n)| {
        let parent = pairs.iter().position(|p| p.1 == (*n).parent).map_or(-1, |at| at as i64);
        let attrs: BTreeMap<&str, String> = ["id", "for", "htmlFor", "type", "role"].into_iter().filter_map(|a| if a == "id" { (*n).id.as_deref().map(|v| (a, v.to_string())) } else { (*n).get_attr(a).map(|v| (a, v.to_string())) })
            .chain([("aria-labelledby", (*n).a11y.labelled_by.as_deref()), ("aria-errormessage", (*n).a11y.error_message.as_deref()), ("aria-label", (*n).a11y.label.as_deref()), ("aria-hidden", (*n).a11y.hidden.then_some("true")), ("aria-invalid", (*n).a11y.invalid.then_some("true"))].into_iter().filter_map(|(a, v)| v.map(|v| (a, v.to_string()))))
            .chain((*n).control.iter().filter(|_| (*n).kind == Tag::TextInput).flat_map(|c| [("placeholder", c.placeholder.clone()), ("value", c.value.clone())]).filter(|(_, v)| !v.is_empty())).collect();
        serde_json::json!([parent, format!("{:?}", (*n).kind), (*n).classes.join(" "), (*n).text.as_deref(), (*n).handlers & HANDLER_PRESS != 0, attrs])
    }).collect();
    let names: Vec<String> = pairs.iter().map(|&(_, n)| compute_applied_a11y(n).label).collect();
    OUT.with_borrow_mut(|out| {
        let out = out.get_or_insert_with(|| { let mut file = std::io::BufWriter::new(std::fs::File::create(to).unwrap()); writeln!(file, "{}", serde_json::json!({ "sheet": sheet() })).unwrap(); file });
        writeln!(out, "{}\t{}", serde_json::json!([seed, at, css, class, nodes]), serde_json::json!(names)).unwrap();
        out.flush().unwrap();
    });
}
/// Compares `d` with a new page of the same content. `W`: wrong. `O`: only the old comparison calls it wrong.
unsafe fn look(d: &mut MockDoc, css: bool, all: &[*mut Node], seed: u64, at: usize, cal: &str, count: &mut BTreeMap<String, usize>) -> bool {
    let mut new = mock_doc();
    if css { new.load_stylesheet(&sheet()); }
    let (root, mut pairs) = (new.root, vec![]);
    if !(*d.root).classes.is_empty() { new.set_attr(root, "class", Some(&(*d.root).classes.join(" "))); }
    copy(d.root, &mut new, root, &mut pairs);
    new.commit(320., 480.);
    if let Ok(to) = std::env::var("RV_NEWPAGES") { new_page(&to, css, seed, at, &(*d.root).classes.join(" "), &pairs); }
    let mut hurt = null_mut();
    if cal == "page" && let Some(&(n, _)) = pairs.iter().find(|p| seen(d, p.0) && (*p.0).view_attached) { (*n).applied.a11y.as_mut().unwrap().label = "XX".into(); hurt = n; }
    if cal == "inside" {
        let all_out = |d: &MockDoc| { let mut v = vec![plain(&d.a11y_json())]; v.extend(pairs.iter().map(|p| plain(&inline_accessibility(p.0, std::ptr::null())))); v };
        for &(n, _) in pairs.iter().filter(|p| seen(d, p.0) && !(*p.0).view_attached && in_text(p.0) && (*p.0).kind == Tag::Text && (*p.0).text.is_some()) {
            let entry = d.a11y_snapshot().as_ref().and_then(|t| find(t, n as u64)).is_some();
            let (before, old) = (all_out(d), (*n).a11y.label.take());
            (*n).a11y.label = Some("XX".into());
            if entry { hurt = n; break; }
            let who = all.iter().rposition(|&m| m == n).unwrap();
            let mut c = n; let mut hidden = false; while !c.is_null() { hidden |= (*c).a11y.hidden || (*c).computed.is_hidden(); c = (*c).parent; }
            println!("SKIP {seed} {at} {who} hidden_here_or_around={hidden} {}", if before == all_out(d) { "no output changes" } else { "OUTPUT CHANGES" });
            (*n).a11y.label = old;
        }
    }
    let off = |n: *mut Node| { let mut c = n; while !c.is_null() { if (*c).computed.display == DISPLAY_NONE { return true; } c = (*c).parent; } false };
    let mut planted = null_mut();
    // a: the view of a ::before is on the page here, and a new page has none, while its parent shows.
    if cal == "stays" && let Some((o, c)) = pairs.iter().filter(|p| !off(p.0)).flat_map(|p| (&(*p.0).children).iter().zip(&(*p.1).children).map(|(&a, &b)| (a, b)).filter(|(a, b)| (**a).generated.is_some() && (**a).view_attached && (**b).view_attached).collect::<Vec<_>>()).next() { (*c).view_attached = false; planted = o; }
    // b: an element was hidden, changed and shown, and its ::before has the words from before, in the page or at the host only.
    let again = SHOWN.take();
    if cal.starts_with("old words") && !again.is_null() && !off(again) && let Some(&c) = (&(*again).children).iter().find(|&&c| (*c).generated.is_some() && (*c).text.as_deref() == Some("C")) {
        if cal == "old words in the page" { (*c).text = Some("B".into()); planted = c; }
        else if (*c).view_attached && let Some(runs) = d.host.views.get_mut(&MockViewId((*c).view as usize)).and_then(|v| v.text_runs.as_mut()) && let Some(run) = runs.runs.first_mut() { run.text = "B".into(); planted = c; }
    }
    let (mine, theirs) = (d.a11y_snapshot(), new.a11y_snapshot());
    let name = |n: *mut Node| all.iter().rposition(|&m| m == n).map_or("page-box".to_owned(), |i| i.to_string());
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
    let hidden = |n: *mut Node| { let mut c = n; while !c.is_null() { if (*c).computed.display == DISPLAY_NONE { return true; } c = (*c).parent; } false };
    for &(o, n) in pairs.iter().chain([&(d.root, root)]) {
        *count.entry("LOOKED generated boxes inside a hidden element, view still linked".into()).or_default() += (&(*o).children).iter().filter(|&&c| (*c).generated.is_some() && (*c).view_attached && hidden(c)).count();
        let boxes = |n: *mut Node, t: &Option<bake_core::a11y::AxNodeSnapshot>, host: &bake_host::MockHostConfig| -> Vec<String> {
            (&(*n).children).iter().filter(|&&c| (*c).generated.is_some()).map(|&c| {
                // As `seen` for an element: the host keeps what is inside a hidden element together, off the page.
                let page = (*c).view_attached && !hidden(c);
                let told = if page { host.views.get(&MockViewId((*c).view as usize)).and_then(|v| v.a11y.as_ref()).map(|a| (a.role, a.heading_level, a.flags, a.label.clone(), a.value.clone(), a.test_id.clone(), a.hint.clone())).or(Some(Default::default())) } else { None };
                format!("{:?} {:?} entry {:?} view {page} has {:?} told {told:?}", (*c).generated, (*c).text, t.as_ref().and_then(|t| find(t, c as u64)), if page { (*c).applied.a11y.as_ref() } else { None })
            }).collect()
        };
        let (was, now) = (boxes(o, &mine, &d.host), boxes(n, &theirs, &new.host));
        // The rule from before: it also counted a view that nobody sees. `B`: a line that only that rule gave.
        if was == now { let raw = |n: *mut Node| (&(*n).children).iter().filter(|&&c| (*c).generated.is_some()).map(|&c| (*c).view_attached).collect::<Vec<_>>(); if raw(o) != raw(n) && !any_view { println!("B {seed} {at} {}", if o == d.root { "page".into() } else { name(o) }); } }
        *count.entry("LOOKED generated boxes".into()).or_default() += was.len();
        if was.iter().any(|b| !b.contains("entry None")) { *count.entry("LOOKED generated boxes with an entry".into()).or_default() += 1; }
        if was != now {
            let who = if o == d.root { "page".into() } else { name(o) };
            // The view of an element that stays, as above, keeps its boxes too.
            if any_view { println!("V {seed} {at} {who} boxes of a page where a view stays"); *count.entry("CLASS boxes, a view stays".into()).or_default() += 1; }
            else { wrong = true; println!("W {seed} {at} {who} boxes {was:?} new {now:?}"); }
        }
    }
    // The words that the host draws, of each element and each generated box that shows.
    let words = |n: *mut Node, host: &bake_host::MockHostConfig| if (*n).view_attached && !off(n) && !(*n).view.is_null() { host.views.get(&MockViewId((*n).view as usize)).and_then(|v| v.text_runs.as_ref()).map(|t| t.runs.iter().map(|r| r.text.clone()).collect::<String>()).filter(|t| !t.is_empty()) } else { None };
    for &(o, n) in &pairs {
        let all_of = |n: *mut Node, host: &bake_host::MockHostConfig| std::iter::once(words(n, host)).chain((&(*n).children).iter().filter(|&&c| (*c).generated.is_some()).map(|&c| words(c, host))).collect::<Vec<_>>();
        let (was, now) = (all_of(o, &d.host), all_of(n, &new.host));
        *count.entry("LOOKED words at the host".into()).or_default() += was.iter().flatten().count();
        if was != now && !any_view { wrong = true; println!("W {seed} {at} {} host words {was:?} new {now:?}", name(o)); }
    }
    if !planted.is_null() { println!("CAL {cal} {seed} {at} {}", if wrong { "found" } else { "MISSED" }); return true; }
    // `P`: a place or a size differs from the new page. `strict`: nothing else does. Whether that is an old defect, only the same line of main can tell: `places.py` compares both.
    let parts = |t: &str| { let (mut rects, mut others, mut rest) = (vec![], String::new(), t.to_owned()); while let Some(i) = rest.find("\"rect\":[") { let end = i + rest[i..].find(']').unwrap() + 1; others.push_str(&rest[..i]); rects.push(rest[i..end].to_owned()); rest = rest[end..].to_owned(); } (rects, others + &rest) };
    let (had, want) = (parts(&plain(&d.a11y_json())), parts(&plain(&new.a11y_json())));
    if had.0 != want.0 {
        let strict = had.1 == want.1 && !wrong && !any_view;
        let mut kinds = BTreeMap::new(); for c in &d.host.calls { *kinds.entry(format!("{c:?}").split([' ', '{', '(']).next().unwrap().to_owned()).or_insert(0) += 1; }
        let repaired = strict && { d.commit(321., 480.); d.commit(320., 480.); plain(&d.a11y_json()) == plain(&new.a11y_json()) };
        println!("P {seed} {at} strict {strict} repaired {repaired} stays {any_view} names {} {}", had.1 == want.1 && !wrong, kinds.iter().map(|(k, n)| format!("{k}={n}")).collect::<Vec<_>>().join(","));
        if strict { return true; }
    }
    d.host.calls.clear();
    // What only an `.on ...` rule can do: `.h` is hidden, `.s` has an `::after`, `.b` has lost its `::before`.
    let has = |n: *mut Node, class: &str| (*n).classes.iter().any(|c| c == class);
    let under = |n: *mut Node| { let mut c = (*n).parent; while !c.is_null() { if has(c, "on") { return true; } c = (*c).parent; } false };
    let boxes = |n: *mut Node| (&(*n).children).iter().filter(|&&c| (*c).generated.is_some()).count();
    let (mut hides, mut after, mut before) = (false, false, false);
    for &(o, _) in &pairs { if !under(o) { continue; }
        hides |= has(o, "h") && !has(o, "gn") && (*o).computed.display == DISPLAY_NONE;
        after |= has(o, "s") && !has(o, "d") && !has(o, "b") && boxes(o) > 0;
        before |= css && has(o, "b") && !has(o, "d") && !has(o, "s") && (*o).computed.display != DISPLAY_NONE && boxes(o) == 0; }
    for (what, is) in [("ON hides an element", hides), ("ON adds an ::after", after), ("ON takes a ::before away", before), ("ON pages with any of these", hides || after || before)] { if is { *count.entry(what.into()).or_default() += 1; } }
    if !any_view && plain(&d.a11y_json()) != plain(&new.a11y_json()) { wrong = true; println!("W {seed} {at} - whole accessibility tree"); if std::env::var("RV_SHOW").is_ok() { println!("MINE {}\nNEW {}", plain(&d.a11y_json()), plain(&new.a11y_json())); } }
    if !hurt.is_null() { println!("CAL {cal} {seed} {at} {} {}", name(hurt), if wrong { "found" } else { "MISSED" }); return true; }
    false
}
unsafe fn tree(n: *mut Node, mine: &[*mut Node], deep: usize) {
    let a = (*n).applied.a11y.as_ref();
    println!("{:deep$}#{:?} {:?} id={:?} for={:?} lb={:?} em={:?} inv={} h={} role={:?} cls={:?} text={:?} | has {:?} {:?} flags {:?} | dirty {} att {}", "", mine.iter().position(|&m| m == n), (*n).kind, (*n).id, (*n).get_attr("for").or((*n).get_attr("htmlFor")), (*n).a11y.labelled_by, (*n).a11y.error_message, (*n).a11y.invalid, (*n).handlers, (*n).a11y.role_override, (*n).classes, (*n).text, a.map(|a| a.label.clone()), a.map(|a| a.error.clone()), a.map(|a| a.flags), (*n).dirty, (*n).view_attached);
    for &c in &(*n).children { tree(c, mine, deep + 2); }
}
unsafe fn kinds_of(n: *mut Node, mine: &[*mut Node], deep: usize) {
    println!("{:deep$}#{:?} {:?} cls={:?} text={:?} display {} | kind {} sent as {:?}, words sent {}, view {} attached {} dirty {}", "", mine.iter().position(|&m| m == n), (*n).kind, (*n).classes, (*n).text, (*n).computed.display, (*n).effective_view_kind(), (*n).applied.view_kind, (*n).applied.text_applied, !(*n).view.is_null(), (*n).view_attached, (*n).dirty);
    for &c in &(*n).children { kinds_of(c, mine, deep + 2); }
}
unsafe fn deep(n: *mut Node, out: &mut Vec<*mut Node>) { for &c in &(*n).children { out.push(c); deep(c, out); } }
#[test]
fn rv_final() { unsafe {
    let env = |n: &str| std::env::var(n).unwrap_or_default();
    let (from, rounds, cal) = (env("RV_FROM").parse::<u64>().unwrap(), env("RV_ROUNDS").parse::<u64>().unwrap(), env("RV_CAL"));
    let (mut count, mut kinds) = (BTreeMap::new(), BTreeMap::new());
    static AT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    std::panic::set_hook(Box::new(|info| println!("PANIC seed {} {info}", AT.load(std::sync::atomic::Ordering::Relaxed))));
    for seed in from..from + rounds {
        AT.store(seed, std::sync::atomic::Ordering::Relaxed);
        *count.entry("ROUNDS".to_string()).or_default() += 1;
        let mut r = Dice(seed ^ 0x2029_0101);
        let ops: Vec<Op> = (0..30).map(|_| std::array::from_fn(|_| r.roll())).collect();
        let css = ops[0][4] % 4 > 0;
        let mut d = mock_doc();
        if css { d.load_stylesheet(&sheet()); }
        { let (root, all) = (d.root, d.create_node(Tag::View)); d.insert_node(root, all, null_mut()); }
        let (mut mine, mut all) = (vec![], vec![]);
        let turn = std::env::var("RV_TURN").is_ok();
        let skips = std::env::var("RV_SKIP").unwrap_or_default(); let skip = |t: &str| skips.split(',').any(|s| s == t);
        let (mut freed, mut had, mut ended) = (0, false, false);
        let mut back: Option<(*mut Node, &str, String)> = None;
        if turn && seed % 2 == 0 { for at in 0..40 { let n = d.create_node([Tag::View, Tag::Text, Tag::TextInput][at % 3]); d.set_attr(n, "id", ID[at % 5]); let root = d.root; d.insert_node(root, n, null_mut()); if at % 4 == 0 { d.commit(320., 480.); } d.remove_node(root, n); bake_core::doc::Doc::release_node_async(n); d.drain_release_queue(); freed += 1; } }
        for (i, o) in ops.iter().enumerate() {
            if turn && (i == 10 + seed as usize % 7 || i == 20) {
                // The last name goes, and what comes after it begins new ones.
                let mut live = mine.clone(); deep(d.root, &mut live);
                for n in live { for a in ["for", "htmlFor", "aria-labelledby", "aria-errormessage"] { if (*n).generated.is_none() { d.set_attr(n, a, None); } } }
            }
            let gen_mode = std::env::var("RV_GEN").unwrap_or_default();
            if !gen_mode.is_empty() && !skip(&format!("{i}g")) {
                let mut g = Dice(seed.wrapping_mul(7919) ^ i as u64 ^ 0x6e6); g.roll();
                for _ in 0..2 { match g.roll() % 4 {
                    0 if !mine.is_empty() => { let n = mine[g.roll() % mine.len()]; if !(*n).removed { d.set_class_list(n, if gen_mode == "on" { ["on", "on fb", "on b", "fb s", "s", "h", "fb h", "b", ""][g.roll() % 9] } else { ["b", "d", "b d", "fb b", "fb d", ""][g.roll() % 6] }); *count.entry("GEN class".into()).or_default() += 1; } }
                    1 if gen_mode == "ids" => { let mut live = vec![]; deep(d.root, &mut live); let boxes: Vec<_> = live.into_iter().filter(|&n| (*n).generated.is_some()).collect(); if !boxes.is_empty() { let b = boxes[g.roll() % boxes.len()]; d.set_attr(b, "id", ID[g.roll() % 5]); *count.entry("GEN id on a box".into()).or_default() += 1; } }
                    2 => { let root = page(&d); d.set_attr(root, "class", [Some("on"), None][g.roll() % 2]); }
                    3 if gen_mode == "field" => { let fields: Vec<_> = mine.iter().copied().filter(|&n| (*n).kind == Tag::TextInput && !(*n).removed).collect(); if !fields.is_empty() {
                        // A field of its own id that a group takes its name from, and a placeholder or a value that comes, goes or changes.
                        let n = fields[g.roll() % fields.len()]; if (*n).id.is_none() { d.set_attr(n, "id", ID[g.roll() % 3]); }
                        let value = g.roll() % 4 == 0; d.set_attr(n, if value { "value" } else { "placeholder" }, [Some("P"), None, Some("Q  q"), Some("w")][g.roll() % 4]);
                        *count.entry(if value { "FIELD value" } else { "FIELD placeholder" }.into()).or_default() += 1;
                        let others: Vec<_> = mine.iter().copied().filter(|&m| !(*m).removed && (*m).kind != Tag::TextInput).collect();
                        if g.roll() % 2 == 0 && !others.is_empty() { let m = others[g.roll() % others.len()]; let id = (*n).id.as_deref().map(str::to_owned); d.set_attr(m, "role", Some("group")); d.set_attr(m, "aria-labelledby", id.as_deref()); } } }
                    _ => {} } }
            }
            let before = mine.len();
            let what = if skip(&i.to_string()) { "skipped" } else { one(&mut d, &mut mine, o) };
            if std::env::var("RV_OPS").is_ok() && !skip(&i.to_string()) { println!("OP {i} {what} {o:?}"); }
            *kinds.entry(what).or_insert(0) += 1;
            if mine.len() > before { all.push(*mine.last().unwrap()); }
            if what == "release" { freed += 1; }
            if turn {
                let mut live = mine.clone(); deep(d.root, &mut live);
                let has = live.iter().any(|&n| (*n).a11y.labelled_by.is_some() || (*n).a11y.error_message.is_some() || (*n).get_attr("for").is_some() || (*n).get_attr("htmlFor").is_some());
                if has && !had && freed > 0 { *count.entry(if ended { "TURN a name after the last one went, with freed nodes" } else { "TURN the first name after freed nodes" }.into()).or_default() += 1; }
                ended |= had && !has; had = has;
            }
            // A text in a fixed box gets new words, and before the commit an element that it names goes, moves, hides or is freed. What is chosen does not depend on the code under test.
            if gen_mode == "pend" && i % 3 == 2 {
                let mut g = Dice(seed.wrapping_mul(104729) ^ i as u64 ^ 0x9e4); g.roll();
                let free = |n: *mut Node| !(*n).removed && d.is_connected(n) && !in_text(n);
                let mut can = vec![];
                for &t in mine.iter().filter(|&&t| (*t).kind == Tag::Text && free(t) && (*t).children.is_empty()) {
                    for &v in mine.iter().filter(|&&v| v != t && free(v) && !inside(v, t) && !inside(t, v)) {
                        let asks = |ids: &Option<Box<str>>| (*t).id.as_deref().is_some_and(|id| ids.as_deref().is_some_and(|l| l.split(' ').any(|w| w == id)));
                        let labels = (*v).kind == Tag::TextInput && (*v).id.is_some() && (*t).get_attr("for").or((*t).get_attr("htmlFor")) == (*v).id.as_deref();
                        if asks(&(*v).a11y.labelled_by.as_deref().map(Into::into)) || asks(&(*v).a11y.error_message.as_deref().map(Into::into)) || labels { can.push((t, v)); }
                    }
                }
                if !can.is_empty() {
                    let (t, n) = can[g.roll() % can.len()];
                    d.set_class_list(t, "fb"); commit_and_check(&mut d);
                    d.set_text(t, &format!("p{i}"));
                    let waits = (*d.root).dirty == 0 && (*n).applied.a11y.as_ref().is_some_and(|a| *a != compute_applied_a11y(n));
                    let way = ["goes", "goes and is freed", "moves", "hides", "stays"][g.roll() % 5];
                    match way {
                        "goes" => { let p = (*n).parent; d.remove_node(p, n); }
                        "goes and is freed" => { let p = (*n).parent; d.remove_node(p, n); mine.retain(|&m| m != n); bake_core::doc::Doc::release_node_async(n); d.drain_release_queue(); }
                        "moves" => { let root = page(&d); d.insert_node(root, n, null_mut()); }
                        "hides" => d.set_class_list(n, "gn"),
                        _ => {}
                    }
                    *count.entry(format!("PEND {}, {way}", if waits { "a name waits" } else { "no name waits" })).or_default() += 1;
                }
            }
            // An element hides, something of it changes while it is hidden, and two steps later it shows again.
            let mut shown = false;
            if gen_mode == "show" && i % 4 == 1 && !skip(&format!("{i}h")) {
                let mut g = Dice(seed.wrapping_mul(15485863) ^ i as u64 ^ 0x77); g.roll();
                let can: Vec<*mut Node> = mine.iter().copied().filter(|&n| !(*n).removed && d.is_connected(n) && !in_text(n) && (*n).kind != Tag::TextInput && !(*n).classes.iter().any(|c| c == "gn")).collect();
                if !can.is_empty() {
                    let n = can[g.roll() % can.len()];
                    d.set_class_list(n, "fb b"); commit_and_check(&mut d);
                    let name = compute_applied_a11y(n).label;
                    d.set_class_list(n, "fb b gn"); commit_and_check(&mut d);
                    let mut what = ["its words", "its ::before", "the element that names it", "its aria-label", "nothing"][g.roll() % 5];
                    let source = mine.iter().copied().find(|&t| t != n && (*t).kind == Tag::Text && !(*t).removed && d.is_connected(t) && (*t).children.iter().all(|&c| (*c).generated.is_some()) && !inside(n, t) && !inside(t, n));
                    match what {
                        "its words" if (*n).kind == Tag::Text => d.set_text(n, &format!("s{i}")),
                        "its ::before" => d.set_class_list(n, "fb c gn"),
                        "the element that names it" if source.is_some() => { let t = source.unwrap(); d.set_attr(t, "id", Some("src")); d.set_attr(n, "role", Some("group")); d.set_attr(n, "aria-labelledby", Some("src")); d.set_text(t, &format!("n{i}")); }
                        "its aria-label" => d.set_attr(n, "aria-label", Some("own")),
                        _ => what = "nothing",
                    }
                    if std::env::var("RV_OPS").is_ok() { println!("OP {i}h hides #{:?}, then {what}", all.iter().rposition(|&m| m == n)); }
                    if g.roll() % 2 == 0 { commit_and_check(&mut d); }
                    back = Some((n, what, name));
                }
            }
            if gen_mode == "show" && i % 4 == 3 && let Some((n, what, name)) = back.take() && mine.contains(&n) && !(*n).removed && d.is_connected(n) {
                if (*n).classes.iter().any(|c| c == "gn") {
                    let rest = (*n).classes.iter().filter(|c| &***c != "gn").map(|c| c.to_string()).collect::<Vec<_>>().join(" ");
                    d.set_class_list(n, &rest); commit_and_check(&mut d); shown = true; SHOWN.set(n);
                    let mut c = (*n).parent; let mut under = false; while !c.is_null() { under |= (*c).computed.display == DISPLAY_NONE; c = (*c).parent; }
                    *count.entry(format!("SHOW {} after a change of {what}", if under { "inside another hidden one," } else { "on the page," })).or_default() += 1;
                    if !under && compute_applied_a11y(n).label != name { *count.entry("SHOW on the page, with another name than before".into()).or_default() += 1; }
                    if (&(*n).children).iter().any(|&c| (*c).generated.is_some()) { *count.entry("SHOW with a generated box".into()).or_default() += 1; }
                } else { *count.entry("SHOW another step had shown it".into()).or_default() += 1; }
            }
            let commit = (o[3] % 7 < 3 && !skip(&format!("{i}c"))) || i + 1 == ops.len() || shown;
            if commit { if o[2] % 2 == 0 { d.drain_release_queue(); } commit_and_check(&mut d); }
            if (*d.root).dirty != 0 { if commit { println!("W {seed} {i} - work is left after a commit"); } continue; }
            if !commit { *count.entry("NOT LOOKED, no commit yet".into()).or_default() += 1; continue; }
            *count.entry("LOOKS".into()).or_default() += 1;
            // Every living node is in the page or under a handle that the app holds.
            if gen_mode == "show" {
                let living = |d: &MockDoc, mine: &[*mut Node]| { let mut v = vec![d.root]; deep(d.root, &mut v); for &n in mine { v.push(n); deep(n, &mut v); } v.sort(); v.dedup(); (d.live_nodes as usize, v.len()) };
                let mut planted = false;
                if cal == "freed" && let Some(at) = mine.iter().position(|&n| (*n).kind == Tag::Text && !(*n).removed && !(*n).parent.is_null() && (*n).computed.display == DISPLAY_NONE && (&(*n).children).iter().any(|&c| (*c).generated.is_some()) && (&(*n).children).iter().all(|&c| (*c).generated.is_some())) {
                    // c: a hidden text is freed, and its box forgets to go with it.
                    let n = mine.swap_remove(at); let b = (*n).children.pop().unwrap(); (*b).parent = null_mut();
                    let p = (*n).parent; d.remove_node(p, n); bake_core::doc::Doc::release_node_async(n); d.drain_release_queue(); planted = true;
                }
                let (live, known) = living(&d, &mine);
                if live != known { println!("W {seed} {i} - {live} nodes live, {known} are known"); }
                *count.entry("LOOKED living nodes".into()).or_default() += known;
                if planted { println!("CAL {cal} {seed} {i} {}", if live != known { "found" } else { "MISSED" }); break; }
            }
            if std::env::var("RV_EACH").is_ok() { println!("AT {i} {what}"); kinds_of(d.root, &all, 2); }
            if gen_mode == "ids" { continue; }
            if look(&mut d, css, &all, seed, i, &cal, &mut count) { break; }
            if env("RV_STOP") == i.to_string() {
                println!("TREE"); tree(d.root, &all, 2);
                let mut new = mock_doc(); if css { new.load_stylesheet(&sheet()); } let (root, mut pairs) = (new.root, vec![]); if !(*d.root).classes.is_empty() { new.set_attr(root, "class", Some(&(*d.root).classes.join(" "))); } copy(d.root, &mut new, root, &mut pairs); new.commit(320., 480.);
                println!("NEW"); tree(new.root, &[], 2); break;
            }
        }
    }
    let rule = RULE.get();
    for (name, n) in [("RULE commits", rule.0), ("RULE boxes looked at", rule.1), ("RULE commits with a broken mark", rule.2), ("RULE broken marks", rule.3)] { count.insert(name.into(), n); }
    println!("COUNT {count:?} {kinds:?}");
} }
/// A name taken from a field that a label names: small pages, written like the random ones. `four.mjs` asks Chromium about them.
#[test]
#[ignore]
fn rv_four() { unsafe {
    let to = std::env::var("RV_NEWPAGES").unwrap();
    let mut seed = 0;
    for label in ["for", "around", "around, with a role", "none"] { for hidden in [false, true] { for own in [Some("w"), Some("x"), None] { for ids in ["a", "a b"] { for class in ["", "d"] {
        let mut d = mock_doc(); d.load_stylesheet(&sheet()); let root = d.root;
        let all = d.create_node(Tag::View); d.insert_node(root, all, null_mut());
        let holder = d.create_node(Tag::View); if hidden { d.set_attr(holder, "aria-hidden", Some("true")); } d.insert_node(all, holder, null_mut());
        let field = d.create_node(Tag::TextInput); d.set_attr(field, "id", Some("a"));
        if label != "none" {
            let text = d.create_node(Tag::Text); let words = d.create_node(Tag::Text); _ = d.set_text(words, "w"); d.insert_node(text, words, null_mut()); d.insert_node(holder, text, null_mut());
            if label == "for" { d.set_attr(text, "for", Some("a")); d.insert_node(all, field, null_mut()); }
            else { d.set_handlers(text, HANDLER_PRESS); if label.ends_with("role") { d.set_attr(text, "role", Some("button")); } d.insert_node(text, field, null_mut()); }
        } else { d.insert_node(all, field, null_mut()); }
        let group = d.create_node(if own.is_some() { Tag::Text } else { Tag::View }); d.set_class_list(group, class); if let Some(own) = own { _ = d.set_text(group, own); }
        d.set_attr(group, "role", Some("group")); d.set_attr(group, "aria-labelledby", Some(ids)); d.insert_node(all, group, null_mut());
        d.commit(320., 480.);
        let mut new = mock_doc(); new.load_stylesheet(&sheet()); let (top, mut pairs) = (new.root, vec![]); copy(d.root, &mut new, top, &mut pairs); new.commit(320., 480.);
        new_page(&to, true, seed, 0, &format!("label {label}{}, own words {own:?}, aria-labelledby=\"{ids}\"{}", if hidden { " in aria-hidden" } else { "" }, if class == "d" { ", an empty ::after" } else { "" }), &pairs);
        seed += 1;
    } } } } }
} }

/// What a field gives to the description of a group: `aria-describedby`.
#[test]
#[ignore]
fn rv_described() { unsafe {
    fn said(t: &bake_core::a11y::AxNodeSnapshot) -> Option<String> { if t.role.aria_name() == "group" { return Some(t.hint.clone()); } t.children.iter().find_map(said) }
    for label in ["for", "around", "none"] { for placeholder in [None, Some("Search")] { for value in [None, Some("5")] { for own in [Some("w"), None] {
        let mut d = mock_doc(); let root = d.root; let field = d.create_node(Tag::TextInput); d.set_attr(field, "id", Some("a")); d.set_attr(field, "placeholder", placeholder); d.set_attr(field, "value", value);
        if label == "none" { d.insert_node(root, field, null_mut()); } else {
            let text = d.create_node(Tag::Text); let words = d.create_node(Tag::Text); d.set_text(words, "w"); d.insert_node(text, words, null_mut()); d.insert_node(root, text, null_mut());
            if label == "for" { d.set_attr(text, "for", Some("a")); d.insert_node(root, field, null_mut()); } else { d.set_handlers(text, HANDLER_PRESS); d.insert_node(text, field, null_mut()); } }
        let group = d.create_node(if own.is_some() { Tag::Text } else { Tag::View }); if let Some(own) = own { d.set_text(group, own); } d.set_attr(group, "role", Some("group")); d.set_attr(group, "aria-describedby", Some("a")); d.insert_node(root, group, null_mut());
        d.commit(320., 480.);
        println!("\nDESCRIBED label {label}, placeholder {placeholder:?}, value {value:?}, own words {own:?}: description {:?}", said(&bake_core::a11y::build_a11y_snapshot(d.root, 0., 0., std::ptr::null()).unwrap()).expect("the group is in the tree"));
    } } } }
} }

/// A text with words of its own, and a list that gives no name: small pages, written like the random ones.
#[test]
#[ignore]
fn rv_own() { unsafe {
    let to = std::env::var("RV_NEWPAGES").unwrap(); let mut seed = 0;
    for role in [None, Some("group"), Some("button"), Some("heading"), Some("link"), Some("region"), Some("note"), Some("img"), Some("list"), Some("tab"), Some("alert"), Some("dialog")] { for press in [false, true] { for class in ["", "d", "b", "b d", "fb d"] { for inner in [false, true] {
        for target in ["no list", "no such id", "a box without words", "a text without words", "a field without a name", "itself", "no such id, then a box without words"] {
            let mut d = mock_doc(); d.load_stylesheet(&sheet()); let root = d.root; let all = d.create_node(Tag::View); d.insert_node(root, all, null_mut());
            let a = d.create_node(match target { "a text without words" => Tag::Text, "a field without a name" => Tag::TextInput, _ => Tag::View }); if target != "itself" { d.set_attr(a, "id", Some("a")); } d.insert_node(all, a, null_mut());
            let n = d.create_node(Tag::Text); d.set_class_list(n, class); d.set_attr(n, "role", role); if press { d.set_handlers(n, HANDLER_PRESS); }
            if inner { let t = d.create_node(Tag::Text); d.set_text(t, "own"); d.insert_node(n, t, null_mut()); } else { d.set_text(n, "own"); }
            match target { "no list" => {} "no such id" => d.set_attr(n, "aria-labelledby", Some("c")), "itself" => { d.set_attr(n, "id", Some("b")); d.set_attr(n, "aria-labelledby", Some("b")); } "no such id, then a box without words" => d.set_attr(n, "aria-labelledby", Some("c a")), _ => d.set_attr(n, "aria-labelledby", Some("a")) }
            d.insert_node(all, n, null_mut()); d.commit(320., 480.);
            let mut new = mock_doc(); new.load_stylesheet(&sheet()); let (top, mut pairs) = (new.root, vec![]); copy(d.root, &mut new, top, &mut pairs); new.commit(320., 480.);
            new_page(&to, true, seed, 0, "", &pairs); seed += 1;
        }
    } } } }
    println!("\nOWN {seed} pages");
} }
