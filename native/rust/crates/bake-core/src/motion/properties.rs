//! Independently timed CSS longhands. Compose transform channels once per touched node.
use super::{
    Easing, MotionCompletion, MotionEngine, MotionProp, effects, paint,
    reversal::{Reversal, progress},
};
use crate::{
    css_bridge::{argb_to_rgba, rgba_to_argb, transform_from_css_ops},
    motion_interp::{interpolate_transform_ops, lerp_argb},
    motion_policy::find_transition,
    node::{DIRTY_TRANSFORM, DIRTY_VISUAL, Node},
    style::{Frame, StyleComputed, Transform2D},
};
use bake_css::{ComputedStyle, CssFilterOp, CssShadow, TransformOp, TransitionSpec};
use std::sync::Arc;

pub(super) const TRANSFORMS: [&str; 4] = ["translate", "rotate", "scale", "transform"];
pub(super) const COLORS: [&str; 5] = [
    "border-top-color",
    "border-right-color",
    "border-bottom-color",
    "border-left-color",
    "outline-color",
];

#[derive(Debug, Clone, PartialEq)]
enum Value {
    Color(u32),
    Shadows(Vec<CssShadow>),
    Filters(Vec<CssFilterOp>),
    Op(TransformOp),
    List(Vec<TransformOp>),
    Matrix(Transform2D),
}

impl Value {
    fn matrix(&self, f: Frame) -> Transform2D {
        match self {
            Self::Op(op) => transform_from_css_ops(std::slice::from_ref(op), f.w, f.h),
            Self::List(ops) => transform_from_css_ops(ops, f.w, f.h),
            Self::Matrix(m) => *m,
            _ => unreachable!(),
        }
    }
    fn sample(&self, to: &Self, t: f32, f: Frame) -> Option<Self> {
        use Value::*;
        Some(match (self, to) {
            (Color(a), Color(b)) => Color(lerp_argb(*a, *b, t)),
            (Shadows(a), Shadows(b)) => Shadows(effects::shadows(a, b, t.into())?),
            (Filters(a), Filters(b)) => Filters(effects::filters(a, b, t.into())?),
            (Op(TransformOp::Rotate(a)), Op(TransformOp::Rotate(b))) => {
                Op(TransformOp::Rotate(a + (b - a) * t as f64))
            }
            _ => {
                let by_op = match (self, to) {
                    (List(a), List(b)) => interpolate_transform_ops(a, b, t, f.w, f.h),
                    _ => None,
                };
                Matrix(by_op.unwrap_or_else(|| {
                    if matches!(to, List(_)) {
                        Transform2D::interpolate_decomposed(self.matrix(f), to.matrix(f), t)
                    } else {
                        Transform2D::lerp(self.matrix(f), to.matrix(f), t)
                    }
                }))
            }
        })
    }
}

#[derive(Debug)]
pub(crate) struct PropertyTransition {
    pub node: *mut Node,
    name: &'static str,
    from: Value,
    to: Value,
    reversal: Reversal<Value>,
    start: f64,
    duration: f64,
    delay: f64,
    easing: Easing,
}

impl PropertyTransition {
    pub fn is_transform(&self) -> bool {
        TRANSFORMS.contains(&self.name)
    }
    fn progress(&self, now: f64) -> f64 {
        progress(now, self.start, self.delay, self.duration, self.easing)
    }
    fn copy_endpoint<T: Copy + PartialEq>(&self, out: &mut Vec<T>, a: &[T], b: &[T], now: f64) -> bool {
        let endpoint = if self.start.is_nan() || now < self.start + self.delay {
            a
        } else {
            b
        };
        if out == endpoint {
            return false;
        }
        out.clear();
        out.extend_from_slice(endpoint);
        true
    }
    fn current(&self, now: f64, frame: Frame) -> Value {
        if self.start.is_nan() || now < self.start + self.delay {
            return self.from.clone();
        }
        if now >= self.start + self.delay + self.duration {
            return self.to.clone();
        }
        self.from
            .sample(&self.to, self.progress(now) as f32, frame)
            .expect("validated endpoints")
    }
}

impl MotionEngine {
    fn sync_property(
        &mut self,
        node: *mut Node,
        name: &'static str,
        specs: &[TransitionSpec],
        from: Value,
        to: Value,
        frame: Frame,
    ) {
        let spec = find_transition(specs, name);
        let index = self
            .properties
            .iter()
            .position(|p| p.node == node && p.name == name);
        if spec.is_some() && index.is_some_and(|i| self.properties[i].to == to) {
            return;
        }
        let previous = index.map(|i| self.properties.remove(i));
        let Some(spec) = spec else { return };
        let from = previous.as_ref().map_or(from, |p| p.current(self.now_ms, frame));
        if from == to || from.sample(&to, 0., frame).is_none() {
            return;
        }
        let reversal = previous
            .as_ref()
            .and_then(|p| p.reversal.interrupt(&to, &p.to, p.progress(self.now_ms)))
            .unwrap_or_else(|| Reversal::new(from.clone()));
        let (mut duration, mut delay) = (spec.duration, spec.delay);
        reversal.shorten(&mut duration, &mut delay);
        // Keep channels for one node contiguous so a tick needs only one linear pass.
        let index = self.properties.partition_point(|p| p.node <= node);
        self.properties.insert(
            index,
            PropertyTransition {
                node,
                name,
                from,
                to,
                reversal,
                start: f64::NAN,
                duration,
                delay,
                easing: Easing::from_css(spec.timing),
            },
        );
    }

    pub(crate) unsafe fn sync_properties(
        &mut self,
        node: *mut Node,
        prev: Option<&ComputedStyle>,
        old: &StyleComputed,
        new: &mut StyleComputed,
        blocked: bool,
    ) -> bool {
        let Some(css) = (*node).css_computed.as_deref() else {
            return false;
        };
        let specs = &css.motion.transitions;
        if specs.is_empty() {
            self.properties.retain(|p| p.node != node);
            return false;
        }
        if self.properties.is_empty()
            && prev.is_some_and(|before| {
                before.motion.individual_transforms == css.motion.individual_transforms
                    && before.transform == css.transform
                    && before.fx == css.fx
                    && before.border_color == css.border_color
                    && !old.border_is_ring
                    && !new.border_is_ring
                    && old.border_color_top == new.border_color_top
                    && old.border_color_right == new.border_color_right
                    && old.border_color_bottom == new.border_color_bottom
                    && old.border_color_left == new.border_color_left
                    && old.outline_color == new.outline_color
            })
        {
            return false;
        }
        let frame = (*node).applied.frame.unwrap_or_default();
        let before = paint::border_colors(old, prev, &(*node).style);
        let after = paint::border_colors(new, Some(css), &(*node).style);
        if before != after || old.outline_color != new.outline_color || !self.properties.is_empty() {
            for (i, name) in COLORS.into_iter().enumerate() {
                let (a, b) = if i == 4 {
                    (old.outline_color, new.outline_color)
                } else {
                    (before[i], after[i])
                };
                if a == b && self.properties.is_empty() {
                    continue;
                }
                // currentColor remains the same computed keyword when only color changes.
                // Its used value follows the color sample, without its own transition.
                let dependent = prev.is_some_and(|old_css| {
                    paint::current_color(old_css, name)
                        && paint::current_color(css, name)
                        && a == old.inherited.color
                        && b == rgba_to_argb(css.color)
                });
                self.sync_property(
                    node,
                    name,
                    if dependent { &[] } else { specs },
                    Value::Color(a),
                    Value::Color(b),
                    frame,
                );
            }
        }
        let prev_fx = prev.map(|p| &*p.fx);
        let shadows = prev_fx.map_or(&[][..], |fx| fx.box_shadow.as_slice());
        let filters = prev_fx.map_or(&[][..], |fx| fx.filter.as_slice());
        let follows = prev.is_some_and(|before| paint::shadow_color_only(before, css, old.inherited.color));
        if let Some(color) = self
            .active
            .iter_mut()
            .find(|t| t.node == node && t.prop == MotionProp::Color)
        {
            color.shadow_layers.clear();
            if follows {
                color.shadow_layers.extend(
                    shadows
                        .iter()
                        .zip(&css.fx.box_shadow)
                        .enumerate()
                        .filter_map(|(i, (a, b))| (a.color != b.color).then_some(i)),
                );
            }
        }
        if (shadows != css.fx.box_shadow && !follows && find_transition(specs, "box-shadow").is_some())
            || self
                .properties
                .iter()
                .any(|p| p.node == node && p.name == "box-shadow")
        {
            self.sync_property(
                node,
                "box-shadow",
                specs,
                Value::Shadows(shadows.to_vec()),
                Value::Shadows(css.fx.box_shadow.clone()),
                frame,
            );
        }
        if (filters != css.fx.filter && find_transition(specs, "filter").is_some())
            || self
                .properties
                .iter()
                .any(|p| p.node == node && p.name == "filter")
        {
            self.sync_property(
                node,
                "filter",
                specs,
                Value::Filters(filters.to_vec()),
                Value::Filters(css.fx.filter.clone()),
                frame,
            );
        }
        let ind = css.motion.individual_transforms;
        let prior = prev.map(|p| p.motion.individual_transforms).unwrap_or_default();
        let channels = self.animated_channels(node);
        let separate = !blocked
            && !crate::css_bridge::inline_has_transform(&(*node).style)
            && (channels[..3].contains(&true)
                || !ind.is_none()
                || !prior.is_none()
                || self.properties.iter().any(|p| p.node == node && p.is_transform()));
        if separate {
            for (i, ((name, a), b)) in TRANSFORMS
                .into_iter()
                .zip(prior.prefix())
                .zip(ind.prefix())
                .enumerate()
            {
                self.sync_property(
                    node,
                    name,
                    if channels[i] { &[] } else { specs },
                    Value::Op(a),
                    Value::Op(b),
                    frame,
                );
            }
            let own = prev.map_or(&[][..], |p| p.own_transform());
            if (own != css.own_transform() && find_transition(specs, "transform").is_some())
                || self
                    .properties
                    .iter()
                    .any(|p| p.node == node && p.name == "transform")
            {
                self.sync_property(
                    node,
                    "transform",
                    if channels[3] { &[] } else { specs },
                    Value::List(own.to_vec()),
                    Value::List(css.own_transform().to_vec()),
                    frame,
                );
            }
        } else {
            self.properties.retain(|p| p.node != node || !p.is_transform());
        }
        separate
    }

    pub(crate) unsafe fn hold_properties(&self, node: *mut Node, c: &mut StyleComputed) {
        if let Some(color) = self
            .active
            .iter()
            .find(|t| t.node == node && t.prop == MotionProp::Color && !t.shadow_layers.is_empty())
        {
            paint::follow_color(c, &mut (*node).css_computed, &color.shadow_layers);
        }
        let first = self.properties.partition_point(|p| p.node < node);
        let rest = &self.properties[first..];
        let count = rest.partition_point(|p| p.node == node);
        if count != 0 {
            self.apply_properties(&rest[..count], node, c, self.now_ms);
        }
    }

    unsafe fn apply_properties(
        &self,
        group: &[PropertyTransition],
        node: *mut Node,
        c: &mut StyleComputed,
        now: f64,
    ) -> u16 {
        let f = (*node).applied.frame.unwrap_or_default();
        let mut parts = [None; 4];
        let mut dirty = 0;
        let mut border_samples = [None; 4];
        for p in group {
            // Intermediate list samples can update the previous frame in place.
            let intermediate =
                !p.start.is_nan() && now >= p.start + p.delay && now < p.start + p.delay + p.duration;
            match (&p.from, &p.to) {
                (Value::Shadows(a), Value::Shadows(b)) => {
                    let css = Arc::make_mut((*node).css_computed.as_mut().unwrap());
                    let list = &mut css.fx.write().box_shadow;
                    let changed = if intermediate {
                        effects::update_shadows(list, a, b, p.progress(now)).expect("validated shadows")
                    } else {
                        p.copy_endpoint(list, a, b, now)
                    };
                    paint::apply_shadows(c, css, &(*node).style);
                    if changed {
                        (*node).applied.visual = None;
                    }
                }
                (Value::Filters(a), Value::Filters(b)) => {
                    let css = Arc::make_mut((*node).css_computed.as_mut().unwrap());
                    let list = &mut css.fx.write().filter;
                    let changed = if intermediate {
                        effects::update_filters(list, a, b, p.progress(now)).expect("validated filters")
                    } else {
                        p.copy_endpoint(list, a, b, now)
                    };
                    c.filter_blur = list
                        .iter()
                        .filter_map(|op| match op {
                            CssFilterOp::Blur(v) => Some(*v as f32),
                            _ => None,
                        })
                        .fold(0., f32::max);
                    if changed {
                        (*node).applied.visual = None;
                    }
                }
                _ => {
                    let v = p.current(now, f);
                    if let Some(i) = TRANSFORMS.iter().position(|name| *name == p.name) {
                        parts[i] = Some(v.matrix(f));
                        dirty |= DIRTY_TRANSFORM;
                        continue;
                    }
                    match v {
                        Value::Color(x) if p.name == "outline-color" => {
                            c.outline_color = x;
                            let css = Arc::make_mut((*node).css_computed.as_mut().unwrap());
                            let target_current = paint::current_color(css, "outline-color");
                            let value = if target_current && now >= p.start + p.delay + p.duration {
                                None
                            } else {
                                Some(argb_to_rgba(x))
                            };
                            if css.fx.outline_color != value {
                                css.fx.write().outline_color = value;
                                (*node).applied.visual = None;
                            }
                        }
                        Value::Color(x) => {
                            border_samples[COLORS.iter().position(|name| *name == p.name).unwrap()] = Some(x)
                        }
                        _ => unreachable!(),
                    }
                }
            }
            dirty |= DIRTY_VISUAL;
        }
        if !c.border_is_ring {
            for (name, sample) in COLORS.iter().zip(border_samples) {
                if let Some(value) = sample {
                    *paint::color(c, name) = value;
                }
            }
        }
        if dirty & DIRTY_TRANSFORM != 0 {
            self.compose_transform(node, c, parts, f);
        }
        dirty
    }

    pub(super) fn recompose_initial_transform(&self, node: &mut Node) {
        let mut parts = [None; 4];
        let f = node.applied.frame.unwrap_or_default();
        for tr in self.properties.iter().filter(|p| std::ptr::eq(p.node, node)) {
            if let Some(i) = TRANSFORMS.iter().position(|name| *name == tr.name) {
                parts[i] = Some(tr.current(self.now_ms, f).matrix(f));
            }
        }
        if parts.iter().any(Option::is_some) {
            unsafe {
                self.compose_transform(node, &mut node.computed, parts, f);
            }
        }
    }

    unsafe fn compose_transform(
        &self,
        node: *mut Node,
        c: &mut StyleComputed,
        mut parts: [Option<Transform2D>; 4],
        f: Frame,
    ) {
        let css = (*node).css_computed.as_deref().unwrap();
        self.sample_transform_channels(node, css, f, &mut parts);
        let mut matrix = Transform2D::IDENTITY;
        for (i, op) in css.motion.individual_transforms.prefix().iter().enumerate() {
            let m = parts[i].unwrap_or_else(|| transform_from_css_ops(std::slice::from_ref(op), f.w, f.h));
            matrix = Transform2D::multiply(matrix, m);
        }
        c.transform = Transform2D::multiply(
            matrix,
            parts[3].unwrap_or_else(|| transform_from_css_ops(css.own_transform(), f.w, f.h)),
        );
        c.has_transform = !css.transform.is_empty() || !c.transform.is_identity();
    }

    pub(super) unsafe fn tick_properties(&mut self, now: f64, done: &mut Vec<MotionCompletion>) {
        for p in &mut self.properties {
            if p.start.is_nan() {
                p.start = now
            }
        }
        for group in self.properties.chunk_by(|a, b| a.node == b.node) {
            let node = group[0].node;
            if (*node).removed || (*node).css_computed.is_none() {
                continue;
            }
            (*node).dirty |= self.apply_properties(group, node, &mut (*node).computed, now);
        }
        self.properties.retain(|p| {
            if (*p.node).removed || (*p.node).css_computed.is_none() {
                return false;
            }
            if now < p.start + p.delay + p.duration {
                return true;
            }
            done.push(MotionCompletion {
                node: p.node,
                is_animation: false,
                name: p.name.into(),
                elapsed_ms: p.duration,
            });
            false
        });
    }
}
