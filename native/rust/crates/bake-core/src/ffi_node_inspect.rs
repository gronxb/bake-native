//! C ABI node inspection exports (`bake_node_kind`, `bake_node_custom_type`, `bake_node_get_text`,
//! `bake_node_first_child`, `bake_node_next_sibling`, `bake_node_view`).

use std::ffi::c_void;
use std::os::raw::c_char;

use crate::node::Node;

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_kind(node: *const Node) -> u32 {
    if node.is_null() {
        return 0;
    }
    (*node).kind as u32
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_custom_type(node: *const Node) -> u32 {
    if node.is_null() {
        return 0;
    }
    (*node).custom_type_id()
}

/// Borrowed UTF-8 bytes of `node.text` (not NUL-terminated), writing its byte length to `out_len`.
/// Returns null and sets `*out_len = 0` when `node` is null or has no non-empty text.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_get_text(
    node: *const Node,
    out_len: *mut usize,
) -> *const c_char {
    if !out_len.is_null() {
        *out_len = 0;
    }
    if node.is_null() {
        return std::ptr::null();
    }
    match (*node).text.as_deref() {
        Some(text) if !text.is_empty() => {
            if !out_len.is_null() {
                *out_len = text.len();
            }
            text.as_ptr() as *const c_char
        }
        _ => std::ptr::null(),
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_first_child(node: *const Node) -> *mut Node {
    if node.is_null() {
        return std::ptr::null_mut();
    }
    (*node)
        .children
        .iter()
        .copied()
        .find(|&c| !(*c).is_generated())
        .unwrap_or(std::ptr::null_mut())
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_next_sibling(node: *const Node) -> *mut Node {
    if node.is_null() || (*node).parent.is_null() {
        return std::ptr::null_mut();
    }
    let parent = &*(*node).parent;
    let node_mut = node as *mut Node;
    let mut pos = parent.walk_index.get();
    if parent.children.get(pos) != Some(&node_mut) {
        // A new walk, an interleaved reader or an edit can invalidate the hint.
        let Some(found) = parent.children.iter().position(|&c| c == node_mut) else {
            return std::ptr::null_mut();
        };
        pos = found;
    }
    let mut next_pos = pos + 1;
    while let Some(&c) = parent.children.get(next_pos) {
        if !(*c).is_generated() {
            parent.walk_index.set(next_pos);
            return c;
        }
        next_pos += 1;
    }
    parent.walk_index.set(next_pos);
    std::ptr::null_mut()
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_view(node: *const Node) -> *mut c_void {
    if node.is_null() {
        return std::ptr::null_mut();
    }
    (*node).view
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::doc::{Doc, HostCallbacks};
    use crate::tags::Tag;

    #[test]
    fn bake_node_get_text_handles_null_empty_ascii_and_utf8() {
        unsafe {
            let mut len: usize = 99;
            assert!(bake_node_get_text(std::ptr::null(), &mut len).is_null());
            assert_eq!(len, 0);

            let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
            let node = doc.create_node(Tag::Text);

            len = 42;
            assert!(bake_node_get_text(node, &mut len).is_null());
            assert_eq!(len, 0);

            doc.set_text(node, "");
            len = 42;
            assert!(bake_node_get_text(node, &mut len).is_null());
            assert_eq!(len, 0);

            doc.set_text(node, "Hello, Bake!");
            let ptr = bake_node_get_text(node, &mut len);
            assert!(!ptr.is_null());
            let slice = std::slice::from_raw_parts(ptr as *const u8, len);
            assert_eq!(std::str::from_utf8(slice).unwrap(), "Hello, Bake!");

            // Multi-byte UTF-8 text reports exact byte length.
            let utf8 = "안녕 🍞";
            doc.set_text(node, utf8);
            let ptr = bake_node_get_text(node, &mut len);
            assert!(!ptr.is_null());
            assert_eq!(len, utf8.len());
            let slice = std::slice::from_raw_parts(ptr as *const u8, len);
            assert_eq!(std::str::from_utf8(slice).unwrap(), utf8);

            // Null out_len does not crash.
            assert!(!bake_node_get_text(node, std::ptr::null_mut()).is_null());

            doc.insert_node(doc.root, node, std::ptr::null_mut());
        }
    }
}
