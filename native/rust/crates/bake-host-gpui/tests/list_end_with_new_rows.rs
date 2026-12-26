//! A `stickyToBottom` List at its end, as a chat is. The app scrolls it to the end and rows come: a message that was
//! sent. The list follows its end from then on, whatever comes first.

use bake_core::node::Node;
use bake_core::style_keys::{BAKE_LIST_FLAG_DYNAMIC_HEIGHT, BAKE_LIST_FLAG_STICKY_BOTTOM, StyleKey};
use bake_core::tags::Tag;
use bake_host_gpui::BakeDesktopHost;

const ROW: f32 = 50.0;
const VIEW: f32 = 120.0;
const ROWS: u32 = 10;

struct Chat {
    host: BakeDesktopHost,
    list: *mut Node,
    rows: u32,
    changes: u32,
}

impl Chat {
    fn at_its_end() -> Self {
        let mut host = BakeDesktopHost::new(300.0, 200.0, 1.0);
        let list = unsafe {
            let doc = host.document_mut();
            let list = doc.create_node(Tag::List);
            let flags = BAKE_LIST_FLAG_DYNAMIC_HEIGHT | BAKE_LIST_FLAG_STICKY_BOTTOM;
            for (key, value) in [
                (StyleKey::Width, 300.0),
                (StyleKey::Height, f64::from(VIEW)),
                (StyleKey::ListItemCount, f64::from(ROWS)),
                (StyleKey::ListItemHeight, 40.0),
                (StyleKey::ListFlags, f64::from(flags)),
            ] {
                doc.set_style(list, key, value, 0);
            }
            for _ in 0..12 {
                let slot = doc.create_node(Tag::View);
                doc.set_style(slot, StyleKey::Width, 300.0, 0);
                doc.set_style(slot, StyleKey::Height, f64::from(ROW), 0);
                doc.insert_node(list, slot, std::ptr::null_mut());
            }
            let root = doc.root;
            doc.insert_node(root, list, std::ptr::null_mut());
            list
        };
        let mut chat = Self { host, list, rows: ROWS, changes: 0 };
        chat.rest();
        assert_eq!(chat.place(), (ROWS as f32 * ROW - VIEW, 0.0), "SETUP: at the end, each row measured");
        chat
    }

    /// `count` rows come at the end, with the next commit.
    fn add(&mut self, count: u32) {
        self.changes += 1;
        let edits = format!("{}:{}:0:{count}", self.changes, self.rows);
        self.rows += count;
        unsafe {
            let doc = self.host.document_mut();
            doc.set_attr(self.list, "data-bake-list-rows", Some(&edits));
            doc.set_style(self.list, StyleKey::ListItemCount, f64::from(self.rows), 0);
        }
    }

    /// `scrollToOffset` with the height of the content, which was `scrollToEnd` of the renderers before the goals.
    fn scroll_by_offset(&mut self) {
        let content = unsafe { (*self.list).list_content_extent }.expect("SETUP: the list has a content size").1;
        unsafe { self.host.document_mut().scroll_to(self.list, 0.0, content, false) };
    }

    /// `scrollToEnd` of the renderers with the goals.
    fn scroll_by_command(&mut self) {
        unsafe { self.host.document_mut().set_attr(self.list, "data-bake-scroll-index", Some("1:end:0:0")) };
    }

    /// The answer in the last row gets longer.
    fn last_row_grows(&mut self, by: f32) {
        unsafe {
            let slots = (*self.list).children.clone();
            let last = slots.into_iter().find(|&slot| (*slot).list_slot_row() == Some(self.rows - 1));
            let last = last.expect("SETUP: the last row has a slot");
            self.host.document_mut().set_style(last, StyleKey::Height, f64::from(ROW + by), 0);
        }
    }

    fn rest(&mut self) {
        for _ in 0..20 {
            let _ = self.host.build_scene(300.0, 200.0, 1.0);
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

/// How far the end is below the list when the message is there, and when the answer came in a later commit.
fn below_new_rows(scroll: fn(&mut Chat)) -> [f32; 2] {
    let mut chat = Chat::at_its_end();
    scroll(&mut chat);
    chat.add(3);
    chat.rest();
    let message = chat.place().1;
    chat.add(2);
    chat.rest();
    [message, chat.place().1]
}

/// How far the end is below the list when the last row grew by 40 after the scroll. New rows would not show whether the
/// list follows: a list that stands at its end goes to the new end with them in any case.
fn below_a_row_that_grew(scroll: fn(&mut Chat)) -> f32 {
    let mut chat = Chat::at_its_end();
    scroll(&mut chat);
    chat.rest();
    chat.last_row_grows(40.0);
    chat.rest();
    assert_eq!(chat.place().0 + chat.place().1, ROWS as f32 * ROW + 40.0 - VIEW, "SETUP: the row has its new height");
    chat.place().1
}

#[test]
fn a_scroll_to_the_end_by_offset_follows_rows_of_the_same_commit() {
    assert_eq!(below_new_rows(Chat::scroll_by_offset), [0.0, 0.0]);
}

#[test]
fn a_scroll_to_the_end_by_offset_follows_a_row_that_grows_later() {
    assert_eq!(below_a_row_that_grew(Chat::scroll_by_offset), 0.0);
}

#[test]
fn scroll_to_end_follows_rows_of_the_same_commit() {
    assert_eq!(below_new_rows(Chat::scroll_by_command), [0.0, 0.0]);
}

#[test]
fn scroll_to_end_follows_a_row_that_grows_later() {
    assert_eq!(below_a_row_that_grew(Chat::scroll_by_command), 0.0);
}
