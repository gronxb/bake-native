//! Scrolling asked for through accessibility: a page step on the page or on a scroller, and
//! bringing a node into view. The distances are pure; the host applies them with the same two
//! steps the wheel takes (`scroll_container_by`, `scroll_page_by`), so a scroll made this way
//! clamps, and tells the app, as one made with the wheel does.

use bake_core::events::bounding_client_rect;
use bake_core::node::Node;
use bake_core::paint_order::host_parent;
use bake_core::tags::{VIEW_KIND_LIST, VIEW_KIND_SCROLL};

use super::BakeDesktopHost;

/// The share of its length a scroller moves by one page step.
///
/// An accessibility client asks for whole pages, and the desktop test engine asks for one for a
/// plain or a slow swipe and two for a fast one. Three quarters of a screen and one and a half
/// screens are what a slow and a fast swipe scroll on the web, and a step shorter than the
/// scroller keeps the last lines of one page on screen as the first of the next.
pub(crate) const PAGE_STEP: f32 = 0.75;

/// The scroll one page step makes in a scroller `w` by `h`: `None` for an action that is not one.
pub(crate) fn page_step(action: &str, w: f32, h: f32) -> Option<(f32, f32)> {
    match action {
        "scrollDown" => Some((0.0, h * PAGE_STEP)),
        "scrollUp" => Some((0.0, -h * PAGE_STEP)),
        "scrollRight" => Some((w * PAGE_STEP, 0.0)),
        "scrollLeft" => Some((-w * PAGE_STEP, 0.0)),
        _ => None,
    }
}

/// How far a scroller has to scroll along one axis to show `[start, start + len)` in its view
/// `[view_start, view_start + view_len)`: nothing when all of it shows, else what puts it in the
/// middle (a bar the page pins to an edge then covers none of it). What is longer than the view
/// starts at its start.
pub(crate) fn reveal_delta(start: f32, len: f32, view_start: f32, view_len: f32) -> f32 {
    if start >= view_start && start + len <= view_start + view_len {
        0.0
    } else if len >= view_len {
        start - view_start
    } else {
        (start + len / 2.0) - (view_start + view_len / 2.0)
    }
}

impl BakeDesktopHost {
    /// The scroll actions of [`Self::a11y_perform_action`]: `Some(moved)` when `action` is one.
    pub(super) fn a11y_scroll(&mut self, target: *mut Node, action: &str) -> Option<bool> {
        if action == "scrollIntoView" {
            return Some(self.scroll_into_view(target));
        }
        let page = target == self.doc.root;
        let (w, h) = if page {
            (self.doc.viewport_w, self.doc.viewport_h)
        } else {
            let frame = unsafe { bounding_client_rect(target) };
            (frame.w, frame.h)
        };
        let (dx, dy) = page_step(action, w, h)?;
        Some(if page { self.scroll_page_by(dy) } else { self.scroll_container_by(target, dx, dy) })
    }

    /// Scrolls the scroll views around `target`, innermost first, and then the page, until the
    /// window shows it. `true` when anything moved.
    fn scroll_into_view(&mut self, mut target: *mut Node) -> bool {
        let id = unsafe { u64::from((*target).layout_id) };
        let mut moved = false;
        let mut cur = unsafe { host_parent(target) };
        while !cur.is_null() && cur != self.doc.root {
            if matches!(unsafe { (*cur).effective_view_kind() }, VIEW_KIND_SCROLL | VIEW_KIND_LIST) {
                let (node, view) = unsafe { (bounding_client_rect(target), bounding_client_rect(cur)) };
                let dx = reveal_delta(node.x, node.w, view.x, view.w);
                let dy = reveal_delta(node.y, node.h, view.y, view.h);
                if dx != 0.0 || dy != 0.0 {
                    let parent_id = unsafe { u64::from((*cur).layout_id) };
                    moved |= self.scroll_container_by(cur, dx, dy);
                    let Some(node) = self.live_node(id) else { return moved };
                    let Some(parent) = self.live_node(parent_id) else { return moved };
                    target = node;
                    cur = parent;
                }
            }
            cur = unsafe { host_parent(cur) };
        }
        let node = unsafe { bounding_client_rect(target) };
        let dy = reveal_delta(node.y, node.h, 0.0, self.doc.viewport_h);
        if dy != 0.0 && self.scroll_page_by(dy) {
            moved = true;
        }
        moved
    }
}

#[cfg(test)]
mod tests {
    use bake_core::tags::Tag;

    use super::*;

    #[test]
    fn a_page_step_is_three_quarters_of_the_scroller_along_one_axis() {
        assert_eq!(page_step("scrollDown", 400.0, 800.0), Some((0.0, 600.0)));
        assert_eq!(page_step("scrollUp", 400.0, 800.0), Some((0.0, -600.0)));
        assert_eq!(page_step("scrollRight", 400.0, 800.0), Some((300.0, 0.0)));
        assert_eq!(page_step("scrollLeft", 400.0, 800.0), Some((-300.0, 0.0)));
        for other in ["invoke", "scrollIntoView", "scrolldown", ""] {
            assert_eq!(page_step(other, 400.0, 800.0), None, "{other}");
        }
        // Two steps are a fast swipe's one and a half screens, one is a slow swipe's three quarters.
        assert_eq!(2.0 * PAGE_STEP, 1.5);
    }

    #[test]
    fn revealing_moves_nothing_that_shows_and_centres_what_does_not() {
        // All of it shows, at either edge too.
        assert_eq!(reveal_delta(100.0, 40.0, 0.0, 800.0), 0.0);
        assert_eq!(reveal_delta(0.0, 40.0, 0.0, 800.0), 0.0);
        assert_eq!(reveal_delta(760.0, 40.0, 0.0, 800.0), 0.0);
        // Below, above, and cut by an edge: its middle goes to the view's middle.
        assert_eq!(reveal_delta(1000.0, 40.0, 0.0, 800.0), 620.0);
        assert_eq!(reveal_delta(-300.0, 40.0, 0.0, 800.0), -680.0);
        assert_eq!(reveal_delta(780.0, 40.0, 0.0, 800.0), 400.0);
        // The view need not start at zero (a scroll view lower on the page).
        assert_eq!(reveal_delta(500.0, 20.0, 200.0, 100.0), 260.0);
        assert_eq!(reveal_delta(210.0, 20.0, 200.0, 100.0), 0.0);
        // Longer than the view: its start goes to the view's start.
        assert_eq!(reveal_delta(1000.0, 2000.0, 0.0, 800.0), 1000.0);
        assert_eq!(reveal_delta(-50.0, 2000.0, 0.0, 800.0), -50.0);
    }

    /// A 390 by 844 page: a 300px gap, a 200px scroll box that holds 1000px with a button 600px
    /// down it, and 2000px more below. `#late` is a button at the very end of the page.
    fn page() -> BakeDesktopHost {
        let mut host = BakeDesktopHost::new(390.0, 844.0, 1.0);
        unsafe {
            let root = host.doc.root;
            host.doc.set_stylesheet(
                "page.css",
                "#gap { height: 300px } #box { height: 200px; overflow: auto } \
                 #box > * { flex-shrink: 0 } #inside, #late { height: 40px } \
                 #pad { height: 600px } #rest { height: 400px } #tall { height: 2000px }",
            );
            let add = |host: &mut BakeDesktopHost, parent, tag, id: &str| {
                let node = host.doc.create_node(tag);
                host.doc.set_attr(node, "id", Some(id));
                if matches!(id, "inside" | "late") {
                    host.doc.set_attr(node, "role", Some("button"));
                }
                host.doc.insert_node(parent, node, std::ptr::null_mut());
                node
            };
            add(&mut host, root, Tag::View, "gap");
            let scroller = add(&mut host, root, Tag::View, "box");
            add(&mut host, scroller, Tag::View, "pad");
            add(&mut host, scroller, Tag::View, "inside");
            add(&mut host, scroller, Tag::View, "rest");
            add(&mut host, root, Tag::View, "tall");
            add(&mut host, root, Tag::View, "late");
        }
        host.commit_current();
        host
    }

    fn key(host: &BakeDesktopHost, id: &str) -> u64 {
        host.a11y_tree().expect("live a11y tree").find_by_test_id(id).expect(id).node_key
    }

    fn frame(host: &BakeDesktopHost, id: &str) -> bake_core::style::Frame {
        host.a11y_tree().expect("live a11y tree").find_by_test_id(id).expect(id).frame
    }

    #[test]
    fn retained_scroll_matches_wheel_accessibility_and_root_clamp() {
        let mut host = page();
        let offsets = |host: &BakeDesktopHost| {
            let tree = crate::scene::retained::build_scene(&host.doc.host);
            let inner = tree.nodes.iter().find(|n| tree.view(n).kind == bake_host::HostNodeKind::ScrollView).unwrap();
            (tree.nodes[0].scroll.1, inner.scroll.1)
        };
        assert!(host.handle_scroll(10., 320., 0., 50.));
        assert_eq!(offsets(&host), (0., 50.));
        let scroller = key(&host, "box");
        assert!(host.a11y_perform_action(scroller, "scrollDown", None));
        assert_eq!(offsets(&host), (0., 200.));
        assert!(host.handle_scroll(10., 10., 0., 100.));
        assert_eq!(offsets(&host), (100., 200.));
        host.build_scene(390., 4000., 1.);
        assert_eq!(offsets(&host), (0., 200.));
    }

    fn page_scroll(host: &BakeDesktopHost) -> f32 {
        unsafe { (*host.doc.root).scroll_y }
    }

    #[test]
    fn a_page_step_on_the_root_scrolls_the_page_and_stops_at_its_ends() {
        let mut host = page();
        let root = host.a11y_tree().expect("live a11y tree").node_key;

        assert!(host.a11y_perform_action(root, "scrollDown", None));
        assert_eq!(page_scroll(&host), 844.0 * PAGE_STEP);
        assert!(host.a11y_perform_action(root, "scrollUp", None));
        assert_eq!(page_scroll(&host), 0.0);
        assert!(!host.a11y_perform_action(root, "scrollUp", None), "already at the top");
        // The page scrolls up and down only.
        assert!(!host.a11y_perform_action(root, "scrollRight", None));
        assert_eq!(page_scroll(&host), 0.0);

        let max = unsafe { host.doc.content_height() } - 844.0;
        for _ in 0..8 {
            host.a11y_perform_action(root, "scrollDown", None);
        }
        assert_eq!(page_scroll(&host), max, "clamped to the end of the page");
        assert!(!host.a11y_perform_action(root, "scrollDown", None), "already at the end");
    }

    #[test]
    fn a_page_step_on_a_scroll_box_scrolls_that_box_only() {
        let mut host = page();
        let scroller = key(&host, "box");
        let before = frame(&host, "inside").y;

        assert!(host.a11y_perform_action(scroller, "scrollDown", None));
        assert_eq!(frame(&host, "inside").y, before - 200.0 * PAGE_STEP);
        assert_eq!(page_scroll(&host), 0.0, "the page stays");
        assert!(host.a11y_perform_action(scroller, "scrollUp", None));
        assert_eq!(frame(&host, "inside").y, before);

        // A node that does not scroll takes no page step, and nothing around it moves.
        let plain = key(&host, "gap");
        assert!(!host.a11y_perform_action(plain, "scrollDown", None));
        assert_eq!(page_scroll(&host), 0.0);
    }

    #[test]
    fn scrolling_into_view_moves_the_page_until_the_window_shows_the_node() {
        let mut host = page();
        let late = key(&host, "late");
        let hidden = frame(&host, "late");
        assert!(hidden.y > 844.0, "the last button starts below the window: {}", hidden.y);

        assert!(host.a11y_perform_action(late, "scrollIntoView", None));
        let shown = frame(&host, "late");
        assert!(shown.y >= 0.0 && shown.y + shown.h <= 844.0, "in the window: {shown:?}");
        assert!(page_scroll(&host) > 0.0);

        // What already shows stays where it is.
        let at = page_scroll(&host);
        assert!(!host.a11y_perform_action(late, "scrollIntoView", None));
        assert_eq!(page_scroll(&host), at);

        // And back up for a node above the window.
        let gap = key(&host, "gap");
        assert!(host.a11y_perform_action(gap, "scrollIntoView", None));
        let top = frame(&host, "gap");
        assert!(top.y >= 0.0 && top.y + top.h <= 844.0, "in the window: {top:?}");
    }

    #[test]
    fn scrolling_into_view_scrolls_the_box_around_the_node_first() {
        let mut host = page();
        let inside = key(&host, "inside");
        let view = frame(&host, "box");
        let hidden = frame(&host, "inside");
        assert!(hidden.y >= view.y + view.h, "the button is below what its box shows");

        assert!(host.a11y_perform_action(inside, "scrollIntoView", None));
        let shown = frame(&host, "inside");
        assert!(
            shown.y >= view.y && shown.y + shown.h <= view.y + view.h,
            "inside its box's view: {shown:?} in {view:?}"
        );
        assert_eq!(page_scroll(&host), 0.0, "the box was in the window already");
    }

    #[test]
    fn a_disabled_node_scrolls_into_view_like_any_other() {
        let mut host = page();
        let late = key(&host, "late");
        unsafe {
            let node = late as usize as *mut Node;
            host.doc.set_attr(node, "disabled", Some(""));
        }
        host.commit_current();
        assert!(!host.a11y_perform_action(late, "invoke", None), "it takes no press");
        assert!(host.a11y_perform_action(late, "scrollIntoView", None));
        let shown = frame(&host, "late");
        assert!(shown.y >= 0.0 && shown.y + shown.h <= 844.0, "in the window: {shown:?}");
    }
}
