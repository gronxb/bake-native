//! Resolve the cascade and propagate inherited styles before syncing each box to Taffy.
use super::presentation::{extract_svg_root_attr, parse_presentational_dim};
use super::*;
use crate::node::{GeneratedKind, RunFont};
use crate::text_extras::inherited_font_synthesis;

/// Whether a text in a line, or the line itself, can have got another box: a name has a space around each box that is no
/// part of a line. What the app declares counts too, because a text without a `display` computes to the same value as
/// one with `display: block`. `dirty` says so for a number style, whose old value is gone.
unsafe fn may_leave_or_join_a_line(
    n: &Node,
    dirty: u16,
    old_css: Option<&bake_css::ComputedStyle>,
    old: &StyleComputed,
    new: &StyleComputed,
) -> bool {
    let declares = |css: Option<&bake_css::ComputedStyle>| css.is_some_and(|css| css.declared.contains_key("display"));
    // A new text already renamed what is around it.
    n.applied.frame.is_some()
        && n.kind.is_text_host()
        && (!n.children.is_empty() || (*n.parent).kind.is_text_host())
        && (new.display != old.display
            || new.position != old.position
            || dirty & DIRTY_LAYOUT != 0
            || declares(old_css) != declares(n.css_computed.as_deref()))
}

impl DocCore {
    #[allow(clippy::too_many_arguments)]
    pub(super) unsafe fn restyle_and_sync_layout(
        &mut self,
        node: *mut Node,
        parent_inherited: InheritedStyle,
        parent_css: Option<&Arc<CssComputed>>,
        parent_clamp: line_clamp::ClampContext,
        force_inherit: bool,
        in_modal: bool,
        parent_old_display_none: bool,
        parent_new_display_none: bool,
        scope: Option<u16>,
        w: f32,
        h: f32,
        stats: &mut CommitStats,
    ) {
        let dirty = (*node).dirty;
        if dirty == 0 && !force_inherit {
            return;
        }
        stats.nodes_visited += 1;

        let old_self_display_none = !(*node).is_root && (*node).computed.display == DISPLAY_NONE;
        let old_in_display_none = parent_old_display_none || old_self_display_none;
        let mut new_in_display_none = parent_new_display_none || old_self_display_none;

        let in_modal = in_modal || self.overlays.in_window(node);
        let modal = if in_modal { self.overlays.modal_viewport() } else { None };
        let (eff_w, eff_h) = modal.map_or((w, h), |vp| vp.size);
        let use_modal_css = modal.is_some();
        // A style scope's root inherits nothing from outside it (`css_bridge::scope`).
        let scope_root = self.css.scope_root(node);
        let scope = scope_root.or(scope);
        let (parent_inherited, parent_css, parent_clamp) = if scope_root.is_some() {
            (
                InheritedStyle { font_size: self.root_font_size, ..InheritedStyle::default() },
                None,
                line_clamp::ClampContext::default(),
            )
        } else {
            (parent_inherited, parent_css, parent_clamp)
        };
        let cx = StyleContext { modal: use_modal_css, scope };
        let eff_root_font_size = self.css.html_font_size_for(cx).unwrap_or(self.root_font_size);

        let mut propagate_inherit = force_inherit || (dirty & DIRTY_RESTYLE_SUBTREE) != 0;
        let has_css = !self.css.is_empty();
        let node_has_style_attr = (*node)
            .get_attr("style")
            .is_some_and(|s| !s.trim().is_empty());
        let node_has_dir_attr = (*node)
            .get_attr("dir")
            .is_some_and(|s| !s.trim().is_empty());
        let use_css = !(*node).is_root
            && (has_css
                || parent_css.is_some()
                || node_has_style_attr
                || node_has_dir_attr
                || (*node).get_attr("hidden").is_some());

        if force_inherit || (dirty & (DIRTY_STYLE | DIRTY_INHERIT)) != 0 {
            let old_computed = (*node).computed;
            let old_inherited = old_computed.inherited;
            let prev_css = (*node).css_computed.clone();
            let mut new_computed = if !use_css {
                (*node).css_computed = None;
                // Zero-CSS numeric fast path (RN & inline styles)
                let mut resolved = StyleComputed::resolve_with_dpr(
                    (*node).kind,
                    &(*node).style,
                    parent_inherited,
                    eff_w,
                    eff_h,
                    eff_root_font_size,
                    self.dpr,
                    None,
                );
                if (*node).is_root {
                    self.style_page(&mut resolved, eff_w, eff_h, eff_root_font_size);
                }
                resolved
            } else {
                // Anonymous text inherits directly without matching element selectors.
                let css_arc = if (*node).is_generated() {
                    if let Some(style) = (*node).pending_pseudo_css.take() {
                        (*node).css_computed = Some(style);
                    }
                    (*node).css_computed.clone()
                } else if is_text_run(&*node) {
                    (*node).css_computed = None;
                    None
                } else {
                    let resolved = self.css.resolve_node_with_direction(
                        node,
                        parent_css,
                        parent_inherited.direction == 1,
                        cx,
                    );
                    (*node).css_computed = resolved.clone();
                    resolved
                };
                if let Some(css_ref) = css_arc.as_deref() {
                    let mut style = merge_css_and_inline(
                        (*node).kind,
                        css_ref,
                        &(*node).style,
                        parent_inherited,
                        eff_w,
                        eff_h,
                        eff_root_font_size,
                        self.dpr,
                    );
                    // A pseudo-element borrows a host tag for drawing. Its flex direction
                    // comes from CSS (initially row), including after a rule is removed.
                    if matches!((*node).generated, Some(GeneratedKind::Before | GeneratedKind::After)) {
                        style.flex_direction = crate::css_bridge::flex_direction_code(css_ref);
                    }
                    style
                } else {
                    StyleComputed::resolve_with_dpr(
                        (*node).kind,
                        &(*node).style,
                        parent_inherited,
                        eff_w,
                        eff_h,
                        eff_root_font_size,
                        self.dpr,
                        None,
                    )
                }
            };

            let css = (*node).css_computed.as_deref();
            crate::css_bridge::settle_scroll_overflow(&mut new_computed, (*node).kind, css, &(*node).style);

            // Propagate non-inherited clipping, line-clamp, and text-decoration onto inline descendants.
            line_clamp::apply_node_parent_clamp(&*node, &mut new_computed, parent_clamp);
            if is_text_run(&*node) {
                // Anonymous `#text` runs reuse `Tag::Text` for host text views, but per CSS 2.2
                // they are non-positioned inline text nodes — never RN `position: relative` boxes.
                new_computed.position = POSITION_STATIC;
                if !(*node).parent.is_null() {
                    paint::propagate_text_run_non_inherited(&(*(*node).parent).computed, &mut new_computed);
                }
            } else if !use_css && !(*node).parent.is_null() {
                paint::propagate_non_atomic_text_decoration(&(*(*node).parent).computed, &mut new_computed);
            }

            // HTML/SVG presentational `width` / `height` attributes act as zero-specificity
            // fallback hints so CSS rules (e.g. `.size-4`, `[&_svg:not([class*='size-'])]:size-4`)
            // and inline styles always take precedence over `<svg width="24" height="24">`.
            if (matches!((*node).kind, Tag::Svg | Tag::Image) || (*node).is_custom(crate::custom_view::CUSTOM_TYPE_CANVAS)) {
                // An explicit CSS auto also wins over the corresponding HTML hint.
                let specified = |key, name: &str| {
                    (*node).style.get(key).is_some()
                        || (*node).css_computed.as_ref().is_some_and(|css| css.declared.contains_key(name))
                };
                if new_computed.width == Dim::Auto && !specified(StyleKey::Width, "width") {
                    let raw = (*node).get_attr("width").or_else(|| {
                        if (*node).is_custom(crate::custom_view::CUSTOM_TYPE_CANVAS) { return Some("300"); }
                        if (*node).kind == Tag::Svg {
                            (*node)
                                .custom
                                .as_ref()
                                .and_then(|c| c.payload.as_deref())
                                .and_then(|xml| extract_svg_root_attr(xml, "width"))
                        } else {
                            None
                        }
                    });
                    if let Some(dim) = raw.and_then(parse_presentational_dim) {
                        new_computed.width = dim;
                    }
                }
                if new_computed.height == Dim::Auto && !specified(StyleKey::Height, "height") {
                    let raw = (*node).get_attr("height").or_else(|| {
                        if (*node).is_custom(crate::custom_view::CUSTOM_TYPE_CANVAS) { return Some("150"); }
                        if (*node).kind == Tag::Svg {
                            (*node)
                                .custom
                                .as_ref()
                                .and_then(|c| c.payload.as_deref())
                                .and_then(|xml| extract_svg_root_attr(xml, "height"))
                        } else {
                            None
                        }
                    });
                    if let Some(dim) = raw.and_then(parse_presentational_dim) {
                        new_computed.height = dim;
                    }
                }
            }

            // RC-7: Never let UA/controls.css `display: none` hide NativeHeader / NativeTabBar
            // unless their payload JSON explicitly sets `"hidden":true`.
            if (*node).is_chrome()
                && new_computed.display == DISPLAY_NONE
            {
                let payload = (*node)
                    .custom
                    .as_ref()
                    .and_then(|c| c.payload.as_deref())
                    .unwrap_or("");
                if !payload.contains("\"hidden\":true") {
                    new_computed.display = DISPLAY_BLOCK;
                }
            }

            if let Some(dt) = (*node).direct_transform {
                new_computed.transform = dt;
                if let Some(origin) = (*node).direct_transform_origin {
                    new_computed.set_direct_origin(origin);
                }
            } else if let Some(prev_frame) = (*node).applied.frame {
                if let Some(t) =
                    resolve_inline_percent_transform(node, prev_frame.w, prev_frame.h, eff_root_font_size)
                {
                    new_computed.transform = t;
                } else if let Some(css_ref) = (*node).css_computed.as_deref()
                    && crate::css_bridge::css_transform_has_percent(&css_ref.transform)
                    && !crate::css_bridge::inline_has_transform(&(*node).style)
                {
                    new_computed.transform = crate::css_bridge::transform_from_css_ops(
                        &css_ref.transform,
                        prev_frame.w,
                        prev_frame.h,
                    );
                }
            }
            if let Some(do_) = (*node).direct_opacity {
                new_computed.opacity = do_;
            }

            new_in_display_none =
                parent_new_display_none || (!(*node).is_root && new_computed.display == DISPLAY_NONE);
            if new_in_display_none {
                if !old_in_display_none {
                    self.motion.cancel_subtree_transitions(node);
                } else {
                    self.motion.cancel_node_transitions(node);
                }
            }

            let color_before_motion = new_computed.inherited.color;
            // Wire CSS transitions & `@keyframes` animations into MotionEngine
            self.sync_node_motion(
                node,
                cx,
                prev_css.as_deref(),
                &old_computed,
                &mut new_computed,
                old_in_display_none,
                new_in_display_none,
            );
            if let Some(c) = self.motion.initial_color(node) {
                new_computed.inherited.color = c;
            }
            if new_computed.inherited.color != color_before_motion {
                crate::css_bridge::re_resolve_node_current_color(
                    &mut new_computed,
                    &(*node).style,
                    (*node).css_computed.as_deref(),
                );
            }

            new_computed.border_width_top = snap_border_width(new_computed.border_width_top, self.dpr);
            new_computed.border_width_right = snap_border_width(new_computed.border_width_right, self.dpr);
            new_computed.border_width_bottom = snap_border_width(new_computed.border_width_bottom, self.dpr);
            new_computed.border_width_left = snap_border_width(new_computed.border_width_left, self.dpr);
            let inherited_changed = new_computed.inherited != old_inherited;
            let text_decoration_changed = new_computed.text_decoration != old_computed.text_decoration;
            let css_diff = crate::css_bridge::diff_css_computed(
                prev_css.as_deref(),
                (*node).css_computed.as_deref(),
            );
            let says_direction = |css: Option<&CssComputed>| css.is_some_and(|css| css.declared.contains_key("flex-direction"));
            if css_diff.container
                || (*node).kind.is_text_host() && says_direction(prev_css.as_deref()) != says_direction((*node).css_computed.as_deref())
            {
                // What is in a container counts for no width around it, and a flex `<Text>` is a row unless it says more. The
                // layout has neither, so it does not see the change.
                self.forget_widths_around(node, true);
            }
            if may_leave_or_join_a_line(&*node, dirty, prev_css.as_deref(), &old_computed, &new_computed) {
                (*node).dirty |= DIRTY_A11Y;
                self.rename_by_child(node, false);
            }
            let old_child_clamp = line_clamp::node_child_clamp_context(&*node, &old_computed, parent_clamp);
            let new_child_clamp = line_clamp::node_child_clamp_context(&*node, &new_computed, parent_clamp);
            let clamp_changed = new_computed.number_of_lines != old_computed.number_of_lines
                || new_computed.text_overflow != old_computed.text_overflow;
            let text_align_changed = new_computed.inherited.text_align != old_inherited.text_align
                || new_computed.inherited.white_space != old_inherited.white_space
                || prev_css.as_deref().map(|c| c.text_align)
                    != (*node).css_computed.as_deref().map(|c| c.text_align);
            let parent_align_changed =
                text_align_changed || new_computed.inherited.direction != old_inherited.direction;
            if new_computed != (*node).computed || css_diff.grid || text_align_changed {
                let layout_changed =
                    new_computed.layout_differs(&(*node).computed) || css_diff.grid || text_align_changed;
                // A label that shows or hides names its control or stops naming it (Chromium
                // reads no name from a hidden label).
                let hidden_changed = new_computed.is_hidden() != (*node).computed.is_hidden();
                if hidden_changed {
                    // Inherited visibility can change without a style mutation on this node.
                    (*node).dirty |= DIRTY_A11Y;
                    self.rename_by_child(node, true);
                } else if new_computed.inherited.text_transform != old_inherited.text_transform {
                    self.rename_outer(node);
                }
                self.glasses.note_style(node, &(*node).computed, &new_computed);
                (*node).computed = new_computed;
                if hidden_changed && !self.banners.is_empty() {
                    self.recompute_visible_banner();
                }
                (*node).dirty |= DIRTY_VISUAL | DIRTY_TRANSFORM;
                if layout_changed {
                    // The layout has one style for some displays that differ, and none for white space.
                    self.forget_widths_around(node, true);
                    (*node).dirty |= DIRTY_LAYOUT;
                    self.layout_state.invalidate();
                }
                let list_columns_changed = (*node).effective_view_kind() == VIEW_KIND_LIST
                    && (new_computed.list_flags != old_computed.list_flags
                        || new_computed.column_gap.or(new_computed.gap) != old_computed.column_gap.or(old_computed.gap));
                if parent_align_changed || new_computed.display != old_computed.display || list_columns_changed {
                    mark_layout_children_dirty(node);
                    if has_items(new_computed.display) != has_items(old_computed.display) {
                        restyle_items(node);
                    }
                    if list_columns_changed {
                        self.layout_state.invalidate();
                    }
                }
            } else if css_diff.visual {
                (*node).dirty |= DIRTY_VISUAL;
            }
            // The core tells which cursor shows, so a text with a new one is not sent again.
            let text_inherited_changed = inherited_changed
                && InheritedStyle { cursor: old_inherited.cursor, ..new_computed.inherited } != old_inherited;
            if (*node).kind.is_text_host()
                && (text_inherited_changed
                    || css_diff.font_family
                    || css_diff.font_synthesis
                    || text_decoration_changed
                    || clamp_changed)
            {
                (*node).dirty |= DIRTY_TEXT;
                let text_metrics_changed =
                    paint::text_metrics_differ(&old_computed, &new_computed, css_diff.font_family);
                if text_metrics_changed {
                    (*node).unbroken_from.set(f32::INFINITY);
                    let counts = self.layout.counts_for_widths((*node).layout_id);
                    self.layout.mark_dirty((*node).layout_id);
                    // Another font can run out of a fixed box by another amount.
                    if counts || !self.font_keeps_layout(node) {
                        self.layout_state.invalidate();
                    }
                }
            }
            if is_text_run(&*node) {
                self.follow_box(node);
            }
            // The text of a paragraph is that of the parts it shows, and the spaces at their edges. Another box has no text.
            if new_computed.display != old_computed.display
                && let Some(parent) = (*node).parent.as_mut()
            {
                parent.dirty |= DIRTY_TEXT;
            }
            if (*node).kind == Tag::TextInput {
                if new_computed.field_sizing_content != old_computed.field_sizing_content
                    || paint::text_metrics_differ(&old_computed, &new_computed, css_diff.font_family)
                {
                    // An inherited font changes no box style, so nothing else lays the field out again.
                    (*node).default_width.set(None);
                    self.layout.mark_dirty((*node).layout_id);
                    self.layout_state.invalidate();
                }
            }
            if inherited_changed
                || text_align_changed
                || css_diff.propagates_to_children()
                || text_decoration_changed
                || new_child_clamp != old_child_clamp
            {
                propagate_inherit = true;
            }
        }


        let my_inherited = (*node).computed.inherited;
        let my_clamp = line_clamp::node_child_clamp_context(&*node, &(*node).computed, parent_clamp);
        let my_css = self.css_for_children(node, parent_css.map(Arc::as_ref), cx);
        if force_inherit || dirty & (DIRTY_STYLE | DIRTY_INHERIT | DIRTY_TEXT | DIRTY_CHILDREN) != 0 {
            self.sync_pseudos(node, my_css.as_deref(), cx);
        }
        let dirty_children = ((*node).dirty & DIRTY_CHILDREN) != 0;
        if (*node).kind == Tag::TextInput {
            let rule = my_css.as_deref().and_then(|base_css| {
                self.css.resolve_pseudo_style(node, bake_css::PseudoElement::Placeholder, base_css, cx)
            });
            let next_ph = crate::text_extras::resolve_placeholder_argb(
                (*node).get_attr("placeholdertextcolor"),
                rule.as_deref(),
                my_inherited.color,
                if self.dark_mode { bake_css::ColorScheme::Dark } else { bake_css::ColorScheme::Light },
            );
            if let Some(ctrl) = (*node).control.as_mut()
                && ctrl.placeholder_color_argb != next_ph
            {
                ctrl.placeholder_color_argb = next_ph;
                (*node).dirty |= DIRTY_CONTROL | DIRTY_VISUAL;
            }
        }
        if (*node).kind == Tag::Svg
            && (force_inherit || dirty & (DIRTY_CUSTOM | DIRTY_STYLE | DIRTY_INHERIT | DIRTY_TEXT) != 0)
        {
            self.css.sync_inline_svg(&mut *node, my_css.as_ref(), parent_css, cx, self.motion.is_opacity_animated(node));
        }
        let child_len = (*node).children.len();
        for idx in 0..child_len {
            let c = *(*node).children.as_ptr().add(idx);
            if propagate_inherit || (*c).dirty != 0 {
                self.restyle_and_sync_layout(
                    c,
                    my_inherited,
                    my_css.as_ref(),
                    my_clamp,
                    propagate_inherit,
                    in_modal,
                    old_in_display_none,
                    new_in_display_none,
                    scope,
                    w,
                    h,
                    stats,
                );
                if (*c).dirty != 0 {
                    (*node).dirty |= DIRTY_SUBTREE;
                }
            }
        }

        self.sync_layout_box(node, dirty_children, eff_w, eff_h);
    }

    /// What the children of `node` inherit from: its stylesheet style, with its inline style and the color that an
    /// animation or a transition has given it.
    unsafe fn css_for_children(
        &self,
        node: *const Node,
        parent_css: Option<&CssComputed>,
        cx: StyleContext,
    ) -> Option<Arc<CssComputed>> {
        let css = (*node).css_computed.as_ref()?;
        let inherited = &(*node).computed.inherited;
        let with_inline = if (*node).style.is_empty() {
            None
        } else {
            crate::css_bridge::inherit_inline_style(css, &(*node).style, inherited, parent_css, self.css.root_css(cx))
        };
        let effective = with_inline.as_ref().unwrap_or(css);
        // A style is large. `Option::or` would copy the place for one at every node, also for none.
        if let Some(with_motion) = crate::css_bridge::inherit_motion_color(effective, inherited.color) {
            Some(Arc::new(with_motion))
        } else if let Some(with_inline) = with_inline {
            Some(Arc::new(with_inline))
        } else {
            Some(css.clone())
        }
    }

    /// The same for a restyle that starts below `node`. Only an inline style asks what the parent passes on.
    pub(super) unsafe fn css_for_children_of(
        &self,
        node: *const Node,
        modal: bool,
        scope: Option<u16>,
    ) -> Option<Arc<CssComputed>> {
        let parent = (*node).parent;
        let inherits = !(*node).style.is_empty() && !parent.is_null() && self.css.scope_root(node).is_none();
        let parent_css = if inherits { self.css_for_children_of(parent, modal, scope) } else { None };
        self.css_for_children(node, parent_css.as_deref(), StyleContext { modal, scope })
    }

    /// The line limit for what is in `node`. Only an inline box and one without a box pass on the limit around them.
    pub(super) unsafe fn clamp_for_children_of(&self, node: &Node) -> line_clamp::ClampContext {
        let passes_on = self.css.scope_root(node).is_none() && line_clamp::node_participates_in_parent_clamp(node, &node.computed);
        let around = if passes_on { node.parent.as_ref() } else { None };
        let parent_clamp = around.map_or_else(Default::default, |parent| self.clamp_for_children_of(parent));
        line_clamp::node_child_clamp_context(node, &node.computed, parent_clamp)
    }

    /// An anonymous text has no style of its own to compare, so it compares what it takes from the boxes around it: a
    /// box changed, or the text is in another one.
    unsafe fn follow_box(&mut self, run: *mut Node) {
        let (families, synthesis) = (text_measure::font_list(&*run), inherited_font_synthesis(run));
        let old = &(*run).run_font;
        let other_family = old.families.as_ref() != families;
        let other_ends = (*run).parent.as_ref().is_some_and(|parent| has_other_ends(run, parent.computed.display));
        if other_family || old.synthesis != synthesis {
            (*run).run_font = RunFont { families: families.cloned(), synthesis };
        } else if !other_ends {
            return;
        }
        (*run).dirty |= DIRTY_TEXT;
        if other_family {
            // Nothing else may ask for a layout. Another `display` of the box does.
            self.layout.mark_dirty((*run).layout_id);
            self.layout_state.invalidate();
        }
    }
}

/// Whether the spaces at the ends of an anonymous text go in a box with this `display` ([`flex_trimmed_text`]).
pub(super) fn has_items(display: u8) -> bool {
    matches!(display, DISPLAY_FLEX | DISPLAY_INLINE_FLEX | DISPLAY_GRID)
}

/// Whether the host has an anonymous text with spaces at its ends and it is drawn without them now, or the other way
/// round. While the box is hidden nothing is drawn.
unsafe fn has_other_ends(run: *const Node, display: u8) -> bool {
    !run.is_null()
        && is_text_run(&*run)
        && display != DISPLAY_NONE
        && (*run).applied.text_is_item != has_items(display)
        && (*run).text.as_deref().is_some_and(|text| trimmed_item(text, (*run).computed.inherited.white_space).len() != text.len())
}

/// The children became flex or grid items, or are none any more. Only an item computes `inline-block` to `block` (CSS
/// Display 3 §2.7), so those that can have an inline box resolve their own style again.
unsafe fn restyle_items(node: *mut Node) {
    for &c in &(*node).children {
        let says_display = (*c).css_computed.as_deref().is_some_and(|css| css.declared.contains_key("display"));
        if says_display && !is_text_run(&*c) {
            (*c).dirty |= DIRTY_STYLE;
        }
    }
}

/// The box of `node` places its children in another way.
unsafe fn mark_layout_children_dirty(node: *mut Node) {
    for &c in &(*node).children {
        if !c.is_null() {
            (*c).dirty |= if has_other_ends(c, (*node).computed.display) { DIRTY_LAYOUT | DIRTY_TEXT } else { DIRTY_LAYOUT };
            if (*c).computed.display == DISPLAY_CONTENTS {
                mark_layout_children_dirty(c);
            }
        }
    }
}
