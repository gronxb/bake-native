//! Inline text fragment FFI packing and diffed sync for Apple hosts.

use std::collections::HashSet;
use std::ffi::c_void;
use std::os::raw::c_char;

use bake_core::node::{InlineFragment, Node};
use bake_core::tags::{DISPLAY_NONE, VIEW_KIND_TEXT};

use super::cache::{prune_stale_keys, DocExtrasCache};
use super::{BakeAppleInlineFragment, BakeAppleInlineFragmentsCb};

pub(super) fn pack_inline_fragments(fragments: &[InlineFragment]) -> Vec<BakeAppleInlineFragment> {
    fragments
        .iter()
        .map(|f| BakeAppleInlineFragment {
            x: f.x,
            y: f.y,
            w: f.w,
            h: f.h,
            inset_top: f.insets[0],
            inset_right: f.insets[1],
            inset_bottom: f.insets[2],
            inset_left: f.insets[3],
            text: f.text.as_ptr() as *const c_char,
            text_len: f.text.len(),
        })
        .collect()
}

pub(super) unsafe fn sync_inline_fragments(
    cache: &mut DocExtrasCache,
    ctx: *mut c_void,
    root: *const Node,
    cb: BakeAppleInlineFragmentsCb,
) {
    unsafe fn walk_frags(
        cache: &mut DocExtrasCache,
        visited: &mut HashSet<usize>,
        ctx: *mut c_void,
        node: *const Node,
        cb: BakeAppleInlineFragmentsCb,
    ) {
        if node.is_null() {
            return;
        }
        let n = &*node;
        if n.removed || n.computed.display == DISPLAY_NONE {
            return;
        }
        if !n.view.is_null() {
            let view_key = n.view as usize;
            visited.insert(view_key);
            if !n.inline_fragments.is_empty() && n.effective_view_kind() == VIEW_KIND_TEXT {
                if cache.inline_fragments.get(&view_key) != Some(&n.inline_fragments) {
                    let ffi = pack_inline_fragments(&n.inline_fragments);
                    cb(ctx, n.view, ffi.as_ptr(), ffi.len());
                    cache
                        .inline_fragments
                        .insert(view_key, n.inline_fragments.clone());
                }
            } else if cache.inline_fragments.remove(&view_key).is_some() {
                cb(ctx, n.view, std::ptr::null(), 0);
            }
        }
        for &child in &n.children {
            walk_frags(cache, visited, ctx, child, cb);
        }
    }

    let mut visited = HashSet::new();
    walk_frags(cache, &mut visited, ctx, root, cb);
    prune_stale_keys(&mut cache.inline_fragments, &visited);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn packs_inline_fragments_preserving_geometry_insets_and_utf8_slices() {
        let frags = vec![
            InlineFragment {
                x: 4.0,
                y: 8.0,
                w: 50.0,
                h: 20.0,
                insets: [1.0, 2.0, 3.0, 4.0],
                text: "alpha".to_owned(),
                line_idx: 0,
            },
            InlineFragment {
                x: 0.0,
                y: 28.0,
                w: 64.0,
                h: 20.0,
                insets: [0.0, 0.0, 0.0, 0.0],
                text: "βeta".to_owned(),
                line_idx: 1,
            },
        ];

        let packed = pack_inline_fragments(&frags);
        assert_eq!(packed.len(), 2);
        assert_eq!((packed[0].x, packed[0].y, packed[0].w, packed[0].h), (4.0, 8.0, 50.0, 20.0));
        assert_eq!(
            (packed[0].inset_top, packed[0].inset_right, packed[0].inset_bottom, packed[0].inset_left),
            (1.0, 2.0, 3.0, 4.0)
        );
        unsafe {
            let s0 = std::str::from_utf8(std::slice::from_raw_parts(
                packed[0].text as *const u8,
                packed[0].text_len,
            ))
            .unwrap();
            let s1 = std::str::from_utf8(std::slice::from_raw_parts(
                packed[1].text as *const u8,
                packed[1].text_len,
            ))
            .unwrap();
            assert_eq!(s0, "alpha");
            assert_eq!(s1, "βeta");
            assert_eq!(packed[1].text_len, "βeta".len());
        }
    }
}
