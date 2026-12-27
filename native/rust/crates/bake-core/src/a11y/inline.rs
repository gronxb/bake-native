use super::{AxNodeSnapshot, AxRole, build_a11y_snapshot};
use crate::node::Node;
use crate::style_keys::HANDLER_PRESS;
use crate::tags::Tag;

/// Accessibility descendants of a paragraph, relative to it, when they are stops of their own. Empty when the
/// paragraph tells all of them with its name.
///
/// # Safety
/// Both pointers must refer to live nodes in the same document, or be null.
pub unsafe fn inline_accessibility(node: *const Node, focused: *const Node) -> String {
    let mut json = String::new();
    let Some(n) = (unsafe { node.as_ref() }) else {
        return json;
    };
    if n.text_fragments().is_empty() {
        return json;
    }
    let frame = n.applied.frame.unwrap_or_default();
    let transform = n.computed.transform;
    let tree = unsafe {
        build_a11y_snapshot(
            node,
            -frame.x - transform.tx,
            -frame.y - transform.ty,
            focused,
        )
    };
    if let Some(tree) = tree
        && (tree.children.iter().any(has_accessible_run) || unsafe { has_pressed_image(n) })
    {
        tree.write_json(&mut json);
    }
    json
}

fn has_accessible_run(node: &AxNodeSnapshot) -> bool {
    !node.test_id.is_empty()
        // The name of an image is a part of the name of its paragraph (accname 1.2, name from content).
        || !matches!(node.role, AxRole::Text | AxRole::Generic | AxRole::Image)
        || node.children.iter().any(has_accessible_run)
}

/// Whether a screen reader must reach an image of the paragraph to press it.
unsafe fn has_pressed_image(paragraph: &Node) -> bool {
    unsafe fn find(n: &Node) -> bool {
        n.children.iter().any(|&child| {
            let child = unsafe { &*child };
            let is_pressed = child.kind == Tag::Image && child.handlers & HANDLER_PRESS != 0 && !child.a11y.has_role_none();
            is_pressed && !child.computed.is_hidden() || unsafe { find(child) }
        })
    }
    paragraph.paragraph.as_ref().is_some_and(|p| p.has_images()) && unsafe { find(paragraph) }
}

#[test]
fn inline_ids_follow_visibility_without_a_second_view() {
    use crate::{doc::Doc, tags::Tag};
    use bake_host::MockHostConfig;
    use std::ptr::null_mut;
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    unsafe {
        let paragraph = doc.create_node(Tag::Text);
        let run = doc.create_node(Tag::Text);
        doc.insert_node(doc.root, paragraph, null_mut());
        doc.insert_node(paragraph, run, null_mut());
        doc.set_text(run, "Before");
        doc.set_attr(run, "data-testid", Some("old"));
        doc.commit(320., 480.);
        let json = inline_accessibility(paragraph, null_mut());
        assert!(json.contains(r#""testId":"old""#));
        assert!((*run).view.is_null());
        doc.set_attr(run, "aria-hidden", Some("true"));
        doc.commit(320., 480.);
        assert!(inline_accessibility(paragraph, null_mut()).is_empty());
    }
}

/// An image is a part of the name of its paragraph. It is a stop of its own only when somebody can press it or asks
/// for it by its id. An image in a link belongs to the link.
#[test]
fn an_image_is_a_stop_of_its_own_only_with_a_press_or_an_id() {
    use crate::{doc::Doc, style_keys::HANDLER_PRESS, tags::Tag};
    use bake_host::MockHostConfig;
    use std::ptr::null_mut;
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    unsafe {
        let paragraph = doc.create_node(Tag::Text);
        let run = doc.create_node(Tag::Text);
        let link = doc.create_node(Tag::Text);
        let image = doc.create_node(Tag::Image);
        doc.insert_node(doc.root, paragraph, null_mut());
        doc.insert_node(paragraph, run, null_mut());
        doc.insert_node(paragraph, link, null_mut());
        doc.insert_node(link, image, null_mut());
        doc.set_text(run, "Paid ");
        doc.set_attr(image, "style", Some("width:16px;height:16px"));
        doc.set_attr(image, "alt", Some("Visa"));
        doc.commit(320., 480.);
        assert_eq!(inline_accessibility(paragraph, null_mut()), "");
        doc.set_handlers(image, HANDLER_PRESS);
        doc.commit(320., 480.);
        assert!(inline_accessibility(paragraph, null_mut()).contains(r#"{"role":"img","name":"Visa""#));
        doc.set_handlers(image, 0);
        doc.set_attr(image, "data-testid", Some("logo"));
        doc.commit(320., 480.);
        assert!(inline_accessibility(paragraph, null_mut()).contains(r#""testId":"logo""#));
        doc.set_attr(image, "data-testid", None);
        doc.set_attr(link, "role", Some("link"));
        doc.commit(320., 480.);
        assert!(inline_accessibility(paragraph, null_mut()).contains(r#"{"role":"link","name":"Visa""#));
        // An image with the role `none` hears a press and is no stop, as every other box.
        doc.set_attr(link, "role", None);
        doc.set_handlers(image, HANDLER_PRESS);
        for (role, is_stop) in [(None, true), (Some("none"), false), (None, true)] {
            doc.set_attr(image, "role", role);
            doc.commit(320., 480.);
            assert_eq!(!inline_accessibility(paragraph, null_mut()).is_empty(), is_stop, "role {role:?}");
        }
        // Nothing in a hidden text is a stop, and with the role `none` it keeps its words and its image.
        doc.set_attr(paragraph, "aria-hidden", Some("true"));
        doc.commit(320., 480.);
        assert_eq!(inline_accessibility(paragraph, null_mut()), "");
        doc.set_attr(paragraph, "aria-hidden", None);
        doc.set_attr(paragraph, "role", Some("none"));
        doc.commit(320., 480.);
        assert!(inline_accessibility(paragraph, null_mut()).contains(r#"{"role":"img","name":"Visa""#));
    }
}
