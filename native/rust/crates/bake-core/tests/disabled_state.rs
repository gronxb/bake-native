//! `:disabled`, `:enabled` and `:checked` on native elements match what they match on the web
//! element each one stands for: a `View` with `type="button"` is a `<button>`, a `View` without it
//! is a `<div>`, a switch is `<input type="checkbox">`.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::baked::{encode_baked_from_doc, load_baked, BakedError};
use bake_core::custom_view::{CUSTOM_TYPE_CHECKBOX, CUSTOM_TYPE_METER, CUSTOM_TYPE_SELECT};
use bake_core::events::is_focusable;
use bake_core::node::Node;
use bake_core::style_keys::HANDLER_PRESS;
use bake_core::tags::Tag;
use support::{mock_doc, MockDoc};

// Margins that no default style has.
const CSS: &str = "
    :disabled { margin-top: 11px }
    :enabled { margin-left: 12px }
    :not(:disabled) { margin-right: 13px }
    :checked { margin-bottom: 14px }
    .group:disabled .in-disabled { opacity: 0.4 }
    .group:enabled .in-enabled { opacity: 0.6 }
    .peer:disabled ~ .after-disabled { opacity: 0.3 }
";

#[derive(Debug, PartialEq, Clone, Copy)]
struct Matches {
    disabled: bool,
    enabled: bool,
    not_disabled: bool,
    checked: bool,
}

const DISABLED: Matches = Matches { disabled: true, enabled: false, not_disabled: false, checked: false };
const ENABLED: Matches = Matches { disabled: false, enabled: true, not_disabled: true, checked: false };
const NEITHER: Matches = Matches { disabled: false, enabled: false, not_disabled: true, checked: false };
const ON: Matches = Matches { checked: true, ..ENABLED };

unsafe fn matches(doc: &MockDoc, n: *const Node) -> Matches {
    let is = |prop, value: &str| doc.computed_style_prop(n, prop) == value;
    Matches {
        disabled: is("margin-top", "11px"),
        enabled: is("margin-left", "12px"),
        not_disabled: is("margin-right", "13px"),
        checked: is("margin-bottom", "14px"),
    }
}

unsafe fn add(doc: &mut MockDoc, parent: *mut Node, tag: Tag, attrs: &[(&str, &str)]) -> *mut Node {
    let n = doc.create_node(tag);
    for (name, value) in attrs {
        doc.set_attr(n, name, Some(value));
    }
    doc.insert_node(parent, n, std::ptr::null_mut());
    n
}

unsafe fn custom(doc: &mut MockDoc, type_id: u32, attrs: &[(&str, &str)]) -> *mut Node {
    let n = doc.create_custom_node(type_id);
    for (name, value) in attrs {
        doc.set_attr(n, name, Some(value));
    }
    doc.insert_node(doc.root, n, std::ptr::null_mut());
    n
}

#[test]
fn every_element_matches_as_its_web_element_does() {
    unsafe {
        let cases: &[(&str, Tag, &[(&str, &str)], Matches)] = &[
            ("button", Tag::View, &[("type", "button")], ENABLED),
            ("button, disabled", Tag::View, &[("type", "button"), ("disabled", "true")], DISABLED),
            ("button, disabled as in HTML", Tag::View, &[("disabled", ""), ("type", "BUTTON")], DISABLED),
            ("button, aria-disabled alone", Tag::View, &[("type", "button"), ("aria-disabled", "true")], ENABLED),
            ("button, checked", Tag::View, &[("type", "button"), ("aria-checked", "true")], ENABLED),
            ("view", Tag::View, &[], NEITHER),
            ("view with disabled", Tag::View, &[("disabled", "true"), ("role", "button")], NEITHER),
            ("text with type and disabled", Tag::Text, &[("type", "button"), ("disabled", "true")], NEITHER),
            ("field", Tag::TextInput, &[], ENABLED),
            ("field, disabled", Tag::TextInput, &[("disabled", "true")], DISABLED),
            ("switch, never set", Tag::Switch, &[], ENABLED),
            ("switch, off", Tag::Switch, &[("checked", "false")], ENABLED),
            ("switch, on", Tag::Switch, &[("checked", "true")], ON),
            ("switch, on as in HTML", Tag::Switch, &[("checked", "")], ON),
            ("switch, aria-checked alone", Tag::Switch, &[("aria-checked", "true")], ENABLED),
            ("switch, off and disabled", Tag::Switch, &[("checked", "false"), ("disabled", "true")], DISABLED),
        ];
        let mut doc = mock_doc();
        doc.load_stylesheet(CSS);
        let root = doc.root;
        let nodes: Vec<_> = cases.iter().map(|&(_, tag, attrs, _)| add(&mut doc, root, tag, attrs)).collect();
        let select = custom(&mut doc, CUSTOM_TYPE_SELECT, &[("disabled", "true")]);
        let checkbox = custom(&mut doc, CUSTOM_TYPE_CHECKBOX, &[("checked", "true")]);
        let meter = custom(&mut doc, CUSTOM_TYPE_METER, &[("disabled", "true")]);
        doc.commit(390.0, 844.0);
        for (&(name, .., want), &n) in cases.iter().zip(&nodes) {
            assert_eq!(matches(&doc, n), want, "{name}");
        }
        assert_eq!(matches(&doc, select), DISABLED, "a select is a <select>");
        assert_eq!(matches(&doc, checkbox), ON, "a checkbox is an <input>");
        assert_eq!(matches(&doc, meter), NEITHER, "a <meter> has no disabled");
    }
}

#[test]
fn a_change_restyles_the_button_its_children_and_its_siblings() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(CSS);
        let root = doc.root;
        let button = add(&mut doc, root, Tag::View, &[("type", "button")]);
        doc.set_class_list(button, "group peer");
        let inside = add(&mut doc, button, Tag::View, &[]);
        doc.set_class_list(inside, "in-disabled");
        let inside_enabled = add(&mut doc, button, Tag::View, &[]);
        doc.set_class_list(inside_enabled, "in-enabled");
        let after = add(&mut doc, root, Tag::View, &[]);
        doc.set_class_list(after, "after-disabled");
        let switch = add(&mut doc, root, Tag::Switch, &[("checked", "false")]);
        for round in 0..2 {
            for (disabled, want, opacities) in
                [(None, ENABLED, ["1", "0.6", "1"]), (Some("true"), DISABLED, ["0.4", "1", "0.3"])]
            {
                doc.set_attr(button, "disabled", disabled);
                doc.set_attr(switch, "checked", Some(if disabled.is_some() { "true" } else { "false" }));
                doc.commit(390.0, 844.0);
                assert_eq!(matches(&doc, button), want, "round {round}");
                assert_eq!(matches(&doc, switch), if disabled.is_some() { ON } else { ENABLED }, "round {round}");
                let got = [inside, inside_enabled, after].map(|n| doc.computed_style_prop(n, "opacity"));
                assert_eq!(got, opacities, "round {round}, disabled {disabled:?}");
            }
        }
        // The `type` decides as well, and it may come last.
        doc.set_attr(button, "type", None);
        doc.commit(390.0, 844.0);
        assert_eq!(matches(&doc, button), NEITHER);
        assert_eq!(doc.computed_style_prop(inside, "opacity"), "1");
    }
}

/// A box, its label and a second button: what the hosts are told and what the focus order is.
unsafe fn host_view(css: &str, with_type: bool, disabled: bool) -> (String, Vec<bool>, String) {
    let mut doc = mock_doc();
    doc.load_stylesheet(css);
    let root = doc.root;
    let attrs: &[(&str, &str)] = if with_type { &[("type", "button"), ("role", "button")] } else { &[("role", "button")] };
    let nodes: Vec<_> = (0..2)
        .map(|i| {
            let n = add(&mut doc, root, Tag::View, attrs);
            doc.set_class_list(n, "p");
            doc.set_handlers(n, HANDLER_PRESS);
            if disabled && i == 0 {
                doc.set_attr(n, "disabled", Some("true"));
                doc.set_attr(n, "aria-disabled", Some("true"));
            }
            let label = add(&mut doc, n, Tag::Text, &[]);
            doc.set_text(label, "Save");
            n
        })
        .collect();
    doc.commit(390.0, 844.0);
    doc.set_touch_active(5.0, 5.0, true);
    doc.commit(390.0, 844.0);
    (format!("{:?}", doc.host.calls), nodes.iter().map(|&n| is_focusable(n)).collect(), doc.a11y_json())
}

#[test]
fn the_type_alone_changes_nothing_a_host_sees() {
    unsafe {
        for css in ["", ".p { padding: 8px; background-color: #abc } .p:active { opacity: 0.5 }"] {
            for disabled in [false, true] {
                let without = host_view(css, false, disabled);
                assert_eq!(host_view(css, true, disabled), without, "disabled {disabled}");
                assert_eq!(without.1, [!disabled, true]);
            }
        }
    }
}

#[test]
fn a_change_of_disabled_visits_no_more_nodes_when_no_rule_asks_for_it() {
    unsafe {
        let visited = |with_type: bool| {
            let mut doc = mock_doc();
            doc.load_stylesheet(".p { padding: 8px } .p .c { opacity: 0.5 } .p ~ .p { margin-top: 2px }");
            let root = doc.root;
            let nodes: Vec<_> = (0..20)
                .map(|_| {
                    let n = add(&mut doc, root, Tag::View, if with_type { &[("type", "button")] } else { &[] });
                    doc.set_class_list(n, "p");
                    let c = add(&mut doc, n, Tag::View, &[]);
                    doc.set_class_list(c, "c");
                    n
                })
                .collect();
            doc.commit(390.0, 844.0);
            doc.set_attr(nodes[3], "disabled", Some("true"));
            let stats = doc.commit(390.0, 844.0);
            (stats.nodes_visited, stats.host_calls)
        };
        assert_eq!(visited(true), visited(false));
    }
}

#[test]
fn a_first_screen_keeps_a_disabled_button_and_an_old_one_is_refused_or_corrected() {
    unsafe {
        let make = |with_type: bool, id: u64| {
            let mut doc = mock_doc();
            let root = doc.root;
            let n = add(&mut doc, root, Tag::View, &[("disabled", "true")]);
            if with_type {
                doc.set_attr(n, "type", Some("button"));
            }
            encode_baked_from_doc(&doc, CSS, 0, id, 390.0, 844.0)
        };
        let first = |doc: &MockDoc| *(*doc.root).children.first().expect("a node of the first screen");

        let mut doc = mock_doc();
        load_baked(&mut doc, &make(true, 7), Some(7)).unwrap();
        doc.commit(390.0, 844.0);
        assert_eq!(matches(&doc, first(&doc)), DISABLED);

        // A file of an older bundle: the host names the bytecode it runs, and the file is refused.
        let mut doc = mock_doc();
        assert_eq!(load_baked(&mut doc, &make(false, 6), Some(7)).err(), Some(BakedError::HbcMismatch));
        assert!((*doc.root).children.is_empty(), "nothing of it is shown");

        // A host that names no bytecode takes it. The attribute the renderer writes when it adopts
        // the node corrects it in the next commit.
        let mut doc = mock_doc();
        load_baked(&mut doc, &make(false, 6), None).unwrap();
        doc.commit(390.0, 844.0);
        let n = first(&doc);
        assert_eq!(matches(&doc, n), NEITHER);
        doc.set_attr(n, "type", Some("button"));
        doc.commit(390.0, 844.0);
        assert_eq!(matches(&doc, n), DISABLED);
    }
}
