use bake_core::custom_view::CanvasFrame;
use bake_core::node::{DIRTY_CUSTOM, Node, mark_dirty};
use bake_core::{custom_view::CUSTOM_TYPE_CANVAS, tags::Tag};
use bake_gpu::Gpu;

#[unsafe(no_mangle)]
unsafe extern "C" fn bake_gpu_new(error: *mut u8, cap: usize) -> *mut Gpu {
    match Gpu::new() {
        Ok(gpu) => Box::into_raw(Box::new(gpu)),
        Err(message) => {
            write_error(error, cap, &message);
            std::ptr::null_mut()
        }
    }
}

unsafe fn write_error(error: *mut u8, cap: usize, message: &str) {
    let len = message.floor_char_boundary(message.len().min(cap - 1));
    std::ptr::copy_nonoverlapping(message.as_ptr(), error, len);
    *error.add(len) = 0;
}

#[unsafe(no_mangle)]
unsafe extern "C" fn bake_gpu_free(gpu: *mut Gpu) {
    if !gpu.is_null() {
        drop(Box::from_raw(gpu));
    }
}

// The JSI function owns the device. Typed array data and the node are borrowed
// only for the call, on the JS thread. No native object retains a JS pointer.
#[unsafe(no_mangle)]
unsafe extern "C" fn bake_gpu_run(
    gpu: *mut Gpu,
    json: *const u8,
    size: usize,
    data: *const u8,
    len: usize,
    doc: crate::JsiDocHandle,
    node: *mut Node,
    error: *mut u8,
    cap: usize,
) -> i32 {
    let bytes = if len == 0 {
        &[]
    } else {
        std::slice::from_raw_parts(data, len)
    };
    match (*gpu).run(std::slice::from_raw_parts(json, size), bytes) {
        Ok(None) => 0,
        Ok(Some(frame)) => {
            if crate::doc_ops::bake_jsi_core_is_live(doc.ctx, node) == 0
                || (*node).kind != Tag::Custom
                || (*node).custom_type_id() != CUSTOM_TYPE_CANVAS
            {
                return 0;
            }
            let Some(custom) = (*node).custom.as_mut() else {
                return 0;
            };
            custom.canvas = Some(
                CanvasFrame {
                    width: frame.width,
                    height: frame.height,
                    rgba: frame.rgba,
                }
                .into(),
            );
            mark_dirty(node, DIRTY_CUSTOM);
            1
        }
        Err(message) => {
            write_error(error, cap, &message);
            -1
        }
    }
}
