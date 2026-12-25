//! WAI-ARIA AccName text traversal, HTML label association, and tree-dependent role/state helpers.

use super::role::AxRole;
use crate::node::Node;
use crate::tags::Tag;

/// Collect visible descendant text into `out` (separated by single spaces) as fallback label
/// for interactive containers like buttons, tabs, links, radios, checkboxes, and headings.
pub unsafe fn collect_descendant_text(node: *const Node, out: &mut String) {
    collect_text_ex(node, std::ptr::null(), false, out);
}

/// `collect_descendant_text`, leaving out the subtree of `skip` (a label's own control).
unsafe fn collect_text_except(node: *const Node, skip: *const Node, out: &mut String) {
    collect_text_ex(node, skip, false, out);
}

/// WAI-ARIA AccName text traversal. When `include_hidden` is true (an element directly
/// referenced by `aria-labelledby` / `aria-describedby`), hidden / `aria-hidden` targets still
/// contribute their text, matching Chromium's AXTree.
unsafe fn collect_text_ex(
    node: *const Node,
    skip: *const Node,
    include_hidden: bool,
    out: &mut String,
) {
    if node.is_null() || node == skip {
        return;
    }
    let n = &*node;
    if n.removed
        || (!include_hidden && (n.computed.is_hidden() || n.a11y.hidden))
    {
        return;
    }
    let mut push = |t: &str| {
        let t = t.trim();
        if t.is_empty() {
            return false;
        }
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(t);
        true
    };
    if n.a11y.label.as_deref().is_some_and(&mut push) {
        return;
    }
    if let Some((line, _)) = line_with_images(node, skip, include_hidden) {
        push(&line);
        return;
    }
    if let Some(txt) = n.text.as_deref() {
        let transformed =
            crate::doc::apply_text_transform(txt, n.computed.inherited.text_transform);
        push(&transformed);
    }
    for &c in &n.children {
        collect_text_ex(c, skip, include_hidden, out);
    }
}

/// The name of `node` from its content (accname 1.2 §4.3.2), the same for every role. `takes` tells whether its role
/// takes its name from there. Any other text has a name here only when an image in its lines adds to it: else the words
/// on the screen are the name, and the host answers with them.
pub(super) unsafe fn name_from_content(node: *const Node, takes: bool) -> String {
    match line_with_images(node, std::ptr::null(), false) {
        Some((name, told)) if takes || told => name,
        None if takes => {
            let mut name = String::new();
            for &child in &(*node).children {
                collect_descendant_text(child, &mut name);
            }
            name
        }
        _ => String::new(),
    }
}

/// The content of a text with images in its lines: its words as they are written, and the name of each image at its
/// place with a space on both sides. The second value tells whether an image added its name. `None` for all other nodes.
unsafe fn line_with_images(node: *const Node, skip: *const Node, include_hidden: bool) -> Option<(String, bool)> {
    unsafe fn content(n: &Node, skip: *const Node, include_hidden: bool, out: &mut String) -> bool {
        if let Some(text) = n.text.as_deref() {
            out.push_str(&crate::doc::apply_text_transform(text, n.computed.inherited.text_transform));
        }
        // Not `any`: each child adds its part.
        n.children.iter().fold(false, |told, &child| part(child, skip, include_hidden, out) | told)
    }
    unsafe fn part(node: *const Node, skip: *const Node, include_hidden: bool, out: &mut String) -> bool {
        let n = &*node;
        if node == skip || n.removed || !include_hidden && (n.computed.is_hidden() || n.a11y.hidden) {
            return false;
        }
        match n.a11y.label.as_deref().filter(|label| !label.trim().is_empty()) {
            Some(label) if n.kind == Tag::Image => {
                out.extend([" ", label, " "]);
                true
            }
            Some(label) => {
                out.push_str(label);
                false
            }
            // Chromium parts the words also for an image without an `alt`, and not for an empty one.
            None if n.kind == Tag::Image => {
                out.extend(n.get_attr("alt").is_none().then_some(' '));
                false
            }
            None => content(n, skip, include_hidden, out),
        }
    }
    let n = &*node;
    // A hidden text has no lines. Chromium puts a space between its parts (`aria-labelledby` can name one).
    if n.computed.is_hidden() || !n.paragraph.as_ref().is_some_and(|p| p.has_images()) {
        return None;
    }
    let mut raw = String::new();
    let told = content(n, skip, include_hidden, &mut raw);
    Some((raw.split_whitespace().collect::<Vec<_>>().join(" "), told))
}

/// The error message of an invalid field: the text of the elements its `aria-errormessage`
/// names, while `aria-invalid` is true (Chromium exposes it only then). Empty otherwise.
pub unsafe fn error_message_text(node: *const Node) -> String {
    let mut out = String::new();
    if node.is_null() || !(*node).a11y.invalid {
        return out;
    }
    let Some(ids) = (*node).a11y.error_message.as_deref() else {
        return out;
    };
    let root = root_of(node);
    for id in ids.split_whitespace() {
        let target = find_node_by_id(root, id);
        if !target.is_null() {
            collect_descendant_text(target, &mut out);
        }
    }
    out
}

pub(super) unsafe fn root_of(mut node: *const Node) -> *const Node {
    while !node.is_null() && !(*node).parent.is_null() {
        node = (*node).parent;
    }
    node
}

pub(super) unsafe fn find_node_by_id(cur: *const Node, id: &str) -> *const Node {
    if cur.is_null() || (*cur).removed {
        return std::ptr::null();
    }
    if (*cur).id.as_deref() == Some(id) {
        return cur;
    }
    for &c in &(*cur).children {
        let hit = find_node_by_id(c, id);
        if !hit.is_null() {
            return hit;
        }
    }
    std::ptr::null()
}

/// Native controls and press targets can receive a label.
pub fn is_labelable(n: &Node) -> bool {
    (n.control.is_some() || n.handlers & crate::style_keys::HANDLER_PRESS != 0 && !names_another(n))
        && !n.get_attr("type").is_some_and(|t| t.eq_ignore_ascii_case("hidden"))
}

fn label_for(n: &Node) -> Option<&str> {
    n.get_attr("for").or_else(|| n.get_attr("htmlFor"))
}

unsafe fn first_labelable_descendant(cur: *const Node) -> *const Node {
    for &c in &(*cur).children {
        if c.is_null() || (*c).removed {
            continue;
        }
        if is_labelable(&*c) {
            return c;
        }
        let hit = first_labelable_descendant(c);
        if !hit.is_null() {
            return hit;
        }
    }
    std::ptr::null()
}

/// The control `label` labels (HTML `label.control`): the element its `for` names when that
/// element is labelable, else (no `for`) its first labelable descendant.
pub unsafe fn labelled_control(label: *const Node) -> *const Node {
    match label_for(&*label) {
        Some(id) => {
            let target = find_node_by_id(root_of(label), id);
            if !target.is_null() && is_labelable(&*target) {
                target
            } else {
                std::ptr::null()
            }
        }
        None => first_labelable_descendant(label),
    }
}

/// A text label explicitly targets an id or wraps a control with a press handler.
pub fn names_another(n: &Node) -> bool {
    label_for(n).is_some()
        || n.kind == Tag::Text && n.handlers & crate::style_keys::HANDLER_PRESS != 0
            && n.a11y.role_override.is_none() && !n.children.is_empty()
}

pub fn named_by_another(n: &Node) -> bool {
    is_labelable(n)
}

pub(super) unsafe fn label_element_name(node: *const Node) -> String {
    let mut out = String::new();
    if !is_labelable(&*node) {
        return out;
    }
    let is_ancestor = |label: *const Node| {
        let mut cur = (*node).parent as *const Node;
        while !cur.is_null() {
            if cur == label {
                return true;
            }
            cur = (*cur).parent;
        }
        false
    };
    let id = (*node).id.as_deref().filter(|id| !id.is_empty());
    let mut labels = Vec::new();
    if id.is_some() {
        collect_labels(root_of(node), &mut labels);
    } else {
        // Only a wrapping label can label an element without an id.
        let mut cur = (*node).parent as *const Node;
        while !cur.is_null() {
            if names_another(&*cur) {
                labels.push(cur);
            }
            cur = (*cur).parent;
        }
        labels.reverse();
    }
    for label in labels {
        let names_node = match label_for(&*label) {
            Some(f) => id == Some(f),
            None => is_ancestor(label) && first_labelable_descendant(label) == node,
        };
        if names_node {
            collect_text_except(label, node, &mut out);
        }
    }
    out
}

unsafe fn collect_labels(cur: *const Node, out: &mut Vec<*const Node>) {
    if cur.is_null() || (*cur).removed || (*cur).computed.is_hidden() {
        return;
    }
    if names_another(&*cur) {
        out.push(cur);
    }
    for &c in &(*cur).children {
        collect_labels(c, out);
    }
}

/// WAI-ARIA 1.2 / Chromium: `role="row"` inside a `grid` computes its accessible name from its
/// cell contents, whereas a `<tr>` inside a `<table>` takes its name from author attributes only.
pub(super) unsafe fn is_grid_row(node: *const Node, role: AxRole) -> bool {
    if role != AxRole::Row {
        return false;
    }
    let mut cur = (*node).parent;
    while !cur.is_null() {
        let r = AxRole::from_node(&*cur);
        match r {
            AxRole::Grid => return true,
            AxRole::Table => return false,
            _ => cur = (*cur).parent,
        }
    }
    false
}

pub(super) unsafe fn resolve_labelled_by(node: *const Node) -> String {
    let n = &*node;
    let mut out = String::new();
    if let Some(ids) = n.a11y.labelled_by.as_deref() {
        let root = root_of(node);
        for id in ids.split_whitespace() {
            let target = find_node_by_id(root, id);
            if !target.is_null() {
                collect_text_ex(target, std::ptr::null(), true, &mut out);
            }
        }
    }
    out
}

pub unsafe fn effective_role(node: *const Node) -> AxRole {
    AxRole::from_node(&*node)
}

pub(super) unsafe fn effective_expanded(node: *const Node) -> Option<bool> {
    (*node).a11y.expanded
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn labelability_and_naming_predicates() {
        unsafe {
            let mut doc = crate::doc::Doc::new_with_host(bake_host::MockHostConfig::default(), bake_host::MockHostConfig::ROOT_ID);
            let input = doc.create_node(Tag::TextInput);
            assert!(is_labelable(&*input));
            assert!(named_by_another(&*input));

            doc.set_attr(input, "type", Some("hidden"));
            assert!(!is_labelable(&*input));
            assert!(!named_by_another(&*input));

            let div = doc.create_node(Tag::View);
            assert!(!is_labelable(&*div));
            assert!(!names_another(&*div));

            let label = doc.create_node(Tag::Text);
            doc.set_attr(label, "for", Some("field"));
            assert!(names_another(&*label));
        }
    }

    #[test]
    fn region_requires_explicit_role() {
        unsafe {
            let mut doc = crate::doc::Doc::new_with_host(bake_host::MockHostConfig::default(), bake_host::MockHostConfig::ROOT_ID);
            let sec = doc.create_node(Tag::View);
            doc.insert_node(doc.root, sec, std::ptr::null_mut());
            assert_eq!(effective_role(sec), AxRole::Generic);

            doc.set_attr(sec, "role", Some("region"));
            assert_eq!(effective_role(sec), AxRole::Region);

            doc.set_attr(sec, "role", None);
            assert_eq!(effective_role(sec), AxRole::Generic);

            doc.set_attr(sec, "aria-label", Some("Settings"));
            doc.set_attr(sec, "role", Some("region"));
            assert_eq!(effective_role(sec), AxRole::Region);
        }
    }

    #[test]
    fn expanded_state_follows_aria_attribute() {
        unsafe {
            let mut doc = crate::doc::Doc::new_with_host(bake_host::MockHostConfig::default(), bake_host::MockHostConfig::ROOT_ID);
            let details = doc.create_node(Tag::View);
            let summary = doc.create_node(Tag::View);
            doc.insert_node(doc.root, details, std::ptr::null_mut());
            doc.insert_node(details, summary, std::ptr::null_mut());

            assert_eq!(effective_expanded(summary), None);
            doc.set_attr(summary, "aria-expanded", Some("true"));
            assert_eq!(effective_expanded(summary), Some(true));
            doc.set_attr(summary, "aria-expanded", Some("false"));
            assert_eq!(effective_expanded(summary), Some(false));
            doc.set_attr(summary, "aria-expanded", Some("true"));
            assert_eq!(effective_expanded(summary), Some(true));
        }
    }
}
