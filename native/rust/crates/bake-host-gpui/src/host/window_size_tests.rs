//! The system can give a window another size at any time, also right after it opened. The accessibility tree is
//! built before a frame is painted, so the page needs the new size by then: a page that stays still gets no second
//! frame that would correct the tree.
use bake_core::tags::Tag;

use super::BakeDesktopHost;
use crate::{TITLEBAR_HEIGHT, desktop_modal_insets};

const W: f32 = 402.;
/// The height that the page is laid out for first.
const ASKED: f32 = 874.;

fn bar(titlebar: bool) -> f32 {
    if titlebar { TITLEBAR_HEIGHT } else { 0. }
}

/// A page as high as the window with a footer at its end, and a modal with a button at its end. The log says `resize`
/// for each size that JS hears of.
fn page(titlebar: bool, modal_open: bool) -> BakeDesktopHost {
    let mut host = BakeDesktopHost::new(W, ASKED, 1.);
    host.set_modal_insets(desktop_modal_insets(titlebar));
    host.load_stylesheet(
        "body { margin: 0 } .page { display: flex; flex-direction: column; height: 100vh } .middle { flex: 1 } .end { height: 64px } \
         bake-modal { position: fixed; inset: 0; margin: 0; padding: 0; border: 0; width: 100vw; height: 100vh; display: flex; flex-direction: column; justify-content: flex-end; box-sizing: border-box }",
    );
    let js = format!(
        "function box(parent, name) {{
            var node = __bn.create({view});
            __bn.attr(node, 'class', name);
            __bn.insert(parent, node, null);
            return node;
        }}
        function button(parent, id) {{
            var node = box(parent, 'end');
            __bn.attr(node, 'role', 'button');
            __bn.attr(node, 'aria-label', id);
            __bn.attr(node, 'data-testid', id);
        }}
        __bnHostEvent = function (name) {{ if (name === 'resize') console.log(name); }};
        var page = box(__bn.root(), 'page'), modal = __bn.create({modal});
        box(page, 'middle');
        button(page, 'footer');
        button(modal, 'confirm');
        __bn.insert(__bn.root(), modal, null);
        if ({modal_open}) __bn.showModal(modal);
        __bn.commit();",
        view = Tag::View as u32,
        modal = Tag::Modal as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "window_size.js").unwrap();
    frame(&mut host, ASKED + bar(titlebar), titlebar);
    host
}

/// What a frame does before its elements are laid out: the tree is read right after it.
fn before_paint(host: &mut BakeDesktopHost, window_height: f32, titlebar: bool) {
    host.sync_window_size(W, window_height, titlebar);
}

/// What painting does with the size that the page's element got.
fn paint(host: &mut BakeDesktopHost, window_height: f32, titlebar: bool) {
    host.build_scene_split(W, window_height - bar(titlebar), 1., !host.separate_modal_layer());
}

fn frame(host: &mut BakeDesktopHost, window_height: f32, titlebar: bool) {
    before_paint(host, window_height, titlebar);
    paint(host, window_height, titlebar);
}

/// Where the button ends in the window, and whether the tree calls it off screen.
fn end_of(host: &BakeDesktopHost, id: &str, titlebar: bool) -> (f32, bool) {
    let tree = host.a11y_tree_in_window(bar(titlebar)).expect("a tree");
    let node = tree.find_by_test_id(id).unwrap_or_else(|| panic!("no {id}"));
    (node.frame.y + node.frame.h + bar(titlebar), node.offscreen)
}

fn resizes(host: &BakeDesktopHost) -> usize {
    host.logs().iter().filter(|(_, line)| line == "resize").count()
}

fn footer_ends_with_a_window_of(height: f32) {
    for titlebar in [true, false] {
        let mut host = page(titlebar, false);
        assert_eq!(end_of(&host, "footer", titlebar), (ASKED + bar(titlebar), false), "SETUP: title bar {titlebar}");
        before_paint(&mut host, height, titlebar);
        assert_eq!(end_of(&host, "footer", titlebar), (height, false), "title bar {titlebar}");
    }
}

#[test]
fn a_smaller_window_has_the_end_of_the_page_inside_in_the_tree_of_the_same_frame() {
    footer_ends_with_a_window_of(674.);
}

#[test]
fn a_larger_window_has_the_end_of_the_page_at_its_end_in_the_tree_of_the_same_frame() {
    footer_ends_with_a_window_of(1000.);
}

#[test]
fn a_new_window_size_is_one_commit_and_one_event_and_painting_adds_no_layout() {
    for titlebar in [true, false] {
        let mut host = page(titlebar, false);
        let (commits, events) = (host.doc.host.commit_count(), resizes(&host));
        before_paint(&mut host, 674., titlebar);
        assert_eq!(host.doc.host.commit_count(), commits + 1, "title bar {titlebar}");
        let layouts = host.doc.layout_runs;
        paint(&mut host, 674., titlebar);
        assert_eq!(host.doc.layout_runs, layouts, "title bar {titlebar}");
        assert_eq!(resizes(&host), events + 1, "title bar {titlebar}");
    }
}

#[test]
fn a_frame_of_the_same_size_has_no_commit_before_paint_and_no_layout() {
    for (titlebar, modal_open) in [(true, false), (false, false), (true, true)] {
        let mut host = page(titlebar, modal_open);
        let (commits, layouts, events) = (host.doc.host.commit_count(), host.doc.layout_runs, resizes(&host));
        before_paint(&mut host, ASKED + bar(titlebar), titlebar);
        assert_eq!(host.doc.host.commit_count(), commits, "title bar {titlebar}, modal {modal_open}");
        paint(&mut host, ASKED + bar(titlebar), titlebar);
        assert_eq!(host.doc.layout_runs, layouts, "title bar {titlebar}, modal {modal_open}");
        assert_eq!(resizes(&host), events, "title bar {titlebar}, modal {modal_open}");
    }
}

#[test]
fn an_open_modal_and_the_page_behind_it_get_the_new_size_in_one_commit() {
    let mut host = page(true, true);
    assert_eq!(end_of(&host, "confirm", true), (ASKED + TITLEBAR_HEIGHT, false), "SETUP");
    let commits = host.doc.host.commit_count();
    before_paint(&mut host, 674., true);
    assert_eq!(end_of(&host, "confirm", true), (674., false));
    assert_eq!(host.doc.viewport_h, 674. - TITLEBAR_HEIGHT);
    assert_eq!(host.doc.host.commit_count(), commits + 1);
    let layouts = host.doc.layout_runs;
    paint(&mut host, 674., true);
    assert_eq!(host.doc.layout_runs, layouts);
}
