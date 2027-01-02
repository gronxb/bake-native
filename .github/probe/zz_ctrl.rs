//! Probe: how large each kind of element is as a grid without children, with and without tracks.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::events::bounding_client_rect;
use bake_core::tags::Tag;
use std::ptr::null_mut;
use support::mock_doc;
#[test]
fn dump() {
    let mut out = String::new();
    let tags = [Tag::View, Tag::ScrollView, Tag::List, Tag::Image, Tag::TextInput, Tag::Switch, Tag::Slider, Tag::ActivityIndicator, Tag::Svg, Tag::WebView, Tag::Modal, Tag::Custom, Tag::Text];
    let attrs: [&[(&str, &str)]; 11] = [&[], &[("type", "checkbox")], &[("type", "password")], &[("multiline", "true")], &[("value", "words")], &[("placeholder", "words")], &[("maxlength", "3")], &[("securetextentry", "true")], &[("src", "a.png")], &[("role", "button")], &[("disabled", "true")]];
    let mut kinds: Vec<(Tag, u32)> = tags.iter().map(|&tag| (tag, 0)).collect();
    kinds.extend((1..19).chain([100]).flat_map(|id| [(Tag::Custom, id), (Tag::View, id)]));
    for (tag, custom) in kinds {
        for attr in attrs {
            for size in [None, Some((33., 44.)), Some((0., 0.))] {
                for outer in ["", "position: absolute", "flex-direction: row"] {
                    for own in ["", "position: absolute; ", "width: 20px; ", "max-height: 9px; ", "aspect-ratio: 2; "] {
                        for tracks in ["", "grid-template-columns: 61px; grid-template-rows: 27px", "grid-template-columns: 50% 10px; gap: 3px"] {
                            unsafe {
                                let mut doc = mock_doc();
                                doc.load_stylesheet("body { margin: 0 }");
                                let root = doc.root;
                                let parent = doc.create_node(Tag::View);
                                doc.set_attr(parent, "style", Some(outer));
                                doc.insert_node(root, parent, null_mut());
                                let node = doc.create_node(tag);
                                if custom > 0 { doc.set_custom_type(node, custom); }
                                let style = format!("display: grid; {own}{tracks}");
                                doc.set_attr(node, "style", Some(&style));
                                for (name, value) in attr { doc.set_attr(node, name, Some(value)); }
                                if let Some((w, h)) = size { doc.set_intrinsic_size(node, w, h); }
                                doc.insert_node(parent, node, null_mut());
                                doc.commit(280., 160.);
                                let (a, b) = (bounding_client_rect(parent), bounding_client_rect(node));
                                out += &format!("{tag:?}/{custom} {attr:?} {size:?} [{outer}] [{style}]\t{:.1} {:.1} {:.1} {:.1}\n", a.w, a.h, b.w, b.h);
                            }
                        }
                    }
                }
            }
        }
    }
    std::fs::write(std::env::var("OUT").unwrap(), out).unwrap();
}
