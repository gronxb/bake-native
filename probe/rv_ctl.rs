//! What the host is told as the name of each control, for each way a name comes and goes.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{custom_view::*, node::Node, style_keys::{StyleKey, UNIT_POINT}, tags::Tag};
use bake_host::{HostCall, MockViewId};
use std::ptr::null_mut;
use support::{mock_doc, MockDoc};

unsafe fn control(d: &mut MockDoc, what: &str) -> *mut Node {
    let n = match what {
        "switch" => d.create_node(Tag::Switch), "slider" => d.create_node(Tag::Slider), "spinner" => d.create_node(Tag::ActivityIndicator),
        "select" => d.create_custom_node(CUSTOM_TYPE_SELECT), "progress" => d.create_custom_node(CUSTOM_TYPE_PROGRESS), _ => d.create_node(Tag::View) };
    d.set_style(n, StyleKey::Width, 40., UNIT_POINT); d.set_style(n, StyleKey::Height, 20., UNIT_POINT); n
}
#[test]
fn rv_ctl() { unsafe {
    let ways = ["aria-label", "words of for", "for taken away", "text with for removed", "text with for hidden for readers", "words of labelledby", "aria-label of labelledby", "id of labelledby", "labelledby removed", "sign ::after of labelledby", "label with display none"];
    for what in ["switch", "slider", "select", "progress", "spinner", "plain view"] { for way in ways { for fixed in [false, true] {
        let mut d = mock_doc(); d.load_stylesheet(".sign::after { content: 'X' } .gone { display: none }"); let root = d.root;
        let (t, c) = (d.create_node(Tag::Text), control(&mut d, what));
        if fixed { d.set_style(t, StyleKey::Width, 90., UNIT_POINT); d.set_style(t, StyleKey::Height, 20., UNIT_POINT); }
        d.set_attr(c, "id", Some("c")); d.insert_node(root, t, null_mut()); d.insert_node(root, c, null_mut());
        let by = way.contains("labelledby"); if by { d.set_attr(t, "id", Some("t")); d.set_attr(c, "aria-labelledby", Some("t")); } else if way != "aria-label" { d.set_attr(t, "for", Some("c")); }
        // Without a name, with "X", and without one again. Each step is one commit.
        let set = |d: &mut MockDoc, t: &mut *mut Node, on: bool| match way {
            "aria-label" => { d.set_attr(c, "aria-label", on.then_some("X")); }
            "aria-label of labelledby" => { d.set_attr(*t, "aria-label", on.then_some("X")); }
            "sign ::after of labelledby" => { d.set_class_list(*t, if on { "sign" } else { "" }); }
            "for taken away" => { d.set_text(*t, "X"); d.set_attr(*t, "for", on.then_some("c")) }
            "text with for hidden for readers" => { d.set_text(*t, "X"); d.set_attr(*t, "aria-hidden", (!on).then_some("true")) }
            "id of labelledby" => { d.set_text(*t, "X"); d.set_attr(*t, "id", on.then_some("t")) }
            "label with display none" => { d.set_text(*t, "X"); d.set_class_list(*t, if on { "" } else { "gone" }) }
            "text with for removed" | "labelledby removed" => { if on { if (**t).parent.is_null() { let n = d.create_node(Tag::Text); if by { d.set_attr(n, "id", Some("t")); } else { d.set_attr(n, "for", Some("c")); } d.insert_node(root, n, c); *t = n; } d.set_text(*t, "X"); } else if !(**t).parent.is_null() { let p = (**t).parent; d.remove_node(p, *t); *t = d.create_node(Tag::Text); } }
            _ => { d.set_text(*t, if on { "X" } else { "" }); }
        };
        let (mut t, mut line) = (t, String::new());
        for on in [false, true, false, true, false] {
            let from = d.host.calls.len(); set(&mut d, &mut t, on); d.commit(393., 852.);
            let id = MockViewId((*c).view as usize);
            let told: Vec<String> = d.host.calls[from..].iter().filter_map(|h| match h { HostCall::SetA11y { view, a11y } if *view == id => Some(a11y.label.clone()), _ => None }).collect();
            let has = d.host.views.get(&id).and_then(|v| v.a11y.as_ref()).map(|a| a.label.clone());
            line += &format!(" | {}: told {told:?} has {has:?}", if on { "X" } else { "none" });
        }
        println!("CTL {what}; {way}; {}{line}", if fixed { "fixed" } else { "free" });
    } } }
} }
