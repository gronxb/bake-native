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
mod bridge;
#[cfg(target_os = "macos")]
mod element;
mod mapping;
#[cfg(target_os = "macos")]
mod objc_ffi;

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
