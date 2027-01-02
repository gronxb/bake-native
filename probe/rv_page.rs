//! Pages from the standard input, each up to a line "END". w h dark hover active focus, then "sheet <css>", then
//! "<depth>|<v, t or l>|<id>|<class>|<style>" or "<depth>|run|-||<text>". Prints display, container width and height of each box.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{doc::HostFontMetrics, node::Node, tags::Tag};
use std::{io::{BufRead, Write}, ptr::null_mut};
use support::{MockDoc, mock_doc};
fn new_doc() -> Box<MockDoc> {
    let mut doc = mock_doc();
    doc.styled_font_metrics = Some(|_, _, size, _, _| { let line = size * 1.2; Some(HostFontMetrics { ascent: line * 0.75, descent: line * 0.25, normal_line_height: line, ..Default::default() }) });
    doc.styled_measure = Some(|_, _, text, size, _, _, _, width, _, _| {
        let letter = f64::from(size) * 1229. / 2048.; let (mut lines, mut widest) = (0, 0f64);
        for hard in text.split('\n') { let (mut at, mut count) = (0f64, 1); for word in hard.split_inclusive(' ') { let ink = word.trim_end_matches(' ').chars().count() as f64 * letter; if at > 0. && at + ink > f64::from(width) + 0.02 { count += 1; at = 0.; } widest = widest.max(at + ink); at += word.chars().count() as f64 * letter; } lines += count; }
        Some((widest.min(f64::from(width)) as f32, lines as f32 * size * 1.2))
    });
    doc
}
#[test]
fn rv_page() { unsafe {
    if std::env::var("RV_PAGES").is_err() { return; }
    let stdin = std::io::stdin(); let mut page = vec![];
    for line in stdin.lock().lines() {
        let line = line.unwrap(); if line != "END" { page.push(line); continue; }
        let words: Vec<&str> = page[0].split(' ').collect(); let head: Vec<f64> = words[..10].iter().map(|x| x.parse().unwrap()).collect();
        let mut d = new_doc(); d.set_environment(head[2] != 0., head[9] as f32, head[8] != 0., words[10]); d.set_root_insets(head[6] as f32, 0., head[6] as f32, 0.); if head[7] != 1. { d.set_font_scale(head[7] as f32); } let mut up: Vec<*mut Node> = vec![d.root]; let mut all: Vec<(i64, *mut Node)> = vec![]; let mut sheets = 0; d.set_stylesheet("kept", "@container (min-width: 1px) { .kept { color: red } }");
        for line in &page[1..] {
            if let Some(css) = line.strip_prefix("sheet ") { sheets += 1; d.set_stylesheet(&format!("s{sheets}"), css); continue; }
            let c: Vec<_> = line.splitn(5, '|').collect(); let depth: usize = c[0].parse().unwrap(); up.truncate(depth + 1);
            let n = d.create_node(match c[1] { "v" => Tag::View, "l" => Tag::List, _ => Tag::Text });
            if c[1] == "run" { d.set_attr(n, "data-bake-text", Some("")); d.set_text(n, &c[4].replace("\\n", "\n").replace("\\t", "\t")); } else { d.set_class_list(n, c[3]); if !c[4].is_empty() { d.set_attr(n, "style", Some(c[4])); } all.push((c[2].parse().unwrap(), n)); }
            d.insert_node(up[depth], n, null_mut()); up.push(n);
        }
        let at = |id: f64| all.iter().find(|x| x.0 == id as i64).map_or(null_mut(), |x| x.1);
        let (h, a, f) = (at(head[3]), at(head[4]), at(head[5])); d.input.set_hover(h); d.input.set_active(a); d.focus_node(f, false);
        d.commit(head[0] as f32, head[1] as f32);
        for t in [0., 50., 100000., 200000., 300000.] { d.tick_motion_and_flush(t); }
        let mut out = String::new();
        for (id, n) in all { out += &format!("BOX {id} {} {} {}\n", (*n).computed.display, (*n).container_size.map_or("none".into(), |(w, _)| w.to_string()), (*n).applied.frame.map_or(-1., |f| f.h)); }
        println!("{out}DONE"); std::io::stdout().flush().unwrap(); page.clear();
    }
} }
