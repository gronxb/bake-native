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
        let (refreshing, on_refresh) = (is_on(node, REFRESHING), is_on(node, ON_REFRESH));
        if refreshing || on_refresh {
            self.note_refresh(node, refreshing, on_refresh);
        }
    }

    pub(super) fn forget_refresh(&mut self, node: *mut Node) {
        self.refresh_writes.retain(|write| write.node != node);
    }
}

impl<H: NativeHostConfig> Doc<H> {
    /// Call at the end of a commit. A scroller without a view hears it when it gets one.
    pub(super) unsafe fn tell_refresh(&mut self) {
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
