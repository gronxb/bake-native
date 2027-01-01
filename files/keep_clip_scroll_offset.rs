#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::tags::Tag;
use bake_host::HostCall;
use std::ptr::null_mut;
use support::mock_doc;

// Chromium 159: a box that is no scroll container on both axes reads (0,0), sends no scroll event, and has its old offset again when it scrolls again.
#[test]
fn a_scrolled_box_has_its_offset_again_after_clip() {
    let mut wrong = Vec::new();
    unsafe {
        for dir in ["ltr", "rtl"] { for way in ["class", "inline", "hover", "active", "ancestor"] { for tag in [Tag::View, Tag::ScrollView] {
            for (from, to) in [("auto auto", "clip clip"), ("hidden hidden", "clip clip"), ("auto auto", "visible clip")] {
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
                // (offset, scroll events) while it clips, and after the way back.
                let want = (((0., 0.), 0), ((60. * s, 70.), 0));
                if ((out[0].0, out[0].1), (out[1].0, out[1].1)) != want {
                    wrong.push(format!("{dir} {way} {tag:?} {from} -> {to}: on {:?} back {:?} (offset, events, setScrollTo, ranges, layouts), Chromium {want:?}", out[0], out[1]));
                }
            }
        } } }
    }
    assert!(wrong.is_empty(), "{} wrong:\n{}", wrong.len(), wrong.join("\n"));
}
