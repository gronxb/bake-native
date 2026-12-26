//! A short chat, a `stickyToBottom` List, is at its end from the start and stays there: when it opens, when rows come,
//! and when the text field under it changes its height. The estimates of all rows together are lower than the list.

use bake_core::node::Node;
use bake_core::style_keys::{BAKE_LIST_FLAG_DYNAMIC_HEIGHT, BAKE_LIST_FLAG_STICKY_BOTTOM, StyleKey};
use bake_core::tags::Tag;
use bake_host_gpui::BakeDesktopHost;

const ROW: f32 = 212.0;
const ESTIMATE: f64 = 100.0;
const VIEW: f32 = 643.0;

struct Chat {
    host: BakeDesktopHost,
    list: *mut Node,
    rows: u32,
    view: f32,
    changes: u32,
}

impl Chat {
    /// Five rows that no frame has shown yet.
    fn new() -> Self {
        Self::with(BAKE_LIST_FLAG_STICKY_BOTTOM)
    }

    fn with(flags: u32) -> Self {
        let mut host = BakeDesktopHost::new(300.0, 800.0, 1.0);
        let list = unsafe {
            let doc = host.document_mut();
            let list = doc.create_node(Tag::List);
            let flags = flags | BAKE_LIST_FLAG_DYNAMIC_HEIGHT;
            for (key, value) in [
                (StyleKey::Width, 300.0),
                (StyleKey::Height, f64::from(VIEW)),
                (StyleKey::ListItemHeight, ESTIMATE),
                (StyleKey::ListFlags, f64::from(flags)),
            ] {
                doc.set_style(list, key, value, 0);
            }
            let root = doc.root;
            doc.insert_node(root, list, std::ptr::null_mut());
            list
        };
        let mut chat = Self { host, list, rows: 0, view: VIEW, changes: 0 };
        chat.more_slots(5);
        chat
    }

    fn open() -> Self {
        let mut chat = Self::new();
        chat.rest();
        assert_eq!(chat.place(), (5.0 * ROW - VIEW, 0.0), "SETUP: at the end, each row measured");
        chat
    }

    /// Rows and a slot for each of them, as the renderers do while there are fewer rows than `initialCount`.
    fn more_slots(&mut self, count: u32) {
        self.rows += count;
        unsafe {
            let doc = self.host.document_mut();
            for _ in 0..count {
                let slot = doc.create_node(Tag::View);
                doc.set_style(slot, StyleKey::Width, 300.0, 0);
                doc.set_style(slot, StyleKey::Height, f64::from(ROW), 0);
                doc.insert_node(self.list, slot, std::ptr::null_mut());
            }
            doc.set_style(self.list, StyleKey::ListItemCount, f64::from(self.rows), 0);
        }
    }

    /// `count` rows come before the last row, which is the footer.
    fn add(&mut self, count: u32) {
        self.changes += 1;
        let edits = format!("{}:{}:0:{count}", self.changes, self.rows - 1);
        unsafe { self.host.document_mut().set_attr(self.list, "data-bake-list-rows", Some(&edits)) };
        self.more_slots(count);
    }

    /// `scrollToEnd` of the renderers before the goals.
    fn scroll_to_end_by_offset(&mut self) {
        let content = unsafe { (*self.list).list_content_extent }.map_or(0.0, |extent| extent.1);
        let content = content.max(self.rows as f32 * ESTIMATE as f32);
        unsafe { self.host.document_mut().scroll_to(self.list, 0.0, content, false) };
    }

    /// `scrollToEnd` of the renderers with the goals.
    fn scroll_to_end(&mut self) {
        unsafe { self.host.document_mut().set_attr(self.list, "data-bake-scroll-index", Some("1:end:0:0")) };
    }

    /// The text field under the list gets higher or lower.
    fn set_view(&mut self, view: f32) {
        self.view = view;
        unsafe { self.host.document_mut().set_style(self.list, StyleKey::Height, f64::from(view), 0) };
    }

    fn rest(&mut self) {
        for _ in 0..20 {
            let _ = self.host.build_scene(300.0, 800.0, 1.0);
            self.host.flush_rafs();
        }
    }

    /// The offset, and how far below it the end is.
    fn place(&self) -> (f32, f32) {
        let list = unsafe { &*self.list };
        let content = list.list_content_extent.expect("SETUP: the list has a content size").1;
        (list.scroll_y, content - self.view - list.scroll_y)
    }
}

#[test]
fn a_chat_that_opens_with_a_scroll_to_its_end_follows_new_rows() {
    let ways: [(&str, fn(&mut Chat)); 3] = [
        ("no scroll", |_| {}),
        ("scrollToEnd", Chat::scroll_to_end),
        ("the offset of the end", Chat::scroll_to_end_by_offset),
    ];
    for (name, scroll) in ways {
        for frames_before in 0..3 {
            let mut chat = Chat::new();
            for _ in 0..frames_before {
                let _ = chat.host.build_scene(300.0, 800.0, 1.0);
            }
            scroll(&mut chat);
            chat.rest();
            assert_eq!(chat.place().1, 0.0, "{name} after {frames_before} frames: opened");
            chat.add(3);
            chat.rest();
            assert_eq!(chat.place().1, 0.0, "{name} after {frames_before} frames: three rows came");
        }
    }
}

/// The same offset in a list that is not `stickyToBottom`: new rows do not move it.
#[test]
fn a_list_that_opens_with_a_scroll_to_the_offset_of_its_end_does_not_follow() {
    for frames_before in 0..3 {
        let mut chat = Chat::with(0);
        for _ in 0..frames_before {
            let _ = chat.host.build_scene(300.0, 800.0, 1.0);
        }
        chat.scroll_to_end_by_offset();
        chat.rest();
        let (opened, below) = chat.place();
        assert!((0.0..=5.0 * ROW - VIEW).contains(&opened), "after {frames_before} frames: {opened}, {below} below it");
        chat.add(3);
        chat.rest();
        assert_eq!(chat.place().0, opened, "after {frames_before} frames: three rows came");
    }
}

#[test]
fn a_list_at_its_end_stays_there_when_its_view_gets_lower_and_higher_again() {
    let mut chat = Chat::open();
    for view in [VIEW - 46.0, VIEW] {
        chat.set_view(view);
        chat.rest();
        assert_eq!(chat.place().1, 0.0, "a view of {view}");
    }
    chat.add(3);
    chat.rest();
    assert_eq!(chat.place().1, 0.0, "three rows came");
}

/// The commit of the page lays the rows out, and the app scrolls to the end in the same turn, before the desktop has
/// seen the list. In the next frame the list first measures its rows, which puts it at its end, and then reads the
/// scroll. `scrollToEnd` is here what the renderers of this commit send: the offset of its end, by the estimates.
#[test]
fn a_chat_that_scrolls_to_its_end_right_after_the_commit_of_the_page_follows_new_rows() {
    let mut chat = Chat::new();
    unsafe {
        let doc = chat.host.document_mut();
        doc.commit(300.0, 800.0);
        assert!(!doc.layout_dirty() && (*doc.root).dirty == 0, "SETUP: nothing waits for another commit");
        assert!((*chat.list).list_content_extent.is_none(), "SETUP: the desktop has not seen the list");
    }
    chat.scroll_to_end_by_offset();
    chat.rest();
    assert_eq!(chat.place().1, 0.0, "opened");
    chat.add(3);
    chat.rest();
    assert_eq!(chat.place().1, 0.0, "three rows came");
}
