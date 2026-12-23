//! CSS transition & `@keyframes` animation synchronization during `Doc::restyle_and_sync_layout`.

use bake_css::{ComputedStyle as CssComputed, TransitionSpec};

use super::*;
use crate::motion_interp::{ActiveDimTransition, dim_approx_eq, is_interpolable_dim};
use crate::motion_policy::{
    ColorTransitionAction, OPACITY_TRANSITION_EPS, ScalarTransitionAction, can_start_transition,
    find_transition, plan_color_transition, plan_scalar_transition,
};

impl DocCore {
    /// Synchronize CSS animations and transitions, holding the previous sample whenever a
    /// transition starts or continues so the target value never flashes for a frame.
    pub(super) unsafe fn sync_node_motion(
        &mut self,
        node: *mut Node,
        cx: StyleContext,
        prev_css: Option<&CssComputed>,
        old_computed: &StyleComputed,
        new_computed: &mut StyleComputed,
        old_in_display_none: bool,
        new_in_display_none: bool,
    ) {
        let Some(css_ref) = (*node).css_computed.as_deref() else {
            if prev_css.is_some() {
                self.motion.remove_node(node);
            }
            return;
        };

        if !css_ref.motion.animations.is_empty() || prev_css.is_some_and(|p| !p.motion.animations.is_empty())
        {
            let resolver = self.css.pick(cx).map(|(resolver, _)| resolver);
            self.motion
                .sync_css_animations(node, &css_ref.motion.animations, resolver);
            self.motion.apply_completed_fills(node, new_computed);
            self.motion.hold_running_samples(node, old_computed, new_computed);
            if let Some(dt) = (*node).direct_transform {
                new_computed.transform = dt;
            }
            if let Some(do_) = (*node).direct_opacity {
                new_computed.opacity = do_;
            }
        }

        // When stylesheets are active, `prev_css == None` marks either first mount or an intentional
        // transition-suppressing reset (e.g. OS dark-mode flip / font-scale change). For zero-CSS
        // inline-only documents, fall back to `applied.frame.is_some()` so adding inline `transition`
        // alongside a style change on an already-rendered node still transitions.
        let had_prior_style = prev_css.is_some() || (self.css.is_empty() && (*node).applied.frame.is_some());
        if !can_start_transition(had_prior_style, old_in_display_none, new_in_display_none) {
            if old_in_display_none || new_in_display_none {
                self.motion.cancel_node_transitions(node);
            }
            return;
        }

        let transitions = &css_ref.motion.transitions;
        if transitions.is_empty() && self.motion.is_empty() {
            // Nothing to start, hold or cancel.
            return;
        }
        self.sync_opacity_transition(node, transitions, old_computed, new_computed);
        self.sync_bg_color_transition(node, transitions, old_computed, new_computed);
        self.sync_text_color_transition(node, transitions, old_computed, new_computed);
        self.sync_height_transition(node, transitions, old_computed, new_computed);
        let blocked = (*node).direct_transform.is_some();
        let separate = self
            .motion
            .sync_properties(node, prev_css, old_computed, new_computed, blocked);
        if blocked || separate || self.motion.keyframe_sets(node, |f| f.transform.is_some()) {
            self.motion.cancel_transform_transition(node);
        } else {
            self.sync_transform_transition(node, css_ref, prev_css, old_computed, new_computed);
        }
        if !self.motion.properties.is_empty() || !css_ref.fx.box_shadow.is_empty() {
            self.motion.hold_properties(node, new_computed);
        }
    }

    unsafe fn sync_opacity_transition(
        &mut self,
        node: *mut Node,
        transitions: &[TransitionSpec],
        old_computed: &StyleComputed,
        new_computed: &mut StyleComputed,
    ) {
        let opacity_tr = find_transition(transitions, "opacity");
        let opacity_blocked =
            (*node).direct_opacity.is_some() || self.motion.keyframe_sets(node, |f| f.opacity.is_some());
        match plan_scalar_transition(
            opacity_tr.is_some(),
            opacity_blocked,
            self.motion.active_prop_target_f32(node, MotionProp::Opacity),
            old_computed.opacity,
            new_computed.opacity,
            OPACITY_TRANSITION_EPS,
        ) {
            ScalarTransitionAction::HoldCurrent => new_computed.opacity = old_computed.opacity,
            ScalarTransitionAction::Start { from, to } => {
                let tr = opacity_tr.unwrap();
                self.motion.start_transition(ActiveTransition {
                    node,
                    prop: MotionProp::Opacity,
                    prop_name: "opacity".to_owned(),
                    start_ms: f64::NAN,
                    duration_ms: tr.duration,
                    delay_ms: tr.delay,
                    easing: Easing::from_css(tr.timing),
                    from,
                    to,
                    from_color: 0,
                    to_color: 0,
                    is_animation: false,
                    animation_name: String::new(),
                });
                new_computed.opacity = from;
            }
            ScalarTransitionAction::Cancel => {
                self.motion.cancel_prop_transition(node, MotionProp::Opacity);
            }
            ScalarTransitionAction::None => {}
        }
    }

    unsafe fn sync_bg_color_transition(
        &mut self,
        node: *mut Node,
        transitions: &[TransitionSpec],
        old_computed: &StyleComputed,
        new_computed: &mut StyleComputed,
    ) {
        let bg_tr = find_transition(transitions, "background-color")
            .filter(|_| !self.motion.keyframe_sets(node, |f| f.background_color.is_some()));
        match plan_color_transition(
            bg_tr.is_some(),
            self.motion
                .active_prop_target_color(node, MotionProp::BackgroundColor),
            old_computed.background_color,
            new_computed.background_color,
        ) {
            ColorTransitionAction::HoldCurrent => {
                new_computed.background_color = old_computed.background_color;
            }
            ColorTransitionAction::Start { from, to } => {
                let tr = bg_tr.unwrap();
                self.motion.start_transition(ActiveTransition {
                    node,
                    prop: MotionProp::BackgroundColor,
                    prop_name: "background-color".to_owned(),
                    start_ms: f64::NAN,
                    duration_ms: tr.duration,
                    delay_ms: tr.delay,
                    easing: Easing::from_css(tr.timing),
                    from: 0.0,
                    to: 1.0,
                    from_color: from,
                    to_color: to,
                    is_animation: false,
                    animation_name: String::new(),
                });
                new_computed.background_color = from;
            }
            ColorTransitionAction::Cancel => {
                self.motion
                    .cancel_prop_transition(node, MotionProp::BackgroundColor);
            }
            ColorTransitionAction::None => {}
        }
    }

    unsafe fn sync_text_color_transition(
        &mut self,
        node: *mut Node,
        transitions: &[TransitionSpec],
        old_computed: &StyleComputed,
        new_computed: &mut StyleComputed,
    ) {
        let color_tr = find_transition(transitions, "color")
            .filter(|_| !self.motion.keyframe_sets(node, |f| f.color.is_some()));
        match plan_color_transition(
            color_tr.is_some(),
            self.motion.active_prop_target_color(node, MotionProp::Color),
            old_computed.inherited.color,
            new_computed.inherited.color,
        ) {
            ColorTransitionAction::HoldCurrent => {
                new_computed.inherited.color = old_computed.inherited.color;
            }
            ColorTransitionAction::Start { from, to } => {
                let tr = color_tr.unwrap();
                self.motion.start_transition(ActiveTransition {
                    node,
                    prop: MotionProp::Color,
                    prop_name: "color".to_owned(),
                    start_ms: f64::NAN,
                    duration_ms: tr.duration,
                    delay_ms: tr.delay,
                    easing: Easing::from_css(tr.timing),
                    from: 0.0,
                    to: 1.0,
                    from_color: from,
                    to_color: to,
                    is_animation: false,
                    animation_name: String::new(),
                });
                new_computed.inherited.color = from;
            }
            ColorTransitionAction::Cancel => {
                self.motion.cancel_prop_transition(node, MotionProp::Color);
            }
            ColorTransitionAction::None => {}
        }
    }

    unsafe fn sync_transform_transition(
        &mut self,
        node: *mut Node,
        css_ref: &CssComputed,
        prev_css: Option<&CssComputed>,
        old_computed: &StyleComputed,
        new_computed: &mut StyleComputed,
    ) {
        let Some(tr) = find_transition(&css_ref.motion.transitions, "transform") else {
            self.motion.cancel_transform_transition(node);
            return;
        };
        if (*node).direct_transform.is_some() {
            self.motion.cancel_transform_transition(node);
            return;
        }
        let changed = old_computed.transform != new_computed.transform;
        let (from_ops, to_ops) = if let Some(existing_to) = self.motion.active_transform_target(node) {
            if existing_to == new_computed.transform {
                new_computed.transform = old_computed.transform;
                return;
            }
            if !changed {
                self.motion.cancel_transform_transition(node);
                return;
            }
            (None, None)
        } else {
            if !changed {
                return;
            }
            let inline_has_tr = crate::css_bridge::inline_has_transform(&(*node).style);
            let use_css_ops = !inline_has_tr
                && !self.motion.is_transform_animated(node)
                && prev_css.is_some_and(|p| {
                    (!p.transform.is_empty() || !css_ref.transform.is_empty())
                        && p.transform != css_ref.transform
                });
            if use_css_ops {
                (
                    prev_css.map(|p| p.transform.clone()),
                    Some(css_ref.transform.clone()),
                )
            } else {
                (None, None)
            }
        };
        self.motion.start_transform_transition(ActiveTransformTransition {
            node,
            start_ms: f64::NAN,
            duration_ms: tr.duration,
            delay_ms: tr.delay,
            easing: Easing::from_css(tr.timing),
            from: old_computed.transform,
            to: new_computed.transform,
            from_ops,
            to_ops,
        });
        new_computed.transform = old_computed.transform;
    }

    unsafe fn sync_height_transition(
        &mut self,
        node: *mut Node,
        transitions: &[TransitionSpec],
        old_computed: &StyleComputed,
        new_computed: &mut StyleComputed,
    ) {
        // CSS Transitions §3: elements without a before- or after-change box (`display: none`)
        // do not start transitions and cancel any running transition.
        let both_visible = old_computed.display != DISPLAY_NONE && new_computed.display != DISPLAY_NONE;
        if !both_visible || self.motion.keyframe_sets(node, |f| f.height.is_some()) {
            self.motion.cancel_height_transition(node);
            return;
        }
        let Some(tr) = find_transition(transitions, "height") else {
            self.motion.cancel_height_transition(node);
            return;
        };
        if !is_interpolable_dim(old_computed.height) || !is_interpolable_dim(new_computed.height) {
            self.motion.cancel_height_transition(node);
            return;
        }
        let changed = !dim_approx_eq(old_computed.height, new_computed.height);
        if let Some(existing_to) = self.motion.active_height_target(node) {
            if dim_approx_eq(existing_to, new_computed.height) {
                new_computed.height = old_computed.height;
                return;
            }
            if !changed {
                self.motion.cancel_height_transition(node);
                return;
            }
        } else if !changed {
            return;
        }
        self.motion.start_height_transition(ActiveDimTransition {
            node,
            prop_name: "height".to_owned(),
            start_ms: f64::NAN,
            duration_ms: tr.duration,
            delay_ms: tr.delay,
            easing: Easing::from_css(tr.timing),
            from: old_computed.height,
            to: new_computed.height,
        });
        new_computed.height = old_computed.height;
    }
}

#[cfg(test)]
mod tests {
    use super::find_transition;
    use bake_css::{TimingFunction, TransitionSpec};

    fn spec(property: &str, duration: f64, delay: f64) -> TransitionSpec {
        TransitionSpec {
            property: property.to_owned(),
            duration,
            delay,
            timing: TimingFunction::Linear,
        }
    }

    #[test]
    fn find_transition_matches_explicit_all_and_later_overrides() {
        let specs = vec![spec("all", 200.0, 0.0), spec("height", 0.0, 0.0)];
        assert!(find_transition(&specs, "height").is_none());
        assert_eq!(find_transition(&specs, "opacity").unwrap().duration, 200.0);

        let all_only = vec![spec("all", 300.0, 50.0)];
        let h = find_transition(&all_only, "height").unwrap();
        assert_eq!(h.duration, 300.0);
        assert_eq!(h.delay, 50.0);

        // Negative delay cancelling duration produces no transition (CSS Transitions §3)
        let neg_cancel = vec![spec("height", 200.0, -200.0)];
        assert!(find_transition(&neg_cancel, "height").is_none());

        // Partial negative delay still transitions
        let neg_partial = vec![spec("height", 200.0, -50.0)];
        assert!(find_transition(&neg_partial, "height").is_some());
    }
}
