//! `refreshing` and `onRefresh` of a scroller (docs/design/pull-to-refresh/cases.json). JS writes `refreshing` when it
//! changes and as the answer to a `refresh` event, also with the same value. So the host hears every write of it, and
//! nothing in any other commit: a host takes one as the answer. The document keeps the writes until the end of the commit.
use super::*;

const REFRESHING: &str = "data-bake-refreshing";
const ON_REFRESH: &str = "data-bake-on-refresh";

/// What was written since the last commit.
pub(super) struct RefreshWrite {
    node: *mut Node,
    refreshing: bool,
    on_refresh: bool,
}

/// A scroller that has one of the props, and the color that its view knows.
pub(super) struct RefreshColor {
    node: *mut Node,
    argb: Option<u32>,
}

/// The spinner is drawn in the CSS `color` of the scroller. A hidden scroller draws none.
unsafe fn color_of(node: *const Node) -> u32 {
    let style = &(*node).computed.inherited;
    if style.visibility == 1 { 0 } else { style.color }
}

unsafe fn is_on(node: *const Node, name: &str) -> bool {
    (*node).get_attr(name) == Some("true")
}

impl DocCore {
    /// Whether `name` is an attribute for the host's pull to refresh, which is then written. It changes no style and no box.
    pub(super) unsafe fn set_refresh_attr(&mut self, node: *mut Node, name: &str, value: Option<&str>) -> bool {
        if !(*node).kind.is_scroll_or_list() || !matches!(name, REFRESHING | ON_REFRESH) {
            return false;
        }
        let changed = (*node).set_attr(name, value);
        if changed || name == REFRESHING {
            self.note_refresh(node, name == REFRESHING, name == ON_REFRESH);
        }
        true
    }

    fn note_refresh(&mut self, node: *mut Node, refreshing: bool, on_refresh: bool) {
        if let Some(write) = self.refresh_writes.iter_mut().find(|write| write.node == node) {
            write.refreshing |= refreshing;
            write.on_refresh |= on_refresh;
        } else {
            self.refresh_writes.push(RefreshWrite { node, refreshing, on_refresh });
        }
    }

    /// Call when a scroller got a new view, which knows nothing yet.
    pub(super) unsafe fn note_new_scroller(&mut self, node: *mut Node) {
        self.refresh_colors.retain(|color| color.node != node);
        let (refreshing, on_refresh) = (is_on(node, REFRESHING), is_on(node, ON_REFRESH));
        if refreshing || on_refresh {
            self.note_refresh(node, refreshing, on_refresh);
        }
    }

    /// Keeps `refresh_colors` to the scrollers that have a prop, after the writes of a commit.
    unsafe fn list_refresh_colors(&mut self) {
        for &RefreshWrite { node, .. } in &self.refresh_writes {
            if !is_on(node, REFRESHING) && !is_on(node, ON_REFRESH) {
                self.refresh_colors.retain(|color| color.node != node);
            } else if !self.refresh_colors.iter().any(|color| color.node == node) {
                self.refresh_colors.push(RefreshColor { node, argb: None });
            }
        }
    }

    pub(super) fn forget_refresh(&mut self, node: *mut Node) {
        self.refresh_writes.retain(|write| write.node != node);
        self.refresh_colors.retain(|color| color.node != node);
    }
}

impl<H: NativeHostConfig> Doc<H> {
    /// Call at the end of a commit. A scroller without a view hears it when it gets one.
    pub(super) unsafe fn tell_refresh(&mut self) {
        self.core.list_refresh_colors();
        for RefreshColor { node, argb } in &mut self.core.refresh_colors {
            let now = Some(color_of(*node));
            if now != *argb && !(**node).view.is_null() {
                *argb = now;
                self.host.set_refresh_color(H::view_from_raw((**node).view), color_of(*node));
            }
        }
        for RefreshWrite { node, refreshing, on_refresh } in self.core.refresh_writes.drain(..) {
            if (*node).view.is_null() {
                continue;
            }
            let view = H::view_from_raw((*node).view);
            if on_refresh {
                self.host.set_on_refresh(view, is_on(node, ON_REFRESH));
            }
            if refreshing {
                self.host.set_refreshing(view, is_on(node, REFRESHING));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_host::MockHostConfig;
    use std::ptr::null_mut;

    unsafe fn listed(doc: &mut Doc<MockHostConfig>) -> Vec<*mut Node> {
        doc.commit(320., 640.);
        doc.core.refresh_colors.iter().map(|color| color.node).collect()
    }

    /// The list has the scrollers with a prop and no other node, also after a node is removed.
    #[test]
    fn a_scroller_leaves_the_list_of_colors() {
        let mut doc = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
        unsafe {
            let node = doc.create_node(Tag::ScrollView);
            doc.insert_node(doc.root, node, null_mut());
            assert_eq!(listed(&mut doc), []);
            assert_eq!(doc.core.refresh_colors.capacity(), 0, "no scroller with a prop: nothing is allocated");
            doc.set_attr(node, REFRESHING, Some("true"));
            doc.set_attr(node, ON_REFRESH, Some("true"));
            assert_eq!(listed(&mut doc), [node]);
            doc.set_attr(node, REFRESHING, None);
            assert_eq!(listed(&mut doc), [node], "one prop is left");
            doc.set_attr(node, ON_REFRESH, None);
            assert_eq!(listed(&mut doc), [], "both props are gone");
            doc.set_attr(node, ON_REFRESH, Some("true"));
            assert_eq!(listed(&mut doc), [node]);
            // Whoever holds the node keeps it alive. A write to it and a second insert do nothing.
            (*node).refs.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            doc.remove_node(doc.root, node);
            doc.set_attr(node, REFRESHING, Some("true"));
            doc.insert_node(doc.root, node, null_mut());
            assert_eq!(listed(&mut doc), [], "the node is gone");
            doc.host.refresh_colors.clear();
            let next = doc.create_node(Tag::ScrollView);
            doc.set_attr(next, ON_REFRESH, Some("true"));
            doc.insert_node(doc.root, next, null_mut());
            assert_eq!(listed(&mut doc), [next], "another one in its place");
            assert_eq!(doc.host.refresh_colors.len(), 1, "its new view hears the color once");
        }
    }
}
