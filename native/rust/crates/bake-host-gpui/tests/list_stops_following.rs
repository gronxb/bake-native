//! The app turns `stickyToBottom` off in the commit that opens a part of the chat above the end. The reader is not there.

use bake_core::node::Node;
use bake_core::style_keys::{BAKE_LIST_FLAG_DYNAMIC_HEIGHT, BAKE_LIST_FLAG_STICKY_BOTTOM, StyleKey};
use bake_core::tags::Tag;
use bake_host_gpui::BakeDesktopHost;

const ROW: f32 = 50.0;

struct Chat {
    host: BakeDesktopHost,
    list: *mut Node,
}

impl Chat {
    /// 40 rows and 12 slots. The reader scrolled from the end to `offset`.
    fn read_at(offset: f32) -> Self {
        let mut host = BakeDesktopHost::new(300.0, 200.0, 1.0);
        let list = unsafe {
            let doc = host.document_mut();
            let list = doc.create_node(Tag::List);
            let flags = BAKE_LIST_FLAG_DYNAMIC_HEIGHT | BAKE_LIST_FLAG_STICKY_BOTTOM;
            for (key, value) in [
                (StyleKey::Width, 300.0),
                (StyleKey::Height, 200.0),
                (StyleKey::ListItemHeight, f64::from(ROW)),
                (StyleKey::ListItemCount, 40.0),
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
        let mut chat = Self { host, list };
        chat.rest();
        assert_eq!(chat.offset(), 40.0 * ROW - 200.0, "SETUP: at the end");
        unsafe { chat.host.document_mut().scroll_to(list, 0.0, offset, false) };
        chat.rest();
        assert_eq!(chat.offset(), offset, "SETUP: where the reader is");
        chat
    }

    /// Four rows open behind row 1, and `sticky` is the new value.
    fn open_a_part(&mut self, sticky: bool) {
        let flags = BAKE_LIST_FLAG_DYNAMIC_HEIGHT | if sticky { BAKE_LIST_FLAG_STICKY_BOTTOM } else { 0 };
        unsafe {
            let doc = self.host.document_mut();
            doc.set_attr(self.list, "data-bake-list-rows", Some("1:2:0:4"));
            doc.set_style(self.list, StyleKey::ListItemCount, 44.0, 0);
            doc.set_style(self.list, StyleKey::ListFlags, f64::from(flags), 0);
        }
        self.rest();
    }

    fn rest(&mut self) {
        for _ in 0..20 {
            let _ = self.host.build_scene(300.0, 200.0, 1.0);
            self.host.flush_rafs();
        }
    }

    fn offset(&self) -> f32 {
        unsafe { (*self.list).scroll_y }
    }
}

/// The reader is at the first row, which is no end of the list.
#[test]
fn a_reader_at_the_top_stays_there_when_the_list_stops_being_sticky() {
    let mut chat = Chat::read_at(0.0);
    chat.open_a_part(false);
    assert_eq!(chat.offset(), 0.0);
}

/// The new rows come above row 6, the first one in view.
#[test]
fn a_reader_further_down_keeps_the_row_when_the_list_stops_being_sticky() {
    let mut chat = Chat::read_at(6.0 * ROW);
    chat.open_a_part(false);
    assert_eq!(chat.offset(), 10.0 * ROW);
}
