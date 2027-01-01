#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::tags::Tag;
use bake_host::HostCall;
use std::ptr::null_mut;
use support::mock_doc;

fn pair(v: &str) -> (&str, &str) { let mut w = v.split(' '); let x = w.next().unwrap(); (x, w.next().unwrap_or(x)) }

// The rule that chrome.txt shows: a container clamps and says so once, anything else reads 0, says nothing and keeps the offset.
#[test]
fn rv_events() {
    let (mut bad, mut n) = (0, 0);
    unsafe {
        for dir in ["ltr", "rtl"] { for way in ["class", "inline", "hover", "active", "ancestor"] { for tag in [Tag::View, Tag::ScrollView] {
            for (from, to) in [("auto auto", "auto clip"), ("auto auto", "clip auto"), ("scroll scroll", "scroll clip"), ("hidden hidden", "hidden clip"), ("hidden hidden", "clip hidden"),
                ("auto hidden", "auto clip"), ("hidden auto", "clip auto"), ("auto auto", "clip clip"), ("hidden hidden", "clip clip"), ("auto auto", "hidden clip"), ("auto auto", "visible clip"), ("auto auto", "hidden hidden")] {
                let s = if dir == "rtl" { -1. } else { 1. };
                let mut doc = mock_doc();
                doc.load_stylesheet(&format!(".b {{ width: 100px; height: 100px; flex-shrink: 0; direction: {dir} }} .a {{ overflow: auto }} .p {{ overflow: {from} }} .q {{ overflow: {to} }} .h:hover {{ overflow: {to} }} .k:active {{ overflow: {to} }} .up .p {{ overflow: {to} }}"));
                let (around, node, content) = (doc.create_node(Tag::View), doc.create_node(tag), doc.create_node(Tag::View));
                let root = doc.root;
                doc.insert_node(root, around, null_mut());
                doc.insert_node(around, node, null_mut());
                doc.insert_node(node, content, null_mut());
                doc.set_attr(content, "style", Some("width: 300px; height: 250px; flex-shrink: 0"));
                doc.set_class_list(node, "b a");
                doc.commit(390., 844.);
                doc.scroll_to(node, 60. * s, 70., false);
                doc.commit(390., 844.);
                let base = match way { "class" | "inline" | "ancestor" => "b p", "hover" => "b p h", _ => "b p k" };
                doc.set_class_list(node, base);
                doc.commit(390., 844.);
                let mut out = vec![];
                for on in [true, false] {
                    let layouts = doc.layout_runs;
                    (doc.host.calls.clear(), doc.host.scroll_ranges.clear(), doc.host.scroll_events.clear());
                    match way {
                        "class" => doc.set_class_list(node, if on { "b q" } else { "b p" }),
                        "inline" => doc.set_attr(node, "style", on.then(|| format!("overflow: {to}")).as_deref()),
                        "hover" => doc.input.set_hover(if on { node } else { null_mut() }),
                        "active" => doc.input.set_active(if on { node } else { null_mut() }),
                        _ => doc.set_class_list(around, if on { "up" } else { "" }),
                    }
                    for _ in 0..3 { doc.commit(390., 844.); }
                    let told = doc.host.calls.iter().filter(|c| matches!(c, HostCall::SetScrollTo { .. })).count();
                    out.push((doc.scroll_offset(node), doc.host.scroll_events.len(), told, doc.host.scroll_ranges.len(), doc.layout_runs - layouts));
                }
                let (x, y) = pair(to);
                let holds = ![x, y].iter().all(|v| ["clip", "visible"].contains(v));
                let kept = if holds { (if x == "clip" { 0. } else { 60. * s }, if y == "clip" { 0. } else { 70. }) } else { (60. * s, 70.) };
                let mut want = (if holds { kept } else { (0., 0.) }, usize::from(holds && kept != (60. * s, 70.)), kept, 0usize);
                // Decision: a ScrollView with no scrolling axis is as at the parent.
                let none = tag == Tag::ScrollView && !holds;
                if none { want = ((60. * s, 70.), 0, (60. * s, 70.), 0); }
                let quiet = !none || (out[0].2, out[0].3, out[1].2, out[1].3) == (0, 0, 0, 0);
                let ok = ((out[0].0, out[0].1), (out[1].0, out[1].1)) == ((want.0, want.1), (want.2, want.3)) && quiet;
                n += 1;
                bad += usize::from(!ok);
                println!("EVENT {} {dir} {way} {tag:?} {from} -> {to}: on {:?} back {:?} (offset, events, setScrollTo, ranges, layouts); want {want:?}", if ok { "ok" } else { "DIFF" }, out[0], out[1]);
            }
        } } }
    }
    println!("EVENT-TOTAL {bad} of {n} differ");
}
