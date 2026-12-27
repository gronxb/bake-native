//! An image in a box with `display: block`. It is `inline-block` by itself, and a document without a stylesheet has that
//! from `Tag::defaults`, one with a stylesheet from the user-agent sheet.
mod support;

use bake_core::style_keys::{StyleKey, UNIT_PERCENT, UNIT_POINT};
use bake_core::tags::{DISPLAY_BLOCK, Tag};
use support::mock_doc;

type Style = &'static [(StyleKey, f64, u8)];

/// The frame of a picture of 200 x 100 in a block of 120px.
fn frame(sheet: &str, style: Style) -> [f32; 4] {
    let mut doc = mock_doc();
    unsafe {
        if !sheet.is_empty() {
            doc.load_stylesheet(sheet);
        }
        let block = doc.create_node(Tag::View);
        doc.set_style(block, StyleKey::Display, f64::from(DISPLAY_BLOCK), UNIT_POINT);
        doc.set_style(block, StyleKey::Width, 120., UNIT_POINT);
        let image = doc.create_node(Tag::Image);
        doc.set_intrinsic_size(image, 200., 100.);
        for &(key, value, unit) in style {
            doc.set_style(image, key, value, unit);
        }
        doc.insert_node(block, image, std::ptr::null_mut());
        doc.insert_node(doc.root, block, std::ptr::null_mut());
        doc.commit(400., 300.);
        let frame = (*image).applied.frame.unwrap();
        [frame.x, frame.y, frame.w, frame.h]
    }
}

/// Chromium 159.0.8154.6, with `box-sizing: border-box`. The height of the block is not compared: a line of Chromium
/// also has the room for the letters under its baseline.
#[test]
fn an_image_in_a_block_has_chromiums_size_with_and_without_a_stylesheet() {
    use StyleKey::{Height, MarginLeft, MaxWidth, Width};
    // `None`: Chromium has another size, on main too (#1160). Then only the two documents are compared.
    let cases: [(Style, Option<[f32; 4]>); 7] = [
        (&[], None), // Chromium: 200 x 100
        (&[(Width, 50., UNIT_POINT)], Some([0., 0., 50., 25.])),
        (&[(Width, 50., UNIT_POINT), (Height, 16., UNIT_POINT)], None), // Chromium: 50 x 16
        (&[(Width, 50., UNIT_PERCENT)], Some([0., 0., 60., 30.])),
        (&[(MaxWidth, 100., UNIT_PERCENT)], Some([0., 0., 120., 60.])),
        (&[(Height, 40., UNIT_POINT)], Some([0., 0., 80., 40.])),
        (&[(Width, 50., UNIT_POINT), (MarginLeft, 10., UNIT_POINT)], Some([10., 0., 50., 25.])),
    ];
    for (i, (style, chromium)) in cases.into_iter().enumerate() {
        let got = frame("", style);
        assert_eq!(got, frame(".any { color: red }", style), "case {i}: a stylesheet changes nothing");
        if let Some(chromium) = chromium {
            assert_eq!(got, chromium, "case {i}");
        }
    }
}
