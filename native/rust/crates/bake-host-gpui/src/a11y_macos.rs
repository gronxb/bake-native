//! Native macOS `NSAccessibility` bridge for `bake-host-gpui`.
//!
//! GPUI `0.2.2` does not expose an `NSAccessibility` element tree on its `GPUIView`, so VoiceOver
//! and macOS Accessibility Inspector otherwise see an empty view. This module installs the
//! standard `NSAccessibility` container methods (`accessibilityChildren`,
//! `accessibilityFocusedUIElement`, `accessibilityHitTest:`, `isAccessibilityElement`,
//! `accessibilityRole`) onto `GPUIView` once and serves live `BakeA11yElement` nodes backed by
//! `bake-core`'s [`crate::a11y::DesktopA11yNode`] tree, routing press / focus / setValue actions
//! back through [`crate::host::DesktopHostHandle`] and posting focus & `aria-live` announcement
//! notifications.

#![allow(unsafe_op_in_unsafe_fn, unexpected_cfgs)]

#[cfg(target_os = "macos")]
mod actions;
#[cfg(target_os = "macos")]
mod select;
#[cfg(target_os = "macos")]
mod bridge;
#[cfg(target_os = "macos")]
mod cache;
#[cfg(target_os = "macos")]
mod text_element;
#[cfg(target_os = "macos")]
mod element;
mod mapping;
#[cfg(target_os = "macos")]
mod objc_ffi;

#[cfg(test)]
pub(crate) use mapping::view_local_y;

pub use mapping::{is_meaningful_mac_node, mac_ax_role, mac_ax_subrole};

#[cfg(target_os = "macos")]
pub use bridge::MacA11yBridge;

#[cfg(not(target_os = "macos"))]
pub struct MacA11yBridge;

#[cfg(not(target_os = "macos"))]
impl MacA11yBridge {
    pub fn attach(
        _window: &gpui::Window,
        _host_handle: crate::host::DesktopHostHandle,
        _host: std::rc::Weak<std::cell::RefCell<crate::host::BakeDesktopHost>>,
        _content_y_offset: f32,
        _show_titlebar: bool,
    ) -> Option<Self> {
        None
    }

    pub fn sync(
        &mut self,
        _tree: Option<crate::a11y::DesktopA11yNode>,
        _announcements: &[crate::a11y::A11yAnnouncement],
    ) {
    }
}

#[cfg(test)]
mod tests {
    use bake_core::tags::Tag;

    use super::mapping::mac_label_and_value;
    use crate::host::BakeDesktopHost;

    #[test]
    fn status_with_child_text_node_exposes_text_as_mac_label_and_single_announcement() {
        let mut host = BakeDesktopHost::new(390.0, 200.0, 1.0);
        unsafe {
            let status = host.doc.create_node(Tag::View);
            host.doc.set_attr(status, "role", Some("status"));
            host.doc.set_attr(status, "aria-live", Some("polite"));
            host.doc.set_attr(status, "data-testid", Some("live-status"));
            let txt = host.doc.create_node(Tag::Text);
            host.doc.set_text(txt, "Ready");
            host.doc.insert_node(status, txt, std::ptr::null_mut());
            host.doc.insert_node(host.doc.root, status, std::ptr::null_mut());
        }
        host.commit_current();

        let tree = host.a11y_tree().expect("live a11y tree");
        let status_node = tree.find_by_test_id("live-status").expect("status node");
        assert_eq!(status_node.role, "status");
        assert_eq!(status_node.label, "");
        assert_eq!(status_node.value, "Ready");
        assert_eq!(mac_label_and_value(status_node), ("Ready", ""));
        assert_eq!(status_node.aggregate_text(), "Ready");
    }
}
