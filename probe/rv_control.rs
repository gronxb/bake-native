//! A field and a custom view that change while their own element is `display: none`, then show. Prints, does not assert.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::tags::Tag;
use bake_host::HostCall;
use std::ptr::null_mut;
use support::mock_doc;
#[test]
fn rv_control() { unsafe {
    for hidden in [false, true] {
        let mut d = mock_doc();
        d.set_stylesheet("a", ".off { display: none }");
        let root = d.root;
        let f = d.create_node(Tag::TextInput);
        d.set_class_list(f, "f");
        d.insert_node(root, f, null_mut());
        d.set_attr(f, "value", Some("old"));
        d.commit(320., 480.);
        d.host.calls.clear();
        if hidden { d.set_class_list(f, "f off"); d.commit(320., 480.); }
        d.set_attr(f, "value", Some("new"));
        d.commit(320., 480.);
        if hidden { d.set_class_list(f, "f"); d.commit(320., 480.); }
        let calls: Vec<String> = d.host.calls.iter().filter(|c| matches!(c, HostCall::SetControl { .. })).map(|c| format!("{c:?}")).collect();
        println!("CONTROL hidden {hidden}: {} calls {calls:?}", calls.len());
    }
} }
