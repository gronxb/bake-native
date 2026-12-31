//! A flex item's transferred size contributes to its auto-sized parent as well as its own frame.
mod support;

use bake_core::tags::Tag;
use support::mock_doc;

#[test]
fn image_ratio_uses_the_constrained_cross_size_for_intrinsic_flex_sizing() {
    for (container, image, expected) in [
        (
            "width:90px",
            "width:120px;max-width:100%;height:auto",
            (90., 60.),
        ),
        // Clamp the source first, then truncate the transferred height to 1/64 px.
        (
            "width:100px",
            "width:120px;max-width:100%",
            (100., 4266. / 64.),
        ),
        ("width:120px", "width:120px;max-width:100%", (120., 80.)),
        ("width:90px", "width:60px;min-width:90px", (90., 60.)),
        (
            "width:90px",
            "width:120px;max-width:100%;height:40px",
            (90., 40.),
        ),
        (
            "flex-direction:row;height:60px",
            "height:80px;max-height:100%",
            (90., 60.),
        ),
        (
            "flex-direction:row;height:60px",
            "height:40px;min-height:60px",
            (90., 60.),
        ),
    ] {
        let mut doc = mock_doc();
        unsafe {
            doc.load_stylesheet(&format!(
                ".outer {{ align-items:flex-start }} .box {{ {container} }} .image {{ display:block;{image} }}"
            ));
            let outer = doc.create_node(Tag::View);
            let parent = doc.create_node(Tag::View);
            let img = doc.create_node(Tag::Image);
            doc.set_class_list(outer, "outer");
            doc.set_class_list(parent, "box");
            doc.set_class_list(img, "image");
            doc.set_intrinsic_size(img, 120., 80.);
            doc.insert_node(doc.root, outer, std::ptr::null_mut());
            doc.insert_node(outer, parent, std::ptr::null_mut());
            doc.insert_node(parent, img, std::ptr::null_mut());
            doc.commit(400., 300.);
            let frame = (*img).applied.frame.unwrap();
            let wrapper = (*parent).applied.frame.unwrap();
            assert_eq!((frame.w, frame.h), expected, "image: {image}");
            assert_eq!(
                (wrapper.w, wrapper.h),
                expected,
                "container: {container}, image: {image}"
            );
        }
    }
}
