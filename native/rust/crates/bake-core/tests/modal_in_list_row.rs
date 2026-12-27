//! A Modal or an Overlay in a row of a List has the places that it has anywhere else in the page.
mod support;
use bake_core::node::Node;
use bake_core::style_keys::{StyleKey, UNIT_POINT};
use bake_core::tags::Tag;
use bake_host::{HostCall, MockViewId};
use std::ptr::null_mut;
use support::mock_doc;

/// The page is a card of 300 x 200 in a window of 390 x 844.
const WINDOW: [f32; 4] = [0., 0., 390., 844.];
const CARD: [f32; 4] = [0., 0., 300., 200.];

/// The box that the host gives the layer's view.
unsafe fn layer_box(doc: &support::MockDoc, layer: *mut Node) -> [f32; 4] {
    unsafe {
        let i = (0..doc.overlay_count())
            .find(|&i| doc.overlay_entry(i).unwrap().view == (*layer).view)
            .expect("an open layer");
        let e = doc.overlay_entry(i).unwrap();
        [e.x, e.y, e.width, e.height]
    }
}

/// A card with a List at (28, 48), whose third row holds a layer. A button is docked to the layer's bottom, a menu
/// is `absolute` at (12, 90) in it, and a mark is `fixed` at (5, 7).
struct RowLayer {
    doc: Box<support::MockDoc>,
    list: *mut Node,
    row: *mut Node,
    layer: *mut Node,
    button: *mut Node,
    menu: *mut Node,
    mark: *mut Node,
}

unsafe fn layer_in_a_list_row(in_window: bool) -> RowLayer {
    unsafe { layer_in_a_row_of(in_window, "aria-modal", |_, _, _| {}) }
}

/// `kind`: the attribute that makes the layer a `<Modal>` or an `<Overlay>`. `bind`: what the host does with the
/// List and the row before the layer opens.
unsafe fn layer_in_a_row_of(
    in_window: bool,
    kind: &str,
    bind: impl FnOnce(&mut support::MockDoc, *mut Node, *mut Node),
) -> RowLayer {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(
            "body { margin: 0 } .list { margin: 48px 0 0 28px; width: 240px; height: 150px }
             .row { position: absolute; left: 0; right: 0; height: 60px }
             bake-modal { display: flex; flex-direction: column; position: fixed; inset: 0; margin: 0;
                          width: 100vw; height: 100dvh; justify-content: flex-end }
             .button { width: 120px; height: 40px }
             .menu { position: absolute; left: 12px; top: 90px; width: 80px; height: 30px }
             .mark { position: fixed; left: 5px; top: 7px; width: 10px; height: 10px }",
        );
        let list = doc.create_node(Tag::List);
        doc.set_class_list(list, "list");
        doc.insert_node(doc.root, list, null_mut());
        let mut row = null_mut();
        for i in 0..3 {
            row = doc.create_node(Tag::View);
            doc.set_class_list(row, "row");
            doc.set_style(row, StyleKey::Top, f64::from(i) * 60., UNIT_POINT);
            doc.insert_node(list, row, null_mut());
        }
        doc.commit(300., 200.);
        bind(&mut doc, list, row);
        let layer = doc.create_node(Tag::Modal);
        doc.set_attr(layer, "data-bake-level", Some("1"));
        doc.set_attr(layer, kind, Some("true"));
        doc.insert_node(row, layer, null_mut());
        let [button, menu, mark] = ["button", "menu", "mark"].map(|class| {
            let node = doc.create_node(Tag::View);
            doc.set_class_list(node, class);
            doc.insert_node(layer, node, null_mut());
            node
        });
        doc.show_modal(layer);
        if in_window {
            doc.set_modal_viewport(390., 844., 59., 0., 34., 0.);
        }
        doc.commit(300., 200.);
        RowLayer { doc, list, row, layer, button, menu, mark }
    }
}

unsafe fn host_box(doc: &support::MockDoc, node: *mut Node) -> [f32; 4] {
    unsafe {
        let f = doc.host.views[&MockViewId((*node).view as usize)].frame.unwrap();
        [f.x, f.y, f.w, f.h]
    }
}

#[test]
fn a_modal_in_a_list_row_fills_the_window() {
    unsafe {
        let RowLayer { mut doc, layer, button, menu, mark, .. } = layer_in_a_list_row(true);
        for paint_only in [false, true] {
            if paint_only {
                doc.set_style(layer, StyleKey::Opacity, 0.5, UNIT_POINT);
                doc.set_style(menu, StyleKey::Opacity, 0.5, UNIT_POINT);
                doc.commit(300., 200.);
            }
            assert_eq!(layer_box(&doc, layer), WINDOW, "the layer, paint only: {paint_only}");
            assert_eq!(host_box(&doc, layer), WINDOW, "its view, paint only: {paint_only}");
            assert_eq!(host_box(&doc, button), [0., 804., 120., 40.]);
            assert_eq!(host_box(&doc, menu), [12., 90., 80., 30.]);
            assert_eq!(host_box(&doc, mark), [5., 7., 10., 10.]);
        }
        let rect = doc.measure_in_window(menu, 45., 300.);
        assert_eq!([rect.x, rect.y, rect.w, rect.h], [12., 90., 80., 30.]);
        assert_eq!(doc.hit_test(60., 830.), button);
    }
}

#[test]
fn a_layer_in_a_list_row_without_a_window_covers_the_page() {
    unsafe {
        let RowLayer { doc, layer, button, .. } = layer_in_a_list_row(false);
        assert_eq!(layer_box(&doc, layer), CARD);
        // Its view is in the row until the host lifts it. The host places the row, so its place is not in here.
        assert_eq!(host_box(&doc, layer), [-28., -48., 300., 200.]);
        assert_eq!(host_box(&doc, button), [0., 160., 120., 40.]);
    }
}

#[test]
fn a_modal_from_a_modal_in_a_list_row_fills_the_window() {
    unsafe {
        let RowLayer { mut doc, row, layer, menu, .. } = layer_in_a_list_row(true);
        let second = doc.create_node(Tag::Modal);
        doc.set_attr(second, "data-bake-level", Some("2"));
        doc.set_attr(second, "aria-modal", Some("true"));
        let inside = doc.create_node(Tag::View);
        doc.set_class_list(inside, "menu");
        doc.insert_node(second, inside, null_mut());
        doc.insert_node(menu, second, null_mut());
        doc.show_modal(second);
        doc.commit(300., 200.);
        assert_eq!(layer_box(&doc, layer), WINDOW);
        assert_eq!(layer_box(&doc, second), WINDOW);
        assert_eq!(host_box(&doc, inside), [12., 90., 80., 30.]);
        let rect = doc.node_rect(second);
        assert_eq!((rect.x, rect.y), (0., 0.));
        doc.remove_node(row, layer);
        doc.commit(300., 200.);
        assert_eq!(doc.overlay_count(), 0);
    }
}

/// The host binds the row far down in a scrolled List, or from the bottom in an inverted one: only the row moves.
#[test]
fn a_layer_fills_the_window_from_a_row_of_a_scrolled_or_inverted_list() {
    unsafe {
        for (y, scroll) in [(4800., 4750.), (4800., 0.), (-90., 0.), (7.5, 3.25)] {
            for (in_window, full, bottom) in [(true, WINDOW, 804.), (false, CARD, 160.)] {
                let RowLayer { doc, layer, button, menu, .. } =
                    layer_in_a_row_of(in_window, "aria-modal", |doc, list, row| {
                        doc.set_list_slot_layout(row, Some(80), 0., y);
                        doc.set_scroll_offset(list, 0., scroll);
                    });
                let case = format!("row at {y}, scroll {scroll}, window {in_window}");
                assert_eq!(layer_box(&doc, layer), full, "{case}");
                assert_eq!(host_box(&doc, button), [0., bottom, 120., 40.], "{case}");
                assert_eq!(host_box(&doc, menu), [12., 90., 80., 30.], "{case}");
            }
        }
    }
}

/// The page starts at (25, 15) in its root: a layer counts from the window and not from the page, also when `#root` has
/// a transform and so places every other `fixed` box.
#[test]
fn a_page_with_a_margin_moves_no_layer() {
    unsafe {
        for transform in ["", "#root { transform: translateX(5px) }"] {
            for (in_window, full, bottom) in [(true, WINDOW, 804.), (false, CARD, 160.)] {
                let case = format!("window {in_window}, {transform}");
                let RowLayer { mut doc, list, layer, button, menu, .. } =
                    layer_in_a_row_of(in_window, "aria-modal", |doc, _, _| {
                        doc.load_stylesheet(&format!("body {{ margin: 10px 0 0 20px }} #root {{ padding: 5px }} {transform}"));
                    });
                assert_eq!(host_box(&doc, list)[..2], [53., 63.], "SETUP: the page moves the List, {case}");
                assert_eq!(layer_box(&doc, layer), full, "{case}");
                // Without a window its view starts in the List, which the page moved.
                let view = if in_window { WINDOW } else { [-53., -63., 300., 200.] };
                assert_eq!(host_box(&doc, layer), view, "{case}");
                assert_eq!(host_box(&doc, button), [0., bottom, 120., 40.], "{case}");
                assert_eq!(host_box(&doc, menu), [12., 90., 80., 30.], "{case}");
                // A Modal without a window of its own is measured from the window too, so it says nothing about the page.
                if in_window {
                    let rect = doc.measure_in_window(menu, 45., 300.);
                    assert_eq!([rect.x, rect.y], [12., 90.], "{case}");
                }
            }
        }
    }
}

/// An `<Overlay>` (a menu, a tooltip) is the other kind of layer: it lets taps through where it is empty.
#[test]
fn an_overlay_in_a_list_row_has_the_same_places() {
    unsafe {
        let RowLayer { doc, layer, button, menu, .. } = layer_in_a_row_of(true, "data-bake-pass", |_, _, _| {});
        assert!(doc.overlay_count() == 1 && !doc.top_overlay_is_modal());
        assert_eq!(layer_box(&doc, layer), CARD, "no Modal below it, so it covers the page");
        assert_eq!(host_box(&doc, button), [0., 160., 120., 40.]);
        assert_eq!(host_box(&doc, menu), [12., 90., 80., 30.]);
        assert_eq!(doc.hit_test(30., 100.), menu);
    }
}

#[test]
fn an_open_layer_stays_when_its_row_moves() {
    unsafe {
        let RowLayer { mut doc, list, row, layer, button, menu, .. } = layer_in_a_list_row(true);
        let inside = [layer, button, menu].map(|n| MockViewId((*n).view as usize));
        doc.host.calls.clear();
        doc.set_scroll_offset(list, 0., 40.);
        doc.set_list_slot_layout(row, Some(3), 0., 180.);
        let above = doc.create_node(Tag::View);
        doc.set_class_list(above, "row");
        let first = (&(*list).children)[0];
        doc.insert_node(list, above, first);
        doc.set_style(row, StyleKey::Top, 180., UNIT_POINT);
        doc.commit(300., 200.);
        assert_eq!(layer_box(&doc, layer), WINDOW);
        let moved: Vec<_> = doc.host.calls.iter()
            .filter(|call| matches!(call, HostCall::SetFrame { view, .. } if inside.contains(view)))
            .collect();
        assert!(moved.is_empty(), "{moved:?}");
    }
}
