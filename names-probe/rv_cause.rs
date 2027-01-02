//! Two causes of the wrong lines of `rounds`, on small pages: each state next to a new page of the same content. Not for merging.
#![allow(unsafe_op_in_unsafe_fn, dangerous_implicit_autorefs)]
mod support;
use bake_core::{node::Node, style_keys::HANDLER_PRESS, tags::Tag};
use bake_host::MockViewId;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};
const CSS: &str = ".b::before{content:'B'}.on .b::before{content:none}.on .s::after{content:'!'}.on .h{display:none}.fb{width:200px;height:20px}";
/// A page: the nodes `(kind, parent, classes, words, press, for, id)`. Parent 0 is the page.
type Item = (Tag, usize, &'static str, &'static str, bool, Option<&'static str>, Option<&'static str>);
unsafe fn open(items: &[Item], words: &[(usize, &str)], on: bool) -> (Box<MockDoc>, Vec<*mut Node>) {
    let mut d = mock_doc(); d.load_stylesheet(CSS); let root = d.root; let page = d.create_node(Tag::View); d.insert_node(root, page, null_mut()); if on { d.set_attr(page, "class", Some("on")); }
    let mut all = vec![page];
    for &(kind, parent, classes, text, press, to, id) in items { let n = d.create_node(kind); d.set_class_list(n, classes); if kind == Tag::Text { d.set_text(n, text); } if press { d.set_handlers(n, HANDLER_PRESS); } d.set_attr(n, "for", to); d.set_attr(n, "id", id); all.push(n); d.insert_node(all[parent], n, null_mut()); }
    for &(i, w) in words { d.set_text(all[i], w); }
    d.commit(320., 480.); (d, all)
}
unsafe fn say(d: &MockDoc, all: &[*mut Node]) -> Vec<String> {
    all[1..].iter().map(|&n| { let v = d.host.views.get(&MockViewId((*n).view as usize)); let a = (*n).applied.a11y.as_ref(); let on = (*n).view_attached; format!("name {:?} press {} draws {:?}", if on { a.map(|a| a.label.clone()) } else { None }, on && a.is_some_and(|a| a.flags & 64 != 0), if on { v.and_then(|v| v.text_runs.as_ref()).map(|t| t.runs.iter().map(|r| r.text.clone()).collect::<String>()).filter(|t| !t.is_empty()) } else { None }) }).collect()
}
unsafe fn compare(what: &str, d: &MockDoc, all: &[*mut Node], items: &[Item], words: &[(usize, &str)], on: bool) {
    let (new, same) = open(items, words, on); let (a, b) = (say(d, all), say(&new, &same)); let bad: Vec<_> = a.iter().zip(&b).enumerate().filter(|(_, (a, b))| a != b).map(|(i, (a, b))| format!("#{} {a} | new {b}", i + 1)).collect();
    println!("CAUSE {what}: {}", if bad.is_empty() { format!("right {a:?}") } else { format!("WRONG {}", bad.join("; ")) });
}
#[test]
fn rv_cause() { unsafe {
    use Tag::{Text, TextInput, View};
    let pages: [(&str, Vec<Item>); 7] = [
        ("for, the target loses ::before", vec![(Text, 0, "fb", "w", true, Some("a"), None), (Text, 0, "fb b", "x", true, None, Some("a"))]),
        ("for, the target gets ::after", vec![(Text, 0, "fb", "w", true, Some("a"), None), (Text, 0, "fb s", "x", true, None, Some("a"))]),
        ("no for, inner press text loses ::before, a field after it", vec![(Text, 0, "", "w", true, None, None), (Text, 1, "b", "x", true, None, None), (TextInput, 1, "", "", false, None, None)]),
        ("no for, inner press text gets ::after, a field after it", vec![(Text, 0, "", "w", true, None, None), (Text, 1, "s", "x", true, None, None), (TextInput, 1, "", "", false, None, None)]),
        ("no for, inner press text with a box between, loses ::before", vec![(Text, 0, "", "w", true, None, None), (View, 1, "", "", false, None, None), (Text, 2, "fb b", "x", true, None, None), (TextInput, 1, "", "", false, None, None)]),
        ("no for, press text alone loses ::before", vec![(Text, 0, "fb b", "x", true, None, None)]),
        ("no for, three press texts, the inmost gets ::after", vec![(Text, 0, "", "w", true, None, None), (Text, 1, "", "v", true, None, None), (Text, 2, "s", "x", true, None, None), (TextInput, 1, "", "", false, None, None)]),
    ];
    for (what, items) in &pages { let (mut d, all) = open(items, &[], false);
        for (step, on) in [("on", true), ("off", false), ("on again", true)] { d.set_attr(all[0], "class", on.then_some("on")); d.commit(320., 480.); compare(&format!("{what}, {step}"), &d, &all, items, &[], on); } }
    // 6503786: the words of an inner text change, and it hides in the same commit or in the next one.
    for inner in ["h", "fb h"] { for outer in ["", "fb"] { for between in [false, true] { for change in [false, true] { for late in [false, true] {
        let items: Vec<Item> = vec![(Text, 0, outer, "w", false, None, None), (Text, 1, inner, "w", false, None, None)];
        let (mut d, all) = if late { let (mut d, mut all) = open(&items[..1], &[], false); let n = d.create_node(Text); d.set_class_list(n, inner); d.set_text(n, "w"); d.insert_node(all[1], n, null_mut()); all.push(n); d.commit(320., 480.); (d, all) } else { open(&items, &[], false) };
        let words: &[(usize, &str)] = if change { &[(2, "y y")] } else { &[] };
        for &(i, w) in words { d.set_text(all[i], w); }
        if between { d.commit(320., 480.); }
        d.set_attr(all[0], "class", Some("on")); d.commit(320., 480.);
        compare(&format!("inner {inner:?} outer {outer:?}, new words {change}, commit between {between}, came later {late}"), &d, &all, &items, words, true);
    } } } } }
} }
/// A pressable group that takes its name from a field and has a generated box: page 7010021 with other values of the field.
#[test]
fn rv_value() { unsafe {
    for class in ["fb s", "fb b2"] { for value in ["w", "v", ""] {
        let mut d = mock_doc(); d.load_stylesheet(".on .s::after{content:'!'}.b2::before{content:'B'}.fb{width:200px;height:20px}"); let root = d.root; let page = d.create_node(Tag::View); d.insert_node(root, page, null_mut()); d.set_attr(page, "class", Some("on"));
        let field = d.create_node(Tag::TextInput); d.set_attr(field, "id", Some("c")); d.set_attr(field, "value", Some(value)); d.insert_node(page, field, null_mut());
        let group = d.create_node(Tag::Text); d.set_class_list(group, class); d.set_text(group, "w"); d.set_handlers(group, HANDLER_PRESS); d.set_attr(group, "aria-labelledby", Some("c")); d.set_attr(group, "role", Some("group")); d.insert_node(page, group, null_mut());
        d.commit(320., 480.);
        println!("VALUE class {class:?}, value {value:?}: the group is {:?}, the field has {:?}", (*group).applied.a11y.as_ref().map(|a| a.label.clone()), (*field).applied.a11y.as_ref().map(|a| a.value.clone()));
    } }
} }
