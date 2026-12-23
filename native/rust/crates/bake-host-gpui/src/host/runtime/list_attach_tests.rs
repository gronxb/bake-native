//! Rows bound on the `.baked` frame, before the JS runtime exists, reach JS when it attaches (#565).
//! The bundle here is plain JavaScript on `__bn`, without a renderer.
use super::*;
use bake_core::baked::encode_baked_from_doc;
use bake_core::style_keys::{BAKE_LIST_FLAG_INVERTED, BAKE_LIST_FLAG_STICKY_BOTTOM};
use bake_core::tags::Tag;
use bake_host::ListConfig;

const ROWS: u32 = 32;
const SLOTS: usize = 10;

/// Adopts the list and shows row `i` in slot `i`, as a renderer does. Then only `bind` changes a row.
const BUNDLE: &str = r#"
    var list = __bn.takeHydrationTree().children[0], key = __bn.key(list.h);
    var labels = list.children.map(function (slot) { return slot.children[0].h; });
    labels.forEach(function (label, i) { __bn.text(label, 'Row ' + i); });
    __bnDispatch = function (target, type, payload) {
        if (target !== key || type !== 'bind') return 0;
        var slot = Math.floor(payload / 16777216), row = payload % 16777216;
        console.log(slot + ':' + row);
        __bn.text(labels[slot], 'Row ' + row);
        return 1;
    };
    __bn.commit();
"#;

/// A host that shows a list of 20 px rows in 100 px, from its `.baked` frame, with no JS runtime.
fn baked_list(flags: u32) -> BakeDesktopHost {
    let mut doc = Doc::new_with_host(GpuiNativeHost::new(), GpuiNativeHost::ROOT_ID);
    let baked = unsafe {
        let list = doc.create_node(Tag::List);
        doc.set_attr(list, "style", Some("width: 160px; height: 100px"));
        doc.set_list_config(list, &ListConfig { item_count: ROWS, item_height: 20., horizontal: 0, flags });
        for i in 0..SLOTS {
            let (slot, label) = (doc.create_node(Tag::View), doc.create_node(Tag::Text));
            doc.set_attr(slot, "style", Some("width: 160px; height: 20px"));
            doc.set_text(label, &format!("Row {i}"));
            doc.insert_node(slot, label, std::ptr::null_mut());
            doc.insert_node(list, slot, std::ptr::null_mut());
        }
        doc.insert_node(doc.root, list, std::ptr::null_mut());
        encode_baked_from_doc(&doc, "", 0, 0, 160., 100.)
    };
    let mut host = BakeDesktopHost::new(160., 100., 1.);
    host.load_baked_first_frame(&baked, None).unwrap();
    host
}

fn list(host: &BakeDesktopHost) -> *mut bake_core::node::Node {
    unsafe { (&(*host.doc.root).children)[0] }
}

/// The bound rows in order, each with the text its slot shows.
fn bound(host: &BakeDesktopHost) -> Vec<(u32, String)> {
    unsafe {
        let slots = &(*list(host)).children;
        let mut rows: Vec<_> = (slots.iter())
            .filter_map(|&slot| {
                let label = (&(*slot).children)[0];
                Some(((*slot).list_slot_row()?, (*label).text.as_deref()?.to_owned()))
            })
            .collect();
        rows.sort();
        rows
    }
}

fn binds(host: &BakeDesktopHost) -> Vec<String> {
    host.logs().iter().map(|(_, line)| line.clone()).collect()
}

fn assert_rows(host: &BakeDesktopHost, rows: std::ops::Range<u32>) {
    let expected: Vec<_> = rows.map(|row| (row, format!("Row {row}"))).collect();
    let top = unsafe { (*list(host)).scroll_y };
    let visible: Vec<_> = (bound(host).into_iter())
        .filter(|(row, _)| (0. ..100.).contains(&(*row as f32 * 20. - top)))
        .collect();
    assert_eq!(visible, expected);
}

fn assert_each_slot_reported_once(host: &BakeDesktopHost) {
    let mut slots: Vec<_> = binds(host).iter().map(|bind| bind.split(':').next().unwrap().to_owned()).collect();
    let all = slots.len();
    slots.sort();
    slots.dedup();
    assert!(all > 0, "no slot reported");
    assert_eq!(slots.len(), all, "a slot was reported twice: {:?}", binds(host));
}

#[test]
fn a_list_that_sticks_to_the_bottom_shows_its_last_rows_in_order_after_js_attaches() {
    let mut host = baked_list(BAKE_LIST_FLAG_STICKY_BOTTOM);
    host.boot_hermes_and_eval(BUNDLE.as_bytes(), "list.js").unwrap();
    assert_rows(&host, ROWS - 5..ROWS);
    assert_each_slot_reported_once(&host);
}

#[test]
fn a_list_scrolled_before_js_attaches_shows_the_rows_at_its_offset() {
    let mut host = baked_list(0);
    // There and back, then to row 12: only the slots bound at the end count.
    for delta in [400., -400., 240.] {
        assert!(host.scroll_container_by(list(&host), 0., delta));
    }
    host.boot_hermes_and_eval(BUNDLE.as_bytes(), "list.js").unwrap();
    assert_rows(&host, 12..17);
    assert_each_slot_reported_once(&host);
}

#[test]
fn a_list_at_its_first_rows_reports_nothing_when_js_attaches() {
    let mut host = baked_list(0);
    host.boot_hermes_and_eval(BUNDLE.as_bytes(), "list.js").unwrap();
    assert_rows(&host, 0..5);
    assert_eq!(binds(&host), Vec::<String>::new());
}

#[test]
fn an_inverted_list_keeps_its_own_first_rows_after_js_attaches() {
    let mut host = baked_list(BAKE_LIST_FLAG_INVERTED);
    let before: Vec<_> = bound(&host).into_iter().map(|(row, _)| row).collect();
    host.boot_hermes_and_eval(BUNDLE.as_bytes(), "list.js").unwrap();
    let after = bound(&host);
    assert!(!before.is_empty());
    assert_eq!(after.iter().map(|(row, _)| *row).collect::<Vec<_>>(), before);
    assert!(after.iter().all(|(row, text)| *text == format!("Row {row}")), "{after:?}");
}

#[test]
fn a_list_that_js_removes_on_its_first_bind_gets_no_second_one() {
    let mut host = baked_list(BAKE_LIST_FLAG_STICKY_BOTTOM);
    let bundle = BUNDLE.replace("return 1;", "__bn.remove(__bn.root(), list.h); return 1;");
    host.boot_hermes_and_eval(bundle.as_bytes(), "list.js").unwrap();
    assert_eq!(binds(&host).len(), 1);
}

/// The boot shell of a `resumable` build (`packages/cli/src/native-chunks.ts`): the app starts inside the
/// first event, which the shell then passes on.
#[test]
fn a_list_whose_app_starts_on_the_first_event_still_hears_every_slot() {
    let mut host = baked_list(BAKE_LIST_FLAG_STICKY_BOTTOM);
    let shell = format!(
        "var shell = function (target, type, payload) {{
            if (type === 'resize') return 0;
            (function () {{ {BUNDLE} }})();
            return __bnDispatch(target, type, payload);
        }};
        __bnDispatch = shell;"
    );
    host.boot_hermes_and_eval(shell.as_bytes(), "shell.js").unwrap();
    assert_rows(&host, ROWS - 5..ROWS);
    assert_each_slot_reported_once(&host);
}

#[test]
fn a_slot_that_moves_again_before_js_starts_reports_only_its_last_row() {
    let mut host = baked_list(0);
    let slot_rows = |host: &BakeDesktopHost| unsafe {
        (&(*list(host)).children).iter().map(|&slot| (*slot).list_slot_row()).collect::<Vec<_>>()
    };
    assert!(host.scroll_container_by(list(&host), 0., 240.));
    let first = slot_rows(&host);
    assert!(host.scroll_container_by(list(&host), 0., 200.));
    let last = slot_rows(&host);
    assert!(first.iter().zip(&last).any(|(a, b)| a.is_some() && b.is_some() && a != b), "no slot moved twice");
    host.boot_hermes_and_eval(BUNDLE.as_bytes(), "list.js").unwrap();
    assert_rows(&host, 22..27);
    assert_each_slot_reported_once(&host);
    for bind in binds(&host) {
        let (slot, row) = bind.split_once(':').unwrap();
        assert_eq!(last[slot.parse::<usize>().unwrap()], row.parse().ok(), "{bind}");
    }
}
