use super::*;
#[cfg(not(target_arch = "wasm32"))]
use std::time::Instant;

impl DocCore {
    unsafe fn prepare_commit(&mut self, w: f32, h: f32, stats: &mut CommitStats) -> bool {
        // A host can also write `dpr` alone, as the desktop host does when its window goes to another screen.
        if let Some(old_pixel) = self.layout.set_scale(self.dpr) {
            self.drop_old_scale(old_pixel);
            self.clear_measurements();
            self.css.set_environment(w, h, self.dark_mode, self.dpr);
            self.mark_all_dirty();
        }
        if self.layout_state.viewport_changed(w, h) {
            self.layout_state.invalidate();
            self.page_background_changed(page_background::Change::Viewport);
            (*self.root).dirty |= DIRTY_LAYOUT;
            if self.css.set_environment(w, h, self.dark_mode, self.dpr) {
                self.mark_all_dirty();
            }
        } else if !self.layout_dirty()
            && (*self.root).dirty == 0
            && self.overlays.pending_focus.is_none()
            && self.scroll_wishes.is_empty()
            && self.refresh_writes.is_empty()
        {
            return false;
        }

        self.css.ensure_resolver();
        if let Some(vp) = self.overlays.modal_viewport() {
            if self.overlays.has_modal() {
                self.css.ensure_modal_resolver(vp.size, vp.insets);
            }
        }

        self.restyle_commit(w, h, stats);
        // Focus order depends on computed visibility, including newly mounted
        // descendants. Resolve both endpoints before the single layout and paint.
        if self.resolve_overlay_focus() {
            self.restyle_commit(w, h, stats);
        }
        if self.labels_dirty {
            self.labels_dirty = false;
            self.mark_labelable_dirty();
        }
        true
    }

    unsafe fn restyle_commit(&mut self, w: f32, h: f32, stats: &mut CommitStats) {
        // Selector invalidation: restyle what a changed element's selectors reach beyond it.
        self.invalidate_selectors();

        // 2. Recompute computed styles (fast direct path or bake-css cascade + inline override)
        //    and sync changed styles/children to Taffy 0.16.0.
        let root = self.root;
        let mut root_inherited = InheritedStyle {
            font_size: self.root_font_size,
            ..InheritedStyle::default()
        };
        if self.rtl {
            root_inherited.direction = 1;
        }
        self.restyle_and_sync_layout(
            root,
            root_inherited,
            None,
            line_clamp::ClampContext::default(),
            false,
            false,
            false,
            false,
            None,
            w,
            h,
            stats,
        );
    }
}

impl<H: NativeHostConfig> Doc<H> {
    pub unsafe fn commit(&mut self, w: f32, h: f32) -> CommitStats {
        let _committing = committing::Committing::enter(std::ptr::from_mut(self).cast_const().cast());
        self.viewport_w = w;
        self.viewport_h = h;

        // 1. Drain release queue
        self.drain_release_queue();

        let mut stats = CommitStats::default();
        if !self.prepare_commit(w, h, &mut stats) {
            if self.host.has_pending_commit() {
                self.host.on_commit_end();
            }
            return stats;
        }
        if self.blur_hidden_focus() {
            self.restyle_commit(w, h, &mut stats);
        }
        let root = self.root;

        // 3. Run Taffy 0.16.0 layout ONLY if layout_dirty or viewport changed
        //    (fixed-box `<Text>` updates skip this completely -> layout_ms = 0.0).
        if self.layout_dirty() {
            let field = self.field_in_view();
            #[cfg(not(target_arch = "wasm32"))]
            let t0 = Instant::now();
            self.core.run_layout(&mut self.host, w, h);
            // Container queries may have regenerated content in any layout pass.
            for leaf in std::mem::take(&mut self.retired_pseudos) {
                self.detach_view(leaf);
                self.detach_subtree(leaf);
            }
            #[cfg(not(target_arch = "wasm32"))]
            {
                stats.layout_ms = t0.elapsed().as_secs_f64() * 1000.0;
            }
            self.layout_state.finish(w, h);

            // An RTL root whose content overflows to the left (negative x in Taffy) shifts its
            // document coordinates right by `left_overflow` and advances `root.scroll_x` by the
            // same delta so the viewport stays pinned to the right end (matching Chromium).
            let new_rtl_shift = if (*root).computed.inherited.direction == 1 {
                self.layout.rtl_left_overflow((*root).layout_id)
            } else {
                0.0
            };
            let shift_delta = new_rtl_shift - self.root_rtl_shift;
            let mut sync_root_rtl_scroll = false;
            if shift_delta.abs() > 1e-4 {
                self.root_rtl_shift = new_rtl_shift;
                (*root).scroll_x = ((*root).scroll_x + shift_delta).max(0.0);
                sync_root_rtl_scroll = true;
            }

            // 4. Walk tree to apply frames, visuals, transforms, text, custom views, controls,
            //    sticky constraints, a11y, background images, handlers, and bottom-up attachments.
            self.apply_tree(
                root,
                true,
                (0.0, 0.0),
                (0.0, 0.0),
                Frame { x: 0.0, y: 0.0, w, h },
                &mut stats,
            );
            // Sync root RTL scroll offset *after* `apply_tree` so native scroll hosts (Android
            // `BakeScroll`, iOS `UIScrollView`) already have the updated `content_size` and do not
            // clamp `scroll_x` down to 0.
            if sync_root_rtl_scroll && !(*root).view.is_null() {
                self.host.set_scroll_to(H::view_from_raw((*root).view), (*root).scroll_x, (*root).scroll_y, false);
            }
            // Also after `apply_tree`: the views have their new heights.
            if let Some(field) = field {
                self.keep_in_view(field);
            }
        } else if (*root).dirty != 0 {
            self.apply_tree(
                root,
                false,
                (0.0, 0.0),
                (0.0, 0.0),
                Frame { x: 0.0, y: 0.0, w, h },
                &mut stats,
            );
        }

        self.settle_scroll_wishes();
        self.tell_refresh();
        self.tell_scroll_moves();
        self.finish_parked(&mut stats);
        self.sync_host_focus();
        self.fonts.borrow_mut().next_commit();
        self.host.on_commit_end();
        stats
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_host::{HostCall, MockHostConfig};
    use std::ptr::null_mut;

    #[test]
    fn pending_focus_alone_can_wake_a_clean_tree() {
        unsafe {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            let node = doc.create_node(Tag::View);
            doc.set_attr(node, "tabindex", Some("0"));
            doc.insert_node(doc.root, node, null_mut());
            doc.commit(320., 400.);
            doc.overlays.pending_focus = Some(node);
            doc.commit(320., 400.);
            assert_eq!(doc.input.focused, node);
            assert_eq!((*node).dirty, 0);

            doc.host.calls.clear();
            doc.overlays.pending_focus = Some(node);
            assert_eq!(doc.commit(320., 400.).nodes_visited, 0);
            assert_eq!(doc.host.calls, [HostCall::OnCommitEnd]);

            // An unchanged target must not double the dirty-path traversal.
            mark_dirty(node, DIRTY_STYLE);
            doc.overlays.pending_focus = Some(node);
            assert_eq!(doc.commit(320., 400.).nodes_visited, 2);

            doc.remove_node(doc.root, node);
            assert!(doc.input.host_focused.is_null());
        }
    }
}
