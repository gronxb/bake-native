//! Own the live tree and preserve Objective-C identity across rebuilds.
use std::collections::HashMap;
use std::ffi::c_void;

use objc::runtime::{Class, Object};
use objc::{msg_send, sel, sel_impl};

use super::element::bake_a11y_element_class;
use super::mapping::{
    AxTextField, button_targets, is_meaningful_mac_node, lists_children, mac_label_and_value,
};
use super::objc_ffi::AxElementData;
use super::text_element::bake_a11y_text_element_class;
use crate::a11y::DesktopA11yNode;
use crate::host::DesktopHostHandle;

/// The live elements of one view: the ones it lists as its children, and every element by the
/// node it stands for.
#[derive(Default)]
pub(super) struct AxElementCache {
    /// The view's children, each owned here.
    pub roots: Vec<usize>,
    /// The element of the focused node, or 0.
    pub focused: usize,
    /// Every live element by `DesktopA11yNode::node_key`. An element is owned by its parent's
    /// data (or by `roots`), not by this map.
    by_key: HashMap<u64, usize>,
}

impl AxElementCache {
    /// Makes the elements stand for `tree`.
    ///
    /// A node that had an element keeps it, with new data: an accessibility client holds an
    /// element across updates and asks it again, and a new object for each update would leave it
    /// holding one that answers with the past (VoiceOver's cursor would lose its place too).
    /// Elements of nodes that are gone are released.
    pub(super) unsafe fn rebuild(
        &mut self,
        tree: Option<&DesktopA11yNode>,
        ns_view: usize,
        y_offset: f32,
        host_handle: &DesktopHostHandle,
    ) {
        let old_roots = std::mem::take(&mut self.roots);
        let old = std::mem::take(&mut self.by_key);
        let mut build = Build {
            ns_view,
            y_offset,
            host_handle,
            old: &old,
            by_key: HashMap::new(),
            replaced: Vec::new(),
            focused: 0,
        };
        if let Some(tree) = tree {
            self.roots = build.elements(tree, ns_view);
        }
        self.focused = build.focused;
        self.by_key = build.by_key;
        // What the elements were goes last: until here it kept every element to keep alive.
        for data in build.replaced {
            release_all(&data.children);
        }
        release_all(&old_roots);
    }

    /// The element that stands for the node `node_key`, or 0.
    #[cfg(test)]
    pub(super) fn element_of(&self, node_key: u64) -> usize {
        self.by_key.get(&node_key).copied().unwrap_or(0)
    }
}

impl Drop for AxElementCache {
    fn drop(&mut self) {
        unsafe { release_all(&std::mem::take(&mut self.roots)) };
        self.by_key.clear();
        self.focused = 0;
    }
}

unsafe fn release_all(elements: &[usize]) {
    for &element in elements {
        if element != 0 {
            let _: () = msg_send![element as *mut Object, release];
        }
    }
}

/// One rebuild: the elements there were, and the ones there are now.
struct Build<'a> {
    ns_view: usize,
    y_offset: f32,
    host_handle: &'a DesktopHostHandle,
    old: &'a HashMap<u64, usize>,
    by_key: HashMap<u64, usize>,
    /// The data the kept elements had: its references to their old children are dropped last.
    replaced: Vec<Box<AxElementData>>,
    focused: usize,
}

impl Build<'_> {
    /// The elements of `node` under the element (or view) `parent`, each with a reference for
    /// the caller: one element, or its children's when the node itself is left out.
    unsafe fn elements(&mut self, node: &DesktopA11yNode, parent: usize) -> Vec<usize> {
        if !is_meaningful_mac_node(node) {
            let mut flattened = Vec::new();
            for c in &node.children {
                flattened.extend(self.elements(c, parent));
            }
            return flattened;
        }
        vec![self.element(node, parent)]
    }

    unsafe fn element(&mut self, node: &DesktopA11yNode, parent: usize) -> usize {
        // A node that became a text field, or stopped being one, gets an element of the other class.
        let class = if node.text_selection.is_some() {
            bake_a11y_text_element_class()
        } else {
            bake_a11y_element_class()
        };
        let kept = self.old.get(&node.node_key).copied().filter(|&element| {
            let kind: *const Class = msg_send![element as *mut Object, class];
            std::ptr::eq(kind, class)
        });
        let obj: *mut Object = match kept {
            Some(element) => msg_send![element as *mut Object, retain],
            None => {
                let fresh: *mut Object = msg_send![class, alloc];
                msg_send![fresh, init]
            }
        };
        let obj_addr = obj as usize;

        let mut child_objs = Vec::new();
        if node.role == "button" {
            button_targets(node, &mut |c| child_objs.push(self.element(c, obj_addr)));
        } else if lists_children(node) {
            for c in &node.children {
                child_objs.extend(self.elements(c, obj_addr));
            }
        }

        let mut frame = node.frame;
        frame.y += self.y_offset;
        if node.focused {
            self.focused = obj_addr;
        }
        let (label, value) = mac_label_and_value(node);
        let data = Box::new(AxElementData {
            ns_view: self.ns_view,
            parent,
            node_key: node.node_key,
            role: node.role,
            label: label.to_owned(),
            value: value.to_owned(),
            value_text: node.value_text.clone(),
            hint: node.hint.clone(),
            test_id: node.test_id.clone(),
            frame,
            disabled: node.disabled,
            focused: node.focused,
            selected: node.selected,
            modal: node.modal,
            required: node.required,
            has_popup: node.has_popup.clone(),
            checked: node.checked,
            checked_mixed: node.checked_mixed,
            pressed: node.pressed,
            expanded: node.expanded,
            heading_level: node.heading_level,
            range_min: node.range_min,
            range_max: node.range_max,
            range_now: node.range_now,
            scrolls_x: node.scrolls_x,
            scrolls_y: node.scrolls_y,
            text_field: AxTextField::of(node),
            children: child_objs,
            host_handle: self.host_handle.clone(),
        });
        let before: *mut c_void = *(*obj).get_ivar("_data");
        (*obj).set_ivar("_data", Box::into_raw(data) as *mut c_void);
        if !before.is_null() {
            self.replaced
                .push(Box::from_raw(before as *mut AxElementData));
        }
        self.by_key.insert(node.node_key, obj_addr);
        obj_addr
    }
}
