//! Cascade slot filling, value lookup/caching, and computed-style post-processing.

use std::collections::HashMap;
use std::sync::Arc;

use crate::border::{border_has_line, used_border_width};
use crate::computed::ComputedStyle;
use crate::element::El;
use crate::fxhash::FxHashMap;
use crate::inline;
use crate::layers::UNLAYERED;
use crate::lengths::LenCtx;
use crate::properties::{self, InlineFontSize, Prop, Spec, Wide};
use crate::shorthands::{self, DeclValue, Declaration};
use crate::text;
use crate::types::*;

use super::vars::{has_env, resolve_custom_properties, substitute, substitute_env};
use super::{ActiveRule, Expansion, Match, StyleResolver};

const EMPTY: i64 = i64::MIN;

/// Per-element cascade state shared by the lookups of one `compute`.
struct Cascade<'a> {
    slots: Vec<i64>,
    /// The slots hold inline-logical declarations at their rtl side.
    flipped: bool,
    matched: &'a [Match],
    layered_important: &'a [Match],
    hints_count: usize,
    local: &'a [Declaration],
    declared: HashMap<String, String>,
    /// Raw pending shorthand value -> expansion (after var substitution).
    pending_local: FxHashMap<String, (&'static str, Expansion)>,
}

impl Cascade<'_> {
    /// The declaration that won `p` is `!important`.
    fn is_important(&self, p: Prop, decls: &[Declaration]) -> bool {
        match self.slots[p.idx()] {
            EMPTY => false,
            i if i >= 0 => decls[i as usize].important,
            i => self.local[(-i - 1) as usize].important,
        }
    }
}

/// What one cascade gives.
pub(super) struct Computed {
    pub style: ComputedStyle,
    pub size_need: SizeNeed,
}

/// Which inline font sizes the style of an element depends on. It is the same for every size of the same rules.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) enum SizeNeed {
    Never,
    /// `em` and percentages: the element's `medium` is another one than its parent's.
    Relative,
    Always,
}

impl SizeNeed {
    pub fn of(self, size: Option<InlineFontSize>) -> bool {
        match self {
            SizeNeed::Never => false,
            SizeNeed::Relative => matches!(size, Some(InlineFontSize::Em(_))),
            SizeNeed::Always => size.is_some(),
        }
    }
}

const HINT_LAYER: u32 = u32::MAX - 1;

const TEXT_INPUT_TYPES: [&str; 8] = ["", "text", "search", "email", "url", "tel", "password", "number"];
const FORM_CONTROL_TYPES: [&str; 6] = ["checkbox", "range", "date", "time", "datetime-local", "color"];

const AUTHOR_PAINT_PROPS: [Prop; 18] = [
    Prop::BackgroundColor,
    Prop::BackgroundImage,
    Prop::BorderTopWidth,
    Prop::BorderRightWidth,
    Prop::BorderBottomWidth,
    Prop::BorderLeftWidth,
    Prop::BorderTopStyle,
    Prop::BorderRightStyle,
    Prop::BorderBottomStyle,
    Prop::BorderLeftStyle,
    Prop::BorderTopColor,
    Prop::BorderRightColor,
    Prop::BorderBottomColor,
    Prop::BorderLeftColor,
    Prop::BorderTopLeftRadius,
    Prop::BorderTopRightRadius,
    Prop::BorderBottomRightRadius,
    Prop::BorderBottomLeftRadius,
];

/// Form controls with a native counterpart: push buttons, single-line text fields and the
/// system form controls. Every other element keeps the initial `true`, which only controls read.
pub(super) fn has_native_control<E: CssElement>(e: &El<E>) -> bool {
    match e.tag() {
        "textarea" => false,
        "input" => {
            let ty = e.attribute("type").map(|t| text::lower(&t)).unwrap_or_else(|| "text".to_owned());
            TEXT_INPUT_TYPES.contains(&ty.as_str()) || FORM_CONTROL_TYPES.contains(&ty.as_str())
        }
        _ => true,
    }
}

/// The used width of each side in place of the specified one.
fn zero_unpainted_border_widths(style: &Edges<String>, width: &mut Edges<f64>) {
    for (style, width) in [
        (&style.top, &mut width.top),
        (&style.right, &mut width.right),
        (&style.bottom, &mut width.bottom),
        (&style.left, &mut width.left),
    ] {
        *width = used_border_width(border_has_line(style), || *width);
    }
}

/// Blockifies `display` for root, flex/grid items, and absolutely/fixed positioned boxes.
fn blockify_display(display: CssDisplay, blockify: bool) -> CssDisplay {
    if !blockify {
        return display;
    }
    match display {
        CssDisplay::Inline | CssDisplay::InlineBlock => CssDisplay::Block,
        CssDisplay::InlineFlex => CssDisplay::Flex,
        CssDisplay::InlineGrid => CssDisplay::Grid,
        d => d,
    }
}

/// CSS Overflow 3: combining `visible`/`clip` on one axis with a scroll container on the other
/// turns `visible` into `auto` and `clip` into `hidden`.
fn normalize_overflow_pair(x: CssOverflow, y: CssOverflow) -> (CssOverflow, CssOverflow) {
    if x == y {
        return (x, y);
    }
    fn fix(o: CssOverflow) -> CssOverflow {
        match o {
            CssOverflow::Visible => CssOverflow::Auto,
            CssOverflow::Clip => CssOverflow::Hidden,
            o => o,
        }
    }
    let xv = x == CssOverflow::Visible || x == CssOverflow::Clip;
    let yv = y == CssOverflow::Visible || y == CssOverflow::Clip;
    if xv != yv {
        if xv { (fix(x), y) } else { (x, fix(y)) }
    } else {
        (x, y)
    }
}

impl StyleResolver {
    pub(super) fn compute<E: CssElement>(
        &self,
        el: &El<E>,
        inline: &[Declaration],
        font_size: Option<InlineFontSize>,
        parent: Option<&ComputedStyle>,
    ) -> ComputedStyle {
        self.compute_matched(el, self.matched_rules(el), inline, font_size, parent, false).style
    }

    /// `font_size` takes the place of every `font-size` that is not `!important`.
    /// `pseudo`: the style of a pseudo-element of `el` (no presentation hints, no control).
    pub(super) fn compute_matched<E: CssElement>(
        &self,
        el: &El<E>,
        matched: Vec<Match>,
        inline: &[Declaration],
        font_size: Option<InlineFontSize>,
        parent: Option<&ComputedStyle>,
        pseudo: bool,
    ) -> Computed {
        self.count(|c| c.computes += 1);
        // Slot value: >= 0 index into `decls`; < 0 is -(i + 1) into `local` (hints + inline).
        let mut slots = vec![EMPTY; Prop::COUNT];
        // Ordered (first-declared first) so custom-property resolution is deterministic.
        let mut custom_stack: Vec<(String, bool, u32, String)> = Vec::new();
        let mut local: Vec<Declaration> = Vec::new();
        if !pseudo {
            inline::presentation_hints(el, &mut local);
        }
        let hints_count = local.len();
        local.extend(inline.iter().cloned());

        fn set_custom(stack: &mut Vec<(String, bool, u32, String)>, k: &str, v: &str, is_ua: bool, layer: u32) {
            match text::lower(text::trim(v)).as_str() {
                "revert" => stack.retain(|(n, ua, _, _)| n != k || *ua != is_ua),
                "revert-layer" => stack.retain(|(n, ua, lr, _)| n != k || *ua != is_ua || *lr != layer),
                _ => stack.push((k.to_owned(), is_ua, layer, v.to_owned())),
            }
        }
        // Layered author `!important` rules apply in reverse layer order (CSS Cascade 5 §6.4).
        let mut layered_important: Vec<Match> =
            matched.iter().copied().filter(|m| !m.user_agent && m.layer_rank != UNLAYERED).collect();
        layered_important.sort_by(|a, b| {
            b.layer_rank.cmp(&a.layer_rank).then(a.specificity.cmp(&b.specificity)).then(a.rule.cmp(&b.rule))
        });

        // `flip`: inline-logical declarations set their rtl side (`Prop::flipped_inline`).
        let apply_rule = |slots: &mut Vec<i64>,
                          customs: &mut Vec<(String, bool, u32, String)>,
                          r: &ActiveRule,
                          is_ua: bool,
                          important: bool,
                          flip: bool| {
            for i in r.start..r.end {
                let d = &self.decls[i];
                if d.important == important {
                    if let Some(p) = d.prop {
                        let p = if flip && d.inline_logical { p.flipped_inline() } else { p };
                        slots[p.idx()] = i as i64;
                    } else if let Some(c) = &d.custom {
                        set_custom(customs, c, &d.custom_value, is_ua, r.layer_rank);
                    }
                }
            }
        };
        let apply_local = |slots: &mut Vec<i64>,
                           customs: &mut Vec<(String, bool, u32, String)>,
                           start: usize,
                           end: usize,
                           layer: u32,
                           important: bool,
                           flip: bool| {
            for (i, d) in local.iter().enumerate().take(end).skip(start) {
                if d.important == important {
                    if let Some(p) = d.prop {
                        let p = if flip && d.inline_logical { p.flipped_inline() } else { p };
                        slots[p.idx()] = -(i as i64 + 1);
                    } else if let Some(c) = &d.custom {
                        set_custom(customs, c, &d.custom_value, false, layer);
                    }
                }
            }
        };
        let local_count = local.len();
        let fill = |slots: &mut Vec<i64>, customs: &mut Vec<(String, bool, u32, String)>, flip: bool| {
            for m in matched.iter().filter(|m| m.user_agent) {
                apply_rule(slots, customs, &self.rules[m.rule], true, false, flip);
            }
            if hints_count > 0 {
                apply_local(slots, customs, 0, hints_count, HINT_LAYER, false, flip);
            }
            for m in matched.iter().filter(|m| !m.user_agent) {
                apply_rule(slots, customs, &self.rules[m.rule], false, false, flip);
            }
            if !inline.is_empty() {
                apply_local(slots, customs, hints_count, local_count, UNLAYERED, false, flip);
            }
            for m in matched.iter().filter(|m| !m.user_agent && m.layer_rank == UNLAYERED) {
                apply_rule(slots, customs, &self.rules[m.rule], false, true, flip);
            }
            for m in &layered_important {
                apply_rule(slots, customs, &self.rules[m.rule], false, true, flip);
            }
            if !inline.is_empty() {
                apply_local(slots, customs, hints_count, local_count, UNLAYERED, true, flip);
            }
            for m in matched.iter().filter(|m| m.user_agent) {
                apply_rule(slots, customs, &self.rules[m.rule], true, true, flip);
            }
        };
        fill(&mut slots, &mut custom_stack, false);
        let mut customs: Vec<(String, String)> = Vec::new();
        for (k, _, _, v) in custom_stack {
            if let Some(e) = customs.iter_mut().find(|(n, _)| n == &k) {
                e.1 = v;
            } else {
                customs.push((k, v));
            }
        }

        // Custom properties (including CSS Properties & Values `@property` inheritance/initial-value).
        let has_reg = !self.registered_properties.is_empty();
        let custom: Arc<HashMap<String, String>> = match parent {
            Some(p) if customs.is_empty() && !has_reg => p.custom_properties.clone(),
            _ => {
                let mut c: HashMap<String, String> =
                    parent.map(|p| (*p.custom_properties).clone()).unwrap_or_default();
                if has_reg {
                    crate::registered_props::prepare_inherited_customs(&self.registered_properties, &mut c);
                }
                if !customs.is_empty() {
                    let reg_fallbacks: Vec<(String, Option<String>)> = if has_reg {
                        customs
                            .iter()
                            .filter(|(k, _)| self.registered_properties.contains_key(k))
                            .map(|(k, _)| (k.clone(), c.get(k).cloned()))
                            .collect()
                    } else {
                        Vec::new()
                    };
                    resolve_custom_properties(&customs, &mut c);
                    if has_reg {
                        crate::registered_props::restore_registered_initials(&self.registered_properties, &customs, &mut c);
                        crate::registered_props::validate_registered_customs(
                            &self.registered_properties,
                            &reg_fallbacks,
                            &mut c,
                        );
                    }
                }
                Arc::new(c)
            }
        };

        let parent_style: &ComputedStyle = parent.unwrap_or(&self.initial);
        let mut s = self.initial.clone();
        if let Some(p) = parent {
            s.inherit_from(p);
        }
        s.custom_properties = custom.clone();
        let is_root = parent.is_none();
        let rem_base = if is_root { self.environment.root_font_size } else { self.html_style().font_size };

        let mut cx = Cascade {
            slots,
            flipped: false,
            matched: &matched,
            layered_important: &layered_important,
            hints_count,
            local: &local,
            declared: HashMap::new(),
            pending_local: FxHashMap::default(),
        };

        // `direction` first: which physical side an inline-logical declaration sets depends on
        // the element's own direction (css-logical-1), so in an rtl element the slots are
        // filled again with those declarations flipped (cascade order is kept: the last
        // declaration of a physical side wins, whichever name set it).
        if let Some(sp) = self.spec_for(&mut cx, Prop::Direction, &custom) {
            self.apply_early(Prop::Direction, &sp, &mut s, parent_style, rem_base);
        }
        if s.rtl() {
            let logical = |d: &Declaration| d.inline_logical;
            let any = local.iter().any(logical)
                || matched.iter().any(|m| {
                    let r = &self.rules[m.rule];
                    self.decls[r.start..r.end].iter().any(logical)
                });
            if any {
                let mut slots = vec![EMPTY; Prop::COUNT];
                let mut ignored = Vec::new();
                fill(&mut slots, &mut ignored, true);
                cx.slots = slots;
                cx.flipped = true;
            }
        }

        // Phase 1: color-scheme, font-family, font-size, color.
        for p in [Prop::ColorScheme, Prop::FontFamily, Prop::FontSize, Prop::Color] {
            let Some(sp) = self.spec_for(&mut cx, p, &custom) else { continue };
            self.apply_early(p, &sp, &mut s, parent_style, rem_base);
        }
        let is_mono = |s: &ComputedStyle| s.font_family.len() == 1 && s.font_family[0] == "monospace";
        let mono = is_mono(&s);
        // A size relative to `medium` is another one than the parent's `medium` gives.
        let other_medium = mono != is_mono(parent_style);
        let medium = self.environment.root_font_size * if mono { 13.0 / 16.0 } else { 1.0 };
        let from_medium = |s: &mut ComputedStyle| {
            if let Some(f) = s.font_size_keyword_factor {
                s.font_size = crate::properties::keyword_font_size(f, medium);
            }
        };
        from_medium(&mut s);
        // An inline size is in the cascade before any other value needs it, and loses to `!important` only.
        let sheet_size = (s.font_size, s.font_size_keyword_factor);
        let important_size = cx.is_important(Prop::FontSize, &self.decls);
        if let Some(size) = font_size {
            if !important_size {
                self.apply_early(Prop::FontSize, &size.spec(), &mut s, parent_style, rem_base);
                if other_medium {
                    from_medium(&mut s);
                }
            }
            s.has_inline_font_size = true;
        }
        s.border_color = Edges::all(s.color);
        // rem on the root element (except for its own font-size) is its own computed font-size.
        let ctx = LenCtx::new(
            s.font_size,
            if is_root { s.font_size } else { rem_base },
            self.environment.viewport_width,
            self.environment.viewport_height,
        );

        // Phase 2: everything else.
        for &p in Prop::late() {
            let Some(sp) = self.spec_for(&mut cx, p, &custom) else { continue };
            self.apply_late(p, &sp, &mut s, parent_style, &ctx);
        }

        if !s.motion_raw.is_empty() {
            self.resolve_motion(&mut s, &ctx, &custom);
        }

        // Post-processing.
        s.border_width_specified = s.border_width;
        zero_unpainted_border_widths(&s.border_style, &mut s.border_width);
        s.snap_line_widths(self.environment.line_width_scale);

        // A clamped vertical `-webkit-box` is a block container (Chromium computes
        // `flow-root` / `inline-block`).
        if s.line_clamp_active().is_some() {
            s.display = match s.display {
                CssDisplay::InlineFlex => CssDisplay::InlineBlock,
                CssDisplay::Flex => CssDisplay::Block,
                d => d,
            };
        }
        let parent_is_flex_or_grid = parent.is_some_and(|p| {
            matches!(p.display, CssDisplay::Flex | CssDisplay::InlineFlex | CssDisplay::Grid | CssDisplay::InlineGrid)
        });
        s.display = blockify_display(
            s.display,
            is_root
                || parent_is_flex_or_grid
                || s.position == CssPosition::Absolute
                || s.position == CssPosition::Fixed,
        );
        (s.overflow_x, s.overflow_y) = normalize_overflow_pair(s.overflow_x, s.overflow_y);

        let atomic = matches!(s.display, CssDisplay::InlineBlock | CssDisplay::InlineFlex | CssDisplay::InlineGrid)
            || s.position == CssPosition::Absolute
            || s.position == CssPosition::Fixed;
        let inherit_decorations = parent.is_some() && !atomic;
        s.underline_in_effect = s.text_decoration_underline || (inherit_decorations && parent_style.underline_in_effect);
        s.line_through_in_effect =
            s.text_decoration_line_through || (inherit_decorations && parent_style.line_through_in_effect);

        // Native control appearance: an author's `appearance` decides; otherwise any author box
        // paint (background, border, radius) makes the control the author's, as in WebKit.
        let authored = |p: Prop| -> bool {
            let idx = cx.slots[p.idx()];
            if idx == EMPTY {
                return false;
            }
            if idx >= 0 { !self.decl_user_agent[idx as usize] } else { (-idx - 1) as usize >= hints_count }
        };
        if pseudo || !has_native_control(el) {
            // No platform counterpart the hosts can show: the box is drawn like any other element.
            s.native_appearance = false;
        } else if authored(Prop::Appearance) {
            s.native_appearance = s.appearance == CssAppearance::Auto;
        } else {
            s.native_appearance = !AUTHOR_PAINT_PROPS.iter().any(|&p| authored(p));
        }

        // Initial `background-*` longhands emitted by every `background` shorthand reset are not
        // worth keeping in `declared`: styles with initial values keep their compact bytes.
        if cx.declared.get("background-clip").is_some_and(|v| v == "border-box") {
            cx.declared.remove("background-clip");
        }
        if cx.declared.get("background-position").is_some_and(|v| v == "0% 0%") {
            cx.declared.remove("background-position");
        }
        if cx.declared.get("background-size").is_some_and(|v| v == "auto") {
            cx.declared.remove("background-size");
        }
        if cx.declared.get("background-repeat").is_some_and(|v| v == "repeat") {
            cx.declared.remove("background-repeat");
        }
        s.declared = std::mem::take(&mut cx.declared).into();
        s.normalize_rare();
        let size_need = if ctx.em_was_read() || important_size {
            SizeNeed::Always
        } else if other_medium {
            SizeNeed::Relative
        } else {
            SizeNeed::Never
        };
        // Then only the caller has to know the inline size, and the style can be shared.
        if s.has_inline_font_size && !size_need.of(font_size) {
            (s.font_size, s.font_size_keyword_factor) = sheet_size;
            s.has_inline_font_size = false;
        }
        Computed { style: s, size_need }
    }

    // Check after var() substitution so custom properties and fallbacks count only when used.
    pub(super) fn substitute_value(&self, value: &str, custom: &HashMap<String, String>) -> Option<String> {
        let v = substitute(value, &|n| custom.get(n).cloned())?;
        if !has_env(v.as_bytes()) {
            return Some(v);
        }
        self.read_safe_area.set(true);
        substitute_env(&v, &self.environment.safe_area)
    }

    fn eval_slot(
        &self,
        cx: &mut Cascade<'_>,
        idx: i64,
        p: Prop,
        custom: &HashMap<String, String>,
    ) -> (Option<Spec>, Option<String>) {
        let decl = if idx >= 0 { &self.decls[idx as usize] } else { &cx.local[(-idx - 1) as usize] };
        // The longhand a flipped inline-logical shorthand expanded it as (its ltr side).
        let expanded_as = if cx.flipped && decl.inline_logical { p.flipped_inline() } else { p };
        match &decl.value {
            DeclValue::Spec(sp, raw) => (Some(sp.clone()), Some(raw.clone())),
            DeclValue::Unresolved(raw) => {
                let Some(sub) = self.substitute_value(raw, custom) else {
                    return (Some(Spec::Wide(Wide::Unset)), Some("unset".to_owned()));
                };
                let sp = self.parse_cached(p, &sub);
                (Some(sp.unwrap_or(Spec::Wide(Wide::Unset))), Some(sub))
            }
            DeclValue::Pending { shorthand, raw } => {
                let fresh = match cx.pending_local.get(raw) {
                    Some((sh, _)) => sh != shorthand,
                    None => true,
                };
                if fresh {
                    let map = match self.substitute_value(raw, custom) {
                        Some(sub) => self.expand_cached(shorthand, &sub),
                        None => Arc::new(Vec::new()),
                    };
                    cx.pending_local.insert(raw.clone(), (shorthand, map));
                }
                let map = cx.pending_local[raw].1.clone();
                let Some((_, v, sp)) = map.iter().rev().find(|(lp, _, _)| *lp == expanded_as) else {
                    // An invalid `background` resets its omitted sub-properties without retaining
                    // synthetic initial entries in `declared`.
                    if matches!(
                        p,
                        Prop::BackgroundPosition
                            | Prop::BackgroundSize
                            | Prop::BackgroundRepeat
                            | Prop::BackgroundClip
                    ) {
                        return (Some(Spec::Wide(Wide::Unset)), None);
                    }
                    return (Some(Spec::Wide(Wide::Unset)), Some("unset".to_owned()));
                };
                (Some(sp.clone().unwrap_or(Spec::Wide(Wide::Unset))), Some(v.clone()))
            }
        }
    }

    /// Replays declarations for one property `p` in exact cascade order to resolve CSS Cascade 5
    /// `revert` (origin rollback) and `revert-layer` (layer rollback), including chained reverts.
    fn resolve_revert(&self, cx: &mut Cascade<'_>, p: Prop, custom: &HashMap<String, String>) -> Option<Spec> {
        let mut stack: Vec<(i64, bool, u32)> = Vec::new();
        let flip = cx.flipped;
        let push_rule = |stack: &mut Vec<(i64, bool, u32)>, r: &ActiveRule, is_ua: bool, important: bool| {
            for i in r.start..r.end {
                let d = &self.decls[i];
                if d.important == important
                    && let Some(dp) = d.prop
                {
                    let eff = if flip && d.inline_logical { dp.flipped_inline() } else { dp };
                    if eff == p {
                        stack.push((i as i64, is_ua, r.layer_rank));
                    }
                }
            }
        };
        let push_local = |stack: &mut Vec<(i64, bool, u32)>, start: usize, end: usize, layer: u32, important: bool| {
            for (i, d) in cx.local.iter().enumerate().take(end).skip(start) {
                if d.important == important
                    && let Some(dp) = d.prop
                {
                    let eff = if flip && d.inline_logical { dp.flipped_inline() } else { dp };
                    if eff == p {
                        stack.push((-(i as i64 + 1), false, layer));
                    }
                }
            }
        };

        let local_len = cx.local.len();
        for m in cx.matched.iter().filter(|m| m.user_agent) {
            push_rule(&mut stack, &self.rules[m.rule], true, false);
        }
        if cx.hints_count > 0 {
            push_local(&mut stack, 0, cx.hints_count, HINT_LAYER, false);
        }
        for m in cx.matched.iter().filter(|m| !m.user_agent) {
            push_rule(&mut stack, &self.rules[m.rule], false, false);
        }
        if cx.hints_count < local_len {
            push_local(&mut stack, cx.hints_count, local_len, UNLAYERED, false);
        }
        for m in cx.matched.iter().filter(|m| !m.user_agent && m.layer_rank == UNLAYERED) {
            push_rule(&mut stack, &self.rules[m.rule], false, true);
        }
        for m in cx.layered_important {
            push_rule(&mut stack, &self.rules[m.rule], false, true);
        }
        if cx.hints_count < local_len {
            push_local(&mut stack, cx.hints_count, local_len, UNLAYERED, true);
        }
        for m in cx.matched.iter().filter(|m| m.user_agent) {
            push_rule(&mut stack, &self.rules[m.rule], true, true);
        }

        while let Some((slot_idx, is_ua, layer_rank)) = stack.pop() {
            let (sp, raw) = self.eval_slot(cx, slot_idx, p, custom);
            match sp {
                Some(Spec::Wide(Wide::Revert)) => {
                    stack.retain(|&(_, ua, _)| ua != is_ua);
                }
                Some(Spec::Wide(Wide::RevertLayer)) => {
                    stack.retain(|&(_, ua, lr)| ua != is_ua || lr != layer_rank);
                }
                other => {
                    cx.slots[p.idx()] = slot_idx;
                    if let Some(r) = raw {
                        cx.declared.insert(p.name().to_owned(), r);
                    }
                    return other;
                }
            }
        }
        cx.slots[p.idx()] = EMPTY;
        cx.declared.insert(p.name().to_owned(), "unset".to_owned());
        Some(Spec::Wide(Wide::Unset))
    }

    fn spec_for(&self, cx: &mut Cascade<'_>, p: Prop, custom: &HashMap<String, String>) -> Option<Spec> {
        let idx = cx.slots[p.idx()];
        if idx == EMPTY {
            return None;
        }
        let (sp, raw) = self.eval_slot(cx, idx, p, custom);
        if matches!(sp, Some(Spec::Wide(Wide::Revert | Wide::RevertLayer))) {
            return self.resolve_revert(cx, p, custom);
        }
        if let Some(r) = raw {
            cx.declared.insert(p.name().to_owned(), r);
        }
        sp
    }

    fn parse_cached(&self, p: Prop, value: &str) -> Option<Spec> {
        let key = (p.idx(), value.to_owned());
        if let Some(hit) = self.parse_cache.borrow().get(&key) {
            return hit.clone();
        }
        let spec = properties::parse(p, value);
        let mut cache = self.parse_cache.borrow_mut();
        if cache.len() > 4096 {
            cache.clear();
        }
        cache.insert(key, spec.clone());
        spec
    }

    fn expand_cached(&self, shorthand: &str, value: &str) -> Expansion {
        let key = format!("{shorthand}\u{0}{value}");
        if let Some(hit) = self.expand_cache.borrow().get(&key) {
            return hit.clone();
        }
        let mut map: Vec<(Prop, String, Option<Spec>)> = Vec::new();
        if let Some(exp) = shorthands::expand(shorthand, value) {
            for (lp, v) in exp {
                let sp = properties::parse(lp, &v);
                map.push((lp, v, sp));
            }
        }
        let map = Arc::new(map);
        let mut cache = self.expand_cache.borrow_mut();
        if cache.len() > 2048 {
            cache.clear();
        }
        cache.insert(key, map.clone());
        map
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn post_processing_helpers_follow_css_rules() {
        let styles = Edges {
            top: "none".into(),
            right: "hidden".into(),
            bottom: "solid".into(),
            left: "dashed".into(),
        };
        let mut widths = Edges::all(4.0);
        zero_unpainted_border_widths(&styles, &mut widths);
        assert_eq!(widths, Edges { top: 0.0, right: 0.0, bottom: 4.0, left: 4.0 });

        assert_eq!(blockify_display(CssDisplay::Inline, true), CssDisplay::Block);
        assert_eq!(blockify_display(CssDisplay::InlineBlock, true), CssDisplay::Block);
        assert_eq!(blockify_display(CssDisplay::InlineFlex, true), CssDisplay::Flex);
        assert_eq!(blockify_display(CssDisplay::InlineGrid, true), CssDisplay::Grid);
        assert_eq!(blockify_display(CssDisplay::Inline, false), CssDisplay::Inline);

        assert_eq!(normalize_overflow_pair(CssOverflow::Visible, CssOverflow::Hidden), (CssOverflow::Auto, CssOverflow::Hidden));
        assert_eq!(normalize_overflow_pair(CssOverflow::Scroll, CssOverflow::Clip), (CssOverflow::Scroll, CssOverflow::Hidden));
        assert_eq!(normalize_overflow_pair(CssOverflow::Visible, CssOverflow::Clip), (CssOverflow::Visible, CssOverflow::Clip));
    }
}
