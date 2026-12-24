//! Is a word in a box of exactly its own width on one line, at each device scale? The control of #532 on the product
//! code of `main`.
use bake_core::doc::Doc;
use bake_core::tags::Tag;
use bake_host::MockHostConfig;

#[test]
fn a_word_in_a_box_of_its_own_width_is_on_one_line() {
    let mut wrong = Vec::new();
    for scale in [1_f32, 1.25, 1.5, 2., 2.625, 3.] {
        for tenths in 90..=200 {
            unsafe {
                let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
                doc.dpr = scale;
                let size = f64::from(tenths) / 10.;
                doc.load_stylesheet(&format!(".own {{ width: max-content; font-size: {size}px; line-height: 12px }}"));
                let node = doc.create_node(Tag::Text);
                doc.set_class_list(node, "own");
                doc.set_text(node, "Mina");
                doc.insert_node(doc.root, node, std::ptr::null_mut());
                doc.commit(300., 200.);
                let rect = doc.node_rect(node);
                assert!(rect.w < 100., "{size}px at {scale}: the box is {}px wide, not as wide as its word", rect.w);
                if rect.h != 12. {
                    wrong.push(format!("{size}px at {scale}: {}px wide, {}px high", rect.w, rect.h));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{} boxes:\n{}", wrong.len(), wrong.join("\n"));
}
