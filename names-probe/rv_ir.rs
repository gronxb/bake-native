//! `RV_N` commits on a page with 1,000 texts in rows. For callgrind: the difference of two values of `RV_N` is the cost without the setup.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, style_keys::HANDLER_PRESS, tags::Tag};
use bake_host::{HostCall, MockViewId};
use std::alloc::{GlobalAlloc, Layout, System};
use std::{cell::Cell, ptr::null_mut};
use support::{MockDoc, mock_doc};
struct Count;
thread_local! { static N: Cell<u64> = const { Cell::new(0) }; static LIVE: Cell<i64> = const { Cell::new(0) }; }
#[global_allocator]
static A: Count = Count;
unsafe impl GlobalAlloc for Count {
    unsafe fn alloc(&self, l: Layout) -> *mut u8 { let _ = N.try_with(|n| n.set(n.get() + 1)); let _ = LIVE.try_with(|n| n.set(n.get() + l.size() as i64)); System.alloc(l) }
    unsafe fn dealloc(&self, p: *mut u8, l: Layout) { let _ = LIVE.try_with(|n| n.set(n.get() - l.size() as i64)); System.dealloc(p, l) }
}
unsafe fn row(d: &mut MockDoc, i: usize) -> *mut Node {
    let (row, text) = (d.create_node(Tag::View), d.create_node(Tag::Text));
    d.set_attr(row, "id", Some(&format!("row{i}"))); d.set_class_list(text, "p"); d.set_text(text, &format!("text number {i:04}"));
    d.insert_node(row, text, null_mut()); row
}
fn reference_of_walk() -> String { std::env::var("RV_STYLE").unwrap().split('-').nth(1).unwrap().to_owned() }
/// 1,000 rows of a text and a field, a text that is no label, and a chain of 1,000 boxes. `labels`: each text names its field.
/// The middle row is a container. Then one class changes, `n` times.
unsafe fn labels(n: usize, change: &str, reference: &str, rows: usize) {
    let mut d = mock_doc();
    d.set_stylesheet("a", ".card { container-type: inline-size; width: 300px } .narrow { width: 100px } .m::before { content: '*' } .early::before { content: '+' } .look { color: red }
        @container (max-width: 200px) { .m::before { content: '-' } }");
    let root = d.root;
    let (mut card, mut label, mut box_) = (null_mut(), null_mut(), root);
    // `walk`: each text with a press handler stands around its field. In one of them a word comes and goes, so each field of
    // the page is asked for its name. `other`: a group takes its name from a field that keeps its own. `named`: from the one that changes.
    let (walk, reference) = (change == "walk", if change == "walk" { "wrap" } else { reference }); let who = if walk { reference_of_walk() } else { String::new() };
    for i in 0..if change == "deep" { 0 } else { rows } {
        let (row, text, field) = (d.create_node(Tag::View), d.create_node(Tag::Text), d.create_node(Tag::TextInput));
        d.set_text(text, &format!("label {i:04}")); d.set_attr(field, "id", Some(&format!("f{i}")));
        if reference == "labels" { d.set_attr(text, "for", Some(&format!("f{i}"))); } if reference == "wrap" { d.set_handlers(text, HANDLER_PRESS); }
        if i == rows / 2 { d.set_class_list(row, "card"); d.set_class_list(text, "m"); (card, label) = (row, text); }
        d.insert_node(row, text, null_mut()); d.insert_node(if reference == "wrap" { text } else { row }, field, null_mut()); d.insert_node(root, row, null_mut());
    }
    if reference == "one" { let t = d.create_node(Tag::Text); d.set_attr(t, "for", Some("f1")); d.set_text(t, "one"); d.insert_node(root, t, null_mut()); }
    for _ in 0..if change == "deep" { 1000 } else { 1 } { let next = d.create_node(Tag::View); d.insert_node(box_, next, null_mut()); box_ = next; }
    let outer = *(&(*root).children).last().unwrap();
    let other = d.create_node(Tag::Text); d.set_text(other, "other"); d.insert_node(box_, other, null_mut());
    if matches!(who.as_str(), "other" | "named") { let g = d.create_node(Tag::View); d.set_attr(g, "role", Some("group")); d.set_attr(g, "aria-labelledby", Some(&if who == "other" { "f1".to_owned() } else { format!("f{}", rows / 2) })); d.insert_node(root, g, null_mut()); }
    let mut word: *mut Node = null_mut();
    d.commit(320., 480.);
    d.host.calls.clear(); d.host.calls.reserve(100_000);
    let (mut allocations, mut names) = (Vec::with_capacity(n), 0);
    let mut changed = (0, 0);
    for i in 0..n {
        let on = i % 2 == 0;
        let (before, a) = (d.host.calls.len(), N.with(Cell::get));
        match change {
            "still" | "deep" => d.set_class_list(outer, if on { "look" } else { "" }),
            "early" => d.set_class_list(label, if on { "m early" } else { "m" }),
            "walk" => if on { word = d.create_node(Tag::Text); d.set_text(word, "word"); d.insert_node(label, word, null_mut()); } else { d.remove_node(label, word); },
            "own" => _ = d.set_text(label, if on { "other" } else { "label" }),
            "own10" => for row in 0..10 { let text = (&(*(&(*root).children)[row]).children)[0]; d.set_text(text, if on { "other" } else { "label" }); },
            // Every text of the rows, and none of them is a label.
            "many" => for row in 0..rows { let text = (&(*(&(*root).children)[row]).children)[0]; d.set_text(text, &format!("words {} {row:04}", i % 10)); },
            "late" => d.set_class_list(card, if on { "card narrow" } else { "card" }),
            _ => unreachable!(),
        }
        d.commit(320., 480.);
        allocations.push(N.with(Cell::get) - a);
        let told = d.host.calls[before..].iter().filter(|c| matches!(c, HostCall::SetA11y { .. })).count(); names += told;
        // A commit that changes no name measures nothing.
        if walk { assert!(told > 0, "commit {i} changed no name"); changed = if i == 0 { (told, told) } else { (changed.0.min(told), changed.1.max(told)) }; }
        if std::env::var("RV_TRACE").is_ok() {
            let told: Vec<String> = d.host.calls[before..].iter().filter(|c| matches!(c, HostCall::SetA11y { .. })).map(|c| format!("{c:?}").chars().take(160).collect()).collect();
            let field = if reference == "wrap" { *(&(*label).children).last().unwrap() } else { (&(*(&(*root).children)[rows / 2]).children)[1] };
            println!("STEP {change}-{reference} commit {i}: {} allocations, told {told:?}", allocations[i]);
            for (who, node) in [("the text", label), ("the field", field)] {
                let host = d.host.views[&MockViewId((*node).view as usize)].a11y.as_ref().map(|a| (a.role, a.label.clone()));
                let fresh = bake_core::a11y::compute_applied_a11y(node);
                println!("STEP   {who}, view {:?}: the host has {host:?}, a new page {:?}", (*node).view, (fresh.role, fresh.label));
            }
        }
    }
    if std::env::var("RV_TRACE").is_ok() { for c in &d.host.calls { println!("STEP call {}", format!("{c:?}").chars().take(150).collect::<String>()); } }
    let calls = d.host.calls.len(); allocations.sort();
    if walk { println!("WALK {n} commits, names changed in each: {} to {}", changed.0, changed.1); }
    println!("CALLS {calls} names {names} allocations median {} max {}", allocations[n / 2], allocations[n - 1]);
}
/// A page where each text has a fixed size and names the field beside it. `all` and `allten`: one or ten get new words.
/// `struct`: one row goes and a new one comes. `structword`: the same, and after that commit one label gets new words.
/// `hundred`: 100 such rows come in one commit and go in the next.
unsafe fn table(n: usize, change: &str, rows: usize) {
    let mut d = mock_doc();
    d.set_stylesheet("a", ".p { width: 200px; height: 20px }");
    let list = d.create_node(Tag::View); let root = d.root; d.insert_node(root, list, null_mut());
    let add = |d: &mut MockDoc, i: usize| {
        let (row, text, field) = (d.create_node(Tag::View), d.create_node(Tag::Text), d.create_node(Tag::TextInput));
        d.set_class_list(text, "p"); d.set_text(text, &format!("label {i:06}")); d.set_attr(text, "for", Some(&format!("f{i}"))); d.set_attr(field, "id", Some(&format!("f{i}")));
        d.insert_node(row, text, null_mut()); d.insert_node(row, field, null_mut()); d.insert_node(list, row, null_mut());
    };
    for i in 0..rows { add(&mut d, i); }
    d.commit(320., 480.);
    d.host.calls.clear(); d.host.calls.reserve(100_000);
    let say = |d: &mut MockDoc, at: usize, i: usize| { let text = (&(*(&(*list).children)[at]).children)[0]; d.set_text(text, &format!("words {i:06}")); };
    say(&mut d, rows / 2, 999_999); d.commit(320., 480.);
    let (mut allocations, mut next, from) = (Vec::with_capacity(n), rows, d.host.calls.len());
    for i in 0..n {
        let a = N.with(Cell::get);
        match change {
            "all" => say(&mut d, rows / 2, i),
            "allten" => for at in 0..10 { say(&mut d, at, i) },
            "struct" | "structword" => {
                let first = (&(*list).children)[0]; d.remove_node(list, first); add(&mut d, next); next += 1;
                if change == "structword" { d.commit(320., 480.); say(&mut d, rows / 2, i); }
            }
            "hundred" if i % 2 == 0 => for _ in 0..100 { add(&mut d, next); next += 1; },
            "hundred" => for _ in 0..100 { let last = *(&(*list).children).last().unwrap(); d.remove_node(list, last); },
            _ => unreachable!(),
        }
        d.commit(320., 480.);
        allocations.push(N.with(Cell::get) - a);
    }
    let field = (&(*(&(*list).children)[rows / 2]).children)[1];
    let (calls, name) = (d.host.calls.len() - from, (*field).applied.a11y.as_ref().unwrap().label.clone()); allocations.sort();
    let names = d.host.calls[from..].iter().filter(|c| matches!(c, HostCall::SetA11y { .. })).count();
    println!("CALLS {calls} names {names} allocations median {} max {}, the field has `{name}`", allocations[n / 2], allocations[n - 1]);
}
/// All that goes with a removed part: the removal, the commit, and the handles that the app drops after it. Only this is counted.
#[inline(never)]
#[unsafe(no_mangle)]
unsafe fn rv_remove_part(d: &mut MockDoc, part: *mut Node, handles: &[*mut Node]) -> usize {
    let parent = (*part).parent;
    if !parent.is_null() { d.remove_node(parent, part); }
    for &node in handles { bake_core::doc::Doc::release_node_async(node); }
    d.drain_release_queue();
    d.commit(320., 480.).nodes_visited as usize
}
/// The element with the focus loses it, in a commit of its own or not.
#[inline(never)]
#[unsafe(no_mangle)]
unsafe fn rv_blur_part(d: &mut MockDoc, commit: bool) -> usize { d.focus_node(null_mut(), false); if commit { d.commit(320., 480.).nodes_visited as usize } else { 0 } }
/// The heap bytes that `rows` names of a living page hold. `by`: all from one text. `labels`: each text has a `for` of its own.
unsafe fn bytes(reference: &str, rows: usize) {
    let mut d = mock_doc(); let root = d.root; let mut all = vec![];
    for _ in 0..rows { let n = d.create_node(if reference == "by" { Tag::View } else { Tag::Text }); d.insert_node(root, n, null_mut()); all.push(n); }
    d.commit(320., 480.);
    let before = LIVE.with(Cell::get);
    for (i, &n) in all.iter().enumerate() { if reference == "by" { d.set_attr(n, "aria-labelledby", Some("shared")); } else { d.set_attr(n, "for", Some(&format!("f{i:06}"))); } }
    let set = LIVE.with(Cell::get) - before;
    println!("BYTES {reference} {rows}: node {} bytes, attributes and lists {set} bytes, {:.1} for each name", size_of::<Node>(), set as f64 / rows as f64);
}
/// `gone`: a part with `rows` rows of a text and a field comes, and then it goes. `loose`: it never comes into the page.
/// `labels`: each text is the label of its field. `press`: and it hears a press. `none`: no text is a label.
/// The app drops its handles from the outside in, so in `loose` the part is freed while all in it is alive.
unsafe fn gone(n: usize, change: &str, reference: &str, rows: usize) {
    println!("NODE {} bytes", size_of::<Node>());
    let mut d = mock_doc();
    d.set_stylesheet("a", ".p { width: 200px; height: 20px }");
    let root = d.root;
    let keep = d.create_node(Tag::View); d.insert_node(root, keep, null_mut());
    // `shared`: each field takes its name from this one text. `asked`: the text has new words, so all of them wait for a name when they go.
    let source = d.create_node(Tag::Text);
    if matches!(reference, "shared" | "asked") { d.set_class_list(source, "p"); d.set_attr(source, "id", Some("shared")); d.set_text(source, "words 0"); d.insert_node(keep, source, null_mut()); }
    d.commit(320., 480.);
    let (mut calls, mut names, mut allocations) = (0, 0, Vec::with_capacity(n));
    for turn in 0..n {
        let part = d.create_node(Tag::View);
        let mut handles = vec![part];
        for i in 0..rows {
            let (row, text, words, field) = (d.create_node(Tag::View), d.create_node(Tag::Text), d.create_node(Tag::Text), d.create_node(Tag::TextInput));
            d.set_class_list(text, "p"); d.set_text(words, &format!("label {i:06}")); d.set_attr(field, "id", Some(&format!("f{i}")));
            if matches!(reference, "shared" | "asked") { d.set_attr(field, "aria-labelledby", Some("shared")); }
            if !matches!(reference, "none" | "wrap" | "shared" | "asked") { d.set_attr(text, "for", Some(&format!("f{i}"))); }
            if matches!(reference, "press" | "wrap") { d.set_handlers(text, HANDLER_PRESS); }
            d.insert_node(text, words, null_mut()); d.insert_node(row, text, null_mut()); d.insert_node(if reference == "wrap" { text } else { row }, field, null_mut()); d.insert_node(part, row, null_mut());
            handles.extend([row, text, words, field]);
        }
        if change == "gone" { d.insert_node(root, part, null_mut()); }
        d.commit(320., 480.);
        d.host.calls.clear(); d.host.calls.reserve(1_000_000);
        if reference == "asked" { d.set_text(source, &format!("words {}", turn + 1)); }
        let a = N.with(Cell::get);
        _ = rv_remove_part(&mut d, part, &handles);
        allocations.push(N.with(Cell::get) - a);
        calls += d.host.calls.len();
        names += d.host.calls.iter().filter(|c| matches!(c, HostCall::SetA11y { .. })).count();
    }
    allocations.sort();
    println!("CALLS {calls} names {names} allocations median {} max {}", allocations[n / 2], allocations[n - 1]);
}
/// A card with `rows` texts and a field that has the focus. The field goes, and only that is counted. `rule`: a sheet has `:focus-within`
/// rules: one text of the card has a sign by them, and the card has a colour that its rows inherit. `sign`: only the sign. `none`: no such rule.
unsafe fn focus(n: usize, reference: &str, rows: usize) {
    let mut d = mock_doc();
    d.set_stylesheet("a", match reference {
        "none" | "noneblur" => ".p { color: black }",
        "sign" | "signblur" => ".p { color: black } .card:focus-within .sign::after { content: '*' }",
        _ => ".p { color: black } .card:focus-within .sign::after { content: '*' } .card:focus-within { color: red }",
    });
    let root = d.root;
    let (card, sign) = (d.create_node(Tag::View), d.create_node(Tag::Text));
    d.set_class_list(card, "card"); d.set_class_list(sign, "sign"); d.set_text(sign, "Name"); d.insert_node(card, sign, null_mut());
    for i in 0..rows { let r = row(&mut d, i); d.insert_node(card, r, null_mut()); }
    d.insert_node(root, card, null_mut()); d.commit(320., 480.);
    let (mut calls, mut allocations, mut focus) = (0, Vec::with_capacity(n), 0); let mut visited = (0, 0);
    for _ in 0..n {
        let field = d.create_node(Tag::TextInput);
        d.insert_node(card, field, null_mut()); d.focus_node(field, false); d.commit(320., 480.);
        assert!(d.input.focused == field);
        d.host.calls.clear(); d.host.calls.reserve(1_000_000);
        let a = N.with(Cell::get);
        // `blur`: it loses the focus first, in a commit of its own. `once`: the same in one commit.
        let blurred = if reference.ends_with("blur") || reference == "once" { rv_blur_part(&mut d, reference != "once") } else { 0 };
        let removed = rv_remove_part(&mut d, field, &[field]); visited = (blurred, removed);
        allocations.push(N.with(Cell::get) - a);
        assert!(d.input.focused.is_null());
        calls += d.host.calls.len(); focus += d.host.calls.iter().filter(|c| matches!(c, HostCall::SetFocus { .. })).count();
    }
    let shown: String = d.host.views[&MockViewId((*sign).view as usize)].text_runs.as_ref().unwrap().runs.iter().map(|r| r.text.as_str()).collect();
    if std::env::var("RV_TRACE").is_ok() { for c in &d.host.calls { println!("STEP call {}", format!("{c:?}").chars().take(150).collect::<String>()); } }
    allocations.sort();
    println!("CALLS {calls} names 0 allocations median {} max {}, focus calls {focus}, nodes visited by the restyle: blur {} removal {}, of {} on the page, the text shows `{shown}`", allocations[n / 2], allocations[n - 1], visited.0, visited.1, 3 + 2 * rows);
}
/// A Text in a Text, `n` rounds of hiding and showing. `stay`: it stays in the line. `own`: the same, and it had a view of its own
/// before. `same`, `new`: it comes back outside the line, with the same or new words, and goes into the line again.
/// `open`, `opennew`: the same without the hiding.
unsafe fn line(n: usize, way: &str) {
    let mut d = mock_doc();
    d.set_stylesheet("a", ".gone { display: none } .apart { display: flex }");
    let root = d.root;
    let (outer, text) = (d.create_node(Tag::Text), d.create_node(Tag::Text));
    d.set_text(text, "word 0000"); d.insert_node(root, outer, null_mut());
    // `keep`, `keepnew`: its view stays, as it never leaves its parent. It has one of its own, goes into the line, hides and comes back.
    if way.starts_with("keep") { d.set_class_list(outer, "apart"); d.insert_node(outer, text, null_mut()); } else if way == "stay" { d.insert_node(outer, text, null_mut()); } else { d.insert_node(root, text, null_mut()); d.commit(320., 480.); d.remove_node(root, text); d.insert_node(outer, text, null_mut()); }
    d.commit(320., 480.);
    d.host.calls.clear(); d.host.calls.reserve(1_000_000);
    let back = !matches!(way, "stay" | "own");
    let mut allocations = Vec::with_capacity(n);
    for i in 0..n {
        let a = N.with(Cell::get);
        if way.starts_with("keep") { d.set_class_list(outer, ""); d.commit(320., 480.); }
        if !way.starts_with("open") { d.set_class_list(outer, "gone"); d.commit(320., 480.); }
        if way.ends_with("new") { d.set_text(text, if i % 2 == 0 { "word 0001" } else { "word 0000" }); d.commit(320., 480.); }
        d.set_class_list(outer, if back { "apart" } else { "" }); d.commit(320., 480.);
        if back && !way.starts_with("keep") { d.set_class_list(outer, ""); d.commit(320., 480.); }
        allocations.push(N.with(Cell::get) - a);
    }
    let mut kinds = std::collections::BTreeMap::new();
    for c in &d.host.calls { *kinds.entry(format!("{c:?}").split([' ', '{', '(']).next().unwrap().to_owned()).or_insert(0) += 1; }
    let own = MockViewId((*text).view as usize); let of = format!("view: {own:?}");
    let mut mine = std::collections::BTreeMap::new();
    for c in &d.host.calls { let c = format!("{c:?}"); if c.contains(&of) { *mine.entry(c.split([' ', '{', '(']).next().unwrap().to_owned()).or_insert(0) += 1; } }
    allocations.sort();
    println!("LINE {way}: {n} rounds, all calls {kinds:?}, of the inner text {mine:?}");
    println!("CALLS {} names {} allocations median {} max {}", d.host.calls.len(), kinds.get("SetA11y").unwrap_or(&0), allocations[n / 2], allocations[n - 1]);
}
/// One text in a hidden list of `rows` changes, `n` commits: `words`, `class` or `style`. `born`: the list never showed.
/// `shown`: it is not hidden. Each change has a value that was not there before, except a class, which the text does not have at that time.
unsafe fn inside(n: usize, what: &str, rows: usize, way: &str) {
    let mut d = mock_doc();
    d.set_stylesheet("a", ".gone { display: none } .p { color: black } .q { color: red }");
    let list = d.create_node(Tag::View); let root = d.root; d.insert_node(root, list, null_mut());
    for i in 0..rows { let r = row(&mut d, i); d.insert_node(list, r, null_mut()); }
    if way != "born" { d.commit(320., 480.); } if way != "shown" { d.set_class_list(list, "gone"); } d.commit(320., 480.);
    d.host.calls.clear(); d.host.calls.reserve(100_000); let (mut times, mut visited) = (vec![], vec![]); let mut allocations = Vec::with_capacity(n);
    for i in 0..n {
        let (style, words, before) = (format!("width: {}px", 11 + i), format!("text number {:04}", 2000 + i), d.host.calls.len());
        let (text, a) = ((&(*(&(*list).children)[i * 7 % rows]).children)[0], N.with(Cell::get));
        let start = std::time::Instant::now();
        if what == "style" { d.set_attr(text, "style", Some(&style)); } else if what == "words" { d.set_text(text, &words); } else { d.set_class_list(text, if (*text).classes.iter().any(|c| c == "q") { "p" } else { "q" }); }
        visited.push(d.commit(320., 480.).nodes_visited); times.push(start.elapsed().as_nanos()); allocations.push(N.with(Cell::get) - a);
        assert!(d.host.calls.len() > before, "change {i} ends with no call to the host: it measures nothing");
    }
    let first: Vec<_> = visited.iter().take(12).copied().collect(); println!("FIRST boxes visited {first:?}");
    allocations.sort(); times.sort(); visited.sort(); println!("TIME median {} ns, boxes visited by the restyle median {} max {}", times[n / 2], visited[n / 2], visited[n - 1]);
    println!("CALLS {} names 0 allocations median {} max {}", d.host.calls.len(), allocations[n / 2], allocations[n - 1]);
}
#[inline(never)]
#[unsafe(no_mangle)]
unsafe fn rv_empty_commit(d: &mut MockDoc) { d.commit(320., 480.); }
#[test]
fn rv_ir() { unsafe {
    let n: usize = std::env::var("RV_N").unwrap().parse().unwrap();
    // What changes, and what has a reference: `text`, `fixed`, `rows`, `hide` and `none`, `other`, `target`.
    let case = std::env::var("RV_STYLE").unwrap();
    let mut parts = case.split('-');
    let (change, reference) = (parts.next().unwrap(), parts.next().unwrap());
    if change == "line" { return line(n, reference); }
    if matches!(change, "inside" | "born" | "shown") { return inside(n, reference, parts.next().unwrap().parse().unwrap(), change); }
    if change == "bytes" { return bytes(reference, parts.next().unwrap().parse().unwrap()); }
    if change == "focus" { return focus(n, reference, parts.next().unwrap().parse().unwrap()); }
    if matches!(change, "gone" | "loose") { return gone(n, change, reference, parts.next().unwrap().parse().unwrap()); }
    if matches!(change, "all" | "allten" | "struct" | "structword" | "hundred") { return table(n, change, reference.parse().unwrap()); }
    if matches!(change, "still" | "deep" | "early" | "late" | "own" | "own10" | "many" | "walk") { return labels(n, change, reference, parts.next().map_or(1000, |rows| rows.parse().unwrap())); }
    let rows: usize = parts.next().map_or(1000, |rows| rows.parse().unwrap());
    let mut d = mock_doc();
    d.set_stylesheet("a", &format!(".p {{ color: black; {} }} .gone {{ display: none }}", if change == "fixed" { "width: 200px; height: 20px" } else { "" }));
    let root = d.root;
    let middle = format!("row{}", rows / 2);
    if !matches!(reference, "none" | "label" | "for" | "ten" | "group" | "wide") {
        let named = d.create_node(Tag::View);
        d.set_attr(named, "role", Some("group")); d.set_attr(named, "aria-labelledby", Some(if reference == "target" { &middle } else { "title" }));
        d.insert_node(root, named, null_mut());
        let title = d.create_node(Tag::Text); d.set_attr(title, "id", Some("title")); d.set_text(title, "title"); d.insert_node(root, title, null_mut());
    }
    if reference == "label" { let t = d.create_node(Tag::Text); d.set_attr(t, "for", Some("row1")); d.set_text(t, "one"); d.insert_node(root, t, null_mut()); }
    let list = d.create_node(Tag::View); d.insert_node(root, list, null_mut());
    for i in 0..rows { let r = row(&mut d, i); d.insert_node(list, r, null_mut()); }
    // The text that changes is the label of a field.
    if reference == "for" {
        d.set_attr((&(*(&(*list).children)[rows / 2]).children)[0], "for", Some("field"));
        let field = d.create_node(Tag::TextInput); d.set_attr(field, "id", Some("field")); d.insert_node(root, field, null_mut());
    }
    // Ten texts change, each the label of a field of its own.
    if reference == "ten" { for i in 0..10 {
        d.set_attr((&(*(&(*list).children)[i]).children)[0], "for", Some(&format!("field{i}")));
        let field = d.create_node(Tag::TextInput); d.set_attr(field, "id", Some(&format!("field{i}"))); d.insert_node(root, field, null_mut());
    } }
    // Ten texts change, and all are in the name of one group.
    if reference == "group" {
        for i in 0..10 { d.set_attr((&(*(&(*list).children)[i]).children)[0], "id", Some(&format!("g{i}"))); }
        let group = d.create_node(Tag::View); d.set_attr(group, "role", Some("group")); d.insert_node(root, group, null_mut());
        d.set_attr(group, "aria-labelledby", Some(&(0..10).map(|i| format!("g{i}")).collect::<Vec<_>>().join(" ")));
    }
    let mut groups = std::collections::VecDeque::new();
    // One text changes, and as many groups as there are rows take their name from it.
    if reference == "wide" {
        d.set_attr((&(*(&(*list).children)[rows / 2]).children)[0], "id", Some("wide"));
        for _ in 0..rows { let g = d.create_node(Tag::View); d.set_attr(g, "role", Some("group")); d.set_attr(g, "aria-labelledby", Some("wide")); d.insert_node(root, g, null_mut()); groups.push_back(g); }
    }
    d.commit(320., 480.);
    // Commits with nothing to do. `reference` tells whether the page has names from other elements.
    if change == "empty" { d.host.calls.clear(); let a = N.with(Cell::get); for _ in 0..n { rv_empty_commit(&mut d); } println!("CALLS {} allocations {}", d.host.calls.len(), N.with(Cell::get) - a); return; }
    d.host.calls.clear(); d.host.calls.reserve(100_000);
    let (mut allocations, mut names) = (Vec::with_capacity(n), 0);
    for i in 0..n {
        let text = format!("text number {:04}", 2000 + i);
        let at = (&(*list).children)[if matches!(reference, "target" | "for" | "wide") { rows / 2 } else { i * 7 % rows }];
        let (before, a) = (d.host.calls.len(), N.with(Cell::get));
        match change {
            "text" | "fixed" if matches!(reference, "ten" | "group") => for i in 0..10 { d.set_text((&(*(&(*list).children)[i]).children)[0], &text); },
            "text" | "fixed" => { d.set_text((&(*at).children)[0], &text); }
            // One of the groups goes, and a new one comes.
            "swap" => { d.remove_node(root, groups.pop_front().unwrap()); let g = d.create_node(Tag::View); d.set_attr(g, "role", Some("group")); d.set_attr(g, "aria-labelledby", Some("wide")); d.insert_node(root, g, null_mut()); groups.push_back(g); }
            "hide" => d.set_class_list(at, if (*at).classes.is_empty() { "gone" } else { "" }),
            _ => { let first = (&(*list).children)[0]; d.remove_node(list, first); let r = row(&mut d, rows + i); d.insert_node(list, r, null_mut()); }
        }
        d.commit(320., 480.);
        allocations.push(N.with(Cell::get) - a);
        names += d.host.calls[before..].iter().filter(|c| matches!(c, HostCall::SetA11y { .. })).count();
    }
    if std::env::var("RV_TRACE").is_ok() { for c in &d.host.calls { println!("STEP call {}", format!("{c:?}").chars().take(150).collect::<String>()); } }
    let calls = d.host.calls.len(); allocations.sort();
    println!("CALLS {calls} names {names} allocations median {} max {}", allocations[n / 2], allocations[n - 1]);
} }
