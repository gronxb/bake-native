#![allow(unsafe_op_in_unsafe_fn, dead_code)]
mod support;
use bake_core::node::Node;
use bake_css::ComputedStyle;
include!("rv_common.inc");
const S: [&str; 9] = ["", "text-shadow: none", "text-shadow: 1px 2px lime", "text-shadow: 1px 2px 3px red, 4px 5px rgba(0,0,255,.5)", "text-shadow: 1px 2px", "text-shadow: 1px 2px currentColor, 3px 4px lime", "text-shadow: 3px 4px lime, 1px 2px color-mix(in srgb, currentColor 50%, transparent)", "text-shadow: 1px 2px color-mix(in srgb, currentColor 50%, blue)", "box-shadow: 0 1px 2px; text-shadow: 1px 2px; outline: 1px solid red; border-width: 3px"];
/// RV_WRITE: writes each style. RV_READ: reads the files of the other side.
#[test]
fn rv_codec() {
    for (i, s) in S.iter().enumerate() { unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        let n = add(&mut doc, root, Tag::View, &format!("color: red; padding: 3px; {s}"));
        doc.commit(390., 844.);
        let own: ComputedStyle = (**(*n).css_computed.as_ref().unwrap()).clone();
        let bytes = own.to_binary();
        std::fs::write(format!("{}/{i}", std::env::var("RV_WRITE").unwrap()), &bytes).unwrap();
        let Ok(dir) = std::env::var("RV_READ") else { continue };
        let other = std::fs::read(format!("{dir}/{i}")).unwrap();
        let read = ComputedStyle::from_binary(&other);
        let mut cut = 0;
        for end in 0..other.len() { if ComputedStyle::from_binary(&other[..end]).is_ok() { cut += 1; } }
        println!("CODEC [{s}] own {} bytes, other {} bytes, the same {}: {}; cut files that read as a style {cut} of {}", bytes.len(), other.len(), bytes == other, match read {
            Err(e) => format!("refused: {e:?}"),
            Ok(mut r) => { let back = ComputedStyle::from_binary(&bytes).unwrap();
                let layers = r.fx.text_shadow.iter().eq(back.fx.text_shadow.iter());
                r.fx.write().text_shadow = back.fx.text_shadow.clone();
                format!("read, layers and resolved colors the same {layers}, every other field the same {}", r == back) }
        }, other.len());
    } }
}
