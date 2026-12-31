//! A commit that the host starts by itself tells JS when an observed box changed (#579).
//! The bundle is plain JavaScript on `__bn`, without a renderer. Nobody touches the screen.
use super::*;
use bake_core::node::Node;
use bake_core::style_keys::HANDLER_LAYOUT;
use bake_core::tags::Tag;

/// A page with a box, whose child gets its size later, and a modal. `layout` with key 0 asks JS to read
/// its observed boxes, so the log holds the height the app would be told, once per event.
fn boot(observed: bool, first_commit: bool) -> BakeDesktopHost {
    let mut host = BakeDesktopHost::new(400., 300., 1.);
    host.load_stylesheet(
        "body { margin: 0 } bake-modal { position: fixed; inset: 0; margin: 0; padding: 0; border: 0; width: 100vw; height: 100vh }",
    );
    let js = format!(
        "var root = __bn.root(), box = __bn.create({view}), child = __bn.create({child}), modal = __bn.create({modal});
        __bn.attr(box, 'style', 'width: 200px');
        // Else the image is stretched to the width of the box, and its height follows its ratio.
        __bn.attr(child, 'style', 'align-self: flex-start');
        __bn.insert(box, child, null);
        __bn.insert(root, box, null);
        __bn.insert(root, modal, null);
        var watched = box;
        if ({observed}) {{ __bn.handlers(box, {HANDLER_LAYOUT}); __bn.handlers(modal, {HANDLER_LAYOUT}); }}
        __bnDispatch = function (key, type) {{
            if (type !== 'layout' || key !== 0) return 0;
            console.log('layout ' + __bn.localRect(watched).height);
            return 1;
        }};
        if ({first_commit}) __bn.commit();",
        view = Tag::View as u32,
        child = Tag::Image as u32,
        modal = Tag::Modal as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "layout.js").unwrap();
    host
}

fn node(host: &BakeDesktopHost, path: &[usize]) -> *mut Node {
    path.iter().fold(host.doc.root, |at, &i| unsafe { (&(*at).children)[i] })
}

fn events(host: &BakeDesktopHost) -> Vec<String> {
    host.logs().iter().map(|(_, line)| line.clone()).collect()
}

/// An image without a size has loaded.
fn give_image_a_size(host: &mut BakeDesktopHost, height: f32) {
    let image = node(host, &[0, 0]);
    unsafe { host.doc.set_intrinsic_size(image, 100., height) };
    host.commit_current();
}

#[test]
fn a_box_that_grows_in_a_host_commit_gives_one_event_with_the_new_size() {
    let mut host = boot(true, true);
    let before = events(&host).len();
    give_image_a_size(&mut host, 80.);
    assert_eq!(events(&host)[before..], ["layout 80"]);
    // The same size again changes no box.
    give_image_a_size(&mut host, 80.);
    assert_eq!(events(&host).len(), before + 1);
}

#[test]
fn a_first_layout_that_the_host_starts_reaches_js_without_a_js_commit() {
    let mut host = boot(true, false);
    let image = node(&host, &[0, 0]);
    unsafe { host.doc.set_intrinsic_size(image, 100., 60.) };
    host.commit_current();
    assert_eq!(events(&host).last().map(String::as_str), Some("layout 60"));
}

#[test]
fn a_modal_that_gets_the_window_size_from_the_host_gives_one_event() {
    let mut host = boot(true, true);
    let modal = node(&host, &[1]);
    host.runtime.as_ref().unwrap().eval_bundle(b"watched = modal;", "watch.js").unwrap();
    unsafe { host.doc.show_modal(modal) };
    host.commit_current();
    let before = events(&host).len();
    assert!(host.sync_modal_layer(400., 340., true));
    assert_eq!(events(&host)[before..], ["layout 340"]);
    // A steady frame.
    assert!(host.sync_modal_layer(400., 340., true));
    assert_eq!(events(&host).len(), before + 1);
}

#[test]
fn a_box_that_nobody_observes_gives_no_event() {
    let mut host = boot(false, true);
    give_image_a_size(&mut host, 80.);
    assert_eq!(events(&host), Vec::<String>::new());
}

#[test]
fn a_js_commit_gives_no_event_because_js_reads_its_boxes_itself() {
    let host = boot(true, true);
    let before = events(&host).len();
    let js = b"__bn.attr(box, 'style', 'width: 200px; height: 90px'); __bn.commit();";
    host.runtime.as_ref().unwrap().eval_bundle(js, "resize.js").unwrap();
    assert_eq!(events(&host).len(), before);
}

/// The app answers a size with another layout, as `onLayout` with a state update does.
#[test]
fn a_listener_that_changes_the_layout_settles() {
    let mut host = boot(true, true);
    let js = b"var calls = 0, seen = 0;
        __bnDispatch = function (key, type) {
            if (type !== 'layout' || key !== 0) return 0;
            calls++;
            // Like the shared flush: read again after each answer, until the box is the one already told.
            for (var h; (h = __bn.localRect(box).height) !== seen; ) {
                seen = h;
                __bn.attr(box, 'style', 'width: 200px; padding-bottom: 20px');
                __bn.commit();
            }
            console.log('layout ' + seen + ' calls ' + calls);
            return 1;
        };";
    host.runtime.as_ref().unwrap().eval_bundle(js, "answer.js").unwrap();
    let before = events(&host).len();
    give_image_a_size(&mut host, 80.);
    assert_eq!(events(&host)[before..], ["layout 100 calls 1"]);
    for _ in 0..3 {
        host.commit_current();
    }
    assert_eq!(events(&host).len(), before + 1);
}

/// Scrolling moves what is drawn, not the laid-out boxes.
#[test]
fn an_observed_row_in_a_list_gives_no_event_while_it_scrolls() {
    use bake_host::ListConfig;
    let mut host = BakeDesktopHost::new(400., 300., 1.);
    let js = format!(
        "var list = __bn.create({list}), rows = [];
        __bn.attr(list, 'style', 'width: 200px; height: 100px');
        for (var i = 0; i < 10; i++) {{
            var row = __bn.create({view});
            __bn.attr(row, 'style', 'width: 200px; height: 20px');
            __bn.handlers(row, {HANDLER_LAYOUT});
            __bn.insert(list, row, null);
        }}
        __bn.insert(__bn.root(), list, null);
        __bnDispatch = function (key, type) {{
            if (type === 'layout') console.log('layout');
            return 0;
        }};",
        list = Tag::List as u32,
        view = Tag::View as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "list.js").unwrap();
    let list = node(&host, &[0]);
    unsafe { host.doc.set_list_config(list, &ListConfig { item_count: 32, item_height: 20., horizontal: 0, flags: 0, column_gap: 0., row_gap: 0. }) };
    host.commit_current();
    let before = events(&host).len();
    // Two pixels per frame: no slot gets another row.
    for _ in 0..5 {
        assert!(host.scroll_container_by(list, 0., 2.));
        host.commit_current();
    }
    assert_eq!(events(&host).len(), before);
}
