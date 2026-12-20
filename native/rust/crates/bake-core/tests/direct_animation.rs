#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{style::Transform2D, tags::Tag};
use bake_host::HostCall;

#[test]
fn direct_animation_and_fitting_absolute_labels_do_not_relayout() {
    let mut doc = support::mock_doc();
    unsafe {
        doc.load_stylesheet(
            ".ball { position:absolute; width:20px; height:20px; transform:translateX(1px) }
             .rate { position:absolute; left:8px; top:8px; padding:5px 8px; font-size:13px }",
        );
        let ball = doc.create_node(Tag::View);
        let label = doc.create_node(Tag::Text);
        doc.set_class_list(ball, "ball");
        doc.set_class_list(label, "rate");
        doc.set_text(label, "60 rAF/s");
        doc.insert_node(doc.root, ball, std::ptr::null_mut());
        doc.insert_node(doc.root, label, std::ptr::null_mut());
        doc.commit(390., 680.);
        let before = doc.layout_runs;
        let frame = (*label).applied.frame.unwrap();
        doc.host.calls.clear();
        for tick in 1..=480 {
            doc.set_transform_direct(ball, Transform2D { tx: tick as f32, ..Transform2D::IDENTITY });
            doc.set_opacity_direct(ball, if tick % 2 == 0 { 0.5 } else { 1. });
            match tick {
                120 => doc.set_text(label, "59 rAF/s"),
                180 => doc.set_text(label, "60 rAF/s"),
                _ => {}
            }
            doc.commit(390., 680.);
        }
        assert_eq!(doc.layout_runs - before, 0);
        assert_eq!((*label).applied.frame.unwrap().w, frame.w);
        assert_eq!(doc.host.calls.iter().filter(|c| matches!(c, HostCall::SetText { .. })).count(), 2);
        assert!(doc.host.calls.iter().any(|c| matches!(c, HostCall::SetTransformDirect { .. })));
        assert!(doc.host.calls.iter().any(|c| matches!(c, HostCall::SetOpacityDirect { .. })));

        doc.set_text(label, "120 rAF/s");
        doc.commit(390., 680.);
        let wider = (*label).applied.frame.unwrap();
        assert!(wider.w > frame.w);
        assert_eq!(doc.layout_runs, before);

        // Force a full solve to compare the local width against real layout.
        doc.commit(391., 680.);
        assert_eq!((*label).applied.frame.unwrap(), wider);
        let runs = doc.layout_runs;
        doc.set_text(label, &"a long status message ".repeat(5));
        doc.commit(391., 680.);
        assert!(doc.layout_runs > runs);
        assert!((*label).applied.frame.unwrap().h > frame.h);
    }
}
