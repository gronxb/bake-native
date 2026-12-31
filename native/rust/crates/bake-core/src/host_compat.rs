//! Transitional host adapter. The C callback table and its payload layouts are frozen.
use crate::{
    a11y::BakeA11yProps,
    controls::{ControlKind as LegacyKind, ControlState},
    doc::{DocHooks, HostCallbacks},
    host_values,
    node::Node,
    style::{AppliedImageSpec, AppliedTextMeta},
    tags::VIEW_KIND_CUSTOM,
};
use bake_host::*;
use std::ffi::c_void;

pub(crate) trait HostExtras: NativeHostConfig {
    #[inline]
    fn legacy(&self) -> Option<&HostCallbacks> {
        self.legacy_callbacks()?.downcast_ref()
    }

    #[inline]
    fn supports(&self, enabled: impl FnOnce(&HostCallbacks) -> bool) -> bool {
        self.legacy().is_none_or(enabled)
    }

    // Legacy hosts distinguish additional kinds such as textarea and native chrome.
    fn create_node_view(&mut self, vk: u32, custom: u32, kind: HostNodeKind) -> *mut c_void {
        if let Some(h) = self.legacy() {
            h.create_legacy(vk, custom)
        } else {
            Self::view_to_raw(self.create_view(kind, custom))
        }
    }

    fn apply_control(&mut self, view: *mut c_void, ctrl: &ControlState) {
        let patch = host_values::control(ctrl);
        if let Some(h) = self.legacy() {
            h.control_legacy(view, ctrl.kind, &patch);
        } else {
            self.set_control(Self::view_from_raw(view), &patch);
        }
    }

    /// `font`: the family and the `font-synthesis`, which the frozen [`AppliedTextMeta`] has no place for.
    fn apply_text(
        &mut self,
        view: *mut c_void,
        text: &str,
        (family, synthesis): (&str, u8),
        m: AppliedTextMeta,
        unbroken: bool,
    ) {
        let run = ResolvedTextRun::from_str(
            text,
            family,
            m.argb,
            m.font_size,
            m.weight,
            m.italic,
            m.text_decoration,
            m.letter_spacing,
            m.line_height,
        )
        .with_synthesis(synthesis);
        self.apply_runs(view, std::slice::from_ref(&run), m, unbroken);
    }

    fn apply_runs(&mut self, view: *mut c_void, runs: &[ResolvedTextRun], m: AppliedTextMeta, unbroken: bool) {
        let runs = ResolvedTextRuns::from_slice(
            runs,
            m.max_lines,
            m.text_align,
            m.text_overflow,
            m.direction,
            m.text_transform,
            [m.inset_top, m.inset_right, m.inset_bottom, m.inset_left],
        )
        .with_unbroken(unbroken);
        self.set_text(Self::view_from_raw(view), &runs);
    }

    unsafe fn bind_handlers(&mut self, node: *mut Node, mask: u32) {
        // The old event ABI takes a pointer. Native hosts get the stable generational
        // tree ID so the binding is independent of allocator addresses.
        let id = if self.legacy().is_some() {
            NodeId::from_bits(node as usize as u64)
        } else {
            crate::layout::host_node_id((*node).layout_id)
        };
        let view = Self::view_from_raw((*node).view);
        if (*node).kind == crate::tags::Tag::ScrollView {
            let interval = (*node).scroll_snap_interval();
            let paging = (*node).get_attr("data-bake-paging") == Some("true");
            let events = (*node).get_attr("data-bake-scroll-drag") == Some("true");
            if interval > 0. || paging || events {
                return self.set_scroll_handlers(view, id, mask, interval, paging, events);
            }
        }
        self.set_handlers(view, id, mask);
    }
}
impl<H: NativeHostConfig> HostExtras for H {}

impl From<&HostCallbacks> for DocHooks {
    fn from(host: &HostCallbacks) -> Self {
        Self {
            ctx: host.ctx,
            measure_text: host.measure_text,
            font_metrics: host.font_metrics,
            on_motion_end: host.on_motion_end,
            set_background_image: host.set_background_image,
        }
    }
}

impl HostCallbacks {
    fn create_legacy(&self, vk: u32, custom: u32) -> *mut c_void {
        if vk == VIEW_KIND_CUSTOM && custom != 0 {
            if let Some(f) = self.create_custom_view {
                return unsafe { f(self.ctx, vk, custom) };
            }
        }
        self.create_view
            .map_or(std::ptr::null_mut(), |f| unsafe { f(self.ctx, vk) })
    }
    fn control_legacy(&self, view: *mut c_void, kind: LegacyKind, p: &ControlPatch) {
        if let Some(f) = self.set_control {
            unsafe {
                f(
                    self.ctx,
                    view,
                    kind as u8,
                    p.value_ptr,
                    p.value_len,
                    p.checked,
                    p.disabled,
                    p.numeric_value,
                )
            }
        }
    }
}

impl NativeHostConfig for HostCallbacks {
    type View = *mut c_void;

    fn supports_transform(&self) -> bool {
        self.set_transform.is_some()
    }

    fn supports_direct_transform(&self) -> bool {
        self.set_transform.is_some()
    }

    fn supports_direct_opacity(&self) -> bool {
        false
    }

    fn supports_measure_text(&self) -> bool {
        self.measure_text.is_some()
    }
    #[inline(always)]
    fn view_to_raw(view: Self::View) -> *mut c_void {
        view
    }
    #[inline(always)]
    fn view_from_raw(raw: *mut c_void) -> Self::View {
        raw
    }
    fn null_view() -> Self::View {
        std::ptr::null_mut()
    }
    fn legacy_callbacks(&self) -> Option<&dyn std::any::Any> {
        Some(self)
    }
    fn create_view(&mut self, kind: HostNodeKind, custom_type: u32) -> Self::View {
        let vk = if kind == HostNodeKind::Custom {
            host_values::legacy_custom_kind(custom_type)
        } else {
            host_values::view_kind(kind)
        };
        self.create_legacy(vk, custom_type)
    }
    fn release_view(&mut self, view: Self::View) {
        if let Some(f) = self.release_view {
            unsafe { f(self.ctx, view) }
        }
    }
    fn insert_child(&mut self, parent: Self::View, child: Self::View, index: u32) {
        if let Some(f) = self.insert_child {
            unsafe { f(self.ctx, parent, child, index as i32) }
        }
    }
    fn remove_child(&mut self, parent: Self::View, child: Self::View) {
        if let Some(f) = self.remove_child {
            unsafe { f(self.ctx, parent, child) }
        }
    }
    fn set_frame(&mut self, view: Self::View, x: f32, y: f32, w: f32, h: f32) {
        if let Some(f) = self.set_frame {
            unsafe { f(self.ctx, view, x, y, w, h) }
        }
    }
    fn set_visual(&mut self, view: Self::View, visual: &ResolvedVisual) {
        if let Some(f) = self.set_visual {
            unsafe { f(self.ctx, view, &(*visual).into()) }
        }
    }
    fn set_transform(&mut self, view: Self::View, t: &Transform2D, ox: f32, oy: f32) {
        if let Some(f) = self.set_transform {
            unsafe { f(self.ctx, view, &(*t).into(), ox, oy) }
        }
    }
    fn set_scroll_to(&mut self, view: Self::View, x: f32, y: f32, animated: bool) {
        if let Some(f) = self.set_scroll_to {
            unsafe { f(self.ctx, view, x, y, animated.into()) }
        }
    }
    fn set_list_config(&mut self, view: Self::View, cfg: &ListConfig) {
        if let Some(f) = self.set_list_config {
            unsafe {
                f(
                    self.ctx,
                    view,
                    cfg.item_count,
                    cfg.item_height,
                    cfg.horizontal,
                )
            }
        }
    }
    fn set_handlers(&mut self, view: Self::View, node: NodeId, mask: u32) {
        if let Some(f) = self.set_handlers {
            // `bind_handlers` put the node pointer in here for this table, so it fits.
            unsafe { f(self.ctx, view, node.bits() as usize as *mut Node, mask) }
        }
    }
    fn set_focus(&mut self, view: Self::View, change: FocusChange) {
        if let Some(f) = self.set_focus {
            unsafe { f(self.ctx, view, change as u8) }
        }
    }
    fn set_transform_direct(&mut self, view: Self::View, t: &Transform2D, ox: f32, oy: f32) {
        self.set_transform(view, t, ox, oy)
    }
    fn set_opacity_direct(&mut self, _: Self::View, _: f32) {} // Flushed by set_visual on commit.
    fn list_scroll_to(&mut self, view: Self::View, offset: f32, animated: bool) {
        self.set_scroll_to(view, 0., offset, animated)
    }
    fn set_sticky(&mut self, view: Self::View, s: Option<&StickyConstraint>) {
        if let Some(f) = self.set_sticky {
            let sc = s.copied().map(Into::into);
            unsafe {
                f(
                    self.ctx,
                    view,
                    sc.as_ref().map_or(std::ptr::null(), std::ptr::from_ref),
                )
            }
        }
    }
    fn set_control(&mut self, view: Self::View, p: &ControlPatch) {
        let kind = match p.kind {
            ControlKind::Switch => LegacyKind::Toggle,
            ControlKind::Slider => LegacyKind::Slider,
            ControlKind::TextInput if p.multiline != 0 => LegacyKind::TextArea,
            ControlKind::TextInput => LegacyKind::TextInput,
            ControlKind::ActivityIndicator => LegacyKind::Spinner,
            _ => LegacyKind::None,
        };
        self.control_legacy(view, kind, p)
    }
    fn set_custom(&mut self, view: Self::View, p: &CustomPayload) {
        if let Some(f) = self.set_custom_floats.filter(|_| !p.floats_ptr.is_null()) {
            unsafe {
                f(
                    self.ctx,
                    view,
                    p.custom_type_id,
                    p.floats_ptr,
                    p.floats_len,
                    p.accent_argb,
                )
            }
        }
        if let Some(f) = self.set_custom_payload.filter(|_| !p.utf8_ptr.is_null()) {
            unsafe { f(self.ctx, view, p.custom_type_id, p.utf8_ptr, p.utf8_len) }
        }
    }
    fn set_image(&mut self, view: Self::View, i: &ResolvedImage) {
        if let Some(f) = self.set_image {
            let [inset_top, inset_right, inset_bottom, inset_left] = i.insets;
            let spec = AppliedImageSpec {
                object_fit: i.object_fit,
                pos_x_pct: i.pos_x_pct,
                pos_y_pct: i.pos_y_pct,
                pos_x_px: i.pos_x_px,
                pos_y_px: i.pos_y_px,
                inset_top,
                inset_right,
                inset_bottom,
                inset_left,
            };
            unsafe { f(self.ctx, view, i.src_ptr, i.src_len, &spec) }
        }
    }
    fn set_text(&mut self, view: Self::View, r: &ResolvedTextRuns) {
        let Some(f) = self.set_text else { return };
        // The frozen legacy callback accepts one string and one style.
        let [run, rest @ ..] = (unsafe { r.runs() }) else { return };
        let mut joined = String::new();
        if !rest.is_empty() {
            joined.push_str(unsafe { run.text_str() });
            for next in rest {
                joined.push_str(unsafe { next.text_str() });
            }
        }
        let [inset_top, inset_right, inset_bottom, inset_left] = r.insets;
        let meta = AppliedTextMeta {
            argb: run.argb,
            font_size: run.font_size,
            weight: run.weight,
            italic: run.italic,
            max_lines: r.max_lines,
            text_align: r.text_align,
            text_decoration: run.text_decoration,
            text_overflow: r.text_overflow,
            direction: r.direction,
            text_transform: r.text_transform,
            line_height: run.line_height,
            letter_spacing: run.letter_spacing,
            inset_top,
            inset_right,
            inset_bottom,
            inset_left,
        };
        let text = if rest.is_empty() { unsafe { run.text_str() } } else { &joined };
        unsafe { f(self.ctx, view, text.as_ptr(), text.len(), &meta) }
    }
    fn set_a11y(&mut self, view: Self::View, a: &ResolvedA11y) {
        if let Some(f) = self.set_a11y {
            // The old platform bridges also expect a trailing NUL.
            let terminated = |s: &str| {
                let mut z = s.to_owned();
                z.push('\0');
                z
            };
            unsafe {
                let label = terminated(a.label_str());
                let value = terminated(a.value_str());
                let test = terminated(a.test_id_str());
                f(
                    self.ctx,
                    view,
                    &BakeA11yProps {
                        role: a.role,
                        heading_level: a.heading_level,
                        flags: a.flags,
                        label: label.as_ptr(),
                        label_len: a.label_len,
                        value: value.as_ptr(),
                        value_len: a.value_len,
                        test_id: test.as_ptr(),
                        test_id_len: a.test_id_len,
                    },
                );
            }
        }
    }
    fn measure_text(&mut self, r: &TextMeasureReq) -> Size {
        DocHooks::from(&*self).measure(r).unwrap_or(Size::ZERO)
    }
    fn on_commit_end(&mut self) {}
    fn request_frame(&mut self) {}
    fn start_http(&mut self, _: &HttpReq) {}
    fn invoke_module(&mut self, _: &ModuleCall) {}
}
