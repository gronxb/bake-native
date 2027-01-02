//! Review probe: reads PAGES, writes OUT. NUM=old sends the numbers of older JavaScript, NUM=new those of the new.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::node::Node;
use bake_core::style_keys::{StyleKey, UNIT_POINT, UNIT_UNSET};
use bake_core::tags::Tag;
use bake_host::{MockViewId, HostCall};
use std::hash::{Hash, Hasher};
use std::{fmt::Write, ptr::null_mut};
use support::{MockDoc, mock_doc};

#[derive(Clone)]
struct El { parent: i32, kind: char, class: String, align: String, dirstyle: String, dirattr: String }
struct Page { doc: Box<MockDoc>, nodes: Vec<*mut Node>, parts: Vec<Vec<*mut Node>> }
fn dash(s: &str) -> String { if s == "-" { String::new() } else { s.to_owned() } }
/// The numbers of NUM=old|new, from the line of that name in the file NUMBERS (see numbers.mjs).
fn table() -> &'static Vec<(String, f64)> {
    static T: std::sync::OnceLock<Vec<(String, f64)>> = std::sync::OnceLock::new();
    T.get_or_init(|| {
        let (file, name) = (std::fs::read_to_string(std::env::var("NUMBERS").unwrap()).unwrap(), std::env::var("NUM").unwrap());
        let line = file.lines().find_map(|l| l.strip_prefix(&format!("{name} "))).expect("the table");
        line.split(',').map(|e| e.split_once('=').map(|(w, n)| (w.to_owned(), n.parse().unwrap())).unwrap()).collect()
    })
}
fn number(word: &str) -> Option<f64> { table().iter().find(|(w, _)| w == word).map(|&(_, n)| n) }
unsafe fn class(p: &mut Page, i: usize, e: &El) {
    let base = if matches!(e.kind, 'b' | 's') { "" } else { "w " };
    p.doc.set_class_list(p.nodes[i], &format!("{base}{}", e.class));
}
unsafe fn align(p: &mut Page, i: usize, e: &El, fresh: bool) {
    let n = p.nodes[i];
    match number(&e.align) {
        Some(v) => { if !fresh && (*n).get_attr("style").is_some() { p.doc.set_attr(n, "style", None); } p.doc.set_style(n, StyleKey::TextAlign, v, UNIT_POINT) }
        None => {
            if !fresh { p.doc.set_style(n, StyleKey::TextAlign, 0., UNIT_UNSET); }
            if !e.align.is_empty() { p.doc.set_attr(n, "style", Some(&format!("text-align:{}", e.align))) }
            else if !fresh { p.doc.set_attr(n, "style", None) }
        }
    }
}
unsafe fn dirstyle(p: &mut Page, i: usize, e: &El, fresh: bool) {
    let n = p.nodes[i];
    if !e.dirstyle.is_empty() { p.doc.set_style(n, StyleKey::Direction, f64::from(u8::from(e.dirstyle == "rtl")), UNIT_POINT) }
    else if !fresh { p.doc.set_style(n, StyleKey::Direction, 0., UNIT_UNSET) }
}
unsafe fn dirattr(p: &mut Page, i: usize, e: &El, fresh: bool) {
    let n = p.nodes[i];
    if !e.dirattr.is_empty() { p.doc.set_attr(n, "dir", Some(&e.dirattr)) } else if !fresh { p.doc.set_attr(n, "dir", None) }
}
unsafe fn build(els: &[El], css: bool, sheet: &str) -> Page { build_in(els, css, sheet, 400.) }
unsafe fn build_at(els: &[El], sheet: &str, width: f32) -> Page { build_in(els, true, sheet, width) }
unsafe fn build_in(els: &[El], css: bool, sheet: &str, width: f32) -> Page {
    let mut doc = mock_doc();
    if css { doc.load_stylesheet(sheet); }
    let mut p = Page { doc, nodes: vec![], parts: vec![] };
    for (i, e) in els.iter().enumerate() {
        let tag = match e.kind { 'b' => Tag::View, 'i' | 'a' => Tag::TextInput, _ => Tag::Text };
        let n = p.doc.create_node(tag);
        p.nodes.push(n);
        p.parts.push(vec![]);
        if css { class(&mut p, i, e) } else if !matches!(e.kind, 'b' | 's') { p.doc.set_style(n, StyleKey::Width, 200., UNIT_POINT) }
        if e.kind == 'a' { p.doc.set_attr(n, "multiline", Some("true")) }
        align(&mut p, i, e, true);
        dirstyle(&mut p, i, e, true);
        dirattr(&mut p, i, e, true);
        match e.kind { 't' => p.doc.set_text(n, "words"), 'h' => p.doc.set_text(n, "אבגד"), 's' => p.doc.set_text(n, "span"), _ => {} }
        let parent = if e.parent < 0 { p.doc.root } else { p.nodes[e.parent as usize] };
        p.doc.insert_node(parent, n, null_mut());
        if e.kind == 's' { p.parts[e.parent as usize].push(n); }
        if e.kind == 'p' {
            for (text, c) in [("words", ""), ("x", "b")] {
                let k = p.doc.create_node(Tag::Text);
                if css { p.doc.set_class_list(k, c) }
                else if c == "b" { p.doc.set_style(k, StyleKey::Display, 5., UNIT_POINT); p.doc.set_style(k, StyleKey::Width, 10., UNIT_POINT); }
                p.doc.set_text(k, text);
                p.doc.insert_node(n, k, null_mut());
                p.parts[i].push(k);
            }
        }
    }
    p.doc.commit(width, 900.);
    p
}
unsafe fn leaves(p: &Page, els: &[El]) -> Vec<String> {
    let mut out = vec![];
    for (i, e) in els.iter().enumerate() {
        if matches!(e.kind, 'b' | 's') { continue; }
        let n = p.nodes[i];
        let (a, d) = p.doc.host.views.get(&MockViewId((*n).view as usize)).and_then(|v| v.text_runs.as_ref()).map_or((99, 99), |r| (r.text_align, r.direction));
        let css = (*n).css_computed.as_deref().map_or("none".to_owned(), |c| format!("{:?}", c.text_align));
        let css = format!("{css}/{:?}", (*n).computed.inherited.text_align_word);
        let placed = if e.kind == 'p' {
            let b = p.doc.node_rect(n);
            let (mut l, mut r) = (f32::MAX, f32::MIN);
            for &k in &p.parts[i] { let q = p.doc.node_rect(k); if q.w > 0. { l = l.min(q.x); r = r.max(q.x + q.w); } }
            let (l, r) = (l - b.x, b.x + b.w - r);
            if (l - r).abs() < 1.5 { 'C' } else if l.abs() < 1. { 'L' } else if r.abs() < 1. { 'R' } else { '?' }
        } else { '-' };
        out.push(format!("{i}\t{}\t{a}\t{d}\t{}\t{}\t{css}\t{placed}", e.kind, (*n).computed.inherited.text_align, (*n).computed.inherited.direction));
    }
    out
}
fn calls(doc: &mut MockDoc) -> String {
    let c = std::mem::take(&mut doc.host.calls);
    let text = c.iter().filter(|c| matches!(c, HostCall::SetText { .. })).count();
    let mut h = std::collections::hash_map::DefaultHasher::new();
    format!("{c:?}").hash(&mut h);
    let mut kinds = std::collections::BTreeMap::new();
    for c in &c { let name = format!("{c:?}"); let kind = name.split([' ', '(', '{']).next().unwrap(); *kinds.entry(if kind == "SetText" { name.chars().take(70).collect::<String>() } else { kind.to_owned() }).or_insert(0) += 1; }
    format!("{}\t{text}\t{:x}\t{}", c.len(), h.finish(), kinds.iter().map(|(k, n)| format!("{k}:{n}")).collect::<Vec<_>>().join(","))
}
#[test]
fn pages() {
    let env = |k: &str| std::env::var(k).unwrap_or_else(|_| panic!("{k}"));
    let (src, sheet) = (std::fs::read_to_string(env("PAGES")).unwrap(), std::fs::read_to_string(env("SHEET")).unwrap());
    let mut out = String::new();
    let (mut set, mut id, mut css, mut step) = (String::new(), String::new(), true, 0);
    let mut els: Vec<El> = vec![];
    let mut page: Option<Page> = None;
    for line in src.lines() {
        let w: Vec<&str> = line.split(' ').collect();
        match w[0] {
            "page" => { (set, id, css, step) = (w[1].into(), w[2].into(), w[3] == "1", 0); els.clear(); page = None; }
            "n" => { let z = w.len(); els.push(El { parent: w[2].parse().unwrap(), kind: w[3].chars().next().unwrap(), class: dash(&w[4..z - 3].join(" ")), align: dash(w[z - 3]), dirstyle: dash(w[z - 2]), dirattr: dash(w[z - 1]) }); }
            "set" => unsafe {
                let (i, v) = (w[1].parse::<usize>().unwrap(), dash(&w[3..].join(" ")));
                let p = page.as_mut().unwrap();
                match w[2] {
                    "class" => { els[i].class = v; let e = els[i].clone(); class(p, i, &e) }
                    "align" => { els[i].align = v; let e = els[i].clone(); align(p, i, &e, false) }
                    "dirstyle" => { els[i].dirstyle = v; let e = els[i].clone(); dirstyle(p, i, &e, false) }
                    _ => { els[i].dirattr = v; let e = els[i].clone(); dirattr(p, i, &e, false) }
                }
            },
            "commit" => unsafe {
                if page.is_none() { page = Some(build(&els, css, &sheet)); } else { page.as_mut().unwrap().doc.commit(400., 900.); }
                let p = page.as_mut().unwrap();
                let got = leaves(p, &els);
                for l in &got { writeln!(out, "V\t{set}\t{id}\t{step}\t{l}").unwrap(); }
                writeln!(out, "C\t{set}\t{id}\t{step}\t{}", calls(&mut p.doc)).unwrap();
                // One more commit in which nothing changed.
                p.doc.commit(400., 900.);
                writeln!(out, "I\t{set}\t{id}\t{step}\t{}", calls(&mut p.doc)).unwrap();
                let fresh = leaves(&build(&els, css, &sheet), &els);
                for (a, b) in got.iter().zip(&fresh) { if a != b { writeln!(out, "F\t{set}\t{id}\t{step}\t{a}\t!=\t{b}").unwrap(); } }
                step += 1;
            },
            _ => {}
        }
    }
    std::fs::write(env("OUT"), out).unwrap();
}

/// What the core does with every number: by `set_style`, and through a `.baked` file. Writes READ.
#[test]
fn readers() {
    use bake_core::baked::{encode_baked_from_doc, load_baked};
    let mut numbers = vec![0., -0., 1., 2., 3., 4., 5., 255., 256., 1e300, -1., -0.5, 0.1, 0.25, 0.5, 0.75, 0.999_999_999, 1.25, 1.5, 1.999_999, 2.000_001, 2.1, 2.25, 2.5, 2.75, 2.999_999, 3.5, 4.5, f64::from(0.1f32), f64::NAN, f64::INFINITY, f64::NEG_INFINITY];
    for l in std::fs::read_to_string(std::env::var("NUMBERS").unwrap()).unwrap().lines() {
        for e in l.split_once(' ').unwrap().1.split(',') { numbers.push(e.split_once('=').unwrap().1.parse().unwrap()); }
    }
    let mut seen = std::collections::HashSet::new();
    numbers.retain(|n| seen.insert(n.to_bits()));
    let sheet = std::fs::read_to_string(std::env::var("SHEET").unwrap()).unwrap();
    let mut out = String::new();
    for number in numbers { for css in [true, false] { for dir in ["ltr", "rtl"] { for on_parent in [false, true] { unsafe {
        let el = |parent, kind: char| El { parent, kind, class: String::new(), align: String::new(), dirstyle: if parent < 0 { dir.into() } else { String::new() }, dirattr: String::new() };
        let els = [el(-1, 'b'), el(0, 't'), el(0, 'p'), el(0, 'i'), el(0, 'a')];
        // The live page, in which the number came after the first commit, and the same page through a `.baked` file.
        let both = || {
            let mut p = build(&els, css, &sheet);
            for i in if on_parent { vec![0] } else { vec![1, 2, 3, 4] } { p.doc.set_style(p.nodes[i], StyleKey::TextAlign, number, UNIT_POINT); }
            p.doc.commit(400., 900.);
            let bytes = encode_baked_from_doc(&p.doc, if css { &sheet } else { "" }, 0, 0, 400., 900.);
            let mut q = mock_doc();
            load_baked(&mut q, &bytes, None).expect("load .baked");
            q.commit(400., 900.);
            let mut nodes = vec![(&(*q.root).children)[0]];
            let kids: &Vec<*mut Node> = &(*nodes[0]).children;
            nodes.extend(kids.iter().copied());
            let parts = nodes.iter().enumerate().map(|(i, &n)| if i == 2 { let k: &Vec<*mut Node> = &(*n).children; k.to_vec() } else { vec![] }).collect();
            (p, Page { doc: q, nodes, parts })
        };
        let other = if dir == "ltr" { 1. } else { 0. };
        // The word of the stylesheet and of the core (column 6) is inside the core: no host gets it.
        let bare = |l: &str| l.split('\t').enumerate().filter(|&(i, _)| i != 6).map(|(_, c)| c.to_owned()).collect::<Vec<_>>();
        let (mut p, mut q) = both();
        let (rows, mut baked) = (leaves(&p, &els), leaves(&q, &els));
        // Calibration: one row in which only the number of the host is wrong, or only the place. The waiting word differs there too.
        if number == 0.5 && css && dir == "ltr" && on_parent { if let Some((row, column, value)) = match std::env::var("FAULT").as_deref() { Ok("host") => Some((0, 2, "1")), Ok("place") => Some((1, 7, "R")), _ => None } {
            let mut c: Vec<String> = baked[row].split('\t').map(str::to_owned).collect(); assert_ne!(c[column], value); c[column] = value.into(); baked[row] = c.join("\t");
        } }
        // (a) Now: all that a host has or the core places. (b) After a restyle: the word too. (c) Both pages go on in the same way.
        let mut bad = vec![String::new(); rows.len()];
        let mut note = |what: &str, live: &[String], back: &[String], word: bool| for (i, (a, b)) in live.iter().zip(back).enumerate() { if if word { a != b } else { bare(a) != bare(b) } { let _ = write!(bad[i.min(3)], "{what}: {a} != {b}; "); } };
        note("now", &rows, &baked, false);
        for (what, d) in [("direction turned", other), ("direction back", 1. - other)] {
            for page in [&mut p, &mut q] { page.doc.set_style(page.nodes[0], StyleKey::Direction, d, UNIT_POINT); page.doc.commit(400., 900.); }
            note(what, &leaves(&p, &els), &leaves(&q, &els), true);
        }
        note("live page after a restyle", &leaves(&p, &els), &baked, true);
        let (mut p, mut q) = both();
        let mut more = els.to_vec(); more.push(El { dirstyle: if dir == "ltr" { "rtl".into() } else { "ltr".into() }, ..el(0, 't') });
        for page in [&mut p, &mut q] {
            let text = page.doc.create_node(Tag::Text);
            page.doc.set_text(text, "words");
            page.doc.set_style(text, StyleKey::Direction, other, UNIT_POINT);
            let parent = page.nodes[0];
            page.doc.insert_node(parent, text, null_mut());
            page.nodes.push(text); page.parts.push(vec![]);
            page.doc.commit(400., 900.);
        }
        let (live, back) = (leaves(&p, &more), leaves(&q, &more));
        note("a child comes", &live, &back, false);
        note("the child", &live[4..], &back[4..], true);
        for ((a, b), bad) in rows.iter().zip(&baked).zip(&bad) { writeln!(out, "R\t{number:?}\t{css}\t{dir}\t{on_parent}\t{a}\t{}", if !bad.is_empty() { bad.as_str() } else if a == b { "baked same" } else { "word later" }).unwrap(); }
    } } } } }
    std::fs::write(std::env::var("READ").unwrap(), out).unwrap();
}

/// Each page restyles as a whole into the other directions and words, in four ways. What the host has of each text must be
/// what it has in a page that was built that way.
#[test]
fn whole() {
    let env = |k: &str| std::env::var(k).unwrap_or_else(|_| panic!("{k}"));
    let (src, one) = (std::fs::read_to_string(env("PAGES")).unwrap(), std::fs::read_to_string(env("SHEET")).unwrap());
    let directions = ".ltr { direction: rtl } .rtl { direction: ltr }";
    let words = ".a-left { text-align: start } .a-start { text-align: right } .a-right { text-align: end } .a-end { text-align: left }";
    let off = ".w { display: none !important }";
    let mut pages: Vec<(String, Vec<El>)> = vec![];
    let mut open = false;
    for line in src.lines() {
        let w: Vec<&str> = line.split(' ').collect();
        match w[0] {
            "page" => { open = w[3] == "1"; if open { pages.push((w[2].into(), vec![])) } }
            "n" if open => { let z = w.len(); pages.last_mut().unwrap().1.push(El { parent: w[2].parse().unwrap(), kind: w[3].chars().next().unwrap(), class: dash(&w[4..z - 3].join(" ")), align: dash(w[z - 3]), dirstyle: dash(w[z - 2]), dirattr: dash(w[z - 1]) }); }
            "commit" => open = false,
            _ => {}
        }
    }
    unsafe fn host(p: &Page) -> Vec<String> {
        p.nodes.iter().chain(p.parts.iter().flatten()).map(|&n| {
            let r = p.doc.node_rect(n);
            let runs = p.doc.host.views.get(&MockViewId((*n).view as usize)).and_then(|v| v.text_runs.as_ref());
            format!("{runs:?} at {} {} {} {}", r.x, r.y, r.w, r.h)
        }).collect()
    }
    let mut total = [0usize; 6];
    for (what, other) in [("directions", directions.to_owned()), ("words", words.to_owned()), ("both", format!("{directions} {words}"))] {
        for how in ["stylesheet", "media", "hidden", "hidden and media"] {
            let two = format!("{one} {other}");
            let media = format!("{one} @media (min-width: 600px) {{ {other} }}");
            let hidden_media = format!("{one} @media (min-width: 600px) {{ {other} }} @media (min-width: 600px) and (max-width: 800px) {{ {off} }}");
            let (mut leaves, mut changed, mut wrong, mut texts, mut example) = (0usize, 0usize, 0usize, 0usize, String::new());
            for (id, els) in &pages { unsafe {
                let first = if how == "media" { &media } else if how == "hidden and media" { &hidden_media } else { &one };
                let mut p = build(els, true, first);
                let before = host(&p);
                let width = if how == "media" { 700. } else if how == "hidden and media" { 900. } else { 400. };
                match how {
                    "hidden" => { p.doc.replace_stylesheet(&format!("{two} {off}")); p.doc.commit(400., 900.); p.doc.replace_stylesheet(&two); }
                    "hidden and media" => { p.doc.commit(700., 900.); }
                    "stylesheet" => p.doc.replace_stylesheet(&two),
                    _ => {}
                }
                p.doc.host.calls.clear();
                p.doc.commit(width, 900.);
                texts += p.doc.host.calls.iter().filter(|c| matches!(c, HostCall::SetText { .. })).count();
                // Built with the last stylesheet, at the last width from the start.
                let new = build_at(els, if width == 400. { &two } else { first }, width);
                for (i, (a, b)) in host(&p).iter().zip(&host(&new)).enumerate() {
                    leaves += 1;
                    changed += usize::from(before[i] != *a);
                    if a != b { wrong += 1; if example.is_empty() { example = format!("page {id} node {i}: {a} != {b}").chars().take(900).collect(); } }
                }
            } }
            println!("WHOLE {what} by {how}: {} pages, {leaves} values, changed {changed}, other than in a new page {wrong}, SetText {texts} {example}", pages.len());
            total[0] += leaves; total[1] += wrong;
        }
    }
    println!("WHOLE total {} wrong {}", total[0], total[1]);
}
