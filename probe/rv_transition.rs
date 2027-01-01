//! A color transition sends its frames to the host without a commit. What does the host have after the last one, and
//! after the next restyle of the whole page? Compares with a page built new.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, tags::Tag};
use bake_host::{HostCall, MockViewId};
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
/// The page, and the element with the transition.
unsafe fn build(shape: &str, style: &str, text: &str, red: bool, extra: bool, insets: bool, size: (f32, f32)) -> (Box<MockDoc>, *mut Node, String) {
    let mut d = mock_doc();
    d.styled_measure = Some(|_, _, t, size, _, _, _, width, _, _| {
        let all = t.chars().count() as f32 * size * 0.5;
        Some((all.min(width), (all / width.max(1.)).ceil().max(1.) * size * 1.25)) });
    let css = format!(".p {{ color: black; transition: color 100ms linear; {style} }} .p.n {{ color: red }}");
    d.set_stylesheet("app.css", &css);
    if extra { d.set_stylesheet("again", &css); }
    if insets { d.set_root_insets(20., 0., 0., 0.); }
    let root = d.root;
    let class = if red { "p n" } else { "p" };
    let p = match shape {
        "text" => add(&mut d, root, Tag::Text, class, text),
        "box" => { let b = add(&mut d, root, Tag::View, class, ""); add(&mut d, b, Tag::Text, "", text); b }
        _ => { let l = add(&mut d, root, Tag::Text, class, ""); add(&mut d, l, Tag::Text, "", text); let q = add(&mut d, l, Tag::Text, "q", ""); add(&mut d, q, Tag::Text, "", " tail"); l }
    };
    d.commit(size.0, size.1);
    (d, p, css)
}
unsafe fn has(d: &MockDoc) -> String {
    let mut out = vec![];
    let mut stack = vec![d.root];
    while let Some(n) = stack.pop() {
        if (*n).kind == Tag::Text && let Some(t) = d.host.views.get(&MockViewId((*n).view as usize)).and_then(|v| v.text_runs.as_ref()) {
            out.push(t.runs.iter().filter(|r| !r.text.is_empty()).map(|r| format!("{:?}#{:06x}", r.text, r.argb & 0xffffff)).collect::<Vec<_>>().join("+"));
        }
        stack.extend((&(*n).children).iter().rev());
    }
    out.join(" , ")
}
fn sent(d: &MockDoc) -> usize { d.host.calls.iter().filter(|c| matches!(c, HostCall::SetText { .. })).count() }

#[test]
fn rv_transition() {
    const TALL: (f32, f32) = (320., 480.);
    const LOW: (f32, f32) = (320., 300.);
    let mut bad = [0, 0];
    unsafe {
        for (what, shape, style, text) in [
            ("control", "text", "", "words"),
            ("uppercase", "text", "text-transform: uppercase", "words"),
            ("tab stops", "text", "white-space: pre", "a\tb"),
            ("break-all", "text", "word-break: break-all", "long words"),
            ("last line break", "text", "white-space: pre", "a\n"),
            ("balanced lines", "text", "font-size: 10px; text-wrap: balance; width: 50px", "ab cd ef gh"),
            ("text in a box", "box", "", " words "),
            ("text in a box, tab stops", "box", "white-space: pre", "a\tb"),
            ("text in a flex box, pre-line", "box", "display: flex; white-space: pre-line", " words "),
            ("paragraph", "line", "", "words"),
            ("paragraph, tab stops", "line", "white-space: pre", "a\tb"),
        ] {
            for next in ["height", "stylesheet", "safe area"] {
                let (mut d, p, css) = build(shape, style, text, false, false, false, TALL);
                let first = has(&d);
                d.set_class_list(p, "p n");
                d.commit(TALL.0, TALL.1);
                for t in [0., 50., 500.] { d.tick_motion_and_flush(t); }
                let last = has(&d);
                let want = has(&build(shape, style, text, true, false, false, TALL).0);
                d.host.calls.clear();
                let size = if next == "height" { LOW } else { TALL };
                if next == "stylesheet" { d.set_stylesheet("again", &css); }
                if next == "safe area" { d.set_root_insets(20., 0., 0., 0.); }
                d.commit(size.0, size.1);
                let after = has(&d);
                let want_after = has(&build(shape, style, text, true, next == "stylesheet", next == "safe area", size).0);
                bad[0] += usize::from(last != want); bad[1] += usize::from(after != want_after);
                let show = |now: &str, want: &str| if now == want { "right".to_owned() } else { format!("WRONG host {now} new page {want}") };
                println!("TRANSITION {what} | then {next} | first {first} | last frame {} | after {next}, sent {}: {}", show(&last, &want), sent(&d), show(&after, &want_after));
            }
        }
    }
    println!("TRANSITION-TOTAL 33 cases, {} wrong after the last frame, {} wrong after the next restyle", bad[0], bad[1]);
}
