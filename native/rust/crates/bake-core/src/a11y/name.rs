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
        || n.generated == Some(crate::node::GeneratedKind::Marker)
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
    let has_anon_text = n
        .children
        .iter()
        .any(|&c| (*c).generated == Some(crate::node::GeneratedKind::AnonymousText));
    if !has_anon_text {
        if let Some(txt) = n.text.as_deref() {
            let transformed =
                crate::doc::apply_text_transform(txt, n.computed.inherited.text_transform);
            push(&transformed);
        }
    }
    for &c in &n.children {
        collect_text_ex(c, skip, include_hidden, out);
    }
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

/// HTML's labelable elements, the ones a `<label>` names: button, input other than
/// type=hidden, meter, output, progress, select and textarea (and the core's own controls).
/// Not an element with a widget role: Chromium names `<div role=checkbox>` from no label.
pub fn is_labelable(n: &Node) -> bool {
    match n.kind {
        Tag::Button | Tag::Textarea | Tag::TextInput | Tag::Select | Tag::Meter | Tag::Progress => {
            true
        }
        Tag::Input => !n
            .get_attr("type")
            .is_some_and(|t| t.eq_ignore_ascii_case("hidden")),
        _ => n.control.is_some(),
    }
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

/// Whether `n` names another element: a `<label>` its control, a `<legend>` its fieldset, a
/// `<caption>` its table.
pub fn names_another(n: &Node) -> bool {
    matches!(n.kind, Tag::Label | Tag::Legend | Tag::Caption)
}

/// Whether another element can name `n` ([`label_element_name`]).
pub fn named_by_another(n: &Node) -> bool {
    matches!(n.kind, Tag::Fieldset | Tag::Table) || is_labelable(n)
}

/// The text of every `<label>` that labels `node`, in tree order, without `node`'s own subtree
/// (Chromium's name from `relatedElement`); for a `<fieldset>`, the text of its first `<legend>`
/// child (HTML-AAM; empty while that legend is hidden); for a `<table>`, the text of its first
/// `<caption>` child. Empty for any other element.
pub(super) unsafe fn label_element_name(node: *const Node) -> String {
    let mut out = String::new();
    let names = match (*node).kind {
        Tag::Fieldset => Some(Tag::Legend),
        Tag::Table => Some(Tag::Caption),
        _ => None,
    };
    if let Some(kind) = names {
        if let Some(&first) = (*node).children.iter().find(|&&c| (*c).kind == kind) {
            collect_descendant_text(first, &mut out);
        }
        return out;
    }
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
            if (*cur).kind == Tag::Label {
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
    if (*cur).kind == Tag::Label {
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

/// W3C HTML-AAM (`el-section`): `<section>` maps to `region` only when given an accessible name
/// (`aria-label`, `aria-labelledby`, or non-empty `title`), or an explicit `role="region"`.
unsafe fn has_section_accessible_name(node: *const Node) -> bool {
    let n = &*node;
    if n.a11y.label.as_deref().is_some_and(|s| !s.trim().is_empty()) {
        return true;
    }
    if !resolve_labelled_by(node).trim().is_empty() {
        return true;
    }
    n.get_attr("title").is_some_and(|s| !s.trim().is_empty())
}

/// Resolve a node's effective ARIA role, accounting for tree-dependent HTML-AAM rules
/// (such as unnamed `<section>` demoting from `region` to `generic`).
pub unsafe fn effective_role(node: *const Node) -> AxRole {
    let n = &*node;
    let role = AxRole::from_node(n);
    if n.a11y.role_override.is_none()
        && n.kind == Tag::Section
        && role == AxRole::Region
        && !has_section_accessible_name(node)
    {
        return AxRole::Generic;
    }
    role
}

/// W3C HTML-AAM: `<summary>` exposes `expanded` matching its parent `<details>` `open` attribute
/// unless explicitly overridden by `aria-expanded`.
pub(super) unsafe fn effective_expanded(node: *const Node) -> Option<bool> {
    let n = &*node;
    if n.a11y.expanded.is_some() {
        return n.a11y.expanded;
    }
    if n.kind == Tag::Summary && !n.parent.is_null() && (*n.parent).kind == Tag::Details {
        let open = (*n.parent)
            .get_attr("open")
            .is_some_and(|v| !v.eq_ignore_ascii_case("false"));
        return Some(open);
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn labelability_and_naming_predicates() {
        unsafe {
            let mut doc = crate::doc::Doc::new(crate::doc::HostCallbacks::default(), std::ptr::null_mut());
            let input = doc.create_node(Tag::Input);
            assert!(is_labelable(&*input));
            assert!(named_by_another(&*input));

            doc.set_attr(input, "type", Some("hidden"));
            assert!(!is_labelable(&*input));
            assert!(!named_by_another(&*input));

            let div = doc.create_node(Tag::Div);
            assert!(!is_labelable(&*div));
            assert!(!names_another(&*div));

            let label = doc.create_node(Tag::Label);
            let legend = doc.create_node(Tag::Legend);
            let caption = doc.create_node(Tag::Caption);
            assert!(names_another(&*label));
            assert!(names_another(&*legend));
            assert!(names_another(&*caption));

            let fieldset = doc.create_node(Tag::Fieldset);
            let table = doc.create_node(Tag::Table);
            assert!(named_by_another(&*fieldset));
            assert!(named_by_another(&*table));
        }
    }

    #[test]
    fn unnamed_section_demotes_to_generic_while_named_section_is_region() {
        unsafe {
            let mut doc = crate::doc::Doc::new(crate::doc::HostCallbacks::default(), std::ptr::null_mut());
            let sec = doc.create_node(Tag::Section);
            doc.insert_node(doc.root, sec, std::ptr::null_mut());
            assert_eq!(effective_role(sec), AxRole::Generic);

            doc.set_attr(sec, "title", Some("Details"));
            assert_eq!(effective_role(sec), AxRole::Region);

            doc.set_attr(sec, "title", Some("   "));
            assert_eq!(effective_role(sec), AxRole::Generic);

            doc.set_attr(sec, "aria-label", Some("Settings"));
            assert_eq!(effective_role(sec), AxRole::Region);
        }
    }

    #[test]
    fn summary_inherits_expanded_state_from_details_unless_overridden() {
        unsafe {
            let mut doc = crate::doc::Doc::new(crate::doc::HostCallbacks::default(), std::ptr::null_mut());
            let details = doc.create_node(Tag::Details);
            let summary = doc.create_node(Tag::Summary);
            doc.insert_node(doc.root, details, std::ptr::null_mut());
            doc.insert_node(details, summary, std::ptr::null_mut());

            assert_eq!(effective_expanded(summary), Some(false));
            doc.set_attr(details, "open", Some(""));
            assert_eq!(effective_expanded(summary), Some(true));
            doc.set_attr(details, "open", Some("false"));
            assert_eq!(effective_expanded(summary), Some(false));
            doc.set_attr(summary, "aria-expanded", Some("true"));
            assert_eq!(effective_expanded(summary), Some(true));
        }
    }
}
