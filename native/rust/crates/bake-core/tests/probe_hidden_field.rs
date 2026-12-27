//! Probe, prints only, never merge: the value that the host has of a field that got a new one while it was hidden.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::tags::Tag;
use bake_host::MockViewId;
use std::ptr::null_mut;
use support::mock_doc;

#[test]
fn the_value_after_hide_and_show() {
    for steps in [&["value", "|"][..], &["gone", "value", "|", "", "|"], &["gone", "|", "value", "|", "", "|"], &["gone", "|", "value", "", "|"]] {
        unsafe {
            let mut doc = mock_doc();
            doc.set_stylesheet("test", ".gone { display: none }");
            let field = doc.create_node(Tag::TextInput);
            doc.set_attr(field, "value", Some("old"));
            let root = doc.root;
            doc.insert_node(root, field, null_mut());
            doc.commit(400., 800.);
            for &step in steps {
                match step {
                    "|" => { doc.commit(400., 800.); }
                    "value" => { doc.set_attr(field, "value", Some("new")); }
                    class => { doc.set_class_list(field, class); }
                }
            }
            let view = &doc.host.views[&MockViewId((*field).view as usize)];
            let value = &view.control.as_ref().unwrap().value;
            println!("{} {steps:?}: the host has {value:?}", if value == "new" { "right" } else { "WRONG" });
        }
    }
}
