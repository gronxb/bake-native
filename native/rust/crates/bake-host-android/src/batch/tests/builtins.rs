//! Replay the same Doc commits through the recording sink, HotSpot JNI and Robolectric.
use crate::batch::{PackedCommitBatch, decode_packed_batch};
use bake_core::{custom_view::*, doc::Doc, tags::Tag};
use bake_host::{HostCall, HostNodeKind, NativeHostConfig};
use std::ptr::null_mut;

pub(crate) fn commits<H: NativeHostConfig>(
    doc: &mut Doc<H>,
    mut receive: impl FnMut(&H) -> PackedCommitBatch,
) -> [PackedCommitBatch; 3] {
    // SAFETY: the document owns these nodes through clear_children.
    unsafe {
        let mut add = |id, attrs: &[(&str, &str)]| {
            let node = doc.create_custom_node(id);
            for &(key, value) in attrs {
                doc.set_attr(node, key, Some(value));
            }
            doc.insert_node(doc.root, node, null_mut());
            node
        };
        let header = add(CUSTOM_TYPE_HEADER, &[]);
        let tabs = add(CUSTOM_TYPE_TABBAR, &[]);
        let checkbox = add(CUSTOM_TYPE_CHECKBOX, &[("checked", "")]);
        let radio = add(CUSTOM_TYPE_RADIO, &[("disabled", "")]);
        let select = add(CUSTOM_TYPE_SELECT, &[("value", "b"), ("disabled", "")]);
        let progress = add(CUSTOM_TYPE_PROGRESS, &[("value", "0.25")]);
        let meter = add(CUSTOM_TYPE_METER, &[("value", "0.75"), ("disabled", "")]);
        for (kind, value) in [
            (CUSTOM_TYPE_DATE, "2026-12-20"),
            (CUSTOM_TYPE_TIME, "13:42"),
            (CUSTOM_TYPE_DATETIME, "2026-12-20T13:42"),
            (CUSTOM_TYPE_COLOR, "#123456"),
        ] {
            add(kind, &[("value", value)]);
        }
        let slider = doc.create_baked_node(Tag::Slider);
        doc.set_attr(slider, "value", Some("25"));
        doc.insert_node(doc.root, slider, null_mut());
        doc.set_custom_payload(header, r#"{"title":"Inbox"}"#);
        doc.set_custom_payload(tabs, r#"{"items":[{"id":"home","label":"Home"}]}"#);
        doc.set_custom_payload(select, r#"{"options":["a","b"]}"#);
        doc.commit(360., 720.);
        let mount = receive(&doc.host);

        doc.set_custom_payload(header, r#"{"title":"Mail"}"#);
        doc.set_attr(checkbox, "checked", None);
        doc.set_attr(radio, "disabled", None);
        doc.set_attr(radio, "checked", Some(""));
        doc.set_attr(select, "disabled", None);
        doc.set_attr(select, "value", Some("a"));
        doc.set_attr(progress, "value", Some("0.5"));
        doc.set_attr(progress, "disabled", Some(""));
        doc.set_attr(meter, "value", Some("0.125"));
        doc.set_attr(meter, "disabled", None);
        doc.set_attr(slider, "min", Some("-10"));
        doc.set_attr(slider, "max", Some("0"));
        doc.set_attr(slider, "step", Some("0.5"));
        doc.set_attr(slider, "value", Some("-2"));
        doc.commit(360., 720.);
        let update = receive(&doc.host);

        doc.clear_children(doc.root);
        doc.commit(360., 720.);
        [mount, update, receive(&doc.host)]
    }
}

pub(crate) fn check(batches: &[PackedCommitBatch; 3]) {
    use HostNodeKind::{Custom, Slider, Switch};
    let calls = decode_packed_batch(&batches[0]);
    let created: Vec<_> = calls
        .iter()
        .filter_map(|op| match op {
            HostCall::CreateView {
                kind, custom_type, ..
            } => Some((*kind, *custom_type)),
            _ => None,
        })
        .collect();
    assert_eq!(
        created,
        [
            (Custom, 8),
            (Custom, 9),
            (Switch, 10),
            (Switch, 11),
            (Custom, 12),
            (Custom, 13),
            (Custom, 14),
            (Custom, 15),
            (Custom, 16),
            (Custom, 17),
            (Custom, 18),
            (Slider, 0),
        ]
    );
    for (batch, expected) in batches.iter().zip([(0., 100., 25.), (-10., 0., -2.)]) {
        let range = decode_packed_batch(batch)
            .into_iter()
            .find_map(|op| match op {
                HostCall::SetControl { patch, .. }
                    if patch.kind == bake_host::ControlKind::Slider =>
                {
                    Some((patch.min, patch.max, patch.numeric_value))
                }
                _ => None,
            });
        assert_eq!(range, Some(expected));
    }
    // Inputs use ASCII strings and finite floats, whose debug arrays are valid JSON.
    let json = batches
        .iter()
        .map(|b| {
            format!(
                "[{:?},\n{:?},\n{:?},\n{:?}]",
                b.ops, b.ints, b.floats, b.strings
            )
        })
        .collect::<Vec<_>>()
        .join(",\n");
    let json = format!("[{json}]\n");
    let path = "../../../android/bakenative/src/test/resources/android-builtins.json";
    if std::env::var_os("UPDATE_ANDROID_BUILTINS").is_some() {
        std::fs::write(path, &json).unwrap();
    }
    assert_eq!(
        std::fs::read_to_string(path).unwrap().replace("\r\n", "\n"),
        json
    );
}
