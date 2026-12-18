//! CSS transitions, keyframe animations, and clock-driven motion sampling for BakeNative.

use bake_css::{AnimationSpec, KeyframeValues, TimingFunction, TransformOp};

use crate::css_bridge::{rgba_to_argb, transform_from_css_ops};
use crate::node::Node;
use crate::style::Transform2D;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MotionProp {
    Opacity,
    BackgroundColor,
    Color,
    TranslateX,
    TranslateY,
    Scale,
    Rotate,
    Height,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Easing {
    Linear,
    Ease,
    EaseIn,
    EaseOut,
    EaseInOut,
    CubicBezier(f32, f32, f32, f32),
    Steps(i32, bool),
}

impl Easing {
    pub fn from_css(tf: TimingFunction) -> Self {
        match tf {
            TimingFunction::Linear => Easing::Linear,
            TimingFunction::Cubic(x1, y1, x2, y2) => {
                Easing::CubicBezier(x1 as f32, y1 as f32, x2 as f32, y2 as f32)
            }
            TimingFunction::Steps { count, start } => Easing::Steps(count as i32, start),
        }
    }

    pub fn sample(self, t: f32) -> f32 {
        let t = t.clamp(0.0, 1.0);
        match self {
            Easing::Linear => t,
            Easing::Ease => cubic_bezier_y(0.25, 0.1, 0.25, 1.0, t),
            Easing::EaseIn => cubic_bezier_y(0.42, 0.0, 1.0, 1.0, t),
            Easing::EaseOut => cubic_bezier_y(0.0, 0.0, 0.58, 1.0, t),
            Easing::EaseInOut => cubic_bezier_y(0.42, 0.0, 0.58, 1.0, t),
            Easing::CubicBezier(x1, y1, x2, y2) => cubic_bezier_y(x1, y1, x2, y2, t),
            Easing::Steps(count, start) => {
                let n = count.max(1) as f32;
                let mut k = (t * n).floor() + if start { 1.0 } else { 0.0 };
                if t >= 0.0 && k < 0.0 {
                    k = 0.0;
                }
                (k.min(n) / n).clamp(0.0, 1.0)
            }
        }
    }
}

fn cubic_bezier_y(x1: f32, y1: f32, x2: f32, y2: f32, x: f32) -> f32 {
    // 6-step Newton-Raphson solve for parameter u where bx(u) == x
    let mut u = x;
    for _ in 0..6 {
        let inv = 1.0 - u;
        let bx = 3.0 * inv * inv * u * x1 + 3.0 * inv * u * u * x2 + u * u * u;
        let dx = 3.0 * inv * inv * x1 + 6.0 * inv * u * (x2 - x1) + 3.0 * u * u * (1.0 - x2);
        if dx.abs() < 1e-6 {
            break;
        }
        u = (u - (bx - x) / dx).clamp(0.0, 1.0);
    }
    let inv = 1.0 - u;
    3.0 * inv * inv * u * y1 + 3.0 * inv * u * u * y2 + u * u * u
}

#[derive(Debug, Clone)]
pub struct ActiveTransition {
    pub node: *mut Node,
    pub prop: MotionProp,
    pub prop_name: String,
    pub start_ms: f64,
    pub duration_ms: f64,
    pub delay_ms: f64,
    pub easing: Easing,
    pub from: f32,
    pub to: f32,
    pub from_color: u32,
    pub to_color: u32,
    pub is_animation: bool,
    pub animation_name: String,
}

#[derive(Debug, Clone)]
pub struct ActiveTransformTransition {
    pub node: *mut Node,
    pub start_ms: f64,
    pub duration_ms: f64,
    pub delay_ms: f64,
    pub easing: Easing,
    pub from: Transform2D,
    pub to: Transform2D,
    pub from_ops: Option<Vec<TransformOp>>,
    pub to_ops: Option<Vec<TransformOp>>,
}

#[derive(Debug, Clone)]
pub struct ActiveAnimation {
    pub node: *mut Node,
    pub name: String,
    pub spec_order: usize,
    pub start_ms: f64,
    pub duration_ms: f64,
    pub delay_ms: f64,
    pub easing: Easing,
    /// Negative value means `infinite`.
    pub iterations: f64,
    /// "normal", "reverse", "alternate", "alternate-reverse"
    pub direction: String,
    /// "none", "forwards", "backwards", "both"
    pub fill: String,
    pub frames: Vec<KeyframeValues>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct MotionCompletion {
    pub node: *mut Node,
    pub is_animation: bool,
    pub name: String,
    pub elapsed_ms: f64,
}

#[derive(Debug, Clone)]
struct CompletedFill {
    frames: Vec<KeyframeValues>,
    progress: f64,
    easing: Easing,
}

#[derive(Debug, Clone)]
struct CompletedAnimation {
    node: *mut Node,
    name: String,
    /// Position in the node's `animation-name` list so multiple `forwards` fills apply in CSS order.
    spec_order: usize,
    /// Retained final keyframe state for `animation-fill-mode: forwards | both`.
    fill: Option<CompletedFill>,
}

#[derive(Debug, Default)]
pub struct MotionEngine {
    pub active: Vec<ActiveTransition>,
    pub active_transforms: Vec<ActiveTransformTransition>,
    pub animations: Vec<ActiveAnimation>,
    /// Finite animations that finished while still attached to `node`, preventing
    /// `sync_animations` from re-starting them on subsequent unrelated restyles and
    /// preserving `forwards` / `both` fill values across restyles and relayouts.
    completed_animations: Vec<CompletedAnimation>,
    pub now_ms: f64,
}

impl MotionEngine {
    pub fn start_transition(&mut self, tr: ActiveTransition) {
        self.active
            .retain(|existing| !(existing.node == tr.node && existing.prop == tr.prop && !existing.is_animation));
        self.active.push(tr);
    }

    pub fn start_transform_transition(&mut self, tr: ActiveTransformTransition) {
        self.active_transforms
            .retain(|existing| existing.node != tr.node);
        self.active_transforms.push(tr);
    }

    pub fn cancel_transform_transition(&mut self, node: *mut Node) {
        self.active_transforms.retain(|t| t.node != node);
    }

    pub fn cancel_prop_transition(&mut self, node: *mut Node, prop: MotionProp) {
        self.active
            .retain(|t| !(t.node == node && t.prop == prop && !t.is_animation));
    }

    pub fn active_transform_target(&self, node: *mut Node) -> Option<Transform2D> {
        self.active_transforms
            .iter()
            .find(|t| t.node == node)
            .map(|t| t.to)
    }

    pub fn active_prop_target_f32(&self, node: *mut Node, prop: MotionProp) -> Option<f32> {
        self.active
            .iter()
            .find(|t| t.node == node && t.prop == prop && !t.is_animation)
            .map(|t| t.to)
    }

    pub fn active_prop_target_color(&self, node: *mut Node, prop: MotionProp) -> Option<u32> {
        self.active
            .iter()
            .find(|t| t.node == node && t.prop == prop && !t.is_animation)
            .map(|t| t.to_color)
    }

    /// Synchronize a node's running CSS `@keyframes` animations with its resolved `AnimationSpec` list.
    pub fn sync_animations(&mut self, node: *mut Node, specs: &[AnimationSpec]) {
        // Remove animations on this node whose names are no longer present
        self.animations.retain(|anim| {
            if anim.node != node {
                return true;
            }
            specs
                .iter()
                .any(|s| s.name == anim.name && s.duration > 0.0 && !s.frames.is_empty())
        });
        // Clear completed markers for animations no longer attached (so re-adding plays again)
        self.completed_animations.retain(|c| {
            if c.node != node {
                return true;
            }
            specs
                .iter()
                .any(|s| s.name == c.name && s.duration > 0.0 && !s.frames.is_empty())
        });

        // Start any newly attached animations (preserving already-running ones' start_ms)
        for (spec_order, spec) in specs.iter().enumerate() {
            if spec.name == "none" || spec.duration <= 0.0 || spec.frames.is_empty() {
                continue;
            }
            if let Some(completed) = self
                .completed_animations
                .iter_mut()
                .find(|c| c.node == node && c.name == spec.name)
            {
                completed.spec_order = spec_order;
                let retain_fill = spec.fill.eq_ignore_ascii_case("forwards")
                    || spec.fill.eq_ignore_ascii_case("both");
                if retain_fill {
                    let mut frames = spec.frames.clone();
                    frames.sort_by(|a, b| {
                        a.offset
                            .partial_cmp(&b.offset)
                            .unwrap_or(std::cmp::Ordering::Equal)
                    });
                    completed.fill = Some(CompletedFill {
                        frames,
                        progress: animation_end_progress(spec.iterations, &spec.direction),
                        easing: Easing::from_css(spec.timing),
                    });
                } else {
                    completed.fill = None;
                }
                continue;
            }
            if let Some(existing) = self
                .animations
                .iter_mut()
                .find(|a| a.node == node && a.name == spec.name)
            {
                existing.spec_order = spec_order;
                existing.duration_ms = spec.duration;
                existing.delay_ms = spec.delay;
                existing.easing = Easing::from_css(spec.timing);
                existing.iterations = spec.iterations;
                existing.direction.clone_from(&spec.direction);
                existing.fill.clone_from(&spec.fill);
                let mut frames = spec.frames.clone();
                frames.sort_by(|a, b| {
                    a.offset
                        .partial_cmp(&b.offset)
                        .unwrap_or(std::cmp::Ordering::Equal)
                });
                existing.frames = frames;
            } else {
                let mut frames = spec.frames.clone();
                frames.sort_by(|a, b| a.offset.partial_cmp(&b.offset).unwrap_or(std::cmp::Ordering::Equal));
                self.animations.push(ActiveAnimation {
                    node,
                    name: spec.name.clone(),
                    spec_order,
                    start_ms: f64::NAN,
                    duration_ms: spec.duration,
                    delay_ms: spec.delay,
                    easing: Easing::from_css(spec.timing),
                    iterations: spec.iterations,
                    direction: spec.direction.clone(),
                    fill: spec.fill.clone(),
                    frames,
                });
            }
        }
    }

    pub fn remove_node(&mut self, node: *mut Node) {
        self.active.retain(|t| t.node != node);
        self.active_transforms.retain(|t| t.node != node);
        self.animations.retain(|a| a.node != node);
        self.completed_animations.retain(|c| c.node != node);
    }

    /// Re-apply retained `animation-fill-mode: forwards | both` end keyframes onto `computed`
    /// during a restyle/relayout commit in CSS `animation-name` declaration order so finished
    /// fade-outs and transforms do not snap back.
    pub(crate) unsafe fn apply_completed_fills(&self, node: *const Node, computed: &mut crate::style::StyleComputed) {
        let mut fills: Vec<(usize, &CompletedFill)> = self
            .completed_animations
            .iter()
            .filter_map(|c| {
                if c.node as *const Node == node {
                    c.fill.as_ref().map(|f| (c.spec_order, f))
                } else {
                    None
                }
            })
            .collect();
        if fills.is_empty() {
            return;
        }
        fills.sort_by_key(|(order, _)| *order);
        let frame = (*node).applied.frame.unwrap_or_default();
        for (_, fill) in fills {
            sample_keyframes_into(computed, frame, &fill.frames, fill.progress, fill.easing, true);
        }
    }

    /// Returns `true` if `node` retains a completed `forwards`/`both` keyframe fill that sets `transform`.
    pub fn has_completed_transform_fill(&self, node: *const Node) -> bool {
        self.completed_animations.iter().any(|c| {
            c.node as *const Node == node
                && c.fill
                    .as_ref()
                    .is_some_and(|f| f.frames.iter().any(|kf| kf.transform.is_some()))
        })
    }

    /// Re-resolves retained `forwards`/`both` keyframe transforms against the node's laid-out box
    /// (needed for percentage transforms like `translateX(-100%)` after layout or resize).
    pub(crate) unsafe fn resolve_completed_transform_fill(&self, node: *mut Node, box_w: f32, box_h: f32) -> bool {
        let mut fills: Vec<(usize, &CompletedFill)> = self
            .completed_animations
            .iter()
            .filter_map(|c| {
                if c.node == node {
                    c.fill.as_ref().and_then(|f| {
                        f.frames
                            .iter()
                            .any(|kf| kf.transform.is_some())
                            .then_some((c.spec_order, f))
                    })
                } else {
                    None
                }
            })
            .collect();
        if fills.is_empty() {
            return false;
        }
        fills.sort_by_key(|(order, _)| *order);
        let frame = crate::style::Frame {
            x: 0.0,
            y: 0.0,
            w: box_w,
            h: box_h,
        };
        let mut resolved = false;
        for (_, fill) in fills {
            let flags = sample_keyframes_into(
                &mut (*node).computed,
                frame,
                &fill.frames,
                fill.progress,
                fill.easing,
                false,
            );
            resolved |= flags.transform;
        }
        resolved
    }

    pub fn is_empty(&self) -> bool {
        self.active.is_empty() && self.active_transforms.is_empty() && self.animations.is_empty()
    }

    pub fn active_count(&self) -> u32 {
        (self.active.len() + self.active_transforms.len() + self.animations.len()) as u32
    }

    // The first host commit can be presented before the first display-link tick.
    // Resolve paint against the measured box without starting the animation clock.
    pub(crate) fn apply_initial_paint(&self, node: &mut Node) {
        for anim in &self.animations {
            if !std::ptr::eq(anim.node, node) || !anim.start_ms.is_nan() {
                continue;
            }
            if anim.delay_ms != 0.0
                && !(anim.delay_ms > 0.0 && matches!(anim.fill.as_str(), "backwards" | "both"))
            {
                continue;
            }
            let frame = match anim.direction.as_str() {
                "reverse" | "alternate-reverse" => anim.frames.last(),
                _ => anim.frames.first(),
            };
            if let Some(frame) = frame {
                sample_paint(node, frame, frame, 0.0);
            }
        }
    }

    /// Returns the initial `@keyframes` color that `apply_initial_paint` would paint on frame 0
    /// before the first display-link tick, so `restyle_and_sync_layout` propagates it to
    /// descendants on the initial commit and keeps `sample_paint`'s no-op guard accurate.
    pub(crate) fn initial_color(&self, node: *const Node) -> Option<u32> {
        let mut color = None;
        for anim in &self.animations {
            if !std::ptr::eq(anim.node, node) || !anim.start_ms.is_nan() {
                continue;
            }
            if anim.delay_ms != 0.0
                && !(anim.delay_ms > 0.0 && matches!(anim.fill.as_str(), "backwards" | "both"))
            {
                continue;
            }
            let frame = match anim.direction.as_str() {
                "reverse" | "alternate-reverse" => anim.frames.last(),
                _ => anim.frames.first(),
            };
            if let Some(c) = frame.and_then(|f| f.color) {
                color = Some(rgba_to_argb(c));
            }
        }
        color
    }

    /// Returns `true` if `node` currently has an active transform transition or an active
    /// `@keyframes` animation that animates `transform`.
    pub fn is_transform_animated(&self, node: *mut Node) -> bool {
        self.active_transforms.iter().any(|t| t.node == node)
            || self.active.iter().any(|t| {
                t.node == node
                    && matches!(
                        t.prop,
                        MotionProp::TranslateX
                            | MotionProp::TranslateY
                            | MotionProp::Scale
                            | MotionProp::Rotate
                    )
            })
            || self
                .animations
                .iter()
                .any(|a| a.node == node && a.frames.iter().any(|f| f.transform.is_some()))
    }

    pub(crate) fn is_opacity_animated(&self, node: *mut Node) -> bool {
        self.active
            .iter()
            .any(|t| t.node == node && t.prop == MotionProp::Opacity)
            || self
                .animations
                .iter()
                .any(|a| a.node == node && a.frames.iter().any(|f| f.opacity.is_some()))
    }

    fn is_color_animated(&self, node: *mut Node) -> bool {
        self.active
            .iter()
            .any(|t| t.node == node && t.prop == MotionProp::Color)
            || self
                .animations
                .iter()
                .any(|a| a.node == node && a.frames.iter().any(|f| f.color.is_some()))
    }

    /// Collect all node pointers currently driven by active transitions/animations.
    pub fn active_nodes(&self) -> Vec<*mut Node> {
        let mut out = Vec::with_capacity(
            self.active.len() + self.active_transforms.len() + self.animations.len(),
        );
        for tr in &self.active {
            out.push(tr.node);
        }
        for tr in &self.active_transforms {
            out.push(tr.node);
        }
        for anim in &self.animations {
            out.push(anim.node);
        }
        out
    }

    /// Advance active transitions and keyframe animations to `now_ms`, applying interpolated values
    /// directly onto target nodes and returning any newly completed transitions/animations.
    pub unsafe fn tick(&mut self, now_ms: f64) -> Vec<MotionCompletion> {
        self.now_ms = now_ms;
        let mut completions = Vec::new();
        let mut remaining = Vec::with_capacity(self.active.len());

        for mut tr in self.active.drain(..) {
            if tr.node.is_null() || (*tr.node).removed {
                continue;
            }
            if tr.start_ms.is_nan() {
                tr.start_ms = now_ms;
            }
            let elapsed = now_ms - (tr.start_ms + tr.delay_ms);
            if elapsed < 0.0 {
                remaining.push(tr);
                continue;
            }
            let raw_t = if tr.duration_ms <= 0.0 {
                1.0
            } else {
                (elapsed / tr.duration_ms).clamp(0.0, 1.0) as f32
            };
            let eased = tr.easing.sample(raw_t);
            let node = &mut *tr.node;

            match tr.prop {
                MotionProp::Opacity => {
                    node.computed.opacity = tr.from + (tr.to - tr.from) * eased;
                    node.dirty |= crate::node::DIRTY_VISUAL;
                }
                MotionProp::BackgroundColor => {
                    node.computed.background_color = lerp_argb(tr.from_color, tr.to_color, eased);
                    node.dirty |= crate::node::DIRTY_VISUAL;
                }
                MotionProp::Color => {
                    let next = lerp_argb(tr.from_color, tr.to_color, eased);
                    if next != node.computed.inherited.color {
                        node.computed.inherited.color = next;
                        node.dirty |= crate::node::DIRTY_TEXT;
                        if !node.children.is_empty() {
                            node.dirty |= crate::node::DIRTY_RESTYLE_SUBTREE;
                        }
                    }
                }
                MotionProp::TranslateX => {
                    node.computed.transform.tx = tr.from + (tr.to - tr.from) * eased;
                    node.dirty |= crate::node::DIRTY_TRANSFORM;
                }
                MotionProp::TranslateY => {
                    node.computed.transform.ty = tr.from + (tr.to - tr.from) * eased;
                    node.dirty |= crate::node::DIRTY_TRANSFORM;
                }
                MotionProp::Scale => {
                    let s = tr.from + (tr.to - tr.from) * eased;
                    node.computed.transform = Transform2D {
                        a: s,
                        d: s,
                        ..node.computed.transform
                    };
                    node.dirty |= crate::node::DIRTY_TRANSFORM;
                }
                MotionProp::Rotate => {
                    let rad = (tr.from + (tr.to - tr.from) * eased).to_radians();
                    node.computed.transform = Transform2D::compose(
                        node.computed.transform.tx,
                        node.computed.transform.ty,
                        1.0,
                        1.0,
                        rad,
                        0.0,
                        0.0,
                    );
                    node.dirty |= crate::node::DIRTY_TRANSFORM;
                }
                MotionProp::Height => {
                    let h = tr.from + (tr.to - tr.from) * eased;
                    node.computed.height = crate::style::Dim::Point(h);
                    node.dirty |= crate::node::DIRTY_LAYOUT;
                }
            }

            if raw_t >= 1.0 {
                completions.push(MotionCompletion {
                    node: tr.node,
                    is_animation: tr.is_animation,
                    name: if tr.is_animation {
                        tr.animation_name
                    } else {
                        tr.prop_name
                    },
                    elapsed_ms: tr.duration_ms,
                });
            } else {
                remaining.push(tr);
            }
        }
        self.active = remaining;

        // 2. Full 2D CSS transform transitions
        let mut remaining_tr = Vec::with_capacity(self.active_transforms.len());
        for mut tr in self.active_transforms.drain(..) {
            if tr.node.is_null() || (*tr.node).removed {
                continue;
            }
            if tr.start_ms.is_nan() {
                tr.start_ms = now_ms;
            }
            let elapsed = now_ms - (tr.start_ms + tr.delay_ms);
            if elapsed < 0.0 {
                remaining_tr.push(tr);
                continue;
            }
            let raw_t = if tr.duration_ms <= 0.0 {
                1.0
            } else {
                (elapsed / tr.duration_ms).clamp(0.0, 1.0) as f32
            };
            let eased = tr.easing.sample(raw_t);
            let node = &mut *tr.node;
            let frame = node.applied.frame.unwrap_or_default();
            let sampled = match (&tr.from_ops, &tr.to_ops) {
                (Some(f_ops), Some(t_ops)) => {
                    interpolate_transform_ops(f_ops, t_ops, eased, frame.w, frame.h)
                        .unwrap_or_else(|| Transform2D::interpolate_decomposed(tr.from, tr.to, eased))
                }
                _ => Transform2D::interpolate_decomposed(tr.from, tr.to, eased),
            };
            node.computed.transform = sampled;
            node.dirty |= crate::node::DIRTY_TRANSFORM;

            if raw_t >= 1.0 {
                completions.push(MotionCompletion {
                    node: tr.node,
                    is_animation: false,
                    name: "transform".to_owned(),
                    elapsed_ms: tr.duration_ms,
                });
            } else {
                remaining_tr.push(tr);
            }
        }
        self.active_transforms = remaining_tr;

        // 3. CSS `@keyframes` animations (including repeating / infinite)
        let mut remaining_anims = Vec::with_capacity(self.animations.len());
        let mut finished_non_fill: Vec<(*mut Node, bool, bool, bool)> = Vec::new();
        let mut forwards_transform_nodes: Vec<*mut Node> = Vec::new();
        let mut forwards_opacity_nodes: Vec<*mut Node> = Vec::new();
        let mut forwards_color_nodes: Vec<*mut Node> = Vec::new();

        for mut anim in self.animations.drain(..) {
            if anim.node.is_null() || (*anim.node).removed || anim.frames.is_empty() {
                continue;
            }
            if anim.start_ms.is_nan() {
                anim.start_ms = now_ms;
            }
            let elapsed = now_ms - (anim.start_ms + anim.delay_ms);
            if elapsed < 0.0 {
                if anim.fill == "backwards" || anim.fill == "both" {
                    let p0 = if anim.direction == "reverse" || anim.direction == "alternate-reverse" {
                        1.0
                    } else {
                        0.0
                    };
                    sample_keyframes(&mut *anim.node, &anim.frames, p0, anim.easing);
                }
                remaining_anims.push(anim);
                continue;
            }

            let infinite = anim.iterations < 0.0;
            let total_iters = if anim.duration_ms <= 0.0 {
                if infinite { 0.0 } else { anim.iterations.max(1.0) }
            } else {
                elapsed / anim.duration_ms
            };
            let finished = !infinite && total_iters >= anim.iterations;

            let (iter_idx, raw_p) = if finished {
                if anim.iterations <= 0.0 {
                    (0u64, 0.0f64)
                } else {
                    let idx = (anim.iterations.ceil() as u64).saturating_sub(1);
                    let frac = anim.iterations.fract();
                    (idx, if frac == 0.0 { 1.0 } else { frac })
                }
            } else {
                (total_iters.floor().max(0.0) as u64, total_iters.fract().clamp(0.0, 1.0))
            };

            let p = match anim.direction.as_str() {
                "reverse" => 1.0 - raw_p,
                "alternate" => {
                    if iter_idx % 2 == 1 {
                        1.0 - raw_p
                    } else {
                        raw_p
                    }
                }
                "alternate-reverse" => {
                    if iter_idx % 2 == 0 {
                        1.0 - raw_p
                    } else {
                        raw_p
                    }
                }
                _ => raw_p,
            };

            if finished {
                let retain_fill = anim.fill.eq_ignore_ascii_case("forwards")
                    || anim.fill.eq_ignore_ascii_case("both");
                let animates_transform = anim.frames.iter().any(|f| f.transform.is_some());
                let animates_opacity = anim.frames.iter().any(|f| f.opacity.is_some());
                let animates_color = anim.frames.iter().any(|f| f.color.is_some());
                let completed_fill = if retain_fill {
                    sample_keyframes(&mut *anim.node, &anim.frames, p, anim.easing);
                    if animates_transform {
                        forwards_transform_nodes.push(anim.node);
                    }
                    if animates_opacity {
                        forwards_opacity_nodes.push(anim.node);
                    }
                    if animates_color {
                        forwards_color_nodes.push(anim.node);
                    }
                    Some(CompletedFill {
                        frames: anim.frames,
                        progress: p,
                        easing: anim.easing,
                    })
                } else {
                    if animates_transform || animates_opacity || animates_color {
                        finished_non_fill.push((anim.node, animates_transform, animates_opacity, animates_color));
                    }
                    None
                };
                self.completed_animations.push(CompletedAnimation {
                    node: anim.node,
                    name: anim.name.clone(),
                    spec_order: anim.spec_order,
                    fill: completed_fill,
                });
                completions.push(MotionCompletion {
                    node: anim.node,
                    is_animation: true,
                    name: anim.name,
                    elapsed_ms: anim.duration_ms * anim.iterations.max(0.0),
                });
            } else {
                sample_keyframes(&mut *anim.node, &anim.frames, p, anim.easing);
                remaining_anims.push(anim);
            }
        }
        self.animations = remaining_anims;

        // Restore non-animated CSS transform / opacity / color for finite animations that ended
        // without `forwards` / `both` fill mode so enter animations never leave stale values behind.
        for (node_ptr, restore_transform, restore_opacity, restore_color) in finished_non_fill {
            if node_ptr.is_null() || (*node_ptr).removed {
                continue;
            }
            let node = &mut *node_ptr;
            if restore_transform
                && !self.is_transform_animated(node_ptr)
                && !forwards_transform_nodes.contains(&node_ptr)
            {
                if let Some(dt) = node.direct_transform {
                    node.computed.transform = dt;
                    node.computed.has_transform = true;
                    node.dirty |= crate::node::DIRTY_TRANSFORM;
                } else if let Some(css) = node.css_computed.as_deref() {
                    let frame = node.applied.frame.unwrap_or_default();
                    node.computed.transform =
                        transform_from_css_ops(&css.transform, frame.w, frame.h);
                    node.computed.has_transform =
                        !css.transform.is_empty() || crate::css_bridge::inline_has_transform(&node.style);
                    node.dirty |= crate::node::DIRTY_TRANSFORM;
                }
            }
            if restore_opacity
                && !self.is_opacity_animated(node_ptr)
                && !forwards_opacity_nodes.contains(&node_ptr)
            {
                if let Some(do_) = node.direct_opacity {
                    node.computed.opacity = do_;
                    node.dirty |= crate::node::DIRTY_VISUAL;
                } else if let Some(css) = node.css_computed.as_deref() {
                    node.computed.opacity = css.opacity as f32;
                    node.dirty |= crate::node::DIRTY_VISUAL;
                }
            }
            if restore_color
                && !self.is_color_animated(node_ptr)
                && !forwards_color_nodes.contains(&node_ptr)
            {
                let restored = node
                    .style
                    .get(crate::style_keys::StyleKey::Color)
                    .map(|v| v.value as u32)
                    .or_else(|| node.css_computed.as_deref().map(|css| rgba_to_argb(css.color)));
                if let Some(c) = restored {
                    if c != node.computed.inherited.color {
                        node.computed.inherited.color = c;
                        node.dirty |= crate::node::DIRTY_TEXT;
                        if !node.children.is_empty() {
                            node.dirty |= crate::node::DIRTY_RESTYLE_SUBTREE;
                        }
                    }
                } else {
                    node.dirty |= crate::node::DIRTY_INHERIT;
                }
            }
        }

        completions
    }
}

fn interpolate_transform_ops(
    from: &[TransformOp],
    to: &[TransformOp],
    t: f32,
    box_w: f32,
    box_h: f32,
) -> Option<Transform2D> {
    if from.is_empty() && to.is_empty() {
        return None;
    }
    let t64 = t as f64;
    if from.is_empty() {
        let mut ops = Vec::with_capacity(to.len());
        for op in to {
            match *op {
                TransformOp::Translate(lx, ly) => {
                    let tx = lx.resolve(Some(box_w as f64)).unwrap_or(0.0) * t64;
                    let ty = ly.resolve(Some(box_h as f64)).unwrap_or(0.0) * t64;
                    ops.push(TransformOp::Translate(bake_css::Length::Px(tx), bake_css::Length::Px(ty)));
                }
                TransformOp::Scale(sx, sy) => {
                    ops.push(TransformOp::Scale(1.0 + (sx - 1.0) * t64, 1.0 + (sy - 1.0) * t64));
                }
                TransformOp::Rotate(deg) => {
                    ops.push(TransformOp::Rotate(deg * t64));
                }
            }
        }
        return Some(transform_from_css_ops(&ops, box_w, box_h));
    }
    if to.is_empty() {
        let mut ops = Vec::with_capacity(from.len());
        for op in from {
            match *op {
                TransformOp::Translate(lx, ly) => {
                    let tx = lx.resolve(Some(box_w as f64)).unwrap_or(0.0) * (1.0 - t64);
                    let ty = ly.resolve(Some(box_h as f64)).unwrap_or(0.0) * (1.0 - t64);
                    ops.push(TransformOp::Translate(bake_css::Length::Px(tx), bake_css::Length::Px(ty)));
                }
                TransformOp::Scale(sx, sy) => {
                    ops.push(TransformOp::Scale(sx + (1.0 - sx) * t64, sy + (1.0 - sy) * t64));
                }
                TransformOp::Rotate(deg) => {
                    ops.push(TransformOp::Rotate(deg * (1.0 - t64)));
                }
            }
        }
        return Some(transform_from_css_ops(&ops, box_w, box_h));
    }
    if from.len() != to.len() {
        return None;
    }
    let mut ops = Vec::with_capacity(from.len());
    for (a, b) in from.iter().zip(to.iter()) {
        match (*a, *b) {
            (TransformOp::Translate(ax, ay), TransformOp::Translate(bx, by)) => {
                let x0 = ax.resolve(Some(box_w as f64)).unwrap_or(0.0);
                let y0 = ay.resolve(Some(box_h as f64)).unwrap_or(0.0);
                let x1 = bx.resolve(Some(box_w as f64)).unwrap_or(0.0);
                let y1 = by.resolve(Some(box_h as f64)).unwrap_or(0.0);
                ops.push(TransformOp::Translate(
                    bake_css::Length::Px(x0 + (x1 - x0) * t64),
                    bake_css::Length::Px(y0 + (y1 - y0) * t64),
                ));
            }
            (TransformOp::Scale(ax, ay), TransformOp::Scale(bx, by)) => {
                ops.push(TransformOp::Scale(
                    ax + (bx - ax) * t64,
                    ay + (by - ay) * t64,
                ));
            }
            (TransformOp::Rotate(ad), TransformOp::Rotate(bd)) => {
                ops.push(TransformOp::Rotate(ad + (bd - ad) * t64));
            }
            _ => return None,
        }
    }
    Some(transform_from_css_ops(&ops, box_w, box_h))
}

fn animation_end_progress(iterations: f64, direction: &str) -> f64 {
    let (iter_idx, raw_p) = if iterations <= 0.0 {
        (0u64, 0.0f64)
    } else {
        let idx = (iterations.ceil() as u64).saturating_sub(1);
        let frac = iterations.fract();
        (idx, if frac == 0.0 { 1.0 } else { frac })
    };
    match direction {
        "reverse" => 1.0 - raw_p,
        "alternate" => {
            if iter_idx % 2 == 1 {
                1.0 - raw_p
            } else {
                raw_p
            }
        }
        "alternate-reverse" => {
            if iter_idx % 2 == 0 {
                1.0 - raw_p
            } else {
                raw_p
            }
        }
        _ => raw_p,
    }
}

#[derive(Default, Clone, Copy)]
struct KeyframeSampleFlags {
    visual: bool,
    text: bool,
    transform: bool,
    layout: bool,
}

fn sample_keyframe_pair_into(
    computed: &mut crate::style::StyleComputed,
    frame: crate::style::Frame,
    k0: &KeyframeValues,
    k1: &KeyframeValues,
    t: f32,
    include_height: bool,
) -> KeyframeSampleFlags {
    let mut flags = KeyframeSampleFlags::default();

    if k0.opacity.is_some() || k1.opacity.is_some() {
        let base = computed.opacity;
        let a = k0.opacity.map(|v| v as f32).unwrap_or(base);
        let b = k1.opacity.map(|v| v as f32).unwrap_or(base);
        computed.opacity = (a + (b - a) * t).clamp(0.0, 1.0);
        flags.visual = true;
    }

    if k0.background_color.is_some() || k1.background_color.is_some() {
        let base = computed.background_color;
        let a = k0.background_color.map(rgba_to_argb).unwrap_or(base);
        let b = k1.background_color.map(rgba_to_argb).unwrap_or(base);
        computed.background_color = lerp_argb(a, b, t);
        flags.visual = true;
    }

    if k0.color.is_some() || k1.color.is_some() {
        let base = computed.inherited.color;
        let a = k0.color.map(rgba_to_argb).unwrap_or(base);
        let b = k1.color.map(rgba_to_argb).unwrap_or(base);
        let next = lerp_argb(a, b, t);
        if next != computed.inherited.color {
            computed.inherited.color = next;
            flags.text = true;
        }
    }

    if k0.transform.is_some() || k1.transform.is_some() {
        let empty = Vec::new();
        let f_ops = k0.transform.as_deref().unwrap_or(&empty);
        let t_ops = k1.transform.as_deref().unwrap_or(&empty);
        let sampled = interpolate_transform_ops(f_ops, t_ops, t, frame.w, frame.h).unwrap_or_else(|| {
            if f_ops.is_empty() && t_ops.is_empty() {
                Transform2D::IDENTITY
            } else {
                let m0 = transform_from_css_ops(f_ops, frame.w, frame.h);
                let m1 = transform_from_css_ops(t_ops, frame.w, frame.h);
                Transform2D::interpolate_decomposed(m0, m1, t)
            }
        });
        computed.transform = sampled;
        computed.has_transform = true;
        flags.transform = true;
    }

    if include_height {
        if let (Some(h0), Some(h1)) = (k0.height, k1.height) {
            if let (Some(v0), Some(v1)) = (h0.resolve(None), h1.resolve(None)) {
                let h = (v0 + (v1 - v0) * t as f64) as f32;
                computed.height = crate::style::Dim::Point(h);
                flags.layout = true;
            }
        }
    }

    flags
}

fn sample_keyframes_into(
    computed: &mut crate::style::StyleComputed,
    frame: crate::style::Frame,
    frames: &[KeyframeValues],
    p: f64,
    default_easing: Easing,
    include_height: bool,
) -> KeyframeSampleFlags {
    if frames.is_empty() {
        return KeyframeSampleFlags::default();
    }
    let p = p.clamp(0.0, 1.0);
    let mut k0 = &frames[0];
    let mut k1 = &frames[frames.len() - 1];
    for w in frames.windows(2) {
        if p >= w[0].offset && p <= w[1].offset {
            k0 = &w[0];
            k1 = &w[1];
            break;
        }
    }
    if p <= frames[0].offset {
        k0 = &frames[0];
        k1 = &frames[0];
    } else if p >= frames[frames.len() - 1].offset {
        k0 = &frames[frames.len() - 1];
        k1 = &frames[frames.len() - 1];
    }

    let span = k1.offset - k0.offset;
    let seg_raw = if span <= 1e-6 {
        1.0f32
    } else {
        ((p - k0.offset) / span).clamp(0.0, 1.0) as f32
    };
    let seg_easing = k0.timing.map(Easing::from_css).unwrap_or(default_easing);
    let t = seg_easing.sample(seg_raw);
    sample_keyframe_pair_into(computed, frame, k0, k1, t, include_height)
}

fn apply_sample_flags(node: &mut Node, flags: KeyframeSampleFlags) {
    if flags.visual {
        node.dirty |= crate::node::DIRTY_VISUAL;
    }
    if flags.text {
        node.dirty |= crate::node::DIRTY_TEXT;
        if !node.children.is_empty() {
            node.dirty |= crate::node::DIRTY_RESTYLE_SUBTREE;
        }
    }
    if flags.transform {
        node.dirty |= crate::node::DIRTY_TRANSFORM;
    }
    if flags.layout {
        node.dirty |= crate::node::DIRTY_LAYOUT;
    }
}

fn sample_keyframes(node: &mut Node, frames: &[KeyframeValues], p: f64, default_easing: Easing) {
    let frame = node.applied.frame.unwrap_or_default();
    let flags = sample_keyframes_into(&mut node.computed, frame, frames, p, default_easing, true);
    apply_sample_flags(node, flags);
}

fn sample_paint(node: &mut Node, k0: &KeyframeValues, k1: &KeyframeValues, t: f32) {
    let frame = node.applied.frame.unwrap_or_default();
    let flags = sample_keyframe_pair_into(&mut node.computed, frame, k0, k1, t, false);
    apply_sample_flags(node, flags);
}

pub fn lerp_argb(a: u32, b: u32, t: f32) -> u32 {
    let t = t.clamp(0.0, 1.0);
    // Interpolate premultiplied channels, then return straight ARGB to the hosts.
    let wa = (a >> 24) as f32 * (1.0 - t);
    let wb = (b >> 24) as f32 * t;
    let alpha = wa + wb;
    if alpha == 0.0 {
        return 0;
    }
    let channel = |shift: u32| -> u32 {
        let ca = ((a >> shift) & 0xff) as f32;
        let cb = ((b >> shift) & 0xff) as f32;
        ((ca * wa + cb * wb) / alpha).round() as u32
    };
    ((alpha.round() as u32) << 24) | (channel(16) << 16) | (channel(8) << 8) | channel(0)
}

#[cfg(test)]
mod tests {
    use super::lerp_argb;

    #[test]
    fn fading_a_white_page_button_never_paints_gray_on_white() {
        for step in 0..=10 {
            let t = step as f32 / 10.0;
            for color in [lerp_argb(0, 0xffffffff, t), lerp_argb(0xffffffff, 0, t)] {
                if color >> 24 != 0 {
                    assert_eq!(color & 0xffffff, 0xffffff);
                }
            }
        }
        assert_eq!(lerp_argb(0x40ff0000, 0xc00000ff, 0.5), 0x804000bf);
        assert_eq!(lerp_argb(0, 0, 0.5), 0);
    }
}
