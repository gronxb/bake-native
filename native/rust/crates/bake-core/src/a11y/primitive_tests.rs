use super::*;
use crate::a11y::{compute_applied_a11y, BAKE_A11Y_HEADING};
use crate::doc::Doc;
use crate::style_keys::{HANDLER_POINTER, HANDLER_PRESS, HANDLER_SCROLL, HANDLER_WHEEL};
use bake_host::MockHostConfig;
use std::ptr::null_mut;

fn document() -> Box<Doc<MockHostConfig>> {
    Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID)
}

#[test]
fn is_text_agrees_with_the_role() {
    let texts: [&[(&str, &str)]; 8] = [
        &[],
        &[("role", "heading"), ("aria-level", "2")],
        &[("aria-level", "2")],
        &[("aria-level", "9")],
        &[("role", "button")],
        &[("role", "status")],
        &[("role", "none")],
        &[("type", "checkbox")],
    ];
    unsafe {
        let mut doc = document();
        for tag in [Tag::Text, Tag::View, Tag::Image, Tag::TextInput] {
            for attrs in texts {
                for with_child in [false, true] {
                    if with_child && !matches!(tag, Tag::Text | Tag::View) {
                        continue;
                    }
                    let node = doc.create_node(tag);
                    for &(key, value) in attrs {
                        doc.set_attr(node, key, Some(value));
                    }
                    if with_child {
                        let child = doc.create_node(Tag::Text);
                        doc.insert_node(node, child, null_mut());
                    }
                    let role = AxRole::from_node(&*node);
                    assert_eq!(AxRole::is_text(&*node), role == AxRole::Text, "{tag:?} {attrs:?} {with_child}: {role:?}");
                    if attrs.is_empty() && !with_child {
                        assert_eq!(role == AxRole::Text, tag == Tag::Text);
                    }
                }
            }
        }
    }
}

#[test]
fn primitive_defaults_reach_both_the_host_and_the_snapshot() {
    unsafe {
        let mut doc = document();
        let cases = [
            (Tag::View, AxRole::Button, "Save", 0),
            (Tag::Text, AxRole::Heading, "Options", 3),
            (Tag::TextInput, AxRole::TextField, "Filter", 0),
            (Tag::Switch, AxRole::Switch, "Alerts", 0),
            (Tag::Image, AxRole::Image, "Logo", 0),
            (Tag::List, AxRole::List, "Results", 0),
        ];
        for (tag, _, name, _) in cases {
            let node = doc.create_node(tag);
            doc.set_attr(node, "id", Some(name));
            match tag {
                Tag::View => {
                    doc.set_handlers(node, HANDLER_PRESS);
                    let caption = doc.create_node(Tag::Text);
                    doc.set_text(caption, name);
                    doc.insert_node(node, caption, null_mut());
                }
                Tag::Text => {
                    doc.set_attr(node, "aria-level", Some("3"));
                    doc.set_text(node, name);
                }
                Tag::Image => doc.set_attr(node, "alt", Some(name)),
                _ => doc.set_attr(node, "aria-label", Some(name)),
            }
            doc.insert_node(doc.root, node, null_mut());
        }
        doc.commit(320.0, 480.0);
        let tree = doc.a11y_snapshot().unwrap();
        assert_eq!(tree.children.len(), cases.len());
        for ((_, role, name, level), child) in cases.into_iter().zip(tree.children) {
            let host = doc
                .host
                .views
                .values()
                .filter_map(|view| view.a11y.as_ref())
                .find(|ax| ax.test_id == name)
                .unwrap_or_else(|| panic!("missing host metadata for {name}"));
            assert_eq!(
                (child.role, child.label.as_str(), child.heading_level),
                (role, name, level)
            );
            assert_eq!(
                (host.role, host.label.as_str(), host.heading_level),
                (role as u8, name, level)
            );
            assert_eq!(host.flags & BAKE_A11Y_HEADING != 0, role == AxRole::Heading);
        }
    }
}

#[test]
fn only_activation_on_a_view_implies_button() {
    unsafe {
        let mut doc = document();
        let view = doc.create_node(Tag::View);
        for mask in [
            HANDLER_POINTER,
            HANDLER_SCROLL,
            HANDLER_WHEEL,
            HANDLER_POINTER | HANDLER_SCROLL,
        ] {
            doc.set_handlers(view, mask);
            assert_eq!(AxRole::from_node(&*view), AxRole::Generic);
        }
        doc.set_handlers(view, HANDLER_PRESS | HANDLER_POINTER);
        assert_eq!(AxRole::from_node(&*view), AxRole::Button);
        doc.set_attr(view, "for", Some("field"));
        assert_eq!(AxRole::from_node(&*view), AxRole::Generic);
        doc.set_attr(view, "for", None);
        doc.set_handlers(view, 0);
        assert_eq!(AxRole::from_node(&*view), AxRole::Generic);
    }
}

#[test]
fn only_text_with_a_valid_level_infers_heading_even_with_nested_runs() {
    unsafe {
        let mut doc = document();
        let text = doc.create_node(Tag::Text);
        let run = doc.create_node(Tag::Text);
        doc.set_text(run, "Section");
        doc.insert_node(text, run, null_mut());
        let view = doc.create_node(Tag::View);
        doc.set_attr(view, "aria-level", Some("3"));
        assert_eq!(AxRole::from_node(&*view), AxRole::Generic);
        for level in 1..=6 {
            doc.set_attr(text, "aria-level", Some(&level.to_string()));
            let ax = compute_applied_a11y(text);
            assert_eq!(ax.role, AxRole::Heading as u8);
            assert_eq!(ax.heading_level, level);
            assert_eq!(ax.label, "Section");
        }
        for level in [Some("7"), Some("0"), Some("1.5"), None] {
            doc.set_attr(text, "aria-level", level);
            let ax = compute_applied_a11y(text);
            assert_eq!(ax.role, AxRole::Generic as u8);
            assert_eq!(ax.flags & BAKE_A11Y_HEADING, 0);
            assert_eq!(ax.heading_level, 0);
        }
    }
}

#[test]
fn explicit_roles_win_and_removing_them_restores_inference() {
    unsafe {
        let mut doc = document();
        for (tag, default, explicit, expected) in [
            (Tag::View, AxRole::Button, "link", AxRole::Link),
            (Tag::Text, AxRole::Heading, "note", AxRole::Note),
            (
                Tag::TextInput,
                AxRole::TextField,
                "searchbox",
                AxRole::SearchBox,
            ),
            (Tag::Switch, AxRole::Switch, "checkbox", AxRole::CheckBox),
            (Tag::Switch, AxRole::Switch, "radio", AxRole::Radio),
            (Tag::Image, AxRole::Image, "presentation", AxRole::Generic),
            (Tag::List, AxRole::List, "listbox", AxRole::ListBox),
        ] {
            let node = doc.create_node(tag);
            match tag {
                Tag::View => doc.set_handlers(node, HANDLER_PRESS),
                Tag::Text => doc.set_attr(node, "aria-level", Some("2")),
                Tag::Image => doc.set_attr(node, "alt", Some("Logo")),
                _ => {}
            }
            for attr in ["role", "accessibilityRole"] {
                doc.set_attr(node, attr, Some(explicit));
                let ax = compute_applied_a11y(node);
                assert_eq!(ax.role, expected as u8);
                assert_eq!(ax.flags & BAKE_A11Y_HEADING, 0);
                doc.set_attr(node, attr, None);
                assert_eq!(AxRole::from_node(&*node), default);
            }
        }
    }
}

#[test]
fn empty_image_alternative_is_decorative_unless_named_or_overridden() {
    unsafe {
        let mut doc = document();
        let image = doc.create_node(Tag::Image);
        doc.set_attr(image, "alt", Some(""));
        doc.insert_node(doc.root, image, null_mut());
        assert_eq!(
            doc.a11y_snapshot().unwrap().children[0].role,
            AxRole::Generic
        );
        doc.set_attr(image, "aria-label", Some("Map"));
        let tree = doc.a11y_snapshot().unwrap();
        assert_eq!(tree.children[0].role, AxRole::Image);
        assert_eq!(tree.children[0].label, "Map");
        doc.set_attr(image, "aria-label", None);
        doc.set_attr(image, "role", Some("img"));
        assert_eq!(AxRole::from_node(&*image), AxRole::Image);
    }
}

#[test]
fn inferred_heading_refreshes_its_name_when_a_nested_run_changes() {
    unsafe {
        let mut doc = document();
        let title = doc.create_node(Tag::Text);
        doc.set_attr(title, "id", Some("title"));
        doc.set_attr(title, "aria-level", Some("2"));
        let run = doc.create_node(Tag::Text);
        doc.insert_node(title, run, null_mut());
        doc.insert_node(doc.root, title, null_mut());
        for caption in ["Before", "After"] {
            doc.set_text(run, caption);
            doc.commit(320.0, 480.0);
            let host = doc
                .host
                .views
                .values()
                .filter_map(|view| view.a11y.as_ref())
                .find(|ax| ax.test_id == "title")
                .unwrap();
            assert_eq!(host.label, caption);
            assert_eq!(doc.a11y_snapshot().unwrap().children[0].label, caption);
        }
    }
}
