use super::*;
use crate::doc::Doc;
use crate::style_keys::{HANDLER_BUTTON, HANDLER_PRESS, HANDLER_SCROLL, HANDLER_WHEEL};
use bake_host::MockHostConfig;

unsafe fn encode(handlers: u32) -> Vec<u8> {
    let mut doc = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
    let node = doc.create_node(Tag::View);
    doc.set_handlers(node, handlers);
    doc.insert_node(doc.root, node, std::ptr::null_mut());
    encode_baked_from_doc(&doc, "", 0, 0, 320., 400.)
}

/// The same bytes as the JavaScript writer: packages/core/src/signal/baked-decode.test.ts.
#[test]
fn a_row_keeps_every_handler_bit() {
    unsafe {
        for bit in 0..24 {
            let mut doc = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
            load_baked(&mut doc, &encode(1 << bit), None).expect("load .baked");
            assert_eq!((*(&(*doc.root).children)[0]).handlers, 1 << bit, "bit {bit}");
        }
        let bytes = encode(HANDLER_BUTTON | HANDLER_WHEEL | HANDLER_SCROLL | HANDLER_PRESS);
        assert_eq!(bytes[HEADER_SIZE..HEADER_SIZE + 4], [Tag::View as u8, 0x82, 0x03, 0x00]);
    }
}

/// A file from before the high bits were stored has 0 in their byte and loads with its 16 bits.
#[test]
fn an_older_file_loads_with_the_handlers_it_stored() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../../docs/public/studio/samples/product-detail.baked");
    let bytes = std::fs::read(path).expect("sample");
    let nodes = read_u32(&bytes, 32) as usize;
    let rows = (0..read_u32(&bytes, 8) as usize).map(|i| nodes + i * NODE_ROW_SIZE);
    let stored: Vec<u32> = rows.map(|row| {
        assert_eq!(bytes[row + 1], 0);
        read_u16(&bytes, row + 2) as u32
    }).collect();
    assert!(stored.iter().any(|&mask| mask != 0), "the sample has handlers");

    unsafe fn collect(node: *mut Node, out: &mut Vec<u32>) {
        for &child in &(*node).children {
            out.push((*child).handlers);
            collect(child, out);
        }
    }
    let mut loaded = Vec::new();
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
        load_baked(&mut doc, &bytes, None).expect("load .baked");
        collect(doc.root, &mut loaded);
    }
    assert_eq!(loaded, stored);
}
