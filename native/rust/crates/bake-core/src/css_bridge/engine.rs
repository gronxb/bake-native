//! Author stylesheet storage, media environment tracking, and lazy backend resolver lifecycle.

use std::sync::Arc;

use bake_css::{
    ColorScheme, ComputedStyle as CssComputed, CssDirection, DeviceMedia, ElementState, MediaEnvironment,
    PseudoElement, Rgba, SafeAreaInsets,
};

use super::backend::{CssBackend, CssBackendResolver, DefaultCssBackend};
use super::convert::{len_to_dim, overflow_to_u8, rgba_to_argb};
use super::scope::{Built, ScopeEntry, StyleContext};
use crate::node::Node;
use crate::style::Dim;

/// One author stylesheet, in cascade order. A keyed sheet (`CssEngine::set_stylesheet`) is
/// replaced or removed in place under its key; `raw` is its trimmed source text.
pub(super) struct SheetEntry<B: CssBackend> {
    pub(super) key: Option<String>,
    pub(super) raw: String,
    pub(super) sheet: B::Sheet,
}

impl<B: CssBackend> SheetEntry<B> {
    fn new(key: Option<&str>, trimmed: &str) -> Self {
        Self {
            key: key.map(str::to_owned),
            raw: trimmed.to_owned(),
            sheet: B::parse_sheet(trimmed),
        }
    }
}

/// Manages author stylesheets and the lazily rebuilt CSS resolvers for the document (window
/// and modal environments) and each isolated style scope ([`super::scope`]).
///
/// Generic over [`CssBackend`], defaulting to [`DefaultCssBackend`] (`BakeCssBackend`).
pub struct CssEngine<B: CssBackend = DefaultCssBackend> {
    pub(super) sheets: Vec<SheetEntry<B>>,
    has_style_attrs: bool,
    relational_keys_stale: bool,
    pub(super) window: Option<Built<B>>,
    env: MediaEnvironment,
    /// Grows with each change of `env` that a media query can see.
    env_changes: u32,
    pub(super) modal: Option<Built<B>>,
    modal_env: Option<MediaEnvironment>,
    pub(super) scopes: Vec<ScopeEntry<B>>,
    /// `!NativeHostConfig::SYSTEM_DRAWS_SWITCH`, set once with the document.
    pub(crate) host_draws_switch: bool,
}

impl<B: CssBackend> Default for CssEngine<B> {
    fn default() -> Self {
        Self::with_backend()
    }
}

impl CssEngine<DefaultCssBackend> {
    /// Create a [`CssEngine`] backed by the compile-time [`DefaultCssBackend`].
    pub fn new() -> Self {
        Self::with_backend()
    }
}

impl<B: CssBackend> CssEngine<B> {
    /// Create a [`CssEngine`] backed by an explicit [`CssBackend`] `B`.
    pub fn with_backend() -> Self {
        Self {
            sheets: Vec::new(),
            has_style_attrs: false,
            relational_keys_stale: false,
            window: None,
            env: MediaEnvironment::new(ColorScheme::Light, 0.0, 0.0),
            env_changes: 0,
            modal: None,
            modal_env: None,
            scopes: Vec::new(),
            host_draws_switch: false,
        }
    }

    /// Name of the active [`CssBackend`] (e.g. `"bake-css"`).
    pub fn backend_name(&self) -> &'static str {
        B::NAME
    }

    pub fn is_empty(&self) -> bool {
        self.sheets.is_empty()
    }

    /// What `@media` is decided by, and how often it changed.
    pub fn environment(&self) -> (MediaEnvironment, u32) {
        (self.env, self.env_changes)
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
            self.env_changes = self.env_changes.wrapping_add(1);
            self.invalidate_resolvers();
        }
        changed
    }

    /// Returns whether styles depend on what changed. `matchMedia` hears of each change.
    pub fn set_device_media(&mut self, device: DeviceMedia) -> bool {
        let changed: Vec<_> = self.env.device.changed_features(&device).collect();
        if changed.is_empty() {
            return false;
        }
        self.env.device = device;
        self.env_changes = self.env_changes.wrapping_add(1);
        let asked = self.sheets.iter().any(|sheet| bake_css::asks_media(&sheet.raw, &changed));
        if asked {
            self.invalidate_resolvers();
        }
        asked
    }

    pub fn set_font_scale(&mut self, font_scale: f32) -> bool {
        let next = 16.0 * bake_css::clamp_font_scale(font_scale as f64);
        if (self.env.root_font_size - next).abs() > 1e-4 {
            self.env.root_font_size = next;
            self.env_changes = self.env_changes.wrapping_add(1);
            self.invalidate_resolvers();
            true
        } else {
            false
        }
    }

    /// Resolved `html` font-size in CSS px for the given [`StyleContext`] (window, modal, or isolated style scope).
    pub fn html_font_size_for(&self, cx: StyleContext) -> Option<f32> {
        let (resolver, _) = self.pick(cx)?;
        Some(resolver.html_style().font_size as f32)
    }

    /// Resolved `html` font-size in CSS px when stylesheets are loaded (lazily resolving if needed).
    pub fn html_font_size(&self) -> Option<f32> {
        if self.window.is_none() && self.sheets.is_empty() {
            return None;
        }
        Some(self.with_resolver(|r| r.html_style().font_size as f32))
    }

    /// Resolved `body` font-size in CSS px when stylesheets are loaded.
    pub fn body_font_size(&self) -> Option<f32> {
        let resolver = self.resolver()?;
        Some(resolver.body_style().font_size as f32)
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
            let reads_safe_area = |b: &Option<Built<B>>| b.as_ref().is_some_and(|b| b.resolver.reads_safe_area());
            if self.modal.is_none()
                && !reads_safe_area(&self.window)
                && !self.scopes.iter().any(|s| reads_safe_area(&s.window))
            {
                for b in std::iter::once(&mut self.window).chain(self.scopes.iter_mut().map(|s| &mut s.window)) {
                    if let Some(b) = b.as_mut() {
                        b.resolver.set_safe_area(next);
                    }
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

    fn sheet_refs(&self) -> Vec<&B::Sheet> {
        self.sheets.iter().map(|s| &s.sheet).collect()
    }

    /// Drop every resolver built from the stylesheets or the environment.
    fn invalidate_resolvers(&mut self) {
        self.window = None;
        for scope in &mut self.scopes {
            scope.window = None;
        }
        self.invalidate_modal_resolver();
    }

    pub fn invalidate_modal_resolver(&mut self) {
        self.modal = None;
        self.modal_env = None;
        for scope in &mut self.scopes {
            scope.modal = None;
        }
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
        if self.modal_env != Some(env) {
            self.invalidate_modal_resolver();
            self.modal_env = Some(env);
        }
        if self.modal.is_none() {
            self.modal = Some(Built::new(&self.sheets, None, env, self.host_draws_switch));
        }
        for scope in self.scopes.iter_mut().filter(|s| s.modal.is_none()) {
            scope.modal = Some(Built::new(&self.sheets, Some(&scope.key), env, self.host_draws_switch));
        }
    }

    pub(crate) fn observe_inline_style(&mut self) {
        self.has_style_attrs = true;
    }

    pub fn ensure_resolver(&mut self) {
        if self.window.is_none() && (!self.sheets.is_empty() || self.has_style_attrs) {
            self.window = Some(Built::new(&self.sheets, None, self.env, self.host_draws_switch));
        }
        for scope in self.scopes.iter_mut().filter(|s| s.window.is_none()) {
            scope.window = Some(Built::new(&self.sheets, Some(&scope.key), self.env, self.host_draws_switch));
        }
    }

    fn resolver(&self) -> Option<&B::Resolver> {
        self.window.as_ref().map(|b| &b.resolver)
    }

    /// A new set of sheets requires rebuilding relational keys before incremental invalidation.
    pub(crate) fn begin_invalidation(&mut self) -> Option<(&bake_css::InvalidationIndex, bool)> {
        let index = self.window.as_ref()?.resolver.invalidation();
        Some((index, std::mem::take(&mut self.relational_keys_stale)))
    }

    /// The index of the last style pass. With new sheets every node restyles anyway.
    pub(crate) fn invalidation(&self) -> Option<&bake_css::InvalidationIndex> {
        Some(self.window.as_ref()?.resolver.invalidation())
    }

    /// Do not claim a native touch merely because the UA sheet styles active links.
    pub(crate) unsafe fn tests_active(&self, mut node: *const Node) -> bool {
        while !node.is_null() {
            let cx = StyleContext {
                modal: unsafe { (*node).element_state.contains(ElementState::MODAL) },
                scope: unsafe { self.scope_of(node) },
            };
            if let Some((resolver, _)) = self.pick(cx)
                && resolver.invalidation().may_test_active(super::NodeCssHandle(node))
            {
                return true;
            }
            node = unsafe { (*node).parent };
        }
        false
    }

    /// True when any active stylesheet rule is inside an `@container` block.
    pub fn has_container_queries(&self) -> bool {
        let scoped = self.scopes.iter().flat_map(|s| [&s.window, &s.modal]);
        std::iter::once(&self.window)
            .chain(std::iter::once(&self.modal))
            .chain(scoped)
            .any(|b| b.as_ref().is_some_and(|b| b.resolver.has_container_queries()))
    }

    /// Resolve a node's CSS style under `parent_css` (using style-sharing when possible),
    /// including any inline `style="..."` attribute declarations (`background`, `background-image`, `--*`, etc.).
    pub fn resolve_node(
        &self,
        node: *const Node,
        parent_css: Option<&Arc<CssComputed>>,
    ) -> Option<Arc<CssComputed>> {
        self.resolve_node_ex(node, parent_css, StyleContext::default())
    }

    /// Resolve a node's CSS style with the resolver for `cx`: the document's or a style
    /// scope's, in the window's environment or the modal layer's. With no `parent_css` the node
    /// inherits from that resolver's root.
    pub fn resolve_node_ex(
        &self,
        node: *const Node,
        parent_css: Option<&Arc<CssComputed>>,
        cx: StyleContext,
    ) -> Option<Arc<CssComputed>> {
        self.resolve_node_with_direction(node, parent_css, false, cx)
    }

    pub(crate) fn resolve_node_with_direction(
        &self,
        node: *const Node,
        parent_css: Option<&Arc<CssComputed>>,
        inherited_rtl: bool,
        cx: StyleContext,
    ) -> Option<Arc<CssComputed>> {
        let (resolver, root_style) = self.pick(cx)?;
        let rtl_root;
        let parent: &Arc<CssComputed> = match parent_css {
            Some(p) => p,
            None if inherited_rtl && root_style.direction != CssDirection::Rtl => {
                let mut cloned = (**root_style).clone();
                cloned.direction = CssDirection::Rtl;
                rtl_root = Arc::new(cloned);
                &rtl_root
            }
            None => root_style,
        };
        let inline_attr = unsafe { (*node).get_attr("style") }
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let inline_dir = unsafe { (*node).style.get(crate::style_keys::StyleKey::Direction) };
        match (inline_attr, inline_dir) {
            (Some(style_str), Some(dir_entry)) => {
                let dir_decl = if dir_entry.value as u8 == 1 {
                    ";direction:rtl;"
                } else {
                    ";direction:ltr;"
                };
                let mut merged = String::with_capacity(style_str.len() + dir_decl.len());
                merged.push_str(style_str);
                merged.push_str(dir_decl);
                let computed =
                    resolver.resolve_node_style_attribute(node, &merged, Some(parent.as_ref()));
                return Some(Arc::new(computed));
            }
            (Some(style_str), None) => {
                let computed =
                    resolver.resolve_node_style_attribute(node, style_str, Some(parent.as_ref()));
                return Some(Arc::new(computed));
            }
            (None, Some(dir_entry)) => {
                let dir_decl = if dir_entry.value as u8 == 1 {
                    "direction:rtl;"
                } else {
                    "direction:ltr;"
                };
                let computed =
                    resolver.resolve_node_style_attribute(node, dir_decl, Some(parent.as_ref()));
                return Some(Arc::new(computed));
            }
            (None, None) => {}
        }
        let (arc, _reads_parent) = resolver.resolve_node_shared(node, parent);
        Some(arc)
    }

    /// The style that the top of the tree of `cx` inherits from.
    pub(crate) fn root_css(&self, cx: StyleContext) -> Option<&CssComputed> {
        self.pick(cx).map(|(_, root)| root.as_ref())
    }

    pub fn root_style(&self) -> Option<&CssComputed> {
        self.window.as_ref().map(|b| &*b.root)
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

    /// The CSS Canvas system color underneath a transparent page.
    pub(crate) fn canvas_color_argb(&self) -> u32 {
        self.with_resolver(|r| rgba_to_argb(r.html_style().canvas_color()))
    }

    fn with_resolver<T>(&self, f: impl FnOnce(&B::Resolver) -> T) -> T {
        match self.resolver() {
            Some(resolver) => f(resolver),
            None => {
                let refs = self.sheet_refs();
                f(&B::build_resolver(&refs, self.env, self.host_draws_switch))
            }
        }
    }

    /// `body`'s margin (top, right, bottom, left): the user agent's 8px unless a stylesheet sets
    /// it. The document root stands for the viewport and `body` together, so it lays its
    /// children out inside these, where Chromium puts `body`'s content.
    pub fn body_margin(&self) -> Option<[Dim; 4]> {
        let resolver = self.resolver()?;
        let m = resolver.body_style().margin;
        let d = |l| len_to_dim(l, Dim::Point(0.0));
        Some([d(m.top), d(m.right), d(m.bottom), d(m.left)])
    }

    /// Return `Some(1)` (`hidden`) if `body` or `html` sets `overflow-y: hidden|clip`.
    pub fn root_overflow_y(&self) -> Option<u8> {
        let resolver = self.resolver()?;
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
        let Some(resolver) = self.resolver() else {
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

    /// True when any stylesheet `cx` resolves with defines a `::before` / `::after` /
    /// `::backdrop` / `::placeholder` rule.
    pub fn has_pseudo_rules(&self, cx: StyleContext) -> bool {
        self.pick(cx).is_some_and(|(r, _)| r.has_pseudo_rules())
    }

    /// True when any stylesheet `cx` resolves with defines a rule for `pe`.
    pub fn has_pseudo_rules_for(&self, pe: PseudoElement, cx: StyleContext) -> bool {
        self.pick(cx).is_some_and(|(r, _)| r.has_pseudo_rules_for(pe))
    }

    /// Validate a raw CSS inline `style` declaration list against `bake-css` and the document's
    /// loaded custom properties. Called only in dev builds via `__bn.lintInlineStyle`; never runs
    /// in release builds.
    pub fn lint_inline_style(&self, style_attr: &str) -> Option<String> {
        let mut vars = bake_css::Vars::new();
        for sheet in &self.sheets {
            bake_css::collect_vars(&sheet.raw, &mut vars);
        }
        bake_css::lint_inline_declarations(style_attr, None, &vars).map(|d| d.message)
    }

    /// Resolve a pseudo-element's full `CssComputed` style (`::before`, `::after`, `::placeholder`)
    /// inheriting from `base_style`. Returns `None` when no rule styles that pseudo-element.
    pub fn resolve_pseudo_style(
        &self,
        node: *const Node,
        pe: PseudoElement,
        base_style: &CssComputed,
        cx: StyleContext,
    ) -> Option<Arc<CssComputed>> {
        if node.is_null() {
            return None;
        }
        let (resolver, _) = self.pick(cx)?;
        if !resolver.has_pseudo_rules_for(pe) {
            return None;
        }
        resolver.resolve_pseudo(node, pe, base_style).map(Arc::new)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn set_environment_and_safe_area_detect_meaningful_changes() {
        let mut engine = CssEngine::<DefaultCssBackend>::new();
        assert!(engine.set_environment(390.0, 844.0, false, 2.0));
        assert!(!engine.set_environment(390.2, 844.2, false, 2.005));
        assert!(engine.set_environment(390.0, 844.0, true, 2.0));
        assert!(engine.set_environment(390.0, 844.0, true, 3.0));

        // Safe area change without any stylesheet reading env(safe-area-inset-*) does not invalidate
        engine.add_stylesheet(".a { width: 10px; }");
        engine.ensure_resolver();
        assert!(!engine.set_safe_area(44.0, 0.0, 34.0, 0.0));
        assert!(engine.window.is_some());
    }

    #[test]
    fn lint_inline_style_reports_rejected_declarations_with_sheet_vars() {
        let mut engine = CssEngine::<DefaultCssBackend>::new();
        engine.add_stylesheet(":root { --brand: #1e293b; --broken: banana; }");
        assert!(engine.lint_inline_style("box-shadow: 0px 2px 4px rgba(0,0,0,0.2);").is_none());
        assert!(engine.lint_inline_style("color: var(--brand);").is_none());
        assert!(engine.lint_inline_style("box-shadow: banana;").is_some());
        assert!(engine.lint_inline_style("color: var(--broken);").is_some());
    }

    #[test]
    fn lint_inline_style_refuses_a_filter_that_draws() {
        let mut engine = CssEngine::<DefaultCssBackend>::new();
        engine.add_stylesheet("@keyframes enter { from { opacity: 0; filter: blur(var(--tw-enter-blur, 0)); } }");
        assert!(engine.lint_inline_style("filter: grayscale(1);").is_some());
        assert!(engine.lint_inline_style("--tw-enter-blur: 0px;").is_none());
        assert!(engine.lint_inline_style("--other: 3px;").is_none());
        assert!(engine.lint_inline_style("filter: none;").is_none());
    }
}
