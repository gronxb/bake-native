//! Run the layout passes with disjoint borrows of Taffy and the host measurer.
use super::*;
impl DocCore {
    pub(super) unsafe fn run_layout(&mut self, host: &mut impl NativeHostConfig, w: f32, h: f32) {
        let dpr = if self.dpr > 0.0 && self.dpr.is_finite() { self.dpr } else { 1.0 };
        let text_items = std::cell::RefCell::new(Vec::new());
        self.layout.set_env(crate::layout::LayoutEnv {
            hooks: self.hooks,
            styled_font_metrics: self.styled_font_metrics,
            dpr: self.dpr,
            external_header: self.external_header,
            external_tabbar: self.external_tabbar,
        });

        // Release the cache borrow between passes so queries can restyle the document.
        for pass in 0..5 {
            let sheet = self.tracked_open_sheet(false, true);
            {
                let mut metrics = measurement::Measurement {
                    hooks: self.hooks, run_advances: self.run_advances, host, cache: &mut self.text_cache, dpr,
                };
                let layout = &mut self.layout;
                let clamps = {
                    let mut measure = text_measure::measurer(
                        &mut metrics, self.styled_measure, self.styled_font_metrics, &text_items,
                    );
                    let clamps = Self::prepare_layout_limits(
                        layout, self.root, &self.overlays, w, h, &mut measure, pass == 0,
                    );
                    Self::layout_pass(layout, self.root, &self.overlays, sheet, w, h, &mut measure);
                    clamps
                };
                let mut changed = false;
                for node in clamps {
                    changed |= line_clamp::share_lines(
                        layout, &*node, (*node).computed.number_of_lines,
                        &mut |n| text_measure::single_line_height(&mut metrics, self.styled_font_metrics, n),
                    );
                }
                if changed {
                    let mut measure = text_measure::measurer(
                        &mut metrics, self.styled_measure, self.styled_font_metrics, &text_items,
                    );
                    Self::layout_pass(layout, self.root, &self.overlays, sheet, w, h, &mut measure);
                }
            }
            let containers_changed = self.resolve_container_queries(w, h);
            let anchors_changed = self.resolve_anchor_insets(w, h);
            if !containers_changed && !anchors_changed {
                break;
            }
        }

        // Place the text of each measured flex container once.
        let mut items = std::mem::take(&mut *text_items.borrow_mut());
        items.sort_unstable();
        items.dedup();
        let mut metrics = measurement::Measurement { hooks: self.hooks, run_advances: self.run_advances, host, cache: &mut self.text_cache, dpr };
        let mut measure = text_measure::measurer(
            &mut metrics,
            self.styled_measure,
            self.styled_font_metrics,
            &text_items,
        );
        for n in items {
            (*n).text_item_insets = Self::text_item_insets(&self.layout, n, &mut measure);
        }
        self.layout_runs = self.layout.runs;
    }

    // Keep the entire Taffy solver independent of H. Only a leaf requesting an
    // intrinsic measurement calls the borrowed measurer. It still owns the concrete
    // host borrow and calls NativeHostConfig statically on cache misses.
    #[inline(never)]
    unsafe fn layout_pass(
        layout: &mut TaffyLayout,
        root: *mut Node,
        overlays: &OverlayStack,
        open_sheet: *mut Node,
        w: f32,
        h: f32,
        measure: &mut dyn FnMut(*mut Node, MeasureWidth) -> (f32, f32),
    ) {
        let root_id = (*root).layout_id;
        let modal_vp = overlays.modal_viewport();
        let sheet_vp = overlays.sheet_viewport();
        if modal_vp.is_none() && sheet_vp.is_none() {
            layout.compute(root_id, w, h, measure);
            return;
        }

        let mut detached_overlays: Vec<(*mut Node, (f32, f32))> = Vec::new();
        let mut parents: Vec<*mut Node> = Vec::new();
        if let Some(mvp) = modal_vp
            && let Some(first_modal) = overlays.first_modal_index()
        {
            for entry in &overlays.entries[first_modal..] {
                let node = entry.node;
                if node.is_null() || (*node).removed {
                    continue;
                }
                detached_overlays.push((node, mvp.size));
                let parent = (*node).parent;
                if !parent.is_null() && !(*parent).removed && !parents.contains(&parent) {
                    parents.push(parent);
                }
                layout.detach_from_parent((*node).layout_id);
            }
        }
        if let Some(svp) = sheet_vp
            && !open_sheet.is_null()
            && !(*open_sheet).removed
        {
            detached_overlays.push((open_sheet, svp.size));
            let parent = (*open_sheet).parent;
            if !parent.is_null() && !(*parent).removed && !parents.contains(&parent) {
                parents.push(parent);
            }
            layout.detach_from_parent((*open_sheet).layout_id);
        }
        layout.compute(root_id, w, h, &mut *measure);
        for (node, (ow, oh)) in detached_overlays {
            layout.compute_overlay((*node).layout_id, ow, oh, &mut *measure);
        }
        for parent in parents {
            layout.set_children((*parent).layout_id, &ordered_child_lids(parent));
        }
    }

    pub(super) unsafe fn sync_layout_box(
        &mut self,
        node: *mut Node,
        dirty_children: bool,
        eff_w: f32,
        eff_h: f32,
    ) {
        let paragraph = inline_text::is_paragraph(&*node);
        let changed = paragraph != (*node).paragraph.is_some();
        if paragraph {
            if changed || (*node).dirty & (DIRTY_TEXT | DIRTY_LAYOUT | DIRTY_CHILDREN | DIRTY_SUBTREE | DIRTY_STYLE) != 0 {
                (*node).paragraph.get_or_insert_with(Box::default).refresh = true;
                (*node).dirty |= DIRTY_TEXT | DIRTY_LAYOUT;
                self.layout.mark_dirty((*node).layout_id);
                self.layout_state.invalidate();
            }
        } else if changed {
            (*node).paragraph = None;
            (*node).dirty |= DIRTY_TEXT | DIRTY_LAYOUT;
            self.layout_state.invalidate();
        }
        // Flex and grid order depends on each child's computed style.
        let children_relaid = (*node)
            .children
            .iter()
            .any(|&c| ((*c).dirty & DIRTY_LAYOUT) != 0);
        let is_ordered_container = matches!(
            (*node).computed.display,
            DISPLAY_FLEX | DISPLAY_INLINE_FLEX | DISPLAY_GRID
        );
        if changed || dirty_children
            || (is_ordered_container
                && (((*node).dirty & DIRTY_LAYOUT) != 0 || children_relaid)
                && (*node).children.iter().any(|&c| (*c).computed.order != 0))
        {
            let child_lids = if paragraph { Vec::new() } else { ordered_child_lids(node) };
            self.layout.set_children((*node).layout_id, &child_lids);
        }
        if ((*node).dirty & DIRTY_LAYOUT) != 0 || children_relaid {
            let mut computed_for_layout = (*node).computed;
            self.keyboard.layout(node, &mut computed_for_layout, eff_h);
            if computed_for_layout.aspect_ratio.is_none() {
                let nat = if (*node).kind == Tag::Image {
                    (*node).image_natural_size
                } else if (*node).kind == Tag::Svg {
                    (*node).custom.as_ref().and_then(|c| c.intrinsic_size)
                } else {
                    None
                };
                if let Some((iw, ih)) = nat {
                    if iw > 0.0 && ih > 0.0 {
                        computed_for_layout.aspect_ratio = Some(iw / ih);
                    }
                }
            }
            // A bar hosted outside the page has no layout box. Measuring just its
            // height as zero still lets flex stretch it to the viewport width.
            if (self.external_header && (*node).is_custom(crate::custom_view::CUSTOM_TYPE_HEADER))
                || (self.external_tabbar && (*node).is_custom(crate::custom_view::CUSTOM_TYPE_TABBAR))
            {
                computed_for_layout.display = DISPLAY_NONE;
            }
            // A List scrolls its rows inside itself: for layout it is a scroll container along its
            // axis (automatic minimum size 0, its rows don't size it), as the web's List is.
            if (*node).effective_view_kind() == VIEW_KIND_LIST {
                if computed_for_layout.list_horizontal {
                    if computed_for_layout.overflow_x == 0 {
                        computed_for_layout.overflow_x = 2;
                    }
                } else if computed_for_layout.overflow_y == 0 {
                    computed_for_layout.overflow_y = 2;
                }
            }
            // Recycled slots of a `<List>` are positioned independently by the host recycler;
            // Taffy must lay out each slot at its natural (or declared) main-axis size without
            // flex-shrinking sibling slots to fit inside the list's finite viewport height.
            if !(*node).parent.is_null()
                && (*(*node).parent).effective_view_kind() == VIEW_KIND_LIST
            {
                computed_for_layout.flex_shrink = Some(0.0);
            }
            let is_top_layer = self.overlays.is_open(node);
            self.layout.set_style(
                (*node).layout_id,
                &computed_for_layout,
                (*node).css_computed.as_deref(),
                (*node).is_root,
                is_top_layer,
                eff_w,
                eff_h,
            );
        }
    }
}
