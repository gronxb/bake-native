
/// Added by the review: the size of the memory over many changes.
#[cfg(test)]
mod rv_widths {
    use super::*;
    use crate::{doc::Doc, tags::Tag};
    use bake_host::{HostCall, MockHostConfig};
    use std::ptr::null_mut;
    type D = Box<Doc<MockHostConfig>>;
    fn len(d: &D) -> usize { [&d.text_widths.kept, &d.text_widths.old].into_iter().flatten().map(TextMeasureCache::len).sum() }
    fn measured(d: &D) -> usize { d.host.calls.iter().filter(|c| matches!(c, HostCall::MeasureText { .. })).count() }
    const CSS: &str = ".grid { display: grid } .row { display: flex } .c { container-type: inline-size } .big { font-size: 20px } .gone { display: none } @container (min-width: 1px) { .p { color: red } }";
    unsafe fn put(d: &mut D, i: usize) -> (*mut Node, *mut Node) { unsafe {
        let root = d.root;
        let [g, t, c, p] = [Tag::View, Tag::Text, Tag::View, Tag::Text].map(|tag| d.create_node(tag));
        for (n, class, parent) in [(g, if i % 2 == 0 { "grid" } else { "row" }, root), (t, "", g), (c, "c", g), (p, "p", c)] { d.set_class_list(n, class); d.insert_node(parent, n, null_mut()); }
        d.set_text(t, &format!("text {i} with words")); d.set_text(p, "in it"); (g, t)
    } }
    unsafe fn page(n: usize) -> (D, Vec<(*mut Node, *mut Node)>) { unsafe {
        let mut d = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        d.set_stylesheet("page", CSS);
        let all = (0..n).map(|i| put(&mut d, i)).collect(); d.commit(320., 480.); (d, all)
    } }
    #[test]
    fn rv_widths() { unsafe {
        let ways: [(&str, fn(&mut D, &mut Vec<(*mut Node, *mut Node)>, usize)); 9] = [
            ("one text, always new", |d, p, i| unsafe { let n = p.len(); d.set_text(p[i % n].1, &format!("time {i} now")) }), ("all texts, always new", |d, p, i| unsafe { for (k, x) in p.iter().enumerate() { d.set_text(x.1, &format!("time {i} of {k}")); } }),
            ("size of the font", |d, p, i| unsafe { d.set_attr(p[i % 50].0, "style", Some(&format!("font-size: {}px", 10. + i as f32 / 64.))) }), ("colour", |d, p, i| unsafe { d.set_attr(p[i % 50].0, "style", Some(if i % 2 == 0 { "color: red" } else { "color: blue" })) }),
            ("one goes, one comes", |d, p, i| unsafe { let root = d.root; let (g, _) = p.remove(0); d.remove_node(root, g); let n = put(d, 1000 + i); p.push(n); }), ("hide and show", |d, p, i| unsafe { d.set_class_list(p[i % 50].0, if (i / 50) % 2 == 0 { "gone" } else { "grid" }) }),
            ("stylesheets", |d, _, i| unsafe { d.set_stylesheet("m", if i % 2 == 0 { ".x { color: red }" } else { "" }) }), ("text size there and back", |d, _, i| unsafe { d.set_font_scale(1. + (i % 3) as f32 * 0.5) }), ("late fonts", |d, _, _| unsafe { d.invalidate_font_metrics() }),
        ];
        for (name, way) in ways {
            let (mut d, mut p) = page(50);
            let (first, mut most, mut calls, mut worst) = (len(&d), 0, 0, 0);
            for i in 0..2000 { d.host.calls.clear(); way(&mut d, &mut p, i); d.commit(320., 480.); most = most.max(len(&d)); let m = measured(&d); calls += m; worst = worst.max(m); }
            println!("WIDTHS {name} | first {first} | most {most} | at the end {} | measured {calls} in 2000 commits, most {worst}", len(&d));
        }
        // All but one go; the page without containers; a second document.
        let (mut d, p) = page(1000); let first = len(&d); let root = d.root;
        for x in &p[1..] { d.remove_node(root, x.0); }
        d.commit(320., 480.); let a = len(&d); d.set_stylesheet("m", ".x { color: red }"); d.commit(320., 481.); let b = len(&d); d.commit(320., 482.); d.set_stylesheet("m", ""); d.commit(320., 483.);
        println!("WIDTHS 999 of 1000 go | first {first} | then {a}, {b}, {}", len(&d));
        let (mut d, _) = page(20); let (mut e, q) = page(20); let (x, y) = (len(&d), len(&e));
        e.set_text(q[0].1, "other"); e.commit(320., 480.); d.invalidate_font_metrics();
        println!("WIDTHS two documents | {x} and {y} | the first forgets: {} and {}", len(&d), len(&e));
    } }
}
