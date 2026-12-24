//! What the core makes of an inline shorthand and its longhand (#584). Entries are stored by key, so
//! the core cannot know which one was written last: a stored longhand always wins. The encoder in
//! JavaScript has to keep the source order, and sends longhands only when a style has both.
use bake_core::node::Node;
use bake_core::style_keys::{StyleKey, UNIT_POINT};
use bake_core::tags::Tag;
mod support;
use support::mock_doc;

const RED: f64 = 0xFFFF_0000_u32 as f64;
const BLUE: f64 = 0xFF00_00FF_u32 as f64;

/// The top and the bottom value of a view with these entries, set in this order.
fn shown(entries: &[(StyleKey, f64)], read: fn(&Node) -> [f64; 2]) -> [f64; 2] {
    unsafe {
        let mut doc = mock_doc();
        let view = doc.create_node(Tag::View);
        for &(key, value) in entries {
            doc.set_style(view, key, value, UNIT_POINT);
        }
        doc.insert_node(doc.root, view, std::ptr::null_mut());
        doc.commit(390.0, 400.0);
        read(&*view)
    }
}

fn colors(node: &Node) -> [f64; 2] {
    [
        f64::from(node.computed.border_color_top),
        f64::from(node.computed.border_color_bottom),
    ]
}

fn radii(node: &Node) -> [f64; 2] {
    [
        f64::from(node.computed.border_radius_tl),
        f64::from(node.computed.border_radius_br),
    ]
}

#[test]
fn a_stored_longhand_wins_over_its_shorthand_in_both_orders() {
    let color = (StyleKey::BorderColor, BLUE);
    let top = (StyleKey::BorderTopColor, RED);
    assert_eq!(shown(&[color, top], colors), [RED, BLUE]);
    assert_eq!(shown(&[top, color], colors), [RED, BLUE]);

    let radius = (StyleKey::BorderRadius, 3.0);
    let corner = (StyleKey::BorderTopLeftRadius, 2.0);
    assert_eq!(shown(&[radius, corner], radii), [2.0, 3.0]);
    assert_eq!(shown(&[corner, radius], radii), [2.0, 3.0]);
}

#[test]
fn longhands_alone_show_a_shorthand_that_was_written_last() {
    let sides = [
        StyleKey::BorderTopColor,
        StyleKey::BorderRightColor,
        StyleKey::BorderBottomColor,
        StyleKey::BorderLeftColor,
    ];
    assert_eq!(shown(&sides.map(|key| (key, BLUE)), colors), [BLUE, BLUE]);

    let corners = [
        StyleKey::BorderTopLeftRadius,
        StyleKey::BorderTopRightRadius,
        StyleKey::BorderBottomRightRadius,
        StyleKey::BorderBottomLeftRadius,
    ];
    assert_eq!(shown(&corners.map(|key| (key, 3.0)), radii), [3.0, 3.0]);
}
