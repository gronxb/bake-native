//! A `stickyToBottom` List with fewer rows than `initialCount`, as a short chat is. New rows bring new slots in the same
//! commit.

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
    changes: u32,
}

impl Chat {
    /// Five rows that no frame has shown yet.
    fn new() -> Self {
        let mut host = BakeDesktopHost::new(300.0, 800.0, 1.0);
        let list = unsafe {
            let doc = host.document_mut();
            let list = doc.create_node(Tag::List);
            let flags = BAKE_LIST_FLAG_DYNAMIC_HEIGHT | BAKE_LIST_FLAG_STICKY_BOTTOM;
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
        let mut chat = Self { host, list, rows: 0, changes: 0 };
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

    fn scroll_to_top(&mut self) {
        unsafe { self.host.document_mut().scroll_to(self.list, 0.0, 0.0, false) };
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
        (list.scroll_y, content - VIEW - list.scroll_y)
    }
}

/// The reader is at the top. The rows that come are out of view, and so is the last row.
#[test]
fn rows_below_the_view_do_not_move_the_reader() {
    for count in [1, 3] {
        let mut chat = Chat::open();
        chat.scroll_to_top();
        chat.rest();
        assert_eq!(chat.place().0, 0.0, "SETUP: at the top");
        chat.add(count);
        chat.rest();
        // The content is no part of it: a new row without a slot still has its estimate.
        assert_eq!(chat.place().0, 0.0, "{count} rows");
    }
}
