//! `prefers-reduced-motion`, `hover`, `pointer`, `any-hover` and `any-pointer`: a page follows what the host says of
//! them, a first screen opens with them, and a value that nothing asks for restyles nothing.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::baked::{encode_baked_from_doc, load_baked};
use bake_core::{node::Node, tags::Tag};
use bake_css::{DeviceMedia, Pointing};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const MOUSE: DeviceMedia = DeviceMedia { reduced_motion: false, primary: Pointing::MOUSE, any: Pointing::MOUSE };
const PHONE: DeviceMedia = DeviceMedia { reduced_motion: false, primary: Pointing::TOUCH, any: Pointing::TOUCH };
const CALM_PHONE: DeviceMedia = DeviceMedia { reduced_motion: true, ..PHONE };
const PHONE_WITH_MOUSE: DeviceMedia =
    DeviceMedia { any: Pointing { hover: true, fine: true, coarse: true }, ..PHONE };

const PAGE: &str = "
    .box { width: 10px; height: 10px; transition: width 1s }
    @media (hover: none) { .box { width: 20px } }
    @media (prefers-reduced-motion: reduce) { .box { height: 30px } }";

unsafe fn build(doc: &mut MockDoc, css: &str) {
    doc.load_stylesheet(css);
    let node = doc.create_node(Tag::View);
    doc.set_class_list(node, "box");
    let root = doc.root;
    doc.insert_node(root, node, null_mut());
}

unsafe fn size(doc: &MockDoc) -> [f32; 2] {
    let node: *mut Node = (&(*doc.root).children)[0];
    let frame = (*node).applied.frame.expect("a frame");
    [frame.w, frame.h]
}

#[test]
fn a_running_page_follows_the_device_without_a_transition() {
    unsafe {
        let mut doc = mock_doc();
        build(&mut doc, PAGE);
        for (device, expected) in [(MOUSE, [10., 10.]), (PHONE, [20., 10.]), (CALM_PHONE, [20., 30.]), (MOUSE, [10., 10.])] {
            doc.set_device_media(device);
            doc.commit(400., 300.);
            assert_eq!(size(&doc), expected, "{device:?}");
            assert!(doc.motion.active.is_empty(), "no transition from the old look, {device:?}");
        }
    }
}

#[test]
fn a_first_screen_opens_with_the_values_of_the_device() {
    unsafe {
        let mut built = mock_doc();
        build(&mut built, PAGE);
        built.commit(400., 300.);
        let bytes = encode_baked_from_doc(&built, PAGE, 0, 0, 400., 300.);
        let mut opened = mock_doc();
        opened.set_device_media(CALM_PHONE);
        load_baked(&mut opened, &bytes, None).expect("a first screen");
        opened.commit(400., 300.);
        assert_eq!(size(&opened), [20., 30.]);
        assert!(opened.motion.active.is_empty());
    }
}

#[test]
fn only_a_change_that_a_rule_asks_for_restyles() {
    unsafe {
        for (css, device, restyles) in [
            (PAGE, MOUSE, false),
            (PAGE, PHONE, true),
            (".box:hover { width: 5px }", CALM_PHONE, false),
            ("@media (min-width: 1px) { .box:hover { width: 5px } }", CALM_PHONE, false),
            ("@media (prefers-reduced-motion: reduce) { .box { width: 5px } }", PHONE, false),
            ("@media (prefers-reduced-motion: reduce) { .box { width: 5px } }", CALM_PHONE, true),
            ("@media (ANY-POINTER: fine) { .box { width: 5px } }", PHONE, true),
        ] {
            let mut doc = mock_doc();
            build(&mut doc, css);
            doc.set_device_media(MOUSE);
            doc.commit(400., 300.);
            doc.set_device_media(device);
            assert_eq!((*doc.root).dirty != 0, restyles, "{css} with {device:?}");
        }
    }
}

#[test]
fn match_media_tells_each_value_apart_and_reports_a_change() {
    let queries = [
        "(hover: none)", "(any-hover: hover)", "(pointer: coarse)", "(any-pointer: coarse)", "(any-pointer: fine)",
        "(any-pointer: none)", "(prefers-reduced-motion)",
    ];
    unsafe {
        let mut doc = mock_doc();
        doc.commit(400., 300.);
        doc.watch_media(true);
        for (device, expected) in [
            (PHONE, [true, false, true, true, false, false, false]),
            (PHONE_WITH_MOUSE, [true, true, true, true, true, false, false]),
            (CALM_PHONE, [true, false, true, true, false, false, true]),
            (MOUSE, [false, true, false, false, true, false, false]),
        ] {
            doc.set_device_media(device);
            assert_eq!(queries.map(|q| doc.media_matches(q)), expected, "{device:?}");
            assert!(doc.take_media_report(), "a listener hears of it, {device:?}");
            doc.set_device_media(device);
            assert!(!doc.take_media_report(), "the same value is no news, {device:?}");
        }
    }
}

#[test]
fn the_bits_of_a_host_are_its_values() {
    let phone = 8 | 64;
    assert_eq!(DeviceMedia::from_bits(phone), PHONE);
    assert_eq!(DeviceMedia::from_bits(phone | 1), CALM_PHONE);
    assert_eq!(DeviceMedia::from_bits(phone | 16 | 32), PHONE_WITH_MOUSE);
    assert_eq!(DeviceMedia::from_bits(2 | 4 | 16 | 32), MOUSE);
}
