//! Supplemental CSS background images and canvas frames are available only
//! after the packed commit has created their Kotlin views.
use super::{AndroidDirectInstance, METHODS, encode::default_bg_image_spec};
use bake_core::{custom_view::CanvasFrame, node::Node, style::AppliedBgImageSpec};
use jni::{
    JNIEnv,
    objects::JValue,
    signature::{Primitive, ReturnType},
};
use std::{
    collections::HashMap,
    sync::{Arc, Weak},
};

#[derive(Default)]
pub(crate) struct MediaCache {
    inline: HashMap<usize, String>,
    images: HashMap<usize, (String, AppliedBgImageSpec)>,
    frames: HashMap<usize, Weak<CanvasFrame>>,
}

impl MediaCache {
    pub(crate) fn clear(&mut self) {
        *self = Self::default()
    }
    pub(crate) fn remove(&mut self, id: usize) {
        self.inline.remove(&id);
        self.images.remove(&id);
        self.frames.remove(&id);
    }
}

pub(crate) unsafe fn sync(inst: &AndroidDirectInstance, env: &mut JNIEnv, n: &Node) {
    let id = n.view.addr();
    if n.kind == bake_core::tags::Tag::Text {
        let json = bake_core::a11y::inline_accessibility(n, inst.doc.input.focused);
        if inst
            .media
            .borrow()
            .inline
            .get(&id)
            .map_or("", String::as_str)
            != json
        {
            let target = inst.view(env, n.view);
            let target = env.auto_local(target);
            if target.is_null() {
                return;
            }
            let Ok(payload) = env.new_string(&json) else {
                return;
            };
            let payload = env.auto_local(payload);
            if env
                .call_method_unchecked(
                    inst.host_ref.as_obj(),
                    METHODS.get().unwrap().set_custom_payload,
                    ReturnType::Primitive(Primitive::Void),
                    &[
                        JValue::Object(&target).as_jni(),
                        JValue::Int(0).as_jni(),
                        JValue::Object(&payload).as_jni(),
                    ],
                )
                .is_err()
            {
                return;
            }
            let mut cache = inst.media.borrow_mut();
            if json.is_empty() {
                cache.inline.remove(&id);
            } else {
                cache.inline.insert(id, json);
            }
        }
    }
    let image = n.applied.background_image.as_ref();
    let frame = n.custom.as_ref().and_then(|c| c.canvas.as_ref());
    let (image_changed, frame_changed) = {
        let cache = inst.media.borrow();
        (
            cache.images.get(&id) != image,
            frame.is_some_and(|f| {
                cache
                    .frames
                    .get(&id)
                    .is_none_or(|prev| prev.as_ptr() != Arc::as_ptr(f))
            }),
        )
    };
    if !image_changed && !frame_changed {
        return;
    }
    let target = inst.view(env, n.view);
    if target.is_null() {
        return;
    }
    let target = env.auto_local(target);
    let view = JValue::Object(&target).as_jni();
    let m = METHODS.get().unwrap();
    if image_changed {
        let (url, sp) = image.map_or(("", default_bg_image_spec()), |(url, spec)| {
            (url.as_str(), *spec)
        });
        let Ok(url) = env.new_string(url) else { return };
        let url = env.auto_local(url);
        if env
            .call_method_unchecked(
                inst.host_ref.as_obj(),
                m.set_background_image,
                ReturnType::Primitive(Primitive::Void),
                &[
                    view,
                    JValue::Object(&url).as_jni(),
                    JValue::Int(sp.size_mode.into()).as_jni(),
                    JValue::Int(sp.repeat_mode.into()).as_jni(),
                    JValue::Bool(sp.width_auto).as_jni(),
                    JValue::Bool(sp.height_auto).as_jni(),
                    JValue::Float(sp.width_pct).as_jni(),
                    JValue::Float(sp.width_px).as_jni(),
                    JValue::Float(sp.height_pct).as_jni(),
                    JValue::Float(sp.height_px).as_jni(),
                    JValue::Float(sp.pos_x_pct).as_jni(),
                    JValue::Float(sp.pos_x_px).as_jni(),
                    JValue::Float(sp.pos_y_pct).as_jni(),
                    JValue::Float(sp.pos_y_px).as_jni(),
                ],
            )
            .is_err()
        {
            return;
        }
        let mut cache = inst.media.borrow_mut();
        if let Some(image) = image {
            cache.images.insert(id, image.clone());
        } else {
            cache.images.remove(&id);
        }
    }
    if let Some(frame) = frame.filter(|_| frame_changed) {
        // presentCanvas copies the borrowed frame synchronously.
        let Ok(buffer) =
            env.new_direct_byte_buffer(frame.rgba.as_ptr().cast_mut(), frame.rgba.len())
        else {
            return;
        };
        let buffer = env.auto_local(buffer);
        if env
            .call_method_unchecked(
                inst.host_ref.as_obj(),
                m.present_canvas,
                ReturnType::Primitive(Primitive::Void),
                &[
                    view,
                    JValue::Int(frame.width as i32).as_jni(),
                    JValue::Int(frame.height as i32).as_jni(),
                    JValue::Object(&buffer).as_jni(),
                ],
            )
            .is_ok()
        {
            inst.media
                .borrow_mut()
                .frames
                .insert(id, Arc::downgrade(frame));
        }
    }
}
