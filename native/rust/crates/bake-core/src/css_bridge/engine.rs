//! Author stylesheet storage, media environment tracking, and lazy `StyleResolver` lifecycle.

use std::sync::Arc;

use bake_css::{
    ColorScheme, ComputedStyle as CssComputed, CssDirection, ElementState, MediaEnvironment,
    PseudoElement, Rgba, SafeAreaInsets, StyleResolver, StyleSheet,
};

use super::convert::{len_to_dim, overflow_to_u8, rgba_to_argb};
use super::element::NodeCssHandle;
use crate::node::Node;
use crate::style::Dim;

/// One author stylesheet, in cascade order. A keyed sheet (`CssEngine::set_stylesheet`) is
/// replaced or removed in place under its key; `raw` is its trimmed source text.
pub(super) struct SheetEntry {
    pub(super) key: Option<String>,
    pub(super) raw: String,
    pub(super) sheet: StyleSheet,
}

impl SheetEntry {
    fn new(key: Option<&str>, trimmed: &str) -> Self {
        Self {
            key: key.map(str::to_owned),
            raw: trimmed.to_owned(),
            sheet: StyleSheet::new(trimmed),
        }
    }
}

/// Manages author stylesheets and the lazily rebuilt `bake-css` `StyleResolver`.
pub struct CssEngine {
    pub(super) sheets: Vec<SheetEntry>,
    has_style_attrs: bool,
    relational_keys_stale: bool,
    pub(super) resolver: Option<StyleResolver>,
    root_style: Option<Arc<CssComputed>>,
    env: MediaEnvironment,
    pub(super) modal_resolver: Option<StyleResolver>,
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
            if self.modal_resolver.is_none()
                && !self.resolver.as_ref().is_some_and(StyleResolver::reads_safe_area)
            {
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
    /// its own scoped rules, and 0.8.0 frames embed it twice) adds only the rest, so replacing
    /// the keyed sheet replaces every copy of its rules. Returns whether anything was added.
    pub fn add_stylesheet(&mut self, css: &str) -> bool {
        let trimmed = css.trim();
        if trimmed.is_empty() || self.sheets.iter().any(|existing| existing.raw.contains(trimmed)) {
            return false;
        }
        let mut rest = std::borrow::Cow::Borrowed(trimmed);
        for keyed in self.sheets.iter().filter(|s| s.key.is_some()) {
            if rest.contains(keyed.raw.as_str()) {
                rest = std::borrow::Cow::Owned(rest.replace(keyed.raw.as_str(), ""));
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

    pub(crate) fn ensure_modal_resolver(
        &mut self,
        (w, h): (f32, f32),
        [top, right, bottom, left]: [f32; 4],
    ) {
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
                let computed =
                    resolver.resolve_style_attribute(&handle, style_str, Some(parent.as_ref()));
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn set_environment_and_safe_area_detect_meaningful_changes() {
        let mut engine = CssEngine::new();
        assert!(engine.set_environment(390.0, 844.0, false, 2.0));
        assert!(!engine.set_environment(390.2, 844.2, false, 2.005));
        assert!(engine.set_environment(390.0, 844.0, true, 2.0));
        assert!(engine.set_environment(390.0, 844.0, true, 3.0));

        // Safe area change without any stylesheet reading env(safe-area-inset-*) does not invalidate
        engine.add_stylesheet(".a { width: 10px; }");
        engine.ensure_resolver();
        assert!(!engine.set_safe_area(44.0, 0.0, 34.0, 0.0));
        assert!(engine.resolver.is_some());
    }
}
