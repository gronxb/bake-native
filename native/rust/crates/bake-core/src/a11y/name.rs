//! WAI-ARIA AccName text traversal, HTML label association, and tree-dependent role/state helpers.

use super::role::AxRole;
use crate::controls::ControlKind;
use crate::doc::references::References;
use crate::node::{GeneratedKind, Node};
use crate::sticky::{POSITION_ABSOLUTE, POSITION_FIXED};
use crate::style_keys::StyleKey;
use crate::tags::{
    DISPLAY_BLOCK, DISPLAY_FLEX, DISPLAY_GRID, DISPLAY_INLINE, DISPLAY_INLINE_FLEX, DISPLAY_NONE, Tag,
};
use std::cmp::Ordering;
use std::collections::HashSet;

/// Builds a name from pieces of text. White space collapses to one space, also across pieces, and none is kept at the ends.
struct NameText<'a> {
    out: &'a mut String,
    /// A space goes before the next character.
    gap: bool,
    reading: Option<Reading<'a>>,
}

/// The elements that one name has read.
type Read = HashSet<*const Node>;

/// What a label of `field` leaves out: the field, and each element that the same name has `read` before. `field` is null for
/// an element that an id points at, which is read each time.
struct Reading<'a> {
    field: *const Node,
    read: Option<&'a mut Read>,
}

impl<'a> NameText<'a> {
    /// Continues `out`: what is already in it came from another element, so a space follows it.
    fn new(out: &'a mut String) -> Self {
        Self { out, gap: true, reading: None }
    }

    fn reading(out: &'a mut String, field: *const Node, read: Option<&'a mut Read>) -> Self {
        Self { reading: Some(Reading { field, read }), ..Self::new(out) }
    }

    /// Whether to leave `node` out. It counts as read from here on. `in_line`: it is a part of the line around it.
    fn leaves_out(&mut self, node: *const Node, in_line: impl FnOnce() -> bool) -> bool {
        let Some(Reading { field, read }) = &mut self.reading else { return false };
        let is_field = node == *field;
        let out = is_field || read.as_mut().is_some_and(|read| !read.insert(node)) && !field.is_null();
        self.gap |= is_field || out && !in_line();
        out
    }

    fn push(&mut self, text: &str) {
        for c in text.chars() {
            if c.is_ascii_whitespace() {
                self.gap = true;
                continue;
            }
            if self.gap && !self.out.is_empty() {
                self.out.push(' ');
            }
            self.gap = false;
            self.out.push(c);
        }
    }
}

/// Collect visible descendant text into `out` as fallback label for interactive containers like
/// buttons, tabs, links, radios, checkboxes, and headings. See [`collect_text`] for the spaces.
pub unsafe fn collect_descendant_text(node: *const Node, out: &mut String) {
    collect_text(node, Texts::Shown, false, &mut NameText::new(out));
}

/// The name `node` takes from what is inside it.
pub(super) unsafe fn name_from_children(node: *const Node) -> String {
    let mut out = String::new();
    let mut name = NameText::new(&mut out);
    let in_line = lays_out_a_line(&*node);
    for &c in &(*node).children {
        collect_text(c, Texts::Shown, in_line, &mut name);
    }
    out
}

fn declares_display(n: &Node) -> bool {
    n.style.get(StyleKey::Display).is_some()
        || n.css_computed.as_ref().is_some_and(|css| css.declared.contains_key("display"))
}

/// Whether the texts inside `n` continue one line. A `<Text>` does this unless the app makes it a flex or grid container.
fn lays_out_a_line(n: &Node) -> bool {
    n.kind == Tag::Text
        && match n.computed.display {
            DISPLAY_GRID | DISPLAY_INLINE_FLEX => false,
            DISPLAY_FLEX => !declares_display(n),
            _ => true,
        }
}

/// Whether `n`, in a line, is a part of that line and no box of its own.
fn continues_the_line(n: &Node) -> bool {
    n.kind == Tag::Text
        && n.control.is_none()
        && !matches!(n.computed.position, POSITION_ABSOLUTE | POSITION_FIXED)
        && match n.computed.display {
            DISPLAY_INLINE => true,
            DISPLAY_FLEX | DISPLAY_BLOCK => !declares_display(n),
            _ => false,
        }
}

fn is_pseudo(n: &Node) -> bool {
    matches!(n.generated, Some(GeneratedKind::Before | GeneratedKind::After))
}

fn is_block(n: &Node) -> bool {
    matches!(n.computed.display, DISPLAY_BLOCK | DISPLAY_FLEX) && declares_display(n)
}

/// Which texts a name takes.
#[derive(Clone, Copy, PartialEq)]
enum Texts {
    /// Those that show and are not `aria-hidden`.
    Shown,
    /// The same, in a label that is inside an `aria-hidden` element: without the words of pseudo-elements.
    InHidden,
    /// All, see [`referenced_text`].
    All,
    /// All, in an element with `display: none`. Nothing in it has a box, so
    /// `text-transform` does not change its letters, and no two texts share a line, as in Chromium.
    Unrendered,
}

/// WAI-ARIA AccName text traversal. What [`NameText::leaves_out`] names, such as a label's own control, gives no text.
///
/// Texts of one line (`in_line`) keep only the spaces of the source. A space goes before and after each other
/// box and each `aria-label`, as in Chromium. The words of a pseudo-element count only in an element that shows.
unsafe fn collect_text(
    node: *const Node,
    mut texts: Texts,
    in_line: bool,
    name: &mut NameText,
) {
    if node.is_null() {
        return;
    }
    let n = &*node;
    if name.leaves_out(node, || in_line && continues_the_line(n)) {
        return;
    }
    if n.removed || (matches!(texts, Texts::Shown | Texts::InHidden) && (n.computed.is_hidden() || n.a11y.hidden)) {
        return;
    }
    if is_pseudo(n) && (texts != Texts::Shown || n.text.is_none()) {
        return;
    }
    if n.computed.display == DISPLAY_NONE {
        texts = Texts::Unrendered;
    }
    if let Some(label) = n.a11y.label.as_deref().filter(|label| !label.trim().is_empty()) {
        name.gap = true;
        name.push(label);
        name.gap = true;
        return;
    }
    let apart = texts == Texts::Unrendered || !(in_line && continues_the_line(n));
    name.gap |= apart;
    if let Some(txt) = n.text_outside_children() {
        let transform = if texts == Texts::Unrendered { 0 } else { n.computed.inherited.text_transform };
        name.push(&crate::doc::apply_text_transform(txt, transform));
    }
    let in_line = lays_out_a_line(n);
    for &c in &n.children {
        collect_text(c, texts, in_line, name);
    }
    // A block in a line ends it after the element that holds the block.
    let holds_block = || n.children.iter().any(|&c| !c.is_null() && is_pseudo(&*c) && is_block(&*c));
    name.gap |= apart || holds_block();
}

/// The error message of an invalid field: the text of the elements its `aria-errormessage`
/// names, while `aria-invalid` is true (Chromium exposes it only then). Empty otherwise.
pub unsafe fn error_message_text(node: *const Node) -> String {
    let root = root_of(node);
    error_message_from(node, |id| find_node_by_id(root, id))
}

/// [`error_message_text`], with `find` to look up an id.
pub(crate) unsafe fn error_message_from(node: *const Node, mut find: impl FnMut(&str) -> *const Node) -> String {
    let mut out = String::new();
    if node.is_null() || !(*node).a11y.invalid {
        return out;
    }
    let Some(ids) = (*node).a11y.error_message.as_deref() else {
        return out;
    };
    for id in ids.split_whitespace() {
        let target = find(id);
        if !target.is_null() {
            collect_descendant_text(target, &mut out);
        }
    }
    out
}

pub(crate) unsafe fn root_of(mut node: *const Node) -> *const Node {
    while !node.is_null() && !(*node).parent.is_null() {
        node = (*node).parent;
    }
    node
}

pub(crate) unsafe fn find_node_by_id(cur: *const Node, id: &str) -> *const Node {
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

pub(crate) fn label_for(n: &Node) -> Option<&str> {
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
    labelled_control_from(label, |id| find_node_by_id(root_of(label), id))
}

/// [`labelled_control`] with another way to find the element with an id.
pub(super) unsafe fn labelled_control_from(label: *const Node, find: impl FnOnce(&str) -> *const Node) -> *const Node {
    match label_for(&*label) {
        Some(id) => {
            let target = find(id);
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
    label_for(n).is_some() || is_press_label(n)
}

/// Whether `n` is a label without a `for`.
pub(crate) fn is_press_label(n: &Node) -> bool {
    n.kind == Tag::Text && n.handlers & crate::style_keys::HANDLER_PRESS != 0
        && n.a11y.role_override.is_none() && !n.children.is_empty()
}

pub fn named_by_another(n: &Node) -> bool {
    is_labelable(n)
}

/// The name that the labels of `node` give it. `references` has the labels of the page by their `for`. Without it, the
/// page is searched for them.
pub(crate) unsafe fn label_element_name(node: *const Node, references: Option<&References>) -> String {
    label_element_name_after(node, references, None)
}

/// [`label_element_name`] as a part of a name that has `read` other elements before.
unsafe fn label_element_name_after(node: *const Node, references: Option<&References>, mut read: Option<&mut Read>) -> String {
    let mut out = String::new();
    if !is_labelable(&*node) {
        return out;
    }
    let mut labels = Vec::new();
    let id = (*node).id.as_deref().filter(|id| !id.is_empty());
    match (id, references) {
        (Some(id), Some(references)) => labels.extend(references.labels(id).filter(|&label| shows_in(label).is_some_and(|top| (*top).is_root))),
        (Some(id), None) => collect_labels_for(root_of(node), id, &mut labels),
        (None, _) => {}
    }
    let mut around = (*node).parent as *const Node;
    while !around.is_null() {
        let wraps = names_another(&*around) && label_for(&*around).is_none() && first_labelable_descendant(around) == node;
        if wraps && (id.is_none() || shows_in(around).is_some()) {
            labels.push(around);
        }
        around = (*around).parent;
    }
    labels.sort_by(|&a, &b| order_in_page(a, b));
    for label in labels {
        let texts = if is_in_hidden(label) { Texts::InHidden } else { Texts::Shown };
        collect_text(label, texts, false, &mut NameText::reading(&mut out, node, read.as_deref_mut()));
    }
    out
}

/// The outermost element around `node`, when nothing up to there is hidden or removed.
unsafe fn shows_in(mut node: *const Node) -> Option<*const Node> {
    while !(*node).removed && !(*node).computed.is_hidden() {
        if (*node).parent.is_null() {
            return Some(node);
        }
        node = (*node).parent;
    }
    None
}

/// Which of two elements of one page comes first. One that holds the other does.
unsafe fn order_in_page(a: *const Node, b: *const Node) -> Ordering {
    let depth = |mut node: *const Node| {
        let mut depth = 0;
        while !(*node).parent.is_null() {
            (node, depth) = ((*node).parent, depth + 1);
        }
        depth
    };
    let (depth_a, depth_b) = (depth(a), depth(b));
    let (mut in_a, mut in_b) = (a, b);
    (depth_b..depth_a).for_each(|_| in_a = (*in_a).parent);
    (depth_a..depth_b).for_each(|_| in_b = (*in_b).parent);
    if in_a == in_b {
        return depth_a.cmp(&depth_b);
    }
    while (*in_a).parent != (*in_b).parent {
        (in_a, in_b) = ((*in_a).parent, (*in_b).parent);
    }
    let first = (&(*(*in_a).parent).children).iter().find(|&&child| child.cast_const() == in_a || child.cast_const() == in_b);
    if first.is_some_and(|&child| child.cast_const() == in_a) { Ordering::Less } else { Ordering::Greater }
}

unsafe fn is_in_hidden(node: *const Node) -> bool {
    let mut around = (*node).parent;
    while !around.is_null() && !(*around).a11y.hidden {
        around = (*around).parent;
    }
    !around.is_null()
}

unsafe fn collect_labels_for(cur: *const Node, id: &str, out: &mut Vec<*const Node>) {
    if cur.is_null() || (*cur).removed || (*cur).computed.is_hidden() {
        return;
    }
    #[cfg(test)]
    crate::doc::references::VISITS.set(crate::doc::references::VISITS.get() + 1);
    if label_for(&*cur) == Some(id) {
        out.push(cur);
    }
    for &c in &(*cur).children {
        collect_labels_for(c, id, out);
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

/// The error of `node` without what its description says already: an element that `described_by` names, or one inside it.
pub(super) unsafe fn undescribed_error(node: *const Node, described_by: Option<&str>) -> String {
    if !(*node).a11y.invalid || (*node).a11y.error_message.is_none() {
        return String::new();
    }
    let root = root_of(node);
    let said: Vec<_> = described_by.unwrap_or("").split_whitespace().map(|id| find_node_by_id(root, id)).filter(|said| !said.is_null()).collect();
    error_message_from(node, |id| {
        let error = find_node_by_id(root, id);
        let mut around = error;
        while !around.is_null() && !said.contains(&around) {
            around = (*around).parent;
        }
        if around.is_null() { error } else { std::ptr::null() }
    })
}

pub(super) unsafe fn resolve_labelled_by(node: *const Node) -> String {
    labelled_by_from(node, None, |id| find_node_by_id(root_of(node), id))
}

/// The name that the `aria-labelledby` of `node` gives it, with `find` to look up an id.
pub(super) unsafe fn labelled_by_from(
    node: *const Node,
    references: Option<&References>,
    mut find: impl FnMut(&str) -> *const Node,
) -> String {
    let mut name = ReferencedName::new(node);
    let ids = || (*node).a11y.labelled_by.as_deref().unwrap_or("").split_whitespace();
    while !ids().all(|id| name.add(find(id), references)) {}
    name.out
}

/// The name of `node` from the elements that its `aria-labelledby` points at.
pub(crate) struct ReferencedName {
    node: *const Node,
    pub out: String,
    /// What the name has read, kept only when a field is among those elements.
    read: Option<Read>,
}

impl ReferencedName {
    pub fn new(node: *const Node) -> Self {
        Self { node, out: String::new(), read: None }
    }

    /// Adds what `target` gives. A field has no text inside it: as in Chromium it gives the name from its labels, without what
    /// this name has read before, else its placeholder. `false`, once at most: a field came, so start again at the first id.
    pub unsafe fn add(&mut self, target: *const Node, references: Option<&References>) -> bool {
        let Some(n) = target.as_ref() else { return true };
        if n.control.is_none() || n.a11y.label.as_deref().is_some_and(|label| !label.trim().is_empty()) {
            let texts = texts_of(target);
            let mut name = NameText::new(&mut self.out);
            name.reading = self.read.as_mut().map(|read| Reading { field: std::ptr::null(), read: Some(read) });
            collect_text(target, texts, false, &mut name);
            return true;
        }
        let Some(read) = &mut self.read else {
            self.out.clear();
            self.read = Some(Read::from([self.node]));
            return false;
        };
        let name = label_element_name_after(target, references, Some(read));
        NameText::new(&mut self.out).push(if name.is_empty() { placeholder(n) } else { &name });
        true
    }
}

/// The text of the elements that `ids` names, for `aria-describedby`.
pub(super) unsafe fn referenced_text(node: *const Node, ids: Option<&str>) -> String {
    let mut out = String::new();
    for id in ids.unwrap_or("").split_whitespace() {
        add_referenced_text(find_node_by_id(root_of(node), id), &mut out);
    }
    out
}

/// The placeholder of a text field. A browser gives it to a field without another name, and not to a switch or a slider.
fn placeholder(n: &Node) -> &str {
    let field = n.control.as_ref().filter(|c| matches!(c.kind, ControlKind::TextInput | ControlKind::TextArea) && is_labelable(n));
    field.map_or("", |c| &c.placeholder)
}

/// As in Chromium, a target that is hidden, or is in a hidden element, gives all of its text. One that shows gives the
/// text that shows.
unsafe fn add_referenced_text(target: *const Node, out: &mut String) {
    if !target.is_null() {
        collect_text(target, texts_of(target), false, &mut NameText::new(out));
    }
}

/// The texts that `node` gives to an element that names it. A screen reader cannot reach a hidden one, so it gives all.
/// `visibility` is inherited, so an element in a hidden one can show.
unsafe fn texts_of(node: *const Node) -> Texts {
    let mut hidden = (*node).computed.is_hidden();
    let mut around = node;
    while !around.is_null() {
        if (*around).computed.display == DISPLAY_NONE {
            return Texts::Unrendered;
        }
        hidden |= (*around).a11y.hidden;
        around = (*around).parent;
    }
    if hidden { Texts::All } else { Texts::Shown }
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
