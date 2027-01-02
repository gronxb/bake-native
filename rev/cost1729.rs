//! For #1729. Only the work of N commits after the first screen: RV_KIND, RV_N. Counted from outside (callgrind), N and 2N.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, tags::Tag};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};
unsafe fn add(d: &mut MockDoc, parent: *mut Node, tag: Tag, class: &str, text: &str) -> *mut Node {
    let n = d.create_node(tag);
    d.set_class_list(n, class);
    if class.is_empty() { d.set_attr(n, "data-bake-text", Some("")); }
    if !text.is_empty() { d.set_text(n, text); }
    d.insert_node(parent, n, null_mut());
    n
}
#[test]
fn rv_instr() { unsafe {
    let kind = std::env::var("RV_KIND").unwrap_or_default();
    if kind == "build" { println!("DEBUG ASSERTIONS {}", cfg!(debug_assertions)); return; }
    let n: usize = std::env::var("RV_N").ok().and_then(|v| v.parse().ok()).unwrap_or(0);
    if n == 0 { return; }
    // A new page each time: building it and its first commit. firstplain1000, firstgrid300: so many texts, or grids with a text beside a container.
    if let Some(rest) = kind.strip_prefix("first") {
        let (bare, sized) = (rest.starts_with("bare"), rest.starts_with("sized")); let (row, trow) = (rest.starts_with("row"), rest.starts_with("trow")); let (grid, count) = (bare || sized || row || trow || rest.starts_with("grid"), rest.trim_start_matches(char::is_alphabetic).parse::<usize>().unwrap());
        for _ in 0..n {
            let mut d = mock_doc();
            d.set_stylesheet("a", ".page { padding: 1px } .p { color: black } .grid { display: grid }");
            if sized { d.set_stylesheet("s", ".grid { grid-template-columns: repeat(2, minmax(0, 1fr)) }"); }
            if row || trow { d.set_stylesheet("r", ".row { display: flex; flex-direction: row } .trow { display: flex } .grow { flex: 1 }"); }
            if grid && !rest.contains("bare") { d.set_stylesheet("b", ".box { container-type: inline-size } @container (min-width: 100px) { .p { color: blue } }"); }
            let root = d.root; let page = add(&mut d, root, Tag::View, "page", "");
            for i in 0..count { if row || trow { let kind = if row { Tag::View } else { Tag::Text }; let g = add(&mut d, page, kind, if row { "row" } else { "trow" }, ""); let t = add(&mut d, g, Tag::Text, "t", ""); add(&mut d, t, Tag::Text, "", &format!("some words {i} beside")); let b = add(&mut d, g, kind, "box grow", ""); let t = add(&mut d, b, Tag::Text, "p", ""); add(&mut d, t, Tag::Text, "", "some plain words"); } else if grid { let g = add(&mut d, page, Tag::View, "box grid", ""); add(&mut d, g, Tag::Text, "", &format!("some words {i} beside")); let b = add(&mut d, g, Tag::View, "box", ""); add(&mut d, b, Tag::Text, "p", "some plain words"); } else { add(&mut d, page, Tag::Text, "p", &format!("text number {i:04}")); } }
            d.commit(320., 480.);
        }
        return;
    }
    let mut d = mock_doc();
    d.set_stylesheet("a", ".page { padding: 1px } .p { color: black } .up { text-transform: uppercase } .fix { width: 200px; height: 20px; flex-shrink: 0 } .big { font-size: 20px } .gone { display: none } .move { transition: color 1000000ms linear } .wait { transition: color 1000ms linear 1000000ms } .red { color: red } .flex { display: flex } .grid { display: grid }");
    if kind.starts_with("container") { d.set_stylesheet("b", ".box { container-type: inline-size } @container (min-width: 100px) { .p { color: blue } .part { color: green } }"); }
    if kind.ends_with("row") { d.set_stylesheet("r", ".row { display: flex; flex-direction: row } .trow { display: flex } .grow { flex: 1 }"); }
    let root = d.root;
    let page = add(&mut d, root, Tag::View, "page", "");
    let mut texts: Vec<*mut Node> = vec![]; let mut own: Vec<*mut Node> = vec![];
    if kind.starts_with("deep") { let depth = std::env::var("RV_DEPTH").ok().and_then(|v| v.parse().ok()).unwrap_or(1000usize); let mut at = page; for _ in 0..depth { at = add(&mut d, at, Tag::View, "p", ""); own.push(at); } for _ in 0..1000 { texts.push(0 as *mut Node); } texts[0] = add(&mut d, at, Tag::Text, "p", "deep text"); }
    else { for i in 0..1000 { let t = format!("text number {i:04}"); match kind.split(' ').next().unwrap() {
        "plain" | "class" | "height" | "sheet" | "align" | "word" | "rtlalign" | "rtlword" | "classword" | "rtlclassword" | "sameclass" | "old02" | "old02none" => { let x = add(&mut d, page, Tag::Text, "p", &t); if kind == "old02none" { d.set_style(x, bake_core::style_keys::StyleKey::TextAlign, 1., bake_core::style_keys::UNIT_POINT); } texts.push(x); own.push(x); }
        "containertext" | "containersheet" | "containerheight" => { let h = add(&mut d, page, Tag::View, "box", ""); let x = add(&mut d, h, Tag::Text, "p", &t); texts.push(x); own.push(h); }
        "containerrow" | "containertrow" => { let (kind, class) = if kind == "containerrow" { (Tag::View, "row") } else { (Tag::Text, "trow") }; let g = add(&mut d, page, kind, class, ""); let b = add(&mut d, g, Tag::Text, "t", ""); add(&mut d, b, Tag::Text, "", "beside"); let h = add(&mut d, g, kind, "box grow", ""); let x = add(&mut d, h, Tag::Text, "p", ""); texts.push(add(&mut d, x, Tag::Text, "", &t)); own.push(h); }
        "manyparts" => { let l = if i == 0 { let l = add(&mut d, page, Tag::Text, "p", ""); own.push(l); l } else { own[0] }; texts.push(add(&mut d, l, Tag::Text, "part", &t)); }
        "upper" => { let x = add(&mut d, page, Tag::Text, "p up", &t); texts.push(x); own.push(x); }
        "fixed" => { let x = add(&mut d, page, Tag::Text, "p fix", &t); texts.push(x); own.push(x); }
        "idleframe" | "idlecommit" => { let x = add(&mut d, page, Tag::Text, "p", &t); texts.push(x); own.push(x); }
        "waitframe" => { let x = add(&mut d, page, Tag::Text, if i < 100 { "p wait" } else { "p" }, &t); texts.push(x); own.push(x); }
        "frame" => { let x = add(&mut d, page, Tag::Text, if i < 100 { "p move" } else { "p" }, &t); texts.push(x); own.push(x); }
        "holder" | "boxclass" | "display" => { let h = add(&mut d, page, Tag::View, "p flex", ""); texts.push(add(&mut d, h, Tag::Text, "", &t)); own.push(h); }
        _ => { let l = add(&mut d, page, Tag::Text, "p", ""); texts.push(add(&mut d, l, Tag::Text, "", &t)); let q = add(&mut d, l, Tag::Text, "part", ""); add(&mut d, q, Tag::Text, "", " in a part"); let z = add(&mut d, l, Tag::Text, if kind == "hiddenpart" { "gone" } else { "last" }, ""); add(&mut d, z, Tag::Text, "", " last"); own.push(l); }
    } } }
    d.commit(320., 480.);
    if kind == "frame" { for &x in &own[..100] { d.set_class_list(x, "p move red"); } d.commit(320., 480.); d.tick_motion_and_flush(0.); d.tick_motion_and_flush(5.); }
    if kind == "waitframe" { for &x in &own[..100] { d.set_class_list(x, "p wait red"); } d.commit(320., 480.); d.tick_motion_and_flush(0.); d.tick_motion_and_flush(5.); }
    // The number of `left` in the JavaScript of this commit.
    let left: f64 = std::env::var("LEFT").ok().and_then(|v| v.parse().ok()).unwrap_or(0.);
    let align = bake_core::style_keys::StyleKey::TextAlign; let point = bake_core::style_keys::UNIT_POINT;
    d.set_stylesheet("w", ".left { text-align: left } .start { text-align: start } .black { color: black } .also { color: #000 }");
    d.commit(320., 480.);
    if kind.starts_with("rtl") { d.set_attr(page, "dir", Some("rtl")); d.commit(320., 480.); }
    let (mut texts_sent, mut calls) = (0, 0);
    for i in 0..n {
        d.host.calls.clear();
        let k = i * 7 % 1000;
        let mut h = 480.;
        match kind.as_str() {
            // A part of a text goes and another one comes; `manyparts`: in a text of 1,000 parts.
            "part" | "manyparts" => { let holder = if kind == "part" { own[k] } else { own[0] }; let last = *(&(*holder).children).last().unwrap(); d.remove_node(holder, last); add(&mut d, holder, Tag::Text, "part", &format!("part {i:04}")); }
            "class" => d.set_class_list(own[500], if i % 2 == 0 { "p big" } else { "p" }),
            "deeptext" => d.set_text(texts[0], &format!("deep text {i:04}")),
            "deepclass" => d.set_class_list(own[own.len() - 2], if i % 2 == 0 { "p big" } else { "p" }),
            "deepsheet" => d.set_stylesheet("m", if i % 2 == 0 { ".other { color: red }" } else { ".another { color: red }" }),
            "boxclass" => d.set_class_list(own[500], if i % 2 == 0 { "p flex big" } else { "p flex" }),
            "display" => d.set_class_list(own[500], if i % 2 == 0 { "p grid" } else { "p flex" }),
            "height" | "containerheight" => h = if i % 2 == 0 { 400. } else { 480. },
            "sheet" | "containersheet" => d.set_stylesheet("m", if i % 2 == 0 { ".other { color: red }" } else { ".another { color: red }" }),
            // Nothing changes: a frame without a transition, one with 100 that still wait, and a commit.
            "idleframe" | "waitframe" => { d.tick_motion_and_flush(10. + 0.001 * i as f64); continue; }
            "idlecommit" => {}
            // The whole page goes from `left` to `center` and back: every text moves. `word`: to another word for the same side.
            "align" | "rtlalign" => d.set_style(page, align, if i % 2 == 0 { 1. } else { left }, point),
            // The same change by a class, and two classes that say the same colour.
            "classword" | "rtlclassword" => d.set_class_list(page, if i % 2 == 0 { "page left" } else { "page start" }),
            "sameclass" => d.set_class_list(page, if i % 2 == 0 { "page black" } else { "page also" }),
            // Older JavaScript: 0 and 2. `old02none`: each text has a word of its own, so none moves.
            "old02" | "old02none" => d.set_style(page, align, if i % 2 == 0 { 2. } else { 0. }, point),
            "word" | "rtlword" => d.set_style(page, align, if i % 2 == 0 { left } else { left / 2. }, point),
            "frame" => { d.tick_motion_and_flush(10. + 900. * i as f64); continue; }
            _ => d.set_text(texts[k], &format!("text number {:04}", 2000 + i)),
        }
        d.commit(320., h);
        if std::env::var_os("CALLS").is_some() { calls += d.host.calls.len(); texts_sent += d.host.calls.iter().filter(|c| matches!(c, bake_host::HostCall::SetText { .. })).count(); }
    }
    if std::env::var_os("CALLS").is_some() { println!("CALLS {kind} {n} commits: {calls} calls, {texts_sent} texts"); let mut names = std::collections::BTreeMap::new(); for c in d.host.calls.iter() { *names.entry(format!("{c:?}").split([' ', '(']).next().unwrap().to_owned()).or_insert(0) += 1; } println!("LAST {kind} {names:?}"); }
} }
