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
        assert_eq!(bytes[HEADER_SIZE..HEADER_SIZE + 4], [Tag::View as u8, 0x12, 0x03, 0x00]);
    }
}
