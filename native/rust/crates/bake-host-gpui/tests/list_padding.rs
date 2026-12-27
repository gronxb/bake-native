//! A desktop List with padding and a border, in a page that is larger than it and away from its corner. The numbers are
//! those of "padding and a border" in `docs/design/list-place/padding.json`, moved by the place of the list.

use bake_core::node::ListSlotBinding;
use bake_core::style::Frame;
use bake_core::style_keys::{BAKE_LIST_FLAG_DYNAMIC_HEIGHT, StyleKey, UNIT_POINT};
use bake_core::tags::Tag;
use bake_host_gpui::BakeDesktopHost;

const PAGE: (f32, f32) = (400.0, 500.0);
const AT: (f32, f32) = (40.0, 120.0);
const PADDED: &str = "width:200px;height:150px;margin:120px 0 0 40px;border:2px solid #000;padding:10px 20px 30px 40px";

fn host(style: &str) -> BakeDesktopHost {
    let js = format!(
        r#"
        var list = __bn.create({tag_list});
        __bn.attr(list, "style", "{style}");
        __bn.style(list, {count}, 10, 0);
        __bn.style(list, {item}, 50, 0);
        __bn.style(list, {flags}, {BAKE_LIST_FLAG_DYNAMIC_HEIGHT}, 0);
        for (var i = 0; i < 8; i++) {{
            var slot = __bn.create({tag_view});
            __bn.attr(slot, "style", "width:100%;height:50px;background-color:#ff0000");
            __bn.insert(list, slot, null);
        }}
        globalThis.__bnDispatch = function() {{ return false; }};
        __bn.insert(__bn.root(), list, null);
        __bn.commit();
        "#,
        tag_list = Tag::List as u32,
        tag_view = Tag::View as u32,
        count = StyleKey::ListItemCount as u32,
        item = StyleKey::ListItemHeight as u32,
        flags = StyleKey::ListFlags as u32,
    );
    let mut host = BakeDesktopHost::new(PAGE.0, PAGE.1, 1.0);
    host.load_stylesheet("body { margin: 0 }");
    host.boot_hermes_and_eval(js.as_bytes(), "list_padding.js").expect("SETUP: page");
    host
}

/// The painted rows from the top down, with the box that cuts them.
fn painted(host: &mut BakeDesktopHost) -> Vec<(Frame, Option<Frame>)> {
    let scene = host.build_scene(PAGE.0, PAGE.1, 1.0);
    let red = scene.records.iter().filter(|record| record.bg_argb == 0xffff_0000);
    let mut rows: Vec<_> = red.map(|record| (record.bounds, record.clip_rect)).collect();
    rows.sort_by(|a, b| a.0.y.total_cmp(&b.0.y));
    rows
}

#[test]
fn the_rows_are_painted_inside_the_padding_and_cut_at_the_border() {
    let mut host = host(PADDED);
    let first = painted(&mut host)[0];
    assert_eq!(first.0, Frame { x: AT.0 + 42.0, y: AT.1 + 12.0, w: 136.0, h: 50.0 });
    assert_eq!(first.1, Some(Frame { x: AT.0 + 2.0, y: AT.1 + 2.0, w: 196.0, h: 146.0 }));
}

#[test]
fn the_wheel_scrolls_as_far_as_the_padding_goes() {
    let mut host = host(PADDED);
    let _ = painted(&mut host);
    host.handle_scroll(AT.0 + 100.0, AT.1 + 75.0, 0.0, 9999.0);
    let last = painted(&mut host).pop().expect("SETUP: a row").0;
    assert_eq!((last.x, last.y), (AT.0 + 42.0, AT.1 + 68.0), "30 px of padding are under the last row");
    let list = unsafe { (&(*host.document().root).children)[0] };
    assert_eq!(unsafe { (*list).scroll_y }, 394.0);
    let metrics = unsafe { host.document().node_scroll_metrics(list) };
    assert_eq!(metrics, ((196.0, 540.0), (0.0, 394.0)), "scrollWidth and scrollHeight, and what is left to scroll");
}

/// The keyboard opens and closes at the end of a list with space for the home indicator. The numbers are those of "the
/// box and its padding below change with a border, at the end".
#[test]
fn the_box_and_the_padding_of_one_commit_limit_the_offset_together() {
    let style = |height, below| {
        format!("width:200px;height:{height}px;margin:120px 0 0 40px;border:2px solid #000;padding-bottom:{below}px")
    };
    let mut host = host(&style(150, 34));
    let list = unsafe { (&(*host.document().root).children)[0] };
    let mut offset_after = |height, below, wheel| {
        unsafe { host.document_mut().set_attr(list, "style", Some(&style(height, below))) };
        let _ = painted(&mut host);
        let offset = unsafe { (*list).scroll_y };
        host.handle_scroll(AT.0 + 100.0, AT.1 + 50.0, 0.0, wheel);
        let _ = painted(&mut host);
        (offset, unsafe { (*list).scroll_y })
    };
    assert_eq!(offset_after(150, 34, 9999.0), (0.0, 388.0));
    assert_eq!(offset_after(100, 0, 9999.0), (388.0, 404.0));
    assert_eq!(offset_after(150, 34, 0.0).0, 388.0);
}

/// Two rows come as the 100 px of padding below them go. The list can scroll by 450 before and after that, and the page
/// never sees the 350 of the old rows without the padding.
#[test]
fn rows_that_come_as_the_padding_goes_leave_the_offset_alone() {
    let style = |below| format!("width:200px;height:150px;margin:120px 0 0 40px;padding-bottom:{below}px");
    let mut host = host(&style(100));
    let _ = painted(&mut host);
    host.handle_scroll(AT.0 + 100.0, AT.1 + 75.0, 0.0, 420.0);
    let _ = painted(&mut host);
    let list = unsafe { (&(*host.document().root).children)[0] };
    assert_eq!(unsafe { (*list).scroll_y }, 420.0, "SETUP");
    unsafe {
        host.document_mut().set_attr(list, "style", Some(&style(0)));
        host.document_mut().set_style(list, StyleKey::ListItemCount, 12.0, UNIT_POINT);
    }
    let _ = painted(&mut host);
    assert_eq!(unsafe { (*list).scroll_y }, 420.0);
}

/// The box becomes higher, rows come at the end and one in view grows, in one commit. With the old rows a box of 300 could
/// scroll by 210. With the new ones it can scroll by 410, so 350 stays.
#[test]
fn a_higher_box_and_more_rows_leave_the_offset_alone() {
    let style = |height| format!("width:200px;height:{height}px;margin:120px 0 0 40px");
    let mut host = host(&style(150));
    let _ = painted(&mut host);
    host.handle_scroll(AT.0 + 100.0, AT.1 + 75.0, 0.0, 350.0);
    let _ = painted(&mut host);
    unsafe {
        let list = (&(*host.document().root).children)[0];
        assert_eq!((*list).scroll_y, 350.0, "SETUP");
        let has_row_8 = |slot: &&_| matches!((***slot).list_slot_binding, ListSlotBinding::Bound { row: 8, .. });
        let slot = *(*list).children.iter().find(has_row_8).expect("SETUP: row 8 has a slot");
        let doc = host.document_mut();
        doc.set_attr(slot, "style", Some("width:100%;height:60px;background-color:#ff0000"));
        doc.set_attr(list, "style", Some(&style(300)));
        doc.set_style(list, StyleKey::ListItemCount, 14.0, UNIT_POINT);
        let _ = painted(&mut host);
        assert_eq!((*list).scroll_y, 350.0);
    }
}

/// The offset stays, so the rows go down by what is new above them.
#[test]
fn more_padding_moves_the_rows_and_not_the_offset() {
    let mut host = host(PADDED);
    let _ = painted(&mut host);
    host.handle_scroll(AT.0 + 100.0, AT.1 + 75.0, 0.0, 200.0);
    // Rows are 50 high: this is where they start, whichever ones have a slot.
    let start = |rows: &[(Frame, Option<Frame>)]| (rows[0].0.y - AT.1).rem_euclid(50.0);
    assert_eq!(start(&painted(&mut host)), 12.0);
    let list = unsafe { (&(*host.document().root).children)[0] };
    let more = PADDED.replace("padding:10px", "padding:35px");
    unsafe { host.document_mut().set_attr(list, "style", Some(&more)) };
    assert_eq!(start(&painted(&mut host)), 37.0);
    assert_eq!(unsafe { (*list).scroll_y }, 200.0);
}
