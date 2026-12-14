//! Zero-clone bridge between `bake-core`'s mutable `Node` tree and `bake-css`'s `StyleResolver`.
//!
//! When a document has NO author stylesheets (e.g. pure React Native direct-style screens),
//! this module is completely bypassed with zero cost. When author stylesheets are loaded
//! (Tailwind, shadcn, CSS files), `bake-css` computes full cascaded styles (selectors,
//! specificity, media queries, CSS variables, `:hover`/`:focus`, dark mode) and merges them
//! beneath `Node.style` so inline `style` objects/arrays ALWAYS take precedence.

mod svg;

use std::borrow::Cow;
use std::sync::Arc;

use bake_css::{
    background_url, ColorScheme, ComputedStyle as CssComputed, CssAlign, CssBackgroundSize,
    CssBackgroundClip, CssBoxSizing, CssDirection, CssDisplay, CssElement, CssFilterOp, CssFlexBasis,
    CssFlexDirection, CssFlexWrap, CssGridAutoFlow, CssLineHeight, CssObjectFit, CssOverflow,
    CssOverflowWrap, CssPointerEvents, CssPosition, CssTextAlign, CssTextOverflow,
    CssTextTransform, CssTouchAction, CssVisibility, CssWhiteSpace, CssWordBreak, ElementState,
    GridTrack, Length, LinearGradient, MediaEnvironment, PseudoElement, Rgba, SafeAreaInsets,
    StyleResolver, StyleSheet, TransformOp,
};

use crate::node::Node;
use crate::sticky::{
    POSITION_ABSOLUTE, POSITION_FIXED, POSITION_RELATIVE, POSITION_STATIC, POSITION_STICKY,
};
use crate::style::{
    AppliedBgImageSpec, Dim, GradientSpec, InheritedStyle, ShadowSpec, StyleComputed,
    StyleSpecified, Transform2D,
};
use crate::style_keys::{StyleKey, UNIT_PERCENT, UNIT_POINT};
use crate::tags::{
    Tag, DISPLAY_BLOCK, DISPLAY_CONTENTS, DISPLAY_FLEX, DISPLAY_GRID, DISPLAY_INLINE,
    DISPLAY_INLINE_BLOCK, DISPLAY_INLINE_FLEX, DISPLAY_NONE,
};

/// Cheap, zero-copy `CssElement` handle wrapping a `*const Node` pointer.
#[derive(Clone, Copy)]
pub struct NodeCssHandle(pub *const Node);

impl CssElement for NodeCssHandle {
    fn tag(&self) -> &str {
        unsafe {
            let n = &*self.0;
            if n.kind == Tag::Text && n.get_attr("data-bake-text").is_some() {
                "#text"
            } else {
                n.kind.css_tag_name()
            }
        }
    }

    fn id(&self) -> Option<&str> {
        unsafe { (*self.0).id.as_deref() }
    }

    fn classes(&self) -> &[String] {
        unsafe { &(*self.0).classes }
    }

    fn attribute(&self, name: &str) -> Option<Cow<'_, str>> {
        unsafe {
            let n = &*self.0;
            if name.eq_ignore_ascii_case("id") {
                return n.id.as_deref().map(Cow::Borrowed);
            }
            if name.eq_ignore_ascii_case("class") {
                if n.classes.is_empty() {
                    return None;
                }
                return Some(Cow::Owned(n.classes.join(" ")));
            }
            n.get_attr(name).map(Cow::Borrowed)
        }
    }

    fn parent(&self) -> Option<Self> {
        unsafe {
            let p = (*self.0).parent;
            if p.is_null() || (*p).is_root {
                None
            } else {
                Some(NodeCssHandle(p))
            }
        }
    }

    fn first_child(&self) -> Option<Self> {
        unsafe {
            (*self.0)
                .children
                .iter()
                .copied()
                .find(|&c| !(*c).is_generated())
                .map(|c| NodeCssHandle(c))
        }
    }

    fn previous_sibling(&self) -> Option<Self> {
        unsafe {
            let p = (*self.0).parent;
            if p.is_null() {
                return None;
            }
            let kids = &(*p).children;
            let pos = kids.iter().position(|&c| c as *const Node == self.0)?;
            kids[..pos]
                .iter()
                .rev()
                .copied()
                .find(|&c| !(*c).is_generated())
                .map(|c| NodeCssHandle(c))
        }
    }

    fn next_sibling(&self) -> Option<Self> {
        unsafe {
            let p = (*self.0).parent;
            if p.is_null() {
                return None;
            }
            let kids = &(*p).children;
            let pos = kids.iter().position(|&c| c as *const Node == self.0)?;
            kids[pos + 1..]
                .iter()
                .copied()
                .find(|&c| !(*c).is_generated())
                .map(|c| NodeCssHandle(c))
        }
    }

    fn state(&self) -> ElementState {
        unsafe { (*self.0).element_state }
    }

    fn container_query_size(&self, name: Option<&str>) -> Option<(f64, f64, bool)> {
        unsafe {
            let mut cur = (*self.0).parent;
            while !cur.is_null() {
                if let Some(css) = (*cur).css_computed.as_deref() {
                    let ct = css.c1.container_type;
                    if ct != bake_css::CssContainerType::Normal {
                        let name_ok = match name {
                            None => true,
                            Some(want) => css.c1.container_name.iter().any(|n| n == want),
                        };
                        if name_ok {
                            return (*cur).container_size.map(|(w, h)| {
                                (w as f64, h as f64, ct == bake_css::CssContainerType::Size)
                            });
                        }
                    }
                }
                cur = (*cur).parent;
            }
            None
        }
    }
}

/// One author stylesheet, in cascade order. A keyed sheet (`CssEngine::set_stylesheet`) is
/// replaced or removed in place under its key; `raw` is its trimmed source text.
struct SheetEntry {
    key: Option<String>,
    raw: String,
    sheet: StyleSheet,
}

impl SheetEntry {
    fn new(key: Option<&str>, trimmed: &str) -> Self {
        Self { key: key.map(str::to_owned), raw: trimmed.to_owned(), sheet: StyleSheet::new(trimmed) }
    }
}

/// Manages author stylesheets and the lazily rebuilt `bake-css` `StyleResolver`.
pub struct CssEngine {
    sheets: Vec<SheetEntry>,
    has_style_attrs: bool,
    relational_keys_stale: bool,
    resolver: Option<StyleResolver>,
    root_style: Option<Arc<CssComputed>>,
    env: MediaEnvironment,
    modal_resolver: Option<StyleResolver>,
    modal_root_style: Option<Arc<CssComputed>>,
    modal_env: Option<MediaEnvironment>,
}

impl Default for CssEngine {
    fn default() -> Self {
        Self::new()
    }
}

impl CssEngine {
    pub fn new() -> Self {
        Self {
            sheets: Vec::new(),
            has_style_attrs: false,
            relational_keys_stale: false,
            resolver: None,
            root_style: None,
            env: MediaEnvironment::new(ColorScheme::Light, 0.0, 0.0),
            modal_resolver: None,
            modal_root_style: None,
            modal_env: None,
        }
    }

    pub fn is_empty(&self) -> bool {
        self.sheets.is_empty()
    }

    pub fn set_environment(&mut self, w: f32, h: f32, dark: bool, dpr: f32) -> bool {
        let scheme = if dark { ColorScheme::Dark } else { ColorScheme::Light };
        let changed = (self.env.viewport_width - w as f64).abs() > 0.5
            || (self.env.viewport_height - h as f64).abs() > 0.5
            || self.env.color_scheme != scheme
            || (self.env.device_pixel_ratio - dpr as f64).abs() > 0.01;
        if changed {
            self.env.viewport_width = w as f64;
            self.env.viewport_height = h as f64;
            self.env.color_scheme = scheme;
            self.env.device_pixel_ratio = dpr as f64;
            self.invalidate_resolvers();
        }
        changed
    }

    /// Returns whether the new insets invalidate computed styles.
    pub fn set_safe_area(&mut self, top: f32, right: f32, bottom: f32, left: f32) -> bool {
        let next = SafeAreaInsets {
            top: top as f64,
            right: right as f64,
            bottom: bottom as f64,
            left: left as f64,
        };
        let changed = (self.env.safe_area.top - next.top).abs() > 0.01
            || (self.env.safe_area.right - next.right).abs() > 0.01
            || (self.env.safe_area.bottom - next.bottom).abs() > 0.01
            || (self.env.safe_area.left - next.left).abs() > 0.01;
        if changed {
            self.env.safe_area = next;
            // Window attachment can supply the first nonzero insets after layout. Keep
            // styles that never read them, but let future matches see the new values.
            if self.modal_resolver.is_none() && !self.resolver.as_ref().is_some_and(StyleResolver::reads_safe_area) {
                if let Some(resolver) = self.resolver.as_mut() {
                    resolver.environment.safe_area = next;
                }
                return false;
            }
            self.invalidate_resolvers();
        }
        changed
    }

    /// Append an unkeyed stylesheet unless its text is already loaded. Text a keyed sheet holds
    /// stays that sheet's alone: a sheet that repeats it (a baked frame embeds `app.css` before
    /// its own scoped rules) adds only the rest, so replacing the keyed sheet replaces every
    /// copy of its rules. Returns whether anything was added.
    pub fn add_stylesheet(&mut self, css: &str) -> bool {
        let trimmed = css.trim();
        if trimmed.is_empty() || self.sheets.iter().any(|existing| existing.raw.contains(trimmed)) {
            return false;
        }
        let mut rest = std::borrow::Cow::Borrowed(trimmed);
        for keyed in self.sheets.iter().filter(|s| s.key.is_some()) {
            if rest.contains(keyed.raw.as_str()) {
                rest = std::borrow::Cow::Owned(rest.replacen(keyed.raw.as_str(), "", 1));
            }
        }
        let rest = rest.trim();
        if rest.is_empty() {
            return false;
        }
        self.sheets.push(SheetEntry::new(None, rest));
        self.stylesheets_changed();
        true
    }

    pub fn replace_stylesheet(&mut self, css: &str) {
        self.sheets.clear();
        let trimmed = css.trim();
        if !trimmed.is_empty() {
            self.sheets.push(SheetEntry::new(None, trimmed));
        }
        self.stylesheets_changed();
    }

    /// Set the stylesheet named `key` to `css`: a new key appends, a known key is replaced where
    /// it stands in the cascade order, and empty `css` removes it. Returns whether the
    /// stylesheets changed.
    pub fn set_stylesheet(&mut self, key: &str, css: &str) -> bool {
        let trimmed = css.trim();
        match self.sheets.iter().position(|s| s.key.as_deref() == Some(key)) {
            Some(at) if trimmed.is_empty() => {
                self.sheets.remove(at);
            }
            Some(at) if self.sheets[at].raw == trimmed => return false,
            Some(at) => self.sheets[at] = SheetEntry::new(Some(key), trimmed),
            None if trimmed.is_empty() => return false,
            None => self.sheets.push(SheetEntry::new(Some(key), trimmed)),
        }
        self.stylesheets_changed();
        true
    }

    fn stylesheets_changed(&mut self) {
        self.relational_keys_stale = true;
        self.invalidate_resolvers();
    }

    fn sheet_refs(&self) -> Vec<&StyleSheet> {
        self.sheets.iter().map(|s| &s.sheet).collect()
    }

    /// Drop every resolver built from the stylesheets or the environment.
    fn invalidate_resolvers(&mut self) {
        self.resolver = None;
        self.root_style = None;
        self.invalidate_modal_resolver();
    }

    pub fn invalidate_modal_resolver(&mut self) {
        self.modal_resolver = None;
        self.modal_root_style = None;
        self.modal_env = None;
    }

    pub(crate) fn ensure_modal_resolver(&mut self, (w, h): (f32, f32), [top, right, bottom, left]: [f32; 4]) {
        if self.sheets.is_empty() && !self.has_style_attrs {
            return;
        }
        let mut env = self.env;
        env.viewport_width = w as f64;
        env.viewport_height = h as f64;
        env.safe_area = SafeAreaInsets {
            top: top as f64,
            right: right as f64,
            bottom: bottom as f64,
            left: left as f64,
        };
        if self.modal_resolver.is_some() && self.modal_env == Some(env) {
            return;
        }
        let refs = self.sheet_refs();
        let resolver = StyleResolver::new(&refs, env);
        let root = Arc::new(resolver.root_style().clone());
        self.modal_resolver = Some(resolver);
        self.modal_root_style = Some(root);
        self.modal_env = Some(env);
    }

    pub(crate) fn observe_inline_style(&mut self) {
        self.has_style_attrs = true;
    }

    pub fn ensure_resolver(&mut self) {
        if self.resolver.is_none() && (!self.sheets.is_empty() || self.has_style_attrs) {
            let refs = self.sheet_refs();
            let resolver = StyleResolver::new(&refs, self.env);
            let root = Arc::new(resolver.root_style().clone());
            self.resolver = Some(resolver);
            self.root_style = Some(root);
        }
    }

    /// A new set of sheets requires rebuilding relational keys before incremental invalidation.
    pub(crate) fn begin_invalidation(&mut self) -> Option<(&bake_css::InvalidationIndex, bool)> {
        let index = self.resolver.as_ref()?.invalidation();
        Some((index, std::mem::take(&mut self.relational_keys_stale)))
    }

    /// True when any active stylesheet rule is inside an `@container` block.
    pub fn has_container_queries(&self) -> bool {
        self.resolver.as_ref().is_some_and(|r| r.has_container_queries())
            || self.modal_resolver.as_ref().is_some_and(|r| r.has_container_queries())
    }

    /// Resolve a node's `bake-css` style under `parent_css` (using style-sharing when possible),
    /// including any inline `style="..."` attribute declarations (`background`, `background-image`, `--*`, etc.).
    pub fn resolve_node(
        &self,
        node: *const Node,
        parent_css: Option<&Arc<CssComputed>>,
    ) -> Option<Arc<CssComputed>> {
        self.resolve_node_ex(node, parent_css, false)
    }

    /// Resolve a node's `bake-css` style, optionally using the modal viewport / safe-area resolver.
    pub fn resolve_node_ex(
        &self,
        node: *const Node,
        parent_css: Option<&Arc<CssComputed>>,
        use_modal_env: bool,
    ) -> Option<Arc<CssComputed>> {
        let (resolver, root_style) = if use_modal_env && self.modal_resolver.is_some() {
            (self.modal_resolver.as_ref()?, self.modal_root_style.as_ref())
        } else {
            (self.resolver.as_ref()?, self.root_style.as_ref())
        };
        let parent = parent_css.or(root_style)?;
        let handle = NodeCssHandle(node);
        let inline_attr = unsafe { (*node).get_attr("style") };
        if let Some(style_str) = inline_attr {
            if !style_str.trim().is_empty() {
                let computed = resolver.resolve_style_attribute(&handle, style_str, Some(parent.as_ref()));
                return Some(Arc::new(computed));
            }
        }
        let (arc, _reads_parent) = resolver.resolve_shared(&handle, parent);
        Some(arc)
    }

    pub fn root_style(&self) -> Option<&CssComputed> {
        self.root_style.as_deref()
    }

    /// The background the author gave the page (ARGB, or 0 when html and body have none):
    /// html's, else body's, as Chromium propagates it to the canvas.
    pub fn root_background_argb(&self) -> u32 {
        if self.sheets.is_empty() {
            return 0;
        }
        self.with_resolver(|r| {
            let painted = |c: Option<Rgba>| c.filter(|c| c.a > 0.0);
            painted(r.html_style().background_color)
                .or(painted(r.body_style().background_color))
                .map(rgba_to_argb)
                .unwrap_or(0)
        })
    }

    /// What the page paints behind everything (ARGB, opaque): [`Self::root_background_argb`],
    /// else the `Canvas` color for the root's color-scheme — white unless the page opts into
    /// dark, as in Chromium.
    pub fn canvas_argb(&self) -> u32 {
        self.with_resolver(|r| rgba_to_argb(r.canvas_background()))
    }

    fn with_resolver<T>(&self, f: impl FnOnce(&StyleResolver) -> T) -> T {
        match self.resolver.as_ref() {
            Some(resolver) => f(resolver),
            None => {
                let refs = self.sheet_refs();
                f(&StyleResolver::new(&refs, self.env))
            }
        }
    }

    /// `body`'s margin (top, right, bottom, left): the user agent's 8px unless a stylesheet sets
    /// it. The document root stands for the viewport and `body` together, so it lays its
    /// children out inside these, where Chromium puts `body`'s content.
    pub fn body_margin(&self) -> Option<[Dim; 4]> {
        let resolver = self.resolver.as_ref()?;
        let m = resolver.body_style().margin;
        let d = |l| len_to_dim(l, Dim::Point(0.0));
        Some([d(m.top), d(m.right), d(m.bottom), d(m.left)])
    }

    /// Return `Some(1)` (`hidden`) if `body` or `html` sets `overflow-y: hidden|clip`.
    pub fn root_overflow_y(&self) -> Option<u8> {
        let resolver = self.resolver.as_ref()?;
        let body_ov = overflow_to_u8(resolver.body_style().overflow_y);
        let html_ov = overflow_to_u8(resolver.html_style().overflow_y);
        if body_ov == 1 || html_ov == 1 {
            Some(1)
        } else {
            None
        }
    }

    /// Resolved document `direction` (`0 = ltr`, `1 = rtl`) from `html` / `body`.
    pub fn root_direction(&self) -> u8 {
        let Some(resolver) = self.resolver.as_ref() else {
            return 0;
        };
        if resolver.html_style().direction == CssDirection::Rtl
            || resolver.body_style().direction == CssDirection::Rtl
        {
            1
        } else {
            0
        }
    }

    /// True when any active stylesheet defines a `::before` / `::after` / `::backdrop` rule.
    pub fn has_pseudo_rules(&self, use_modal: bool) -> bool {
        let resolver = if use_modal {
            self.modal_resolver.as_ref().or(self.resolver.as_ref())
        } else {
            self.resolver.as_ref()
        };
        resolver.is_some_and(|r| r.has_pseudo_rules())
    }

    /// Resolve a pseudo-element's full `CssComputed` style (`::before`, `::after`) inheriting
    /// from `base_style`. Returns `None` when no rule styles that pseudo-element.
    pub fn resolve_pseudo_style(
        &self,
        node: *const Node,
        pe: PseudoElement,
        base_style: &CssComputed,
        use_modal: bool,
    ) -> Option<Arc<CssComputed>> {
        if node.is_null() {
            return None;
        }
        let resolver = if use_modal {
            self.modal_resolver.as_ref().or(self.resolver.as_ref())
        } else {
            self.resolver.as_ref()
        }?;
        if !resolver.has_pseudo_rules() {
            return None;
        }
        let handle = NodeCssHandle(node);
        resolver.resolve_pseudo(&handle, pe, base_style).map(Arc::new)
    }

    /// Resolve a pseudo-element's (e.g. `::backdrop`) background color ARGB for `node`.
    pub fn resolve_pseudo_bg_argb(&self, node: *const Node, pe: PseudoElement) -> Option<u32> {
        if node.is_null() {
            return None;
        }
        let handle = NodeCssHandle(node);
        let resolve_with = |resolver: &StyleResolver| -> Option<u32> {
            let base_style = unsafe { (*node).css_computed.as_deref() }
                .or(self.root_style.as_deref())
                .unwrap_or_else(|| resolver.root_style());
            let pseudo = resolver.resolve_pseudo(&handle, pe, base_style)?;
            if let Some(bg) = pseudo.background_color {
                Some(rgba_to_argb(bg))
            } else if pseudo.declared.contains_key("background-color") {
                Some(0)
            } else {
                None
            }
        };
        let is_modal = unsafe { (*node).element_state.contains(ElementState::MODAL) };
        if is_modal {
            if let Some(resolver) = self.modal_resolver.as_ref() {
                return resolve_with(resolver);
            }
        }
        if let Some(resolver) = self.resolver.as_ref() {
            resolve_with(resolver)
        } else if !self.sheets.is_empty() {
            let refs = self.sheet_refs();
            let resolver = StyleResolver::new(&refs, self.env);
            resolve_with(&resolver)
        } else {
            None
        }
    }
}

fn length_to_pct_px(l: Length, default_pct: f32) -> (f32, f32) {
    match l {
        Length::Px(px) => (0.0, px as f32),
        Length::Percent(p) => ((p as f32) * 0.01, 0.0),
        Length::Calc { px, percent } => ((percent as f32) * 0.01, px as f32),
        Length::Auto | Length::None => (default_pct, 0.0),
    }
}

fn bg_size_dim(l: Length) -> (u8, f32, f32) {
    match l {
        Length::Auto | Length::None => (1, 0.0, 0.0),
        Length::Px(px) => (0, 0.0, px as f32),
        Length::Percent(p) => (0, (p as f32) * 0.01, 0.0),
        Length::Calc { px, percent } => (0, (percent as f32) * 0.01, px as f32),
    }
}

/// Extract CSS `background-image: url(...)` along with full CSS size, position, and repeat specs.
pub fn extract_background_image(css: &CssComputed) -> Option<(String, AppliedBgImageSpec)> {
    let raw = css.bg.background_image.as_deref()?;
    let url = background_url(raw)?;
    let (size_mode, (width_auto, width_pct, width_px), (height_auto, height_pct, height_px)) =
        match css.bg.background_size {
            CssBackgroundSize::Cover => (1u8, (1, 0.0, 0.0), (1, 0.0, 0.0)),
            CssBackgroundSize::Contain => (2u8, (1, 0.0, 0.0), (1, 0.0, 0.0)),
            CssBackgroundSize::Explicit(w, h) => (0u8, bg_size_dim(w), bg_size_dim(h)),
        };
    let (pos_x_pct, pos_x_px) = length_to_pct_px(css.bg.background_position.x, 0.0);
    let (pos_y_pct, pos_y_px) = length_to_pct_px(css.bg.background_position.y, 0.0);
    let repeat_mode =
        u8::from(css.bg.background_repeat.x) | (u8::from(css.bg.background_repeat.y) << 1);
    Some((
        url,
        AppliedBgImageSpec {
            size_mode,
            repeat_mode,
            width_auto,
            height_auto,
            width_pct,
            width_px,
            height_pct,
            height_px,
            pos_x_pct,
            pos_x_px,
            pos_y_pct,
            pos_y_px,
        },
    ))
}

/// The cascade parent `node`'s children inherit from: its stylesheet style with its own inline
/// `style` on top for the inherited text properties. Inline style is part of the cascade (CSS
/// Cascade 4 §6.1), so a child inherits a parent's inline `font-weight` as it inherits a class's;
/// on native every RN style is inline. None when the inline style sets none of them.
pub(crate) fn inherit_inline_style(
    css: &CssComputed,
    inline: &StyleSpecified,
    inherited: &InheritedStyle,
) -> Option<CssComputed> {
    let mut out: Option<CssComputed> = None;
    for entry in &inline.entries {
        let Some(key) = StyleKey::from_u16(entry.key) else {
            continue;
        };
        if !matches!(
            key,
            StyleKey::Color
                | StyleKey::FontSize
                | StyleKey::FontWeight
                | StyleKey::FontStyle
                | StyleKey::LetterSpacing
                | StyleKey::LineHeight
                | StyleKey::TextAlign
        ) {
            continue;
        }
        let o = out.get_or_insert_with(|| css.clone());
        match key {
            StyleKey::Color => o.color = argb_to_rgba(inherited.color),
            StyleKey::FontSize => o.font_size = f64::from(inherited.font_size),
            StyleKey::FontWeight => o.font_weight = i64::from(inherited.font_weight),
            StyleKey::FontStyle => o.italic = inherited.font_style == 1,
            StyleKey::LetterSpacing => o.letter_spacing = f64::from(inherited.letter_spacing),
            StyleKey::LineHeight if inherited.line_height > 0.0 => {
                o.line_height = CssLineHeight::Px(f64::from(inherited.line_height));
            }
            StyleKey::LineHeight => o.line_height = CssLineHeight::Normal,
            StyleKey::TextAlign => {
                o.text_align = match inherited.text_align {
                    0 => CssTextAlign::Start,
                    1 => CssTextAlign::Center,
                    2 => CssTextAlign::End,
                    3 => CssTextAlign::Justify,
                    _ => CssTextAlign::Start,
                };
            }
            _ => {}
        }
    }
    out
}

/// Clones `css` with `color` synced to `color_argb` when a motion transition or animation
/// overrode `computed.inherited.color` on a CSS-styled element, so descendant SVGs (`currentColor`)
/// and nested CSS elements inherit the interpolated color instead of the un-transitioned CSS target.
pub(crate) fn inherit_motion_color(css: &CssComputed, color_argb: u32) -> Option<CssComputed> {
    if rgba_to_argb(css.color) == color_argb {
        return None;
    }
    let mut out = css.clone();
    out.color = argb_to_rgba(color_argb);
    Some(out)
}

fn argb_to_rgba(c: u32) -> Rgba {
    let ch = |shift: u32| f64::from((c >> shift) & 0xff) / 255.0;
    Rgba { r: ch(16), g: ch(8), b: ch(0), a: ch(24) }
}

pub(crate) fn rgba_to_argb(c: Rgba) -> u32 {
    let a = (c.a * 255.0).round().clamp(0.0, 255.0) as u32;
    let r = (c.r * 255.0).round().clamp(0.0, 255.0) as u32;
    let g = (c.g * 255.0).round().clamp(0.0, 255.0) as u32;
    let b = (c.b * 255.0).round().clamp(0.0, 255.0) as u32;
    (a << 24) | (r << 16) | (g << 8) | b
}

pub(crate) fn css_transform_has_percent(ops: &[TransformOp]) -> bool {
    let has_pct = |l: Length| match l {
        Length::Percent(_) => true,
        Length::Calc { percent, .. } => percent != 0.0,
        _ => false,
    };
    ops.iter().any(|op| match *op {
        TransformOp::Translate(lx, ly) => has_pct(lx) || has_pct(ly),
        _ => false,
    })
}

pub(crate) fn inline_has_transform(inline: &StyleSpecified) -> bool {
    inline.entries.iter().any(|e| {
        matches!(
            StyleKey::from_u16(e.key),
            Some(
                StyleKey::TranslateX
                    | StyleKey::TranslateY
                    | StyleKey::ScaleX
                    | StyleKey::ScaleY
                    | StyleKey::Rotate
                    | StyleKey::SkewX
                    | StyleKey::SkewY
            )
        )
    })
}

pub(crate) fn transform_from_css_ops(ops: &[TransformOp], box_w: f32, box_h: f32) -> Transform2D {
    if ops.is_empty() {
        return Transform2D::IDENTITY;
    }
    let mut acc = Transform2D::IDENTITY;
    for op in ops {
        let step = match *op {
            TransformOp::Translate(lx, ly) => {
                let tx = lx.resolve(Some(box_w as f64)).unwrap_or(0.0) as f32;
                let ty = ly.resolve(Some(box_h as f64)).unwrap_or(0.0) as f32;
                Transform2D {
                    tx,
                    ty,
                    ..Transform2D::IDENTITY
                }
            }
            TransformOp::Scale(sx, sy) => Transform2D {
                a: sx as f32,
                d: sy as f32,
                ..Transform2D::IDENTITY
            },
            TransformOp::Rotate(deg) => {
                let rad = (deg as f32).to_radians();
                let cos = rad.cos();
                let sin = rad.sin();
                Transform2D {
                    a: cos,
                    b: sin,
                    c: -sin,
                    d: cos,
                    tx: 0.0,
                    ty: 0.0,
                }
            }
        };
        acc = Transform2D::multiply(acc, step);
    }
    acc
}

fn parse_blur_from_css_str(raw: &str, font_size: f32, root_font_size: f32) -> f32 {
    let lower = raw.to_ascii_lowercase();
    let Some(idx) = lower.find("blur(") else {
        return 0.0;
    };
    let rest = &lower[idx + 5..];
    let Some(end) = rest.find(')') else {
        return 0.0;
    };
    let arg = rest[..end].trim();
    if let Some(v) = arg.strip_suffix("px") {
        v.trim().parse::<f32>().unwrap_or(0.0).max(0.0)
    } else if let Some(v) = arg.strip_suffix("rem") {
        (v.trim().parse::<f32>().unwrap_or(0.0) * root_font_size).max(0.0)
    } else if let Some(v) = arg.strip_suffix("em") {
        (v.trim().parse::<f32>().unwrap_or(0.0) * font_size).max(0.0)
    } else {
        arg.parse::<f32>().unwrap_or(0.0).max(0.0)
    }
}

fn gradient_from_css(grad: &LinearGradient, box_w: f32, box_h: f32) -> GradientSpec {
    let w_ref = if box_w > 0.0 { box_w as f64 } else { 100.0 };
    let h_ref = if box_h > 0.0 { box_h as f64 } else { 100.0 };
    let angle = grad.angle(w_ref, h_ref);
    let line_len = LinearGradient::line_length(w_ref, h_ref, angle).max(1.0);
    let resolved = grad.resolved_stops(line_len);
    if resolved.len() < 2 {
        return GradientSpec::default();
    }
    let mut spec = GradientSpec {
        angle_deg: angle as f32,
        stop_count: 0,
        colors: [0; 4],
        stops: [0.0; 4],
    };
    if resolved.len() <= 4 {
        spec.stop_count = resolved.len() as u8;
        for (i, (c, pos)) in resolved.iter().enumerate() {
            spec.colors[i] = rgba_to_argb(*c);
            spec.stops[i] = (*pos as f32).clamp(0.0, 1.0);
        }
    } else {
        // Preserve start, end, and two intermediate stops when > 4 stops are specified
        let last = resolved.len() - 1;
        let idxs = [0, last / 3, (last * 2) / 3, last];
        spec.stop_count = 4;
        for (slot, &idx) in idxs.iter().enumerate() {
            let (c, pos) = resolved[idx];
            spec.colors[slot] = rgba_to_argb(c);
            spec.stops[slot] = (pos as f32).clamp(0.0, 1.0);
        }
    }
    spec
}

fn border_style_to_u8(s: &str) -> u8 {
    match s.trim().to_ascii_lowercase().as_str() {
        "solid" => 0,
        "dashed" => 1,
        "dotted" => 2,
        "none" | "hidden" => 3,
        _ => 0,
    }
}

fn object_fit_to_u8(o: CssObjectFit) -> u8 {
    match o {
        CssObjectFit::Cover => 0,
        CssObjectFit::Contain => 1,
        CssObjectFit::Fill => 2,
        CssObjectFit::None => 3,
        CssObjectFit::ScaleDown => 4,
    }
}

pub(crate) fn len_to_dim(l: Length, default: Dim) -> Dim {
    match l {
        Length::Px(v) => Dim::Point(v as f32),
        Length::Percent(p) => Dim::Percent(p as f32),
        Length::Auto | Length::None => default,
        Length::Calc { px, percent } => {
            if percent == 0.0 {
                Dim::Point(px as f32)
            } else if px == 0.0 {
                Dim::Percent(percent as f32)
            } else {
                Dim::Calc(px as f32, percent as f32)
            }
        }
    }
}

fn align_to_u8(a: CssAlign, default: u8) -> u8 {
    match a {
        CssAlign::Stretch => 0,
        CssAlign::FlexStart | CssAlign::Start | CssAlign::Left | CssAlign::SelfStart => 1,
        CssAlign::FlexEnd | CssAlign::End | CssAlign::Right | CssAlign::SelfEnd => 2,
        CssAlign::Center => 3,
        CssAlign::Baseline => 4,
        CssAlign::LastBaseline => 6,
        CssAlign::SpaceBetween => 3, // handled separately for justify
        CssAlign::SpaceAround => 4,
        CssAlign::SpaceEvenly => 5,
        CssAlign::Auto | CssAlign::Normal => default,
    }
}

fn justify_to_u8(a: CssAlign, default: u8) -> u8 {
    match a {
        CssAlign::FlexStart | CssAlign::Start | CssAlign::Left => 0,
        CssAlign::FlexEnd | CssAlign::End | CssAlign::Right => 1,
        CssAlign::Center => 2,
        CssAlign::SpaceBetween => 3,
        CssAlign::SpaceAround => 4,
        CssAlign::SpaceEvenly => 5,
        _ => default,
    }
}

fn overflow_to_u8(o: CssOverflow) -> u8 {
    match o {
        CssOverflow::Visible => 0,
        CssOverflow::Hidden | CssOverflow::Clip => 1,
        CssOverflow::Scroll | CssOverflow::Auto => 2,
    }
}

/// Convert a `bake-css` `ComputedStyle` into a `bake-core` `StyleComputed`, preserving
/// RN tag defaults when CSS did not override them, and then layering inline numeric
/// `StyleSpecified` on top so inline `style` ALWAYS wins over stylesheets!
pub fn merge_css_and_inline(
    tag: Tag,
    css: &CssComputed,
    inline: &StyleSpecified,
    parent_inherited: InheritedStyle,
    viewport_w: f32,
    viewport_h: f32,
    root_font_size: f32,
    dpr: f32,
) -> StyleComputed {
    let defs = tag.defaults();

    // Start from CSS computed values (preserving RN defaults for RN tags where CSS didn't declare them).
    let css_declared = |prop: &str| css.declared.contains_key(prop);

    let inline_display = inline.get(StyleKey::Display).map(|e| e.value as u8);
    let button_intrinsic_center = tag == Tag::Button
        && match inline_display {
            Some(d) => matches!(d, DISPLAY_BLOCK | DISPLAY_INLINE_BLOCK),
            None => matches!(css.display, CssDisplay::InlineBlock | CssDisplay::Block),
        };

    let display = if tag.is_rn_primitive() && !css_declared("display") {
        defs.display
    } else if button_intrinsic_center {
        // Browser `<button>` centers children vertically (and aligns horizontally via `text-align`)
        // under UA `display: inline-block` as well as when blockified to `display: block` by a
        // flex/grid parent, `position: absolute`/`fixed`, or author `display: block`.
        DISPLAY_FLEX
    } else {
        match css.display {
            CssDisplay::Flex => DISPLAY_FLEX,
            CssDisplay::Block | CssDisplay::ListItem => DISPLAY_BLOCK,
            CssDisplay::Grid | CssDisplay::InlineGrid => DISPLAY_GRID,
            CssDisplay::None => DISPLAY_NONE,
            CssDisplay::Inline => DISPLAY_INLINE,
            CssDisplay::InlineBlock => DISPLAY_INLINE_BLOCK,
            CssDisplay::InlineFlex => DISPLAY_INLINE_FLEX,
            CssDisplay::Contents => DISPLAY_CONTENTS,
        }
    };

    let box_sizing = if tag.is_rn_primitive() && !css_declared("box-sizing") {
        defs.box_sizing
    } else {
        match css.box_sizing {
            CssBoxSizing::ContentBox => 0,
            CssBoxSizing::BorderBox => 1,
        }
    };

    let flex_direction = if tag.is_rn_primitive() && !css_declared("flex-direction") {
        defs.flex_direction
    } else {
        match css.flex_direction {
            CssFlexDirection::Row => 0,
            CssFlexDirection::Column => 1,
            CssFlexDirection::RowReverse => 2,
            CssFlexDirection::ColumnReverse => 3,
        }
    };

    let flex_wrap = match css.flex_wrap {
        CssFlexWrap::Nowrap => 0,
        CssFlexWrap::Wrap => 1,
        CssFlexWrap::WrapReverse => 2,
    };

    let position = match css.position {
        CssPosition::Static => {
            if tag.is_rn_primitive() && !css_declared("position") {
                POSITION_RELATIVE
            } else {
                POSITION_STATIC
            }
        }
        CssPosition::Relative => POSITION_RELATIVE,
        CssPosition::Absolute => POSITION_ABSOLUTE,
        CssPosition::Fixed => POSITION_FIXED,
        CssPosition::Sticky => POSITION_STICKY,
    };

    let font_size = css.font_size as f32;
    // Blink resolves each line to 1/64 zoomed device px (LayoutUnit at effective zoom = dpr)
    // before stacking lines. Fixed lengths round to the nearest unit; unitless factors truncate.
    let scale_unit = f64::from(dpr.max(1.0)) * 64.0;
    let line_height = match css.line_height {
        CssLineHeight::Normal => 0.0,
        CssLineHeight::Px(px) => ((px * scale_unit).round() / scale_unit) as f32,
        CssLineHeight::Factor(f) => {
            let raw = f64::from((css.font_size * f) as f32);
            ((raw * scale_unit).trunc() / scale_unit) as f32
        }
    };

    let text_align = match css.text_align {
        CssTextAlign::Start | CssTextAlign::Left => 0,
        CssTextAlign::Center => 1,
        CssTextAlign::Right | CssTextAlign::End => 2,
        CssTextAlign::Justify => 3,
    };

    let direction = match css.direction {
        CssDirection::Ltr => 0,
        CssDirection::Rtl => 1,
    };

    let text_transform = match css.text_transform {
        CssTextTransform::None => 0,
        CssTextTransform::Uppercase => 1,
        CssTextTransform::Lowercase => 2,
        CssTextTransform::Capitalize => 3,
    };

    let text_wrap = match css.c1.text_wrap {
        bake_css::CssTextWrap::Auto | bake_css::CssTextWrap::Wrap => 0,
        bake_css::CssTextWrap::Nowrap => 1,
        bake_css::CssTextWrap::Balance => 2,
        bake_css::CssTextWrap::Pretty => 3,
    };

    let white_space = match (css.white_space, css.c1.text_wrap) {
        (CssWhiteSpace::Normal, bake_css::CssTextWrap::Nowrap) => 1,
        (CssWhiteSpace::Normal, _) => 0,
        (CssWhiteSpace::Nowrap, bake_css::CssTextWrap::Auto | bake_css::CssTextWrap::Nowrap) => 1,
        (CssWhiteSpace::Nowrap, _) => 0,
        (CssWhiteSpace::Pre, bake_css::CssTextWrap::Auto | bake_css::CssTextWrap::Nowrap) => 2,
        (CssWhiteSpace::Pre, _) => 3,
        (CssWhiteSpace::PreWrap | CssWhiteSpace::BreakSpaces, bake_css::CssTextWrap::Nowrap) => 2,
        (CssWhiteSpace::PreWrap | CssWhiteSpace::BreakSpaces, _) => 3,
        (CssWhiteSpace::PreLine, bake_css::CssTextWrap::Nowrap) => 1,
        (CssWhiteSpace::PreLine, _) => 4,
    };

    let word_break = match css.c1.word_break {
        CssWordBreak::Normal | CssWordBreak::BreakWord => 0,
        CssWordBreak::BreakAll => 1,
        CssWordBreak::KeepAll => 2,
    };

    let overflow_wrap = match css.c1.overflow_wrap {
        CssOverflowWrap::Normal => 0,
        CssOverflowWrap::BreakWord => 1,
        CssOverflowWrap::Anywhere => 2,
    };

    let text_overflow = match css.c1.text_overflow {
        CssTextOverflow::Clip => 0,
        CssTextOverflow::Ellipsis => 1,
    };

    let visibility = match css.visibility {
        CssVisibility::Visible => 0,
        CssVisibility::Hidden | CssVisibility::Collapse => 1,
    };

    let pointer_events = match css.c1.pointer_events {
        CssPointerEvents::Auto => 0,
        CssPointerEvents::None => 1,
    };

    let mut text_decoration = 0u8;
    if css.underline_in_effect || css.text_decoration_underline {
        text_decoration |= 1;
    }
    if css.line_through_in_effect || css.text_decoration_line_through {
        text_decoration |= 2;
    }
    if css.text_decoration_overline {
        text_decoration |= 4;
    }

    let css_inherited = InheritedStyle {
        direction,
        color: rgba_to_argb(css.color),
        font_size,
        font_weight: css.font_weight.clamp(100, 900) as u16,
        font_style: if css.italic { 1 } else { 0 },
        line_height,
        letter_spacing: css.letter_spacing as f32,
        text_align,
        text_transform,
        white_space,
        word_break,
        overflow_wrap,
        visibility,
        pointer_events,
        cursor: match css.cursor.as_str() {
            "pointer" => 1,
            "text" | "vertical-text" => 2,
            "not-allowed" | "no-drop" => 3,
            "default" => 4,
            "grab" => 5,
            "grabbing" => 6,
            "crosshair" => 7,
            "col-resize" | "ew-resize" | "e-resize" | "w-resize" => 8,
            "row-resize" | "ns-resize" | "n-resize" | "s-resize" => 9,
            "none" => 10,
            "move" | "all-scroll" => 11,
            "copy" => 12,
            "alias" => 13,
            "context-menu" => 14,
            _ => 0,
        },
        user_select: 0,
        tab_size: css.c1.tab_size,
        text_wrap,
    };

    let box_w_hint = css.width.resolve(Some(viewport_w as f64)).unwrap_or(0.0) as f32;
    let box_h_hint = css.height.resolve(Some(viewport_h as f64)).unwrap_or(0.0) as f32;
    let border_radius = |l: Length| -> f32 {
        match l {
            Length::Px(v) => (v as f32).clamp(0.0, 9999.0),
            Length::Percent(p) => {
                let p = p as f32;
                if p >= 50.0 {
                    9999.0
                } else if p > 0.0 {
                    let basis = match (box_w_hint > 0.0, box_h_hint > 0.0) {
                        (true, true) => box_w_hint.min(box_h_hint),
                        (true, false) => box_w_hint,
                        (false, true) => box_h_hint,
                        (false, false) => 0.0,
                    };
                    if basis > 0.0 {
                        basis * (p / 100.0)
                    } else {
                        p
                    }
                } else {
                    0.0
                }
            }
            Length::Calc { px, percent } => {
                if percent >= 50.0 {
                    9999.0
                } else {
                    let basis = if box_w_hint > 0.0 && box_h_hint > 0.0 {
                        box_w_hint.min(box_h_hint)
                    } else {
                        box_w_hint.max(box_h_hint)
                    };
                    ((px as f32) + basis * (percent as f32 / 100.0)).max(0.0)
                }
            }
            _ => 0.0,
        }
    };

    let mut shadow = ShadowSpec::default();
    let mut ring_border: Option<(f32, u32)> = None;
    for s in &css.fx.box_shadow {
        if s.color.a <= 0.0 {
            continue;
        }
        if s.blur == 0.0 && s.x == 0.0 && s.y == 0.0 && s.spread > 0.0 {
            if ring_border.is_none() {
                ring_border = Some((s.spread as f32, rgba_to_argb(s.color)));
            }
            continue;
        }
        if s.blur > 0.0 || s.x != 0.0 || s.y != 0.0 {
            shadow = ShadowSpec {
                color_argb: rgba_to_argb(s.color),
                offset_x: s.x as f32,
                offset_y: s.y as f32,
                radius: s.blur as f32,
                opacity: s.color.a as f32,
                elevation: 0.0,
            };
            break;
        }
    }

    fn count_grid_tracks(tracks: &[GridTrack]) -> u16 {
        let mut total: usize = 0;
        for t in tracks {
            match t {
                GridTrack::LineNames(_) => {}
                GridTrack::RepeatCount(n, inner) => {
                    let count = (*n).max(0) as usize;
                    let inner_n = count_grid_tracks(inner) as usize;
                    total = total.saturating_add(count.saturating_mul(inner_n.max(1)));
                }
                _ => total = total.saturating_add(1),
            }
        }
        total.min(u16::MAX as usize) as u16
    }

    let grid_columns = count_grid_tracks(&css.grid.grid_template_columns);
    let grid_rows = count_grid_tracks(&css.grid.grid_template_rows);
    let grid_auto_flow = match css.grid.grid_auto_flow {
        CssGridAutoFlow::Row => 0,
        CssGridAutoFlow::Column => 1,
        CssGridAutoFlow::RowDense => 2,
        CssGridAutoFlow::ColumnDense => 3,
    };

    let box_w = css.width.resolve(Some(viewport_w as f64)).unwrap_or(0.0) as f32;
    let box_h = css.height.resolve(Some(viewport_h as f64)).unwrap_or(0.0) as f32;

    let gradient = css
        .bg
        .background_gradient
        .as_ref()
        .map(|g| gradient_from_css(g, box_w, box_h))
        .unwrap_or_default();

    let border_style = if css_declared("border-style")
        || css_declared("border-top-style")
        || css_declared("border-right-style")
        || css_declared("border-bottom-style")
        || css_declared("border-left-style")
    {
        let active_side = [
            css.border_style.top.as_str(),
            css.border_style.right.as_str(),
            css.border_style.bottom.as_str(),
            css.border_style.left.as_str(),
        ]
        .into_iter()
        .find(|s| !s.eq_ignore_ascii_case("none") && !s.eq_ignore_ascii_case("hidden"))
        .unwrap_or(css.border_style.top.as_str());
        border_style_to_u8(active_side)
    } else {
        0
    };

    let filter_blur = css
        .fx
        .filter
        .iter()
        .filter_map(|op| match op {
            CssFilterOp::Blur(sigma) => Some(*sigma as f32),
            _ => None,
        })
        .fold(0.0f32, f32::max);

    let backdrop_blur = {
        let from_fx = css
            .fx
            .backdrop_filter
            .iter()
            .filter_map(|op| match op {
                CssFilterOp::Blur(sigma) => Some(*sigma as f32),
                _ => None,
            })
            .fold(0.0f32, f32::max);
        if from_fx > 0.0 {
            from_fx
        } else {
            css.declared
                .get("backdrop-filter")
                .or_else(|| css.declared.get("-webkit-backdrop-filter"))
                .map(|raw| parse_blur_from_css_str(raw, font_size, root_font_size))
                .unwrap_or(0.0)
        }
    };

    let object_fit = if css_declared("object-fit") {
        object_fit_to_u8(css.bg.object_fit)
    } else if tag == Tag::Img {
        2
    } else {
        0
    };
    let (object_pos_x_pct, object_pos_x_px) = length_to_pct_px(css.bg.object_position.x, 0.5);
    let (object_pos_y_pct, object_pos_y_px) = length_to_pct_px(css.bg.object_position.y, 0.5);
    let touch_action = match css.c1.touch_action {
        CssTouchAction::Auto => 0,
        CssTouchAction::None => 1,
        CssTouchAction::PanX => 2,
        CssTouchAction::PanY => 3,
        CssTouchAction::PanXY => 4,
        CssTouchAction::Manipulation => 5,
    };

    let transform = transform_from_css_ops(&css.transform, box_w, box_h);
    // `transform-origin` (bake-css validates it): percent + px per axis, resolved with the frame.
    let ((transform_origin_x, transform_origin_px_x), (transform_origin_y, transform_origin_px_y)) = css
        .declared
        .get("transform-origin")
        .and_then(|raw| bake_css::resolve_transform_origin(raw, css.font_size, root_font_size as f64))
        .map(|((px, xx), (py, yy))| ((px as f32, xx as f32), (py as f32, yy as f32)))
        .unwrap_or(((50.0, 0.0), (50.0, 0.0)));

    let default_align_items = if button_intrinsic_center {
        defs.align_items
    } else if tag == Tag::Button {
        0
    } else {
        defs.align_items
    };
    let default_justify_content = if button_intrinsic_center {
        if let Some(entry) = inline.get(StyleKey::TextAlign) {
            match entry.value as u8 {
                1 => 2,
                2 => 1,
                _ => 0,
            }
        } else {
            match css.text_align {
                CssTextAlign::Center => 2,
                CssTextAlign::Left => {
                    if direction == 1 {
                        1
                    } else {
                        0
                    }
                }
                CssTextAlign::Start | CssTextAlign::Justify => 0,
                CssTextAlign::Right => {
                    if direction == 1 {
                        0
                    } else {
                        1
                    }
                }
                CssTextAlign::End => 1,
            }
        }
    } else if tag == Tag::Button {
        0
    } else {
        defs.justify_content
    };

    let has_explicit_border = css.border_width.top > 0.0
        || css.border_width.right > 0.0
        || css.border_width.bottom > 0.0
        || css.border_width.left > 0.0;
    let (bw_top, bw_right, bw_bottom, bw_left, bc_top, bc_right, bc_bottom, bc_left, effective_border_style) =
        if !has_explicit_border {
            if let Some((rw, rc)) = ring_border {
                (rw, rw, rw, rw, rc, rc, rc, rc, 0u8)
            } else {
                (
                    css.border_width.top as f32,
                    css.border_width.right as f32,
                    css.border_width.bottom as f32,
                    css.border_width.left as f32,
                    rgba_to_argb(css.border_color.top),
                    rgba_to_argb(css.border_color.right),
                    rgba_to_argb(css.border_color.bottom),
                    rgba_to_argb(css.border_color.left),
                    border_style,
                )
            }
        } else {
            (
                css.border_width.top as f32,
                css.border_width.right as f32,
                css.border_width.bottom as f32,
                css.border_width.left as f32,
                rgba_to_argb(css.border_color.top),
                rgba_to_argb(css.border_color.right),
                rgba_to_argb(css.border_color.bottom),
                rgba_to_argb(css.border_color.left),
                border_style,
            )
        };

    let mut out = StyleComputed {
        display,
        box_sizing,
        width: len_to_dim(css.width, Dim::Auto),
        height: len_to_dim(css.height, Dim::Auto),
        min_width: len_to_dim(css.min_width, Dim::Auto),
        max_width: len_to_dim(css.max_width, Dim::Auto),
        min_height: len_to_dim(css.min_height, Dim::Auto),
        max_height: len_to_dim(css.max_height, Dim::Auto),
        aspect_ratio: css.c1.aspect_ratio.map(|a| a.ratio as f32),
        flex: None,
        flex_grow: if css.flex_grow != 0.0 { Some(css.flex_grow as f32) } else { None },
        flex_shrink: Some(css.flex_shrink as f32),
        flex_basis: match css.flex_basis {
            CssFlexBasis::Length(l) => len_to_dim(l, Dim::Auto),
            CssFlexBasis::Content => Dim::Auto,
        },
        flex_direction,
        flex_wrap,
        align_items: align_to_u8(css.align_items, default_align_items),
        align_self: match css.align_self {
            CssAlign::Auto => 0,
            other => align_to_u8(other, 0) + 1,
        },
        align_content: align_to_u8(css.align_content, 0),
        justify_content: justify_to_u8(css.justify_content, default_justify_content),
        justify_items: align_to_u8(css.justify_items, 0),
        justify_self: align_to_u8(css.justify_self, 0),
        gap: None,
        row_gap: match css.row_gap {
            Length::Px(v) if v != 0.0 => Some(v as f32),
            _ => None,
        },
        column_gap: match css.column_gap {
            Length::Px(v) if v != 0.0 => Some(v as f32),
            _ => None,
        },
        order: css.order as i32,
        padding_top: len_to_dim(css.padding.top, Dim::Point(0.0)),
        padding_right: len_to_dim(css.padding.right, Dim::Point(0.0)),
        padding_bottom: len_to_dim(css.padding.bottom, Dim::Point(0.0)),
        padding_left: len_to_dim(css.padding.left, Dim::Point(0.0)),
        margin_top: len_to_dim(css.margin.top, Dim::Auto),
        margin_right: len_to_dim(css.margin.right, Dim::Auto),
        margin_bottom: len_to_dim(css.margin.bottom, Dim::Auto),
        margin_left: len_to_dim(css.margin.left, Dim::Auto),
        position,
        top: len_to_dim(css.top, Dim::Auto),
        right: len_to_dim(css.right, Dim::Auto),
        bottom: len_to_dim(css.bottom, Dim::Auto),
        left: len_to_dim(css.left, Dim::Auto),
        z_index: css.z_index.unwrap_or(0) as i32,
        overflow_x: overflow_to_u8(css.overflow_x),
        overflow_y: overflow_to_u8(css.overflow_y),
        grid_columns,
        grid_rows,
        grid_col_start: 0,
        grid_col_end: 0,
        grid_row_start: 0,
        grid_row_end: 0,
        grid_auto_flow,
        background_color: css.background_color.map(rgba_to_argb).unwrap_or(0x00000000),
        gradient,
        background_clip: match css.bg.background_clip {
            CssBackgroundClip::PaddingBox => 1,
            _ => 0,
        },
        opacity: css.opacity as f32,
        border_radius_tl: border_radius(css.border_radius.top_left),
        border_radius_tr: border_radius(css.border_radius.top_right),
        border_radius_br: border_radius(css.border_radius.bottom_right),
        border_radius_bl: border_radius(css.border_radius.bottom_left),
        border_curve: 0,
        border_width_top: bw_top,
        border_width_right: bw_right,
        border_width_bottom: bw_bottom,
        border_width_left: bw_left,
        border_color_top: bc_top,
        border_color_right: bc_right,
        border_color_bottom: bc_bottom,
        border_color_left: bc_left,
        border_style: effective_border_style,
        border_is_ring: !has_explicit_border && ring_border.is_some(),
        ring_width: if has_explicit_border { ring_border.map_or(0.0, |(w, _)| w) } else { 0.0 },
        ring_color: if has_explicit_border { ring_border.map_or(0, |(_, c)| c) } else { 0 },
        clip_path_empty: css.c1.clip_path_empty,
        outline_width: css.fx.outline_width as f32,
        outline_color: css.fx.outline_color.map(rgba_to_argb).unwrap_or(0),
        outline_offset: css.fx.outline_offset as f32,
        shadow,
        filter_blur,
        backdrop_blur,
        appearance_auto: css.appearance == bake_css::CssAppearance::Auto,
        field_sizing_content: css.c1.field_sizing == bake_css::CssFieldSizing::Content,
        object_fit,
        object_pos_x_pct,
        object_pos_x_px,
        object_pos_y_pct,
        object_pos_y_px,
        touch_action,
        transform,
        has_transform: !css.transform.is_empty(),
        transform_origin_x,
        transform_origin_y,
        transform_origin_px_x,
        transform_origin_px_y,
        inherited: css_inherited,
        text_decoration,
        text_overflow,
        number_of_lines: css.c1.line_clamp.map(|v| v.min(255) as u8).unwrap_or(0),
        line_color: 0xff16a34a,
        list_item_count: 0,
        list_item_height: 0.0,
        list_horizontal: false,
    };

    // Layer inline `StyleSpecified` on top: inline style ALWAYS wins over CSS stylesheets!
    if !inline.is_empty() {
        let inline_resolved = StyleComputed::resolve(
            tag,
            inline,
            parent_inherited,
            viewport_w,
            viewport_h,
            root_font_size,
        );
        apply_inline_overrides(&mut out, &inline_resolved, inline);
        if inline.get(StyleKey::FontSize).is_some() && inline.get(StyleKey::LineHeight).is_none() {
            if let CssLineHeight::Factor(f) = css.line_height {
                let raw = f64::from((f64::from(out.inherited.font_size) * f) as f32);
                out.inherited.line_height = ((raw * scale_unit).trunc() / scale_unit) as f32;
            }
        }
    }

    out
}

fn apply_inline_overrides(dst: &mut StyleComputed, src: &StyleComputed, inline: &StyleSpecified) {
    for entry in &inline.entries {
        let Some(key) = StyleKey::from_u16(entry.key) else {
            continue;
        };
        match key {
            StyleKey::Display => dst.display = src.display,
            StyleKey::BoxSizing => dst.box_sizing = src.box_sizing,
            StyleKey::Direction => dst.inherited.direction = src.inherited.direction,
            StyleKey::Width => dst.width = src.width,
            StyleKey::Height => dst.height = src.height,
            StyleKey::MinWidth => dst.min_width = src.min_width,
            StyleKey::MaxWidth => dst.max_width = src.max_width,
            StyleKey::MinHeight => dst.min_height = src.min_height,
            StyleKey::MaxHeight => dst.max_height = src.max_height,
            StyleKey::AspectRatio => dst.aspect_ratio = src.aspect_ratio,
            StyleKey::Flex => dst.flex = src.flex,
            StyleKey::FlexGrow => dst.flex_grow = src.flex_grow,
            StyleKey::FlexShrink => dst.flex_shrink = src.flex_shrink,
            StyleKey::FlexBasis => dst.flex_basis = src.flex_basis,
            StyleKey::FlexDirection => dst.flex_direction = src.flex_direction,
            StyleKey::FlexWrap => dst.flex_wrap = src.flex_wrap,
            StyleKey::AlignItems => dst.align_items = src.align_items,
            StyleKey::AlignSelf => dst.align_self = src.align_self,
            StyleKey::AlignContent => dst.align_content = src.align_content,
            StyleKey::JustifyContent => dst.justify_content = src.justify_content,
            StyleKey::JustifyItems => dst.justify_items = src.justify_items,
            StyleKey::JustifySelf => dst.justify_self = src.justify_self,
            StyleKey::Gap => dst.gap = src.gap,
            StyleKey::RowGap => dst.row_gap = src.row_gap,
            StyleKey::ColumnGap => dst.column_gap = src.column_gap,
            StyleKey::Order => dst.order = src.order,
            StyleKey::PaddingTop => dst.padding_top = src.padding_top,
            StyleKey::PaddingRight => dst.padding_right = src.padding_right,
            StyleKey::PaddingBottom => dst.padding_bottom = src.padding_bottom,
            StyleKey::PaddingLeft => dst.padding_left = src.padding_left,
            StyleKey::MarginTop => dst.margin_top = src.margin_top,
            StyleKey::MarginRight => dst.margin_right = src.margin_right,
            StyleKey::MarginBottom => dst.margin_bottom = src.margin_bottom,
            StyleKey::MarginLeft => dst.margin_left = src.margin_left,
            StyleKey::Position => dst.position = src.position,
            StyleKey::Top => dst.top = src.top,
            StyleKey::Right => dst.right = src.right,
            StyleKey::Bottom => dst.bottom = src.bottom,
            StyleKey::Left => dst.left = src.left,
            StyleKey::ZIndex => dst.z_index = src.z_index,
            StyleKey::Overflow => {
                dst.overflow_x = src.overflow_x;
                dst.overflow_y = src.overflow_y;
            }
            StyleKey::OverflowX => dst.overflow_x = src.overflow_x,
            StyleKey::OverflowY => dst.overflow_y = src.overflow_y,
            StyleKey::GridColumns => dst.grid_columns = src.grid_columns,
            StyleKey::GridRows => dst.grid_rows = src.grid_rows,
            StyleKey::GridColumnStart => dst.grid_col_start = src.grid_col_start,
            StyleKey::GridColumnEnd => dst.grid_col_end = src.grid_col_end,
            StyleKey::GridRowStart => dst.grid_row_start = src.grid_row_start,
            StyleKey::GridRowEnd => dst.grid_row_end = src.grid_row_end,
            StyleKey::GridAutoFlow => dst.grid_auto_flow = src.grid_auto_flow,
            StyleKey::BackgroundColor => dst.background_color = src.background_color,
            StyleKey::Opacity => dst.opacity = src.opacity,
            StyleKey::Visibility => dst.inherited.visibility = src.inherited.visibility,
            StyleKey::BorderRadius => {
                dst.border_radius_tl = src.border_radius_tl;
                dst.border_radius_tr = src.border_radius_tr;
                dst.border_radius_br = src.border_radius_br;
                dst.border_radius_bl = src.border_radius_bl;
            }
            StyleKey::BorderTopLeftRadius => dst.border_radius_tl = src.border_radius_tl,
            StyleKey::BorderTopRightRadius => dst.border_radius_tr = src.border_radius_tr,
            StyleKey::BorderBottomRightRadius => dst.border_radius_br = src.border_radius_br,
            StyleKey::BorderBottomLeftRadius => dst.border_radius_bl = src.border_radius_bl,
            StyleKey::BorderCurve => dst.border_curve = src.border_curve,
            StyleKey::BorderWidth => {
                dst.border_width_top = src.border_width_top;
                dst.border_width_right = src.border_width_right;
                dst.border_width_bottom = src.border_width_bottom;
                dst.border_width_left = src.border_width_left;
                dst.border_is_ring = false;
            }
            StyleKey::BorderTopWidth => dst.border_width_top = src.border_width_top,
            StyleKey::BorderRightWidth => dst.border_width_right = src.border_width_right,
            StyleKey::BorderBottomWidth => dst.border_width_bottom = src.border_width_bottom,
            StyleKey::BorderLeftWidth => dst.border_width_left = src.border_width_left,
            StyleKey::BorderColor => {
                dst.border_color_top = src.border_color_top;
                dst.border_color_right = src.border_color_right;
                dst.border_color_bottom = src.border_color_bottom;
                dst.border_color_left = src.border_color_left;
            }
            StyleKey::BorderTopColor => dst.border_color_top = src.border_color_top,
            StyleKey::BorderRightColor => dst.border_color_right = src.border_color_right,
            StyleKey::BorderBottomColor => dst.border_color_bottom = src.border_color_bottom,
            StyleKey::BorderLeftColor => dst.border_color_left = src.border_color_left,
            StyleKey::BorderStyle => dst.border_style = src.border_style,
            StyleKey::OutlineWidth => dst.outline_width = src.outline_width,
            StyleKey::OutlineColor => dst.outline_color = src.outline_color,
            StyleKey::OutlineOffset => dst.outline_offset = src.outline_offset,
            StyleKey::OutlineStyle => {}
            StyleKey::ShadowColor
            | StyleKey::ShadowOffsetX
            | StyleKey::ShadowOffsetY
            | StyleKey::ShadowRadius
            | StyleKey::ShadowOpacity
            | StyleKey::Elevation => dst.shadow = src.shadow,
            StyleKey::FilterBlur => dst.filter_blur = src.filter_blur,
            StyleKey::BackdropBlur => dst.backdrop_blur = src.backdrop_blur,
            StyleKey::PointerEvents => dst.inherited.pointer_events = src.inherited.pointer_events,
            StyleKey::Cursor => dst.inherited.cursor = src.inherited.cursor,
            StyleKey::UserSelect => dst.inherited.user_select = src.inherited.user_select,
            StyleKey::ObjectFit => dst.object_fit = src.object_fit,
            StyleKey::TranslateX
            | StyleKey::TranslateY
            | StyleKey::ScaleX
            | StyleKey::ScaleY
            | StyleKey::Rotate
            | StyleKey::SkewX
            | StyleKey::SkewY => {
                dst.transform = src.transform;
                dst.has_transform = src.has_transform;
            }
            StyleKey::TransformOriginX => {
                dst.transform_origin_x = src.transform_origin_x;
                dst.transform_origin_px_x = src.transform_origin_px_x;
            }
            StyleKey::TransformOriginY => {
                dst.transform_origin_y = src.transform_origin_y;
                dst.transform_origin_px_y = src.transform_origin_px_y;
            }
            StyleKey::Color => dst.inherited.color = src.inherited.color,
            StyleKey::FontSize => dst.inherited.font_size = src.inherited.font_size,
            StyleKey::FontWeight => dst.inherited.font_weight = src.inherited.font_weight,
            StyleKey::FontStyle => dst.inherited.font_style = src.inherited.font_style,
            StyleKey::LineHeight => dst.inherited.line_height = src.inherited.line_height,
            StyleKey::LetterSpacing => dst.inherited.letter_spacing = src.inherited.letter_spacing,
            StyleKey::TextAlign => dst.inherited.text_align = src.inherited.text_align,
            StyleKey::TextDecoration => dst.text_decoration = src.text_decoration,
            StyleKey::TextTransform => dst.inherited.text_transform = src.inherited.text_transform,
            StyleKey::WhiteSpace => dst.inherited.white_space = src.inherited.white_space,
            StyleKey::WordBreak => dst.inherited.word_break = src.inherited.word_break,
            StyleKey::OverflowWrap => dst.inherited.overflow_wrap = src.inherited.overflow_wrap,
            StyleKey::TextOverflow => dst.text_overflow = src.text_overflow,
            StyleKey::NumberOfLines => dst.number_of_lines = src.number_of_lines,
            StyleKey::LineColor => dst.line_color = src.line_color,
            StyleKey::ListItemCount => dst.list_item_count = src.list_item_count,
            StyleKey::ListItemHeight => dst.list_item_height = src.list_item_height,
            StyleKey::ListHorizontal => dst.list_horizontal = src.list_horizontal,
        }
    }
    let _ = (UNIT_POINT, UNIT_PERCENT);
}

#[cfg(test)]
mod tests {
    use crate::doc::{Doc, HostCallbacks};
    use crate::tags::Tag;

    /// A stylesheet that arrives after the tree is styled brings new selectors: a later class
    /// change on an element those selectors test from another position still restyles what
    /// they reach (`.open .x`), however deep the element is.
    #[test]
    fn a_later_stylesheet_s_relational_selectors_see_later_changes() {
        unsafe {
            let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
            doc.load_stylesheet("* { margin: 0; padding: 0; } .x { width: 10px; height: 10px; }");
            let mk = |doc: &mut Doc, class: &str| {
                let n = doc.create_node(Tag::Div);
                doc.set_class_list(n, class);
                n
            };
            let wrap = mk(&mut doc, "wrap");
            let parent = mk(&mut doc, "open");
            let child = mk(&mut doc, "x");
            doc.insert_node(parent, child, std::ptr::null_mut());
            doc.insert_node(wrap, parent, std::ptr::null_mut());
            doc.insert_node(doc.root, wrap, std::ptr::null_mut());
            doc.commit(390.0, 400.0);
            assert_eq!((*child).applied.frame.unwrap().w, 10.0);

            doc.load_stylesheet(".open .x { width: 50px; }");
            doc.commit(390.0, 400.0);
            assert_eq!((*child).applied.frame.unwrap().w, 50.0);

            doc.set_class_list(parent, "");
            doc.commit(390.0, 400.0);
            assert_eq!((*child).applied.frame.unwrap().w, 10.0, "`.open .x` no longer matches");
        }
    }

    unsafe fn one_box(doc: &mut Doc, class: &str) -> *mut crate::node::Node {
        let n = doc.create_node(Tag::Div);
        doc.set_class_list(n, class);
        doc.insert_node(doc.root, n, std::ptr::null_mut());
        n
    }

    unsafe fn size(doc: &mut Doc, n: *mut crate::node::Node) -> (f32, f32) {
        doc.commit(390.0, 400.0);
        let f = (*n).applied.frame.unwrap();
        (f.w, f.h)
    }

    /// A keyed stylesheet is replaced where it stands: the sheets after it still win, and the
    /// live nodes take the new rules on the next commit. Re-appended, `a` would win with 30px.
    #[test]
    fn set_stylesheet_replaces_a_keyed_sheet_in_its_cascade_position() {
        unsafe {
            let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
            doc.set_stylesheet("a", ".x { width: 10px; height: 10px; }");
            doc.set_stylesheet("b", ".x { width: 20px; }");
            let x = one_box(&mut doc, "x");
            assert_eq!(size(&mut doc, x), (20.0, 10.0));

            doc.set_stylesheet("a", ".x { width: 30px; height: 5px; }");
            assert_eq!(size(&mut doc, x), (20.0, 5.0), "`b` still comes after `a`");

            doc.set_stylesheet("b", ".x { width: 40px; }");
            assert_eq!(size(&mut doc, x), (40.0, 5.0));
        }
    }

    /// Empty text removes a keyed stylesheet and its rules; with the last one gone the nodes
    /// are back on the direct style path, as if no stylesheet had been loaded.
    #[test]
    fn set_stylesheet_with_empty_text_removes_the_sheet() {
        unsafe {
            let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
            doc.set_stylesheet("a", ".x { width: 30px; height: 5px; }");
            doc.set_stylesheet("b", ".x { width: 20px; }");
            let x = one_box(&mut doc, "x");
            assert_eq!(size(&mut doc, x), (20.0, 5.0));

            doc.set_stylesheet("b", "  \n ");
            assert_eq!(size(&mut doc, x), (30.0, 5.0), "`a` alone");

            doc.set_stylesheet("a", "");
            let mut never_styled = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
            let y = one_box(&mut never_styled, "x");
            assert_eq!(size(&mut doc, x), size(&mut never_styled, y));
            assert!((*x).css_computed.is_none(), "no stylesheet styles the node");
        }
    }

    /// Keyed and unkeyed stylesheets share one cascade order: an unkeyed sheet loaded after a
    /// keyed one keeps winning when the keyed one is replaced.
    #[test]
    fn keyed_and_unkeyed_stylesheets_keep_their_order() {
        unsafe {
            let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
            doc.load_stylesheet(".x { width: 10px; height: 10px; }");
            doc.set_stylesheet("app.css", ".x { width: 20px; height: 20px; }");
            doc.load_stylesheet(".x { height: 7px; }");
            let x = one_box(&mut doc, "x");
            assert_eq!(size(&mut doc, x), (20.0, 7.0));

            doc.set_stylesheet("app.css", ".x { width: 25px; height: 25px; }");
            assert_eq!(size(&mut doc, x), (25.0, 7.0));

            doc.set_stylesheet("app.css", "");
            assert_eq!(size(&mut doc, x), (10.0, 7.0));
        }
    }

    /// What `CssEngine::set_stylesheet` reports: a change, or nothing to do (the same text
    /// again, or removing a key that is not there). The keyed path never dedups by substring:
    /// two keys can hold the same text.
    #[test]
    fn set_stylesheet_reports_whether_the_sheets_changed() {
        let mut css = super::CssEngine::new();
        assert!(!css.set_stylesheet("a", ""), "nothing to remove");
        assert!(css.is_empty());
        assert!(css.set_stylesheet("a", ".x { width: 1px; }"));
        assert!(!css.set_stylesheet("a", "  .x { width: 1px; }\n"), "the same text");
        assert!(css.set_stylesheet("b", ".x { width: 1px; }"), "another key, the same text");
        assert_eq!(css.sheets.len(), 2);
        assert!(css.set_stylesheet("a", ".x { width: 2px; }"));
        assert_eq!(css.sheets[0].key.as_deref(), Some("a"), "replaced in place");
        assert!(css.set_stylesheet("a", ""));
        assert!(css.set_stylesheet("b", ""));
        assert!(css.is_empty());
        // The unkeyed path still skips text that is already loaded.
        assert!(css.add_stylesheet(".y { width: 1px; } .z { width: 2px; }"));
        assert!(!css.add_stylesheet(".z { width: 2px; }"));
    }

    /// A baked frame embeds `app.css` followed by its scoped rules. With `app.css` loaded under
    /// its key first, the frame's sheet adds only the scoped rest, so replacing `app.css`
    /// changes its rules everywhere. With a second full copy, the old 10px would still win.
    #[test]
    fn an_unkeyed_sheet_adds_only_what_a_keyed_sheet_does_not_hold() {
        unsafe {
            let app = ".x { width: 10px; height: 10px; }";
            let scoped = ".scoped { height: 3px; }";
            let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
            doc.set_stylesheet("app.css", app);
            doc.load_stylesheet(&format!("{app}\n{scoped}"));
            assert_eq!(doc.css.sheets.len(), 2);
            assert_eq!(doc.css.sheets[1].raw, scoped);
            let x = one_box(&mut doc, "x scoped");
            assert_eq!(size(&mut doc, x), (10.0, 3.0));

            doc.set_stylesheet("app.css", ".x { width: 50px; height: 50px; }");
            assert_eq!(size(&mut doc, x), (50.0, 3.0));
            // Exactly the keyed text adds nothing.
            doc.load_stylesheet(".x { width: 50px; height: 50px; }");
            assert_eq!(doc.css.sheets.len(), 2);
        }
    }

    /// A replaced stylesheet's relational selectors are forgotten with it, and the new one's
    /// are seen: `.open .x` replaced by `.on .x`.
    #[test]
    fn a_replaced_stylesheet_s_relational_selectors_see_later_changes() {
        unsafe {
            let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
            doc.set_stylesheet("app.css", ".x { width: 10px; height: 10px; } .open .x { width: 50px; }");
            let mk = |doc: &mut Doc, class: &str| {
                let n = doc.create_node(Tag::Div);
                doc.set_class_list(n, class);
                n
            };
            let wrap = mk(&mut doc, "wrap");
            let parent = mk(&mut doc, "open on");
            let child = mk(&mut doc, "x");
            doc.insert_node(parent, child, std::ptr::null_mut());
            doc.insert_node(wrap, parent, std::ptr::null_mut());
            doc.insert_node(doc.root, wrap, std::ptr::null_mut());
            assert_eq!(size(&mut doc, child).0, 50.0);

            doc.set_stylesheet("app.css", ".x { width: 10px; height: 10px; } .on .x { width: 70px; }");
            assert_eq!(size(&mut doc, child).0, 70.0);
            doc.set_class_list(parent, "open");
            assert_eq!(size(&mut doc, child).0, 10.0, "`.on .x` no longer matches");
            doc.set_class_list(parent, "open on");
            assert_eq!(size(&mut doc, child).0, 70.0);
        }
    }

    #[test]
    fn shadcn_card_ring_grid_and_leading_snug_parity() {
        unsafe {
            let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
            let css = r#"
                :root { --text-sm: .875rem; --text-sm--line-height: calc(1.25 / .875); --text-base: 1rem; --text-base--line-height: calc(1.5 / 1); --leading-snug: 1.375; }
                * { box-sizing: border-box; border: 0 solid; margin: 0; padding: 0; }
                .card { display: flex; flex-direction: column; padding-top: 16px; padding-bottom: 16px; font-size: var(--text-sm); line-height: var(--text-sm--line-height); box-shadow: 0 0 0 1px rgba(0,0,0,0.1); }
                .header { display: grid; grid-auto-rows: min-content; align-items: start; gap: 4px; padding-left: 16px; padding-right: 16px; }
                .text-base { font-size: var(--text-base); line-height: var(--tw-leading, var(--text-base--line-height)); }
                .leading-snug { --tw-leading: var(--leading-snug); line-height: var(--leading-snug); }
            "#;
            doc.load_stylesheet(css);

            let card = doc.create_node(Tag::Div);
            doc.set_class_list(card, "card");
            let header = doc.create_node(Tag::Div);
            doc.set_class_list(header, "header");
            let title = doc.create_node(Tag::Div);
            doc.set_class_list(title, "text-base leading-snug");
            let txt = doc.create_node(Tag::Text);
            doc.set_attr(txt, "data-bake-text", Some("1"));
            doc.set_text(txt, "Notifications");

            doc.insert_node(title, txt, std::ptr::null_mut());
            doc.insert_node(header, title, std::ptr::null_mut());
            doc.insert_node(card, header, std::ptr::null_mut());
            doc.insert_node(doc.root, card, std::ptr::null_mut());

            doc.commit(342.0, 400.0);

            let hf = (*header).applied.frame.unwrap();
            let tf = (*title).applied.frame.unwrap();
            let txtf = (*txt).applied.frame.unwrap();
            eprintln!("header={hf:?} title={tf:?} txt={txtf:?} title_fs={} title_lh={} txt_fs={} txt_lh={}",
                (*title).computed.inherited.font_size,
                (*title).computed.inherited.line_height,
                (*txt).computed.inherited.font_size,
                (*txt).computed.inherited.line_height,
            );
            // 1. ring-1 must NOT inset header by 1px
            assert_eq!(hf.x, 0.0, "ring-1 must not inset layout x");
            assert_eq!(hf.w, 342.0, "ring-1 must not shrink layout width");
            // 2. grid auto column must stretch to full container content width (342 - 32 = 310)
            assert_eq!(tf.w, 310.0, "grid auto column must stretch to 310px");
            // 3. text-base + leading-snug must resolve to 16 * 1.375 = 22px
            assert_eq!(tf.h, 22.0, "text-base leading-snug height must be 22px");
        }
    }

    #[test]
    fn real_shadcn_css_card_title_height() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../../tests/e2e/.out/parity5/variants/react-shadcn/dist/windows/app.css");
        let Ok(css) = std::fs::read_to_string(path) else { return };
        unsafe {
            let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
            doc.load_stylesheet(&css);
            let card = doc.create_node(Tag::Div);
            doc.set_attr(card, "data-slot", Some("card"));
            doc.set_attr(card, "data-size", Some("default"));
            doc.set_class_list(card, "group/card flex flex-col gap-(--card-spacing) overflow-hidden rounded-xl bg-card py-(--card-spacing) text-sm text-card-foreground ring-1 ring-foreground/10 [--card-spacing:--spacing(4)]");
            let header = doc.create_node(Tag::Div);
            doc.set_attr(header, "data-slot", Some("card-header"));
            doc.set_class_list(header, "group/card-header @container/card-header grid auto-rows-min items-start gap-1 rounded-t-xl px-(--card-spacing)");
            let title = doc.create_node(Tag::Div);
            doc.set_attr(title, "data-slot", Some("card-title"));
            doc.set_class_list(title, "font-heading text-base leading-snug font-medium group-data-[size=sm]/card:text-sm");
            let txt = doc.create_node(Tag::Text);
            doc.set_attr(txt, "data-bake-text", Some("1"));
            doc.set_text(txt, "Notifications");
            doc.insert_node(title, txt, std::ptr::null_mut());
            doc.insert_node(header, title, std::ptr::null_mut());
            doc.insert_node(card, header, std::ptr::null_mut());
            doc.insert_node(doc.root, card, std::ptr::null_mut());
            doc.commit(342.0, 400.0);
            let hf = (*header).applied.frame.unwrap();
            let tf = (*title).applied.frame.unwrap();
            let txtf = (*txt).applied.frame.unwrap();
            eprintln!("REAL header={hf:?} title={tf:?} txt={txtf:?} title_fs={} title_lh={} txt_fs={} txt_lh={}",
                (*title).computed.inherited.font_size,
                (*title).computed.inherited.line_height,
                (*txt).computed.inherited.font_size,
                (*txt).computed.inherited.line_height,
            );
            assert_eq!(hf.x, 0.0);
            assert_eq!(tf.w, 310.0);
            assert_eq!(tf.h, 22.0);
        }
    }

    /// CSS anchor positioning (Chromium values): a fixed box with `top: anchor(bottom)` /
    /// `left: anchor(left)` sits under its anchor's laid-out box, `calc(anchor() + px)` adds,
    /// `bottom: anchor(top)` measures from the viewport's bottom, it follows the anchor when its
    /// scroll container scrolls, and an unknown anchor name keeps the fallback.
    #[test]
    fn anchor_insets_resolve_against_the_laid_out_anchor() {
        unsafe {
            let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
            doc.load_stylesheet(
                r#"
                * { box-sizing: border-box; margin: 0; padding: 0; }
                .scroller { position: absolute; left: 0; top: 0; width: 390px; height: 400px; overflow: scroll; }
                .spacer { height: 100px; }
                .anchor { margin-left: 40px; width: 120px; height: 30px; anchor-name: --a; }
                .below { position: fixed; position-anchor: --a; top: anchor(bottom, 1px); left: anchor(left, 2px); width: 60px; height: 20px; }
                .gap { position: fixed; top: calc(anchor(--a bottom) + 4px); left: anchor(--a right); width: 10px; height: 10px; }
                .above { position: fixed; bottom: anchor(--a top); left: anchor(--a center, 0px); width: 10px; height: 10px; }
                .lost { position: fixed; top: anchor(--nope bottom, 7px); left: 3px; width: 10px; height: 10px; }
                "#,
            );
            let mk = |doc: &mut Doc, class: &str| {
                let n = doc.create_node(Tag::Div);
                doc.set_class_list(n, class);
                n
            };
            let scroller = mk(&mut doc, "scroller");
            doc.insert_node(doc.root, scroller, std::ptr::null_mut());
            let spacer = mk(&mut doc, "spacer");
            doc.insert_node(scroller, spacer, std::ptr::null_mut());
            let anchor = mk(&mut doc, "anchor");
            doc.insert_node(scroller, anchor, std::ptr::null_mut());
            let tall = mk(&mut doc, "spacer");
            doc.insert_node(scroller, tall, std::ptr::null_mut());
            let mut boxes = Vec::new();
            for class in ["below", "gap", "above", "lost"] {
                let b = mk(&mut doc, class);
                doc.insert_node(doc.root, b, std::ptr::null_mut());
                boxes.push(b);
            }
            doc.commit(390.0, 844.0);
            let at = |n: *mut crate::node::Node| {
                let f = (*n).applied.frame.unwrap();
                (f.x, f.y)
            };
            // The anchor's box: x 40..160, y 100..130.
            assert_eq!(at(boxes[0]), (40.0, 130.0), "top: anchor(bottom), left: anchor(left)");
            assert_eq!(at(boxes[1]), (160.0, 134.0), "calc(anchor(bottom) + 4px), left: anchor(right)");
            assert_eq!(at(boxes[2]), (100.0, 90.0), "bottom: anchor(top) from the viewport bottom");
            assert_eq!(at(boxes[3]), (3.0, 7.0), "no anchor named --nope: the fallback");

            doc.set_scroll_offset(scroller, 0.0, 60.0);
            doc.commit(390.0, 844.0);
            assert_eq!(at(boxes[0]), (40.0, 70.0), "follows the anchor as its container scrolls");
        }
    }

    /// `anchor-size()` takes the anchor's laid-out width / height, and `position-try-fallbacks:
    /// flip-block` puts a box above its anchor when it would overflow below (Chromium values),
    /// but keeps the base placement when it fits.
    #[test]
    fn anchor_size_and_flip_block_follow_chromium() {
        unsafe {
            let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
            doc.load_stylesheet(
                r#"
                * { box-sizing: border-box; margin: 0; padding: 0; }
                .low { position: absolute; left: 20px; top: 780px; width: 150px; height: 40px; anchor-name: --low; }
                .high { position: absolute; left: 20px; top: 100px; width: 150px; height: 40px; anchor-name: --high; }
                .menu { position: fixed; top: calc(anchor(bottom) + 4px); left: anchor(left); width: anchor-size(width); height: 120px; position-try-fallbacks: flip-block; }
                .m-low { position-anchor: --low; }
                .m-high { position-anchor: --high; }
                "#,
            );
            let mk = |doc: &mut Doc, class: &str| {
                let n = doc.create_node(Tag::Div);
                doc.set_class_list(n, class);
                doc.insert_node(doc.root, n, std::ptr::null_mut());
                n
            };
            mk(&mut doc, "low");
            mk(&mut doc, "high");
            let below = mk(&mut doc, "menu m-high");
            let flipped = mk(&mut doc, "menu m-low");
            doc.commit(390.0, 844.0);
            let f = |n: *mut crate::node::Node| {
                let f = (*n).applied.frame.unwrap();
                (f.x, f.y, f.w, f.h)
            };
            assert_eq!(f(below), (20.0, 144.0, 150.0, 120.0), "room below: base placement, anchor-size(width)");
            // flip-block: `bottom: calc(anchor(top) + 4px)`, so its bottom edge is 4px above 780.
            assert_eq!(f(flipped), (20.0, 780.0 - 4.0 - 120.0, 150.0, 120.0), "no room below: flipped above");
        }
    }

    /// A change to an element restyles the elements whose selectors test it in another position
    /// (Chromium's invalidation): `.open .x` when the parent's class changes, `.group:focus-within
    /// .x` when focus enters it, and `.card:has(.on)` / `.row:has(> .on) .label` when a child
    /// gains a class.
    #[test]
    fn relational_selectors_restyle_the_elements_they_reach() {
        unsafe {
            let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
            doc.load_stylesheet(
                r#"
                .x { width: 10px; height: 10px; }
                .open .x { width: 20px; }
                .group:focus-within .x { height: 30px; }
                .card { width: 100px; height: 40px; }
                .card:has(.on) { width: 200px; }
                .row:has(> .on) .label { width: 50px; }
                .label { width: 5px; height: 5px; }
                "#,
            );
            let mk = |doc: &mut Doc, parent: *mut crate::node::Node, class: &str| {
                let n = doc.create_node(Tag::Div);
                doc.set_class_list(n, class);
                doc.insert_node(parent, n, std::ptr::null_mut());
                n
            };
            let root = doc.root;
            let outer = mk(&mut doc, root, "group");
            let x = mk(&mut doc, outer, "x");
            let card = mk(&mut doc, root, "card row");
            let child = mk(&mut doc, card, "");
            let label = mk(&mut doc, card, "label");
            doc.commit(390.0, 844.0);
            let size = |n: *mut crate::node::Node| {
                let f = (*n).applied.frame.unwrap();
                (f.w, f.h)
            };
            assert_eq!(size(x), (10.0, 10.0));
            assert_eq!(size(card).0, 100.0);

            doc.set_class_list(outer, "group open");
            doc.commit(390.0, 844.0);
            assert_eq!(size(x), (20.0, 10.0), ".open .x after the parent's class changed");

            doc.input.set_focus(x, false);
            doc.commit(390.0, 844.0);
            assert_eq!(size(x), (20.0, 30.0), ".group:focus-within .x after focus entered");

            doc.set_class_list(child, "on");
            doc.commit(390.0, 844.0);
            assert_eq!(size(card).0, 200.0, ".card:has(.on) after a child gained the class");
            assert_eq!(size(label), (50.0, 5.0), ".row:has(> .on) .label");

            doc.set_class_list(child, "");
            doc.commit(390.0, 844.0);
            assert_eq!(size(card).0, 100.0, "and back when it lost it");
            assert_eq!(size(label), (5.0, 5.0));
        }
    }

    /// Intrinsic sizing keywords (Chromium values): a block with `width: fit-content` shrinks to
    /// its content (50px box + 2 * 10px padding = 70), `width: max-content` / `min-content` take the
    /// content's width, `height: fit-content` in a stretching flex row stays at its content.
    #[test]
    fn intrinsic_size_keywords_match_chromium() {
        unsafe {
            let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
            doc.load_stylesheet(
                r#"
                * { box-sizing: border-box; margin: 0; padding: 0; }
                .wrap { display: block; width: 300px; }
                .fit { width: fit-content; padding: 0 10px; }
                .maxw { width: max-content; }
                .minw { width: min-content; }
                .row { display: flex; height: 200px; }
                .fith { height: fit-content; }
                .box { width: 50px; height: 20px; }
                "#,
            );
            let mk = |doc: &mut Doc, class: &str| {
                let n = doc.create_node(Tag::Div);
                doc.set_class_list(n, class);
                n
            };
            let wrap = mk(&mut doc, "wrap");
            doc.insert_node(doc.root, wrap, std::ptr::null_mut());
            let mut probes = Vec::new();
            for class in ["fit", "maxw", "minw"] {
                let p = mk(&mut doc, class);
                let b = mk(&mut doc, "box");
                doc.insert_node(p, b, std::ptr::null_mut());
                doc.insert_node(wrap, p, std::ptr::null_mut());
                probes.push(p);
            }
            let row = mk(&mut doc, "row");
            let fith = mk(&mut doc, "fith");
            let b = mk(&mut doc, "box");
            doc.insert_node(fith, b, std::ptr::null_mut());
            doc.insert_node(row, fith, std::ptr::null_mut());
            doc.insert_node(wrap, row, std::ptr::null_mut());
            doc.commit(390.0, 844.0);

            let w = |n: *mut crate::node::Node| (*n).applied.frame.unwrap();
            assert_eq!(w(probes[0]).w, 70.0, "width: fit-content");
            assert_eq!(w(probes[1]).w, 50.0, "width: max-content");
            assert_eq!(w(probes[2]).w, 50.0, "width: min-content");
            assert_eq!(w(fith).h, 20.0, "height: fit-content in a stretching row");
        }
    }

    /// `max-width` / `min-width: max-content | min-content` limit the box to its own intrinsic
    /// width (Chromium 2026-12 values): shadcn NavigationMenu's `flex-1 max-w-max` root stays at
    /// its items (2 * 50 + 10 gap) instead of growing to the row, a block with padding shrinks
    /// to its content in either box-sizing, and the limit follows the content when it changes.
    #[test]
    fn intrinsic_width_limits_match_chromium() {
        unsafe {
            let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
            doc.load_stylesheet(
                r#"
                * { box-sizing: border-box; margin: 0; padding: 0; }
                .frow { display: flex; width: 300px; }
                .nav { display: flex; flex: 1; gap: 10px; max-width: max-content; }
                .wrap { display: block; width: 300px; }
                .mx { max-width: max-content; padding: 0 10px; }
                .cb { box-sizing: content-box; max-width: max-content; padding: 0 10px; }
                .mnw { width: 20px; min-width: max-content; }
                .mn { display: flex; flex-wrap: wrap; max-width: min-content; }
                .box { width: 50px; height: 20px; flex-shrink: 0; }
                "#,
            );
            let mk = |doc: &mut Doc, class: &str, parent: *mut crate::node::Node| {
                let n = doc.create_node(Tag::Div);
                doc.set_class_list(n, class);
                doc.insert_node(parent, n, std::ptr::null_mut());
                n
            };
            let root = doc.root;
            let frow = mk(&mut doc, "frow", root);
            let nav = mk(&mut doc, "nav", frow);
            mk(&mut doc, "box", nav);
            let last = mk(&mut doc, "box", nav);
            let wrap = mk(&mut doc, "wrap", root);
            let mut probes = Vec::new();
            for class in ["mx", "cb", "mnw", "mn"] {
                let p = mk(&mut doc, class, wrap);
                mk(&mut doc, "box", p);
                if class == "mn" {
                    mk(&mut doc, "box", p);
                }
                probes.push(p);
            }
            doc.commit(390.0, 844.0);

            let w = |n: *mut crate::node::Node| (*n).applied.frame.unwrap().w;
            assert_eq!(w(nav), 110.0, "flex: 1; max-width: max-content");
            assert_eq!(w(probes[0]), 70.0, "max-width: max-content with padding");
            assert_eq!(w(probes[1]), 70.0, "content-box max-width: max-content");
            assert_eq!(w(probes[2]), 50.0, "min-width: max-content over width: 20px");
            assert_eq!(w(probes[3]), 50.0, "max-width: min-content");

            doc.remove_node(nav, last);
            doc.commit(390.0, 844.0);
            assert_eq!(w(nav), 50.0, "the limit follows the content");
        }
    }

    /// The page is laid out inside `body`'s margin, as in Chromium: 8px by the user agent sheet
    /// (examples/rn-migration has no reset: Chromium puts its first box at (8, 8), 374 wide in a
    /// 390px viewport), or what a stylesheet sets.
    #[test]
    fn the_page_is_laid_out_inside_the_body_margin() {
        unsafe {
            for (css, origin, width) in [
                (".a { height: 10px; }", (8.0, 8.0), 374.0),
                ("body { margin: 0 } .a { height: 10px; }", (0.0, 0.0), 390.0),
                ("body { margin: 4px 12px } .a { height: 10px; }", (12.0, 4.0), 366.0),
            ] {
                let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
                doc.load_stylesheet(css);
                let a = doc.create_node(Tag::Div);
                doc.set_class_list(a, "a");
                doc.insert_node(doc.root, a, std::ptr::null_mut());
                doc.commit(390.0, 844.0);
                let r = doc.node_rect(a);
                assert_eq!((r.x, r.y, r.w), (origin.0, origin.1, width), "{css}");
            }
        }
    }

    /// A `<button>` with `width: auto` laid out by a block container is as wide as its content
    /// (Blink `LayoutBox::AutowidthShouldFitContent`), not the container: examples/rn-migration's
    /// `<TouchableOpacity>` row in a `<List>` slot is 245.28 wide in a 374px slot in Chromium. A
    /// flex item stretches as any item does.
    #[test]
    fn a_block_level_button_fits_its_content() {
        unsafe {
            let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
            doc.load_stylesheet(
                r#"
                * { box-sizing: border-box; margin: 0; padding: 0; border: 0; }
                .wrap { display: block; width: 300px; }
                .col { display: flex; flex-direction: column; width: 300px; }
                .b { display: flex; flex-direction: row; gap: 12px; padding: 0 16px; }
                .blk { display: block; padding: 0 16px; }
                .fixed { display: flex; width: 200px; }
                .box { width: 50px; height: 20px; flex-shrink: 0; }
                "#,
            );
            let mk = |doc: &mut Doc, tag: Tag, class: &str, parent: *mut crate::node::Node| {
                let n = doc.create_node(tag);
                doc.set_class_list(n, class);
                doc.insert_node(parent, n, std::ptr::null_mut());
                n
            };
            let root = doc.root;
            let wrap = mk(&mut doc, Tag::Div, "wrap", root);
            let row = mk(&mut doc, Tag::Button, "b", wrap);
            mk(&mut doc, Tag::Div, "box", row);
            mk(&mut doc, Tag::Div, "box", row);
            let blk = mk(&mut doc, Tag::Button, "blk", wrap);
            mk(&mut doc, Tag::Div, "box", blk);
            let fixed = mk(&mut doc, Tag::Button, "fixed", wrap);
            mk(&mut doc, Tag::Div, "box", fixed);
            let col = mk(&mut doc, Tag::Div, "col", root);
            let item = mk(&mut doc, Tag::Button, "b", col);
            mk(&mut doc, Tag::Div, "box", item);
            let div = mk(&mut doc, Tag::Div, "b", wrap);
            mk(&mut doc, Tag::Div, "box", div);
            doc.commit(390.0, 844.0);

            let w = |n: *mut crate::node::Node| (*n).applied.frame.unwrap().w;
            assert_eq!(w(row), 144.0, "flex button in a block: 16 + 50 + 12 + 50 + 16");
            assert_eq!(w(blk), 82.0, "block button in a block: 16 + 50 + 16");
            assert_eq!(w(fixed), 200.0, "a width wins");
            assert_eq!(w(item), 300.0, "a flex item stretches");
            assert_eq!(w(div), 300.0, "a div fills its block container");
        }
    }

    /// `transform-origin` reaches the hosts as percentages of the laid-out border box: 10px of a
    /// 200px wide box is 5%, 25px of a 100px tall one 25%.
    #[test]
    fn transform_origin_resolves_against_the_laid_out_box() {
        unsafe {
            let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
            doc.load_stylesheet(
                r#"
                .a { width: 200px; height: 100px; transform: scale(2); transform-origin: 10px 25px; }
                .b { width: 200px; height: 100px; transform: scale(2); transform-origin: right top; }
                .c { width: 200px; height: 100px; transform: scale(2); }
                .d { width: 200px; height: 100px; font-size: 10px; transform: scale(2); transform-origin: 2em 60%; }
                .e { width: 200px; height: 100px; transform: scale(2); transform-origin: var(--o); --o: 50% 0px; }
                "#,
            );
            let mut nodes = Vec::new();
            for class in ["a", "b", "c", "d", "e"] {
                let n = doc.create_node(Tag::Div);
                doc.set_class_list(n, class);
                doc.insert_node(doc.root, n, std::ptr::null_mut());
                nodes.push(n);
            }
            doc.commit(390.0, 844.0);
            let origin = |n: *mut crate::node::Node| {
                let f = (*n).applied.frame.unwrap();
                (*n).computed.transform_origin_pct(f.w, f.h)
            };
            assert_eq!(origin(nodes[0]), (5.0, 25.0), "10px 25px");
            assert_eq!(origin(nodes[1]), (100.0, 0.0), "right top");
            assert_eq!(origin(nodes[2]), (50.0, 50.0), "initial");
            assert_eq!(origin(nodes[3]), (10.0, 60.0), "2em 60%");
            assert_eq!(origin(nodes[4]), (50.0, 0.0), "var()");
        }
    }

    /// CSS Container Queries (`container`, `container-type`, `container-name`, `@container`):
    /// matches Chromium's size-container pass (shadcn Field `@container field-group (width>=28rem)`
    /// and unnamed `@container (min-width: 250px)`), re-resolving descendants when container size changes.
    #[test]
    fn container_queries_resolve_against_laid_out_container_size() {
        unsafe {
            let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
            doc.load_stylesheet(
                r#"
                body { margin: 0; font-size: 16px; }
                .group { container: field-group / inline-size; width: 500px; }
                .group.narrow { width: 300px; }
                .unnamed { container-type: inline-size; width: 260px; }
                .field { display: flex; flex-direction: column; }
                .item { width: 100px; height: 20px; }
                @container field-group (width>=28rem) {
                    .field { flex-direction: row; }
                }
                .probe { width: 50px; height: 10px; }
                @container (min-width: 250px) {
                    .probe { height: 40px; }
                }
                "#,
            );
            let group = doc.create_node(Tag::Div);
            doc.set_class_list(group, "group");
            doc.insert_node(doc.root, group, std::ptr::null_mut());

            let field = doc.create_node(Tag::Div);
            doc.set_class_list(field, "field");
            doc.insert_node(group, field, std::ptr::null_mut());

            let a = doc.create_node(Tag::Div);
            doc.set_class_list(a, "item");
            doc.insert_node(field, a, std::ptr::null_mut());

            let b = doc.create_node(Tag::Div);
            doc.set_class_list(b, "item");
            doc.insert_node(field, b, std::ptr::null_mut());

            let unnamed = doc.create_node(Tag::Div);
            doc.set_class_list(unnamed, "unnamed");
            doc.insert_node(doc.root, unnamed, std::ptr::null_mut());

            let probe = doc.create_node(Tag::Div);
            doc.set_class_list(probe, "probe");
            doc.insert_node(unnamed, probe, std::ptr::null_mut());

            doc.commit(600.0, 800.0);

            // 500px >= 28rem (448px): .field is flex-direction: row, so `b` is at x=100, y=0.
            let bf_wide = (*b).applied.frame.unwrap();
            assert_eq!((bf_wide.x, bf_wide.y), (100.0, 0.0), "wide field-group should be row");
            // 260px >= 250px: unnamed container query matches, so probe height is 40px.
            assert_eq!((*probe).applied.frame.unwrap().h, 40.0, "unnamed @container should match");

            // Shrink .group to 300px (< 448px): .field returns to column, so `b` is at x=0, y=20.
            doc.set_class_list(group, "group narrow");
            doc.commit(600.0, 800.0);
            let bf_narrow = (*b).applied.frame.unwrap();
            assert_eq!((bf_narrow.x, bf_narrow.y), (0.0, 20.0), "narrow field-group should revert to column");
        }
    }

    #[test]
    fn scroll_margin_and_scroll_padding_computed_style_match_chromium() {
        unsafe {
            let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
            doc.load_stylesheet(
                r#"
                .scroller {
                    overflow-y: auto;
                    overflow-x: hidden;
                    height: 200px;
                    scroll-padding-block: 12px 10%;
                }
                .item {
                    height: 40px;
                    scroll-margin-block: 6px 14px;
                }
                "#,
            );
            let scroller = doc.create_node(Tag::Div);
            doc.set_class_list(scroller, "scroller");
            doc.insert_node(doc.root, scroller, std::ptr::null_mut());

            let item = doc.create_node(Tag::Div);
            doc.set_class_list(item, "item");
            doc.insert_node(scroller, item, std::ptr::null_mut());

            doc.commit(320.0, 400.0);

            assert_eq!(doc.computed_style_prop(scroller, "overflow-y"), "auto");
            assert_eq!(doc.computed_style_prop(scroller, "overflow-x"), "hidden");
            assert_eq!(doc.computed_style_prop(scroller, "scroll-padding-top"), "12px");
            assert_eq!(doc.computed_style_prop(scroller, "scroll-padding-bottom"), "10%");
            assert_eq!(doc.computed_style_prop(scroller, "scroll-padding-left"), "auto");
            assert_eq!(doc.computed_style_prop(item, "scroll-margin-top"), "6px");
            assert_eq!(doc.computed_style_prop(item, "scroll-margin-bottom"), "14px");
            assert_eq!(doc.computed_style_prop(item, "scroll-margin-left"), "0px");
        }
    }

    #[test]
    fn flex_order_and_inline_percent_translate_match_chromium() {
        unsafe {
            let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
            doc.load_stylesheet(
                r#"
                body { margin: 0; }
                .row { display: flex; flex-direction: row; width: 200px; }
                .first { width: 100px; height: 20px; }
                .second { width: 30px; height: 20px; order: -9999; }
                .thumb { position: absolute; left: 50%; width: 12px; height: 12px; }
                "#,
            );
            let row = doc.create_node(Tag::Div);
            doc.set_class_list(row, "row");
            doc.insert_node(doc.root, row, std::ptr::null_mut());

            let first = doc.create_node(Tag::Div);
            doc.set_class_list(first, "first");
            doc.insert_node(row, first, std::ptr::null_mut());

            let second = doc.create_node(Tag::Div);
            doc.set_class_list(second, "second");
            doc.insert_node(row, second, std::ptr::null_mut());

            let thumb = doc.create_node(Tag::Span);
            doc.set_class_list(thumb, "thumb");
            doc.set_style(thumb, crate::style_keys::StyleKey::TranslateX, -50.0, crate::style_keys::UNIT_PERCENT);
            doc.insert_node(doc.root, thumb, std::ptr::null_mut());

            doc.commit(200.0, 200.0);

            // order: -9999 moves `.second` to x=0 and shifts `.first` to x=30.
            assert_eq!((*second).applied.frame.unwrap().x, 0.0, "order-first child must be placed first");
            assert_eq!((*first).applied.frame.unwrap().x, 30.0, "DOM-first child must follow order-first child");
            // Inline translateX(-50%) on a 12px-wide box resolves to tx = -6px.
            assert_eq!((*thumb).computed.transform.tx, -6.0, "inline translateX(-50%) must resolve against laid-out width");
        }
    }

    #[test]
    fn tab_size_expands_pre_tabs_and_empty_clip_path_hides_paint() {
        unsafe {
            let mut captured = String::new();
            unsafe extern "C" fn on_set_text(
                ctx: *mut std::ffi::c_void,
                _view: *mut std::ffi::c_void,
                utf8: *const u8,
                len: usize,
                _meta: *const crate::style::AppliedTextMeta,
            ) {
                let s = std::str::from_utf8(std::slice::from_raw_parts(utf8, len)).unwrap();
                if !s.is_empty() {
                    let out = &mut *(ctx as *mut String);
                    *out = s.to_owned();
                }
            }
            unsafe extern "C" fn on_create(
                _ctx: *mut std::ffi::c_void,
                _kind: u32,
            ) -> *mut std::ffi::c_void {
                static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(1);
                NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed) as *mut std::ffi::c_void
            }
            let mut doc = Doc::new(
                HostCallbacks {
                    ctx: &mut captured as *mut String as *mut std::ffi::c_void,
                    create_view: Some(on_create),
                    set_text: Some(on_set_text),
                    ..Default::default()
                },
                1 as *mut std::ffi::c_void,
            );
            doc.load_stylesheet(
                r#"
                .code { white-space: pre; tab-size: 4; }
                .sr { width: 1px; height: 1px; background-color: #ff0000; clip-path: inset(50%); }
                "#,
            );
            let pre = doc.create_node(Tag::Pre);
            doc.set_class_list(pre, "code");
            doc.set_text(pre, "a\tb");
            doc.insert_node(doc.root, pre, std::ptr::null_mut());

            let sr = doc.create_node(Tag::Span);
            doc.set_class_list(sr, "sr");
            doc.insert_node(doc.root, sr, std::ptr::null_mut());

            doc.commit(320.0, 400.0);
            assert_eq!(captured, "a   b", "tab-size: 4 must expand 'a\\tb' to 'a   b'");
            let vis = (*sr).applied.visual.expect("sr visual");
            assert_eq!(vis.opacity, 0.0, "clip-path: inset(50%) must suppress paint via opacity 0");
        }
    }

    #[test]
    fn text_wrap_balance_pretty_and_nowrap_match_chromium() {
        unsafe {
            let mut captured: std::collections::HashMap<usize, String> = std::collections::HashMap::new();
            unsafe extern "C" fn on_set_text(
                ctx: *mut std::ffi::c_void,
                view: *mut std::ffi::c_void,
                utf8: *const u8,
                len: usize,
                _meta: *const crate::style::AppliedTextMeta,
            ) {
                let s = std::str::from_utf8(std::slice::from_raw_parts(utf8, len)).unwrap();
                let map = &mut *(ctx as *mut std::collections::HashMap<usize, String>);
                map.insert(view as usize, s.to_owned());
            }
            unsafe extern "C" fn on_create(
                _ctx: *mut std::ffi::c_void,
                _kind: u32,
            ) -> *mut std::ffi::c_void {
                static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(100);
                NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed) as *mut std::ffi::c_void
            }
            // Monospace metric: 7.0 px per char, 20.0 px line height.
            unsafe extern "C" fn on_measure(
                _ctx: *mut std::ffi::c_void,
                utf8: *const u8,
                len: usize,
                _font_size: f32,
                _weight: u16,
                max_lines: u8,
                max_w: f32,
                out_w: *mut f32,
                out_h: *mut f32,
            ) {
                let s = std::str::from_utf8(std::slice::from_raw_parts(utf8, len)).unwrap();
                let w = (s.chars().count() as f32) * 7.0;
                if max_lines == 1 || !max_w.is_finite() || w <= max_w {
                    *out_w = w.min(max_w);
                    *out_h = 20.0;
                } else {
                    let lines = (w / max_w).ceil().max(1.0);
                    *out_w = max_w;
                    *out_h = lines * 20.0;
                }
            }
            let mut doc = Doc::new(
                HostCallbacks {
                    ctx: &mut captured as *mut std::collections::HashMap<usize, String> as *mut std::ffi::c_void,
                    create_view: Some(on_create),
                    set_text: Some(on_set_text),
                    measure_text: Some(on_measure),
                    ..Default::default()
                },
                1 as *mut std::ffi::c_void,
            );
            doc.load_stylesheet(
                r#"
                .bal { width: 370px; font-size: 14px; line-height: 20px; text-wrap: balance; }
                .prt { width: 300px; font-size: 14px; line-height: 20px; text-wrap: pretty; }
                .nw { width: 80px; font-size: 14px; line-height: 20px; text-wrap: nowrap; }
                "#,
            );
            let alert = "Your payment of $29.99 has been processed. A receipt has been sent to your email address.";
            let bal_wrap = doc.create_node(Tag::Div);
            doc.set_class_list(bal_wrap, "bal");
            let bal = doc.create_node(Tag::Span);
            doc.set_attr(bal, "data-bake-text", Some("1"));
            doc.set_text(bal, alert);
            doc.insert_node(bal_wrap, bal, std::ptr::null_mut());
            doc.insert_node(doc.root, bal_wrap, std::ptr::null_mut());

            let prt = doc.create_node(Tag::P);
            doc.set_class_list(prt, "prt");
            doc.set_text(prt, alert);
            doc.insert_node(doc.root, prt, std::ptr::null_mut());

            let nw = doc.create_node(Tag::P);
            doc.set_class_list(nw, "nw");
            doc.set_text(nw, "Two words here");
            doc.insert_node(doc.root, nw, std::ptr::null_mut());

            doc.commit(400.0, 400.0);

            // At 370px (7px/char), greedy wraps 52+36 chars; text-wrap: balance splits 44+44 while
            // keeping DOM text untouched for a11y/textContent.
            let bal_sent = captured.get(&((*bal).view as usize)).expect("bal text");
            assert_eq!(
                bal_sent,
                "Your payment of $29.99 has been processed. A\nreceipt has been sent to your email address."
            );
            assert_eq!((*bal).text.as_deref(), Some(alert), "DOM text must stay untouched for a11y/textContent");

            // text-wrap: pretty avoids orphan single word "address." on the last line.
            let prt_sent = captured.get(&((*prt).view as usize)).expect("prt text");
            assert!(
                !prt_sent.ends_with("\naddress."),
                "text-wrap: pretty should avoid orphan last word; got: {prt_sent:?}"
            );

            // text-wrap: nowrap sets effective white_space = 1 (nowrap).
            assert_eq!((*nw).computed.inherited.white_space, 1);
            assert_eq!((*nw).computed.inherited.text_wrap, 1);
        }
    }

    /// `<Pressable>` renders `<button>` with inline `display: flex; flex-direction: column;
    /// text-align: start`. Inline `display: flex` disables `<button>`'s UA intrinsic centering
    /// (`align-items: center` / `justify-content: center`), and inline `text-align: start`
    /// inherits through `css_computed` to descendant `<Text>` nodes instead of leaking UA
    /// `button { text-align: center }`.
    #[test]
    fn pressable_inline_flex_and_text_align_override_button_ua_defaults() {
        use crate::style_keys::{StyleKey, UNIT_POINT};
        use crate::tags::DISPLAY_FLEX;

        unsafe {
            // Case 1: With CSS stylesheet (UA `button { display: inline-block; text-align: center }`)
            let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
            doc.load_stylesheet("* { box-sizing: border-box; margin: 0; padding: 0; } .bake-text { display: block; }");

            // Switch-like Pressable: 42x24 column flex, justify-content: center, padding-horizontal: 3,
            // NO align-items specified -> 18x18 thumb must align left at x=3, NOT centered at x=12.
            let switch_btn = doc.create_node(Tag::Button);
            doc.set_style(switch_btn, StyleKey::Display, DISPLAY_FLEX as f64, UNIT_POINT);
            doc.set_style(switch_btn, StyleKey::FlexDirection, 1.0, UNIT_POINT); // column
            doc.set_style(switch_btn, StyleKey::JustifyContent, 2.0, UNIT_POINT); // center
            doc.set_style(switch_btn, StyleKey::TextAlign, 0.0, UNIT_POINT); // start
            doc.set_style(switch_btn, StyleKey::Width, 42.0, UNIT_POINT);
            doc.set_style(switch_btn, StyleKey::Height, 24.0, UNIT_POINT);
            doc.set_style(switch_btn, StyleKey::PaddingLeft, 3.0, UNIT_POINT);
            doc.set_style(switch_btn, StyleKey::PaddingRight, 3.0, UNIT_POINT);
            doc.set_style(switch_btn, StyleKey::BorderWidth, 0.0, UNIT_POINT);

            let thumb = doc.create_node(Tag::Div);
            doc.set_style(thumb, StyleKey::Width, 18.0, UNIT_POINT);
            doc.set_style(thumb, StyleKey::Height, 18.0, UNIT_POINT);
            doc.insert_node(switch_btn, thumb, std::ptr::null_mut());
            doc.insert_node(doc.root, switch_btn, std::ptr::null_mut());

            // Row-like Pressable with child Text: child Text must inherit text-align: start (0),
            // NOT UA button text-align: center (1).
            let row_btn = doc.create_node(Tag::Button);
            doc.set_style(row_btn, StyleKey::Display, DISPLAY_FLEX as f64, UNIT_POINT);
            doc.set_style(row_btn, StyleKey::FlexDirection, 0.0, UNIT_POINT); // row
            doc.set_style(row_btn, StyleKey::TextAlign, 0.0, UNIT_POINT); // start
            doc.set_style(row_btn, StyleKey::Width, 200.0, UNIT_POINT);

            let row_label = doc.create_node(Tag::Span);
            doc.set_class_list(row_label, "bake-text");
            doc.set_text(row_label, "src");
            doc.insert_node(row_btn, row_label, std::ptr::null_mut());
            doc.insert_node(doc.root, row_btn, std::ptr::null_mut());

            // Plain HTML <button> (no inline display / textAlign) keeps UA intrinsic centering and
            // child text-align: center (1).
            let plain_btn = doc.create_node(Tag::Button);
            doc.set_style(plain_btn, StyleKey::Width, 100.0, UNIT_POINT);
            doc.set_style(plain_btn, StyleKey::Height, 40.0, UNIT_POINT);
            let plain_label = doc.create_node(Tag::Span);
            doc.set_text(plain_label, "OK");
            doc.insert_node(plain_btn, plain_label, std::ptr::null_mut());
            doc.insert_node(doc.root, plain_btn, std::ptr::null_mut());

            doc.commit(390.0, 844.0);

            assert_eq!(
                (*switch_btn).computed.align_items,
                0,
                "Pressable inline display: flex must not inherit button_intrinsic_center align_items=center"
            );
            let thumb_frame = (*thumb).applied.frame.expect("thumb frame");
            assert_eq!(
                thumb_frame.x, 3.0,
                "unchecked switch thumb must sit at left padding (x=3), not centered (x=12)"
            );
            assert_eq!(
                (*row_btn).computed.justify_content,
                0,
                "Pressable inline display: flex must default justify_content to flex-start (0)"
            );
            assert_eq!(
                (*row_label).computed.inherited.text_align,
                0,
                "child Text inside Pressable must inherit inline text-align: start (0), not UA center (1)"
            );
            assert_eq!(
                (*plain_btn).computed.align_items,
                3,
                "plain <button> keeps UA vertical centering"
            );
            assert_eq!(
                (*plain_btn).computed.justify_content,
                2,
                "plain <button> keeps UA horizontal centering"
            );
            assert_eq!(
                (*plain_label).computed.inherited.text_align,
                1,
                "child inside plain <button> still inherits UA text-align: center"
            );

            // Case 2: Zero-CSS fast path (`StyleComputed::resolve`) must match.
            let mut nocss = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
            let nb = nocss.create_node(Tag::Button);
            nocss.set_style(nb, StyleKey::Display, DISPLAY_FLEX as f64, UNIT_POINT);
            nocss.set_style(nb, StyleKey::FlexDirection, 1.0, UNIT_POINT);
            nocss.set_style(nb, StyleKey::JustifyContent, 2.0, UNIT_POINT);
            nocss.set_style(nb, StyleKey::Width, 42.0, UNIT_POINT);
            nocss.set_style(nb, StyleKey::Height, 24.0, UNIT_POINT);
            nocss.set_style(nb, StyleKey::PaddingLeft, 3.0, UNIT_POINT);
            let nt = nocss.create_node(Tag::Div);
            nocss.set_style(nt, StyleKey::Width, 18.0, UNIT_POINT);
            nocss.set_style(nt, StyleKey::Height, 18.0, UNIT_POINT);
            nocss.insert_node(nb, nt, std::ptr::null_mut());
            nocss.insert_node(nocss.root, nb, std::ptr::null_mut());
            nocss.commit(390.0, 844.0);
            assert_eq!((*nb).computed.align_items, 0, "no-CSS Pressable align_items");
            assert_eq!((*nt).applied.frame.expect("nt frame").x, 3.0, "no-CSS switch thumb x=3");
        }
    }

    #[test]
    fn inline_font_size_recomputes_unitless_css_line_height() {
        use crate::style_keys::{StyleKey, UNIT_POINT};
        unsafe {
            let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
            doc.load_stylesheet(
                "body { font-size: 16px; line-height: 1.4; }
                 .text-base { font-size: 14px; line-height: 1.4; }
                 .fixed-lh { font-size: 14px; line-height: 24px; }",
            );
            // 1. Unitless CSS line-height + inline fontSize: 12 -> 12 * 1.4 = 16.8 (1/64 truncated = 16.796875).
            let a = doc.create_node(Tag::Text);
            doc.set_class_list(a, "text-base");
            doc.set_style(a, StyleKey::FontSize, 12.0, UNIT_POINT);
            doc.insert_node(doc.root, a, std::ptr::null_mut());

            // 2. Fixed px CSS line-height + inline fontSize: 12 -> stays 24px.
            let b = doc.create_node(Tag::Text);
            doc.set_class_list(b, "fixed-lh");
            doc.set_style(b, StyleKey::FontSize, 12.0, UNIT_POINT);
            doc.insert_node(doc.root, b, std::ptr::null_mut());

            // 3. Unitless CSS line-height + inline fontSize: 12 + inline lineHeight: 20 -> 20px wins.
            let c = doc.create_node(Tag::Text);
            doc.set_class_list(c, "text-base");
            doc.set_style(c, StyleKey::FontSize, 12.0, UNIT_POINT);
            doc.set_style(c, StyleKey::LineHeight, 20.0, UNIT_POINT);
            doc.insert_node(doc.root, c, std::ptr::null_mut());

            doc.commit(390.0, 844.0);
            let expected = ((12.0_f64 * 1.4) as f32 * 64.0).trunc() / 64.0;
            assert!(
                ((*a).computed.inherited.line_height - expected).abs() < 0.001,
                "unitless line-height must scale with inline fontSize: expected {expected}, got {}",
                (*a).computed.inherited.line_height
            );
            assert!(
                ((*b).computed.inherited.line_height - 24.0).abs() < 0.001,
                "fixed px line-height must not change with inline fontSize: got {}",
                (*b).computed.inherited.line_height
            );
            assert!(
                ((*c).computed.inherited.line_height - 20.0).abs() < 0.001,
                "inline lineHeight must override CSS factor: got {}",
                (*c).computed.inherited.line_height
            );
        }
    }

}
