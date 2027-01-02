//! Content applied after geometry and paint have settled for a live view.
use super::text::BALANCED_SLACK;
use super::*;
use crate::style::AppliedTextMeta;

impl<H: NativeHostConfig> Doc<H> {
    pub(super) unsafe fn update_balanced_text(
        &mut self,
        node: *mut Node,
        vk: u32,
        my_frame: Frame,
        dirty: &mut u16,
    ) {
        // CSS Text 4 `text-wrap: balance | pretty`: compute display-only balanced line breaks for
        // wrapping text nodes using the host's font metrics while keeping DOM `node.text` untouched
        // (for `textContent` and a11y). Runs for both Rust-direct (GPUI) and C ABI (UIKit/Android) hosts.
        if !(*node).is_root
            && vk == VIEW_KIND_TEXT
            && matches!((*node).computed.inherited.text_wrap, 2 | 3)
            && (*node).computed.inherited.white_space == 0
            && (*node).computed.number_of_lines == 0
        {
            let bal_insets = self.text_insets(node);
            let avail_w = (my_frame.w - bal_insets[1] - bal_insets[3]).max(0.0);
            let next_bal: Option<Box<str>> = if avail_w > 1.0 {
                let raw = (*node).text.as_deref().unwrap_or("");
                let s = apply_text_transform(raw, (*node).computed.inherited.text_transform);
                let s = flex_trimmed_text(&*node, s.as_ref());
                if !s.contains('\n') {
                    let mode = (*node).computed.inherited.text_wrap;
                    balance_text_lines(s, avail_w, mode, |line| self.balanced_line_width(&*node, line))
                        .map(String::into_boxed_str)
                } else {
                    None
                }
            } else {
                None
            };
            (*node).balanced_from = match next_bal.as_deref() {
                Some(lines) if H::BREAKS_LINES && (*node).computed.inherited.letter_spacing.abs() > 0.001 => {
                    let widest = lines.split('\n').map(|line| self.balanced_line_width(&*node, line)).fold(0.0, f32::max);
                    widest - BALANCED_SLACK
                }
                _ => f32::INFINITY,
            };
            if (*node).balanced_text != next_bal {
                (*node).balanced_text = next_bal;
                *dirty |= DIRTY_TEXT;
            }
        } else if (*node).balanced_text.is_some() {
            (*node).balanced_text = None;
            *dirty |= DIRTY_TEXT;
        }
    }

    /// The width of one line, from the cache when the balancing has measured it.
    fn balanced_line_width(&mut self, node: &Node, line: &str) -> f32 {
        let font = &node.computed.inherited;
        let count = line.chars().count() as f32;
        let extra_w = if font.letter_spacing.abs() > 0.001 { count * font.letter_spacing } else { 0.0 };
        let mut measurement = self.measurement();
        let width = if measurement.available() {
            measurement.measure(Some(node), line, font.font_size, font.font_weight, 1, f32::INFINITY).0
        } else {
            count * font.font_size * 0.55
        };
        (width + extra_w).max(0.0)
    }

    /// Gives the host the text of `node` as it is drawn now, and remembers that. The answer is the number of calls.
    // Inlined with `format_host_display_text`: as calls they made each frame of an animation dearer, also of one that waits.
    #[inline(always)]
    pub(super) unsafe fn send_text(&mut self, node: *mut Node, meta: AppliedTextMeta, unbroken: bool) -> u32 {
        (*node).applied.text_meta = Some(meta);
        (*node).applied.text_applied = true;
        (*node).applied.text_is_item = (*node).parent.as_ref().is_some_and(|parent| restyle::has_items(parent.computed.display));
        if !self.host.supports(|h| h.set_text.is_some()) {
            return 0;
        }
        let view = (*node).view;
        let sent = meta.in_snapped_frame((*node).applied.snapped_insets);
        let font = text_measure::run_font(&*node);
        if let Some(p) = &(*node).paragraph {
            let runs = p.resolved_runs(node as *const Node);
            if runs.is_empty() {
                self.host.apply_text(view, "", font, sent, unbroken);
            } else {
                self.host.apply_runs(view, &runs, sent, unbroken);
            }
        } else if let Some(lines) = (*node).balanced_text.as_deref() {
            self.host.apply_text(view, lines, font, sent, unbroken);
        } else {
            let raw = (*node).text.as_deref().unwrap_or("");
            let text = text_breaks::format_host_display_text(&*node, raw, meta.text_transform);
            self.host.apply_text(view, &text, font, sent, unbroken);
        }
        1
    }

    pub(super) unsafe fn apply_content(
        &mut self,
        node: *mut Node,
        vk: u32,
        dirty: u16,
        my_in_scroll: Frame,
        insets_moved: bool,
        stats: &mut CommitStats,
    ) {
        let view = (*node).view;
        let insets = if vk == VIEW_KIND_TEXT || vk == VIEW_KIND_IMAGE {
            self.text_insets(node)
        } else if matches!(vk, VIEW_KIND_INPUT | VIEW_KIND_TEXTAREA) {
            self.layout.content_insets((*node).layout_id)
        } else {
            [0.0; 4]
        };

        // CustomView (Chart / Video / SVG / SwiftUI / User CustomViews). Before the text: the host
        // learns from the payload's type that a select is the author's before its label comes.
        if matches!(vk, VIEW_KIND_CUSTOM | VIEW_KIND_SVG | VIEW_KIND_VIDEO)
            || (*node).custom.is_some()
        {
            if let Some(custom) = &(*node).custom {
                let color = (*node).computed.line_color;
                if let (Some(frame), Some(present)) = (&custom.canvas, self.present_canvas) {
                    if dirty & DIRTY_CUSTOM != 0 || !(*node).applied.custom_payload_applied {
                        present(
                            self.hooks.ctx,
                            view,
                            frame.width,
                            frame.height,
                            frame.rgba.as_ptr(),
                        );
                        (*node).applied.custom_payload_applied = true;
                        stats.host_calls += 1;
                    }
                }
                let need_floats = custom.floats.is_some()
                    && ((dirty & DIRTY_CUSTOM) != 0
                        || !(*node).applied.custom_floats_applied
                        || (*node).applied.chart_color != Some(color));
                // The native API replaces the whole custom state. The callback
                // ABI has independent patches for floats and text.
                let separate = self.host.legacy().is_some();
                if separate && need_floats {
                    if self.host.supports(|h| h.set_custom_floats.is_some()) {
                        let pts = custom.floats.as_deref().unwrap_or(&[]);
                        self.host.set_custom(
                            H::view_from_raw(view),
                            &host_values::custom(custom.type_id, None, Some(pts), color),
                        );
                        stats.host_calls += 1;
                    }
                    (*node).applied.chart_color = Some(color);
                    (*node).applied.custom_floats_applied = true;
                }

                // For VIEW_KIND_SVG, pass inherited text `color` ARGB in the u32 3rd arg
                // so iOS & Android rasterizers receive exact `currentColor` with zero ABI change.
                let payload_arg = if vk == VIEW_KIND_SVG {
                    (*node).computed.inherited.color
                } else {
                    custom.type_id
                };
                let need_payload = custom.payload.is_some()
                    && ((dirty & DIRTY_CUSTOM) != 0
                        || !(*node).applied.custom_payload_applied
                        || (*node).applied.payload_arg != Some(payload_arg));
                if !separate && (need_payload || need_floats) {
                    let payload = host_values::custom(
                        custom.type_id,
                        custom.styled_svg.as_deref().or(custom.payload.as_deref()),
                        custom.floats.as_deref(),
                        if vk == VIEW_KIND_SVG {
                            payload_arg
                        } else {
                            color
                        },
                    );
                    self.host.set_custom(H::view_from_raw(view), &payload);
                    if need_floats {
                        (*node).applied.chart_color = Some(color);
                        (*node).applied.custom_floats_applied = true;
                    }
                    if need_payload {
                        (*node).applied.payload_arg = Some(payload_arg);
                        (*node).applied.custom_payload_applied = true;
                    }
                    stats.host_calls += 1;
                } else if need_payload {
                    if self.host.supports(|h| h.set_custom_payload.is_some()) {
                        let s = custom
                            .styled_svg
                            .as_deref()
                            .or(custom.payload.as_deref())
                            .unwrap_or("");
                        self.host.set_custom(
                            H::view_from_raw(view),
                            &bake_host::CustomPayload {
                                custom_type_id: payload_arg,
                                utf8_ptr: s.as_ptr(),
                                utf8_len: s.len(),
                                ..Default::default()
                            },
                        );
                        stats.host_calls += 1;
                    }
                    (*node).applied.payload_arg = Some(payload_arg);
                    (*node).applied.custom_payload_applied = true;
                }
            }
        }

        let spinner = (*node).kind == Tag::ActivityIndicator;
        if vk == VIEW_KIND_CONTROL && !spinner {
            (*node).applied.text_meta = None;
            (*node).applied.text_applied = false;
        }
        if vk == VIEW_KIND_TEXT {
            let meta = self.text_meta(&*node, insets);
            let unbroken = H::BREAKS_LINES && unbroken::is_unbroken(&*node, my_in_scroll.w - insets[1] - insets[3], self.dpr);
            let unbroken_moved = std::mem::replace(&mut (*node).applied.unbroken, unbroken) != unbroken;
            let mut need_text = (dirty & DIRTY_TEXT) != 0
                || !(*node).applied.text_applied
                || (*node).applied.text_meta != Some(meta);
            if !need_text && (insets_moved || unbroken_moved) {
                let sent = meta.in_snapped_frame((*node).applied.snapped_insets);
                need_text = !self.host.set_text_insets(H::view_from_raw(view), sent.insets(), unbroken);
                stats.host_calls += u32::from(!need_text);
            }
            if need_text {
                stats.host_calls += self.send_text(node, meta, unbroken);
            }
        }

        // A text field draws its text and caret in its content box, in its text style, as
        // Chromium does: the host gets them as a text view's meta. Its value goes with
        // set_control, so the text is empty.
        // A spinner (RN ActivityIndicator) draws in its CSS `color`, inherited as text's is:
        // the host gets it the same way, as a text view's meta with no text.
        if matches!(vk, VIEW_KIND_INPUT | VIEW_KIND_TEXTAREA) || spinner {
            let meta = build_applied_text_meta(&*node, insets);
            if (*node).applied.text_meta != Some(meta) {
                if self.host.supports(|h| h.set_text.is_some()) {
                    self.host
                        .apply_text(view, "", text_measure::run_font(&*node), meta, false);
                    stats.host_calls += 1;
                }
                (*node).applied.text_meta = Some(meta);
            }
        }

        // Image
        if vk == VIEW_KIND_IMAGE {
            if let Some(src) = (*node).image_src.as_deref() {
                let below_fold = self.viewport_h > 0.0 && my_in_scroll.y >= self.viewport_h * 1.35;
                let object_fit =
                    ((*node).computed.object_fit & 0x7F) | if below_fold { 0x80 } else { 0 };
                let spec = AppliedImageSpec {
                    object_fit,
                    pos_x_pct: (*node).computed.object_pos_x_pct,
                    pos_x_px: (*node).computed.object_pos_x_px,
                    pos_y_pct: (*node).computed.object_pos_y_pct,
                    pos_y_px: (*node).computed.object_pos_y_px,
                    inset_top: insets[0],
                    inset_right: insets[1],
                    inset_bottom: insets[2],
                    inset_left: insets[3],
                };
                let changed = (dirty & DIRTY_IMAGE) != 0
                    || !(*node)
                        .applied
                        .image_spec
                        .as_ref()
                        .is_some_and(|(s, sp)| s == src && *sp == spec);
                if changed {
                    if self.host.supports(|h| h.set_image.is_some()) {
                        self.host
                            .set_image(H::view_from_raw(view), &host_values::image(src, spec));
                        stats.host_calls += 1;
                    }
                    (*node).applied.image_spec = Some((src.to_owned(), spec));
                }
            }
        }

        // Controls & Inputs
        if matches!(vk, VIEW_KIND_CONTROL | VIEW_KIND_INPUT | VIEW_KIND_TEXTAREA)
            && (dirty & DIRTY_CONTROL) != 0
        {
            if let Some(ctrl) = &(*node).control {
                if self.host.supports(|h| h.set_control.is_some()) {
                    self.host.apply_control(view, ctrl);
                    stats.host_calls += 1;
                }
            }
        }

        // Native virtualized List config
        if vk == VIEW_KIND_LIST {
            let col_gap = (*node).computed.column_gap.or((*node).computed.gap).unwrap_or(0.0).max(0.0);
            let row_gap = (*node).computed.row_gap.or((*node).computed.gap).unwrap_or(0.0).max(0.0);
            let cfg = (
                (*node).computed.list_item_count,
                (*node).computed.list_item_height,
                (*node).computed.list_horizontal,
                (*node).computed.list_flags,
                col_gap,
                row_gap,
            );
            if (*node).applied.list_config != Some(cfg) && cfg.1 > 0.0 {
                if self.host.supports(|h| h.set_list_config.is_some()) {
                    self.host.set_list_config(
                        H::view_from_raw(view),
                        &bake_host::ListConfig {
                            item_count: cfg.0,
                            item_height: cfg.1,
                            horizontal: cfg.2.into(),
                            flags: cfg.3,
                            column_gap: cfg.4,
                            row_gap: cfg.5,
                        },
                    );
                    stats.host_calls += 1;
                }
                (*node).applied.list_config = Some(cfg);
            }
        }
    }
}
