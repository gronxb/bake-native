//! Which host calls a commit makes when `many` pseudo-elements come at once in a button, `depth` boxes deep.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, tags::Tag};
use bake_host::{HostCall, MockViewId};
use std::{collections::BTreeMap, ptr::null_mut};
use support::{MockDoc, mock_doc};

unsafe fn page(depth: usize, many: usize, class: &str) -> (Box<MockDoc>, *mut Node) {
    let mut d = mock_doc();
    d.set_stylesheet("a", ".t::after { color: black } .on .t::after { content: '+' }");
    let mut last = d.root;
    for i in 0..depth {
        let v = d.create_node(Tag::View);
        if i == 0 { d.set_attr(v, "role", Some("button")); }
        d.insert_node(last, v, null_mut());
        last = v;
    }
    d.set_class_list(last, class);
    for i in 0..many {
        let t = d.create_node(Tag::Text);
        d.set_class_list(t, "t");
        d.set_text(t, &format!("w{i}"));
        d.insert_node(last, t, null_mut());
    }
    d.commit(320., 480.);
    (d, last)
}

unsafe fn button_of(d: &MockDoc) -> *mut Node { (&(*d.root).children)[0] }
unsafe fn name(d: &MockDoc, node: *mut Node) -> String {
    d.host.views[&MockViewId((*node).view as usize)].a11y.as_ref().map(|a| a.label.clone()).unwrap_or_default()
}
fn short(s: &str) -> String { format!("{:?}.. ({} bytes, {} signs)", s.chars().take(14).collect::<String>(), s.len(), s.matches('+').count()) }

fn run() { unsafe {
    for (depth, many) in [(10, 100), (10, 1000), (10, 10000), (100, 100), (100, 1000), (100, 10000), (1000, 100), (1000, 1000), (1000, 10000)] {
        let (mut d, last) = page(depth, many, "");
        let button = button_of(&d);
        let view = MockViewId((*button).view as usize);
        for (step, class) in ["on", "", "on"].into_iter().enumerate() {
            let before = name(&d, button);
            d.host.calls.clear();
            d.set_class_list(last, class);
            d.commit(320., 480.);
            let mut kinds: BTreeMap<String, usize> = BTreeMap::new();
            for call in &d.host.calls {
                let text = match call { HostCall::SetA11y { view: v, .. } => if *v == view { "SetA11y of the button".into() } else { "SetA11y of another".into() }, other => format!("{other:?}") };
                let kind = if text.starts_with("SetA11y of") { text } else { text.split(|c: char| !c.is_alphanumeric()).next().unwrap().to_owned() };
                *kinds.entry(kind).or_default() += 1;
            }
            let (fresh, _) = page(depth, many, class);
            let (now, want) = (name(&d, button), name(&fresh, button_of(&fresh)));
            println!("TRACE depth {depth}, {many}, step {step} to `{class}`: {} calls {kinds:?}; name before {}, now {}, a new page {}: {}", d.host.calls.len(), short(&before), short(&now), short(&want), if now == want { "right" } else { "WRONG" });
        }
    }
} }
#[test]
fn rv_trace() { std::thread::Builder::new().stack_size(1 << 30).spawn(run).unwrap().join().unwrap(); }
