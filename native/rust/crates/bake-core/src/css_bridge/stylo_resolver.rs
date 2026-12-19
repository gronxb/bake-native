//! Stylo 0.26.0 CSS engine backend (`StyloResolver`), drop-in replacement for
//! `bake_css::StyleResolver` behind the `css-stylo` Cargo feature.

use std::collections::HashMap;
use std::sync::{Arc, Once};
use std::time::Instant;

use bake_css::{
    ColorScheme, ComputedStyle as CssComputed, ElementState as BakeElementState, InvalidationIndex,
    MediaEnvironment, PseudoElement as BakePseudo, Rgba, USER_AGENT_CSS,
};
use euclid::{Scale, Size2D};
use selectors::matching::{
    MatchingContext, MatchingForInvalidation, MatchingMode, NeedsSelectorFlags, QuirksMode,
    SelectorCaches,
};
use servo_arc::Arc as ServoArc;
use style::applicable_declarations::ApplicableDeclarationList;
use style::context::{CascadeInputs, TreeCountingCaches};
use style::device::Device;
use style::device::servo::{FontMetricsProvider, MediaData};
use style::font_metrics::FontMetrics;
use style::media_queries::{MediaList, MediaType};
use style::properties::style_structs::Font;
use style::properties::{
    CascadeReparenting, ComputedValues, parse_style_attribute,
};
use style::queries::values::{
    PrefersColorScheme, PrefersContrast, PrefersReducedMotion, PrefersReducedTransparency,
};
use style::rule_cache::RuleCacheConditions;
use style::rule_tree::{RuleCascadeFlags, StrongRuleNode};
use style::selector_parser::PseudoElement as StyloPseudo;
use style::servo::media_features::PointerCapabilities;
use style::shared_lock::{Locked, SharedRwLock, StylesheetGuards};
use style::stylesheets::{
    AllowImportRules, CssRuleType, DocumentStyleSheet, Origin, Stylesheet, UrlExtraData,
};
use style::stylist::{RuleInclusion, Stylist};
use style::values::computed::font::GenericFontFamily;
use style::values::computed::{CSSPixelLength, Length as StyloLength};
use style::values::specified::font::QueryFontMetricsFlags;
use style::values::specified::position::PositionTryFallbacksTryTactic;
use style_traits::{CSSPixel, DevicePixel};

use super::stylo_container::{ContainerBlock, compile_container_block, extract_container_blocks};
use super::stylo_dom::{DomDoc, DomKind, DomNode, XmlElem};
use super::stylo_preprocess::preprocess_css;
use super::stylo_project::project_computed_values;
use crate::node::Node;

static INIT_PREFS: Once = Once::new();

fn init_stylo_prefs() {
    INIT_PREFS.call_once(|| {
        stylo_static_prefs::set_pref!("layout.css.anchor-positioning.enabled", true);
        stylo_static_prefs::set_pref!("layout.css.appearance.enabled", true);
        stylo_static_prefs::set_pref!("layout.css.at-scope.enabled", true);
        stylo_static_prefs::set_pref!("layout.css.backdrop-filter.enabled", true);
        stylo_static_prefs::set_pref!("layout.css.background-clip.text.enabled", true);
        stylo_static_prefs::set_pref!("layout.css.contain.enabled", true);
        stylo_static_prefs::set_pref!("layout.css.container-queries.enabled", true);
        stylo_static_prefs::set_pref!("layout.css.display-webkit-box.enabled", true);
        stylo_static_prefs::set_pref!("layout.css.font-synthesis.enabled", true);
        stylo_static_prefs::set_pref!("layout.css.has-selector.enabled", true);
        stylo_static_prefs::set_pref!("layout.css.line-clamp.enabled", true);
        stylo_static_prefs::set_pref!("layout.css.masking.enabled", true);
        stylo_static_prefs::set_pref!("layout.css.nth-child-of.enabled", true);
        stylo_static_prefs::set_pref!("layout.css.starting-style-at-rules.enabled", true);
        stylo_static_prefs::set_pref!("layout.css.style-queries.enabled", true);
        stylo_static_prefs::set_pref!("layout.css.svg-properties.enabled", true);
        stylo_static_prefs::set_pref!("layout.css.text-overflow.enabled", true);
        stylo_static_prefs::set_pref!("layout.css.text-wrap-style.balance.enabled", true);
        stylo_static_prefs::set_pref!("layout.css.text-wrap-style.pretty.enabled", true);
        stylo_static_prefs::set_pref!("layout.css.word-break.break-word.enabled", true);
        stylo_static_prefs::set_pref!("layout.css.writing-mode.enabled", true);
        // Run single-threaded on BakeNative's layout thread.
        stylo_static_prefs::set_pref!("layout.threads", 0);
    });
}

#[derive(Debug)]
struct BakeFontMetricsProvider {
    root_font_size: f32,
}

impl FontMetricsProvider for BakeFontMetricsProvider {
    fn query_font_metrics(
        &self,
        _vertical: bool,
        font: &Font,
        base_size: CSSPixelLength,
        _flags: QueryFontMetricsFlags,
    ) -> FontMetrics {
        let px = base_size.px().max(1.0);
        let _ = font;
        FontMetrics {
            ascent: StyloLength::new(px * 0.8),
            x_height: Some(StyloLength::new(px * 0.5)),
            cap_height: Some(StyloLength::new(px * 0.7)),
            zero_advance_measure: Some(StyloLength::new(px * 0.5)),
            ic_width: Some(StyloLength::new(px)),
            script_percent_scale_down: None,
            script_script_percent_scale_down: None,
        }
    }

    fn base_size_for_generic(&self, generic: GenericFontFamily) -> StyloLength {
        let scale = self.root_font_size / 16.0;
        match generic {
            GenericFontFamily::Monospace => StyloLength::new(13.0 * scale),
            _ => StyloLength::new(self.root_font_size),
        }
    }
}

/// Extra UA rules for Servo selector parity (`[dir]` attribute mapping since Servo mode
/// omits `:dir()`).
const SERVO_UA_DIR_SHIM: &str = "\n[dir=\"ltr\" i] { direction: ltr }\n[dir=\"rtl\" i] { direction: rtl }\n";

fn blank_url() -> UrlExtraData {
    UrlExtraData::from(url::Url::parse("about:blank").expect("valid about:blank url"))
}

fn map_pseudo(pe: BakePseudo) -> StyloPseudo {
    match pe {
        BakePseudo::Before => StyloPseudo::Before,
        BakePseudo::After => StyloPseudo::After,
        BakePseudo::Backdrop => StyloPseudo::Backdrop,
        BakePseudo::Placeholder => StyloPseudo::Placeholder,
    }
}

/// Stylo-backed CSS style resolver matching `bake_css::StyleResolver`'s contract.
pub struct StyloResolver {
    pub(crate) environment: MediaEnvironment,
    stylist: Stylist,
    dom: DomDoc,
    url_data: UrlExtraData,
    html_style: CssComputed,
    body_style: CssComputed,
    root_style: CssComputed,
    reads_safe_area: bool,
    has_container_queries: bool,
    container_blocks: Vec<ContainerBlock>,
    pseudo_mask: u8,
    invalidation: InvalidationIndex,
    #[allow(dead_code)]
    pub(crate) parse_flush_us: u64,
}

impl StyloResolver {
    pub(crate) fn new(raw_sheets: &[&str], env: MediaEnvironment) -> Self {
        init_stylo_prefs();
        let t0 = Instant::now();

        let shared_lock = SharedRwLock::new();
        let url_data = blank_url();

        let mut default_font = Font::initial_values();
        default_font.font_size.computed_size = StyloLength::new(env.root_font_size as f32).into();
        default_font.font_size.used_size = default_font.font_size.computed_size;
        let default_values = ComputedValues::initial_values_with_font_override(default_font);

        let dpr = env.device_pixel_ratio.max(0.5) as f32;
        let vw = env.viewport_width.max(0.0) as f32;
        let vh = env.viewport_height.max(0.0) as f32;
        let pointer = if env.has_fine_pointer {
            PointerCapabilities::FINE | PointerCapabilities::HOVER
        } else {
            PointerCapabilities::COARSE
        };
        let media_data = MediaData {
            media_type: MediaType::screen(),
            viewport_size: Size2D::<f32, CSSPixel>::new(vw, vh),
            device_size: Size2D::<f32, DevicePixel>::new(vw * dpr, vh * dpr),
            device_pixel_ratio: Scale::new(dpr),
            quirks_mode: QuirksMode::NoQuirks,
            prefers_color_scheme: match env.color_scheme {
                ColorScheme::Light => PrefersColorScheme::Light,
                ColorScheme::Dark => PrefersColorScheme::Dark,
            },
            prefers_contrast: PrefersContrast::NoPreference,
            prefers_reduced_motion: if env.prefers_reduced_motion {
                PrefersReducedMotion::Reduce
            } else {
                PrefersReducedMotion::NoPreference
            },
            prefers_reduced_transparency: PrefersReducedTransparency::NoPreference,
            primary_pointer_capabilities: pointer,
            all_pointer_capabilities: pointer,
        };
        let make_device = || {
            let d = Device::new(
                default_values.clone(),
                Box::new(BakeFontMetricsProvider { root_font_size: env.root_font_size as f32 }),
                Box::from("Submit"),
                (0x4261_6b65_4e61_7469, 0x7665_5374_796c_6f30),
                media_data.clone(),
            );
            d.set_root_font_size(env.root_font_size as f32);
            d
        };
        let device = make_device();

        let mut stylist = Stylist::new(device, QuirksMode::NoQuirks);
        let mut reads_safe_area = false;
        let mut has_container_queries = false;
        let mut container_blocks: Vec<ContainerBlock> = Vec::new();
        let mut pseudo_mask = 0u8;

        // 1. Load UA stylesheet
        let ua_text = format!("{USER_AGENT_CSS}{SERVO_UA_DIR_SHIM}");
        let ua_sheet = Stylesheet::from_str(
            &ua_text,
            url_data.clone(),
            Origin::UserAgent,
            ServoArc::new(shared_lock.wrap(MediaList::empty())),
            shared_lock.clone(),
            None,
            None,
            QuirksMode::NoQuirks,
            AllowImportRules::No,
        );
        {
            let guard = shared_lock.read();
            stylist.append_stylesheet(DocumentStyleSheet(ServoArc::new(ua_sheet)), &guard);
        }

        // 2. Load author stylesheets in cascade order
        for raw in raw_sheets {
            let (css, used_safe) = preprocess_css(raw, env.safe_area);
            reads_safe_area |= used_safe;
            let (css, raw_cblocks) = extract_container_blocks(&css);
            if !raw_cblocks.is_empty() {
                has_container_queries = true;
                for (prelude, body) in raw_cblocks {
                    if let Some(cb) = compile_container_block(
                        &prelude,
                        &body,
                        env.root_font_size,
                        make_device(),
                        url_data.clone(),
                        shared_lock.clone(),
                    ) {
                        container_blocks.push(cb);
                    }
                }
            }
            if css.contains(":before") {
                pseudo_mask |= 1 << 0;
            }
            if css.contains(":after") {
                pseudo_mask |= 1 << 1;
            }
            if css.contains("::backdrop") {
                pseudo_mask |= 1 << 2;
            }
            if css.contains("::placeholder") {
                pseudo_mask |= 1 << 3;
            }
            let sheet = Stylesheet::from_str(
                &css,
                url_data.clone(),
                Origin::Author,
                ServoArc::new(shared_lock.wrap(MediaList::empty())),
                shared_lock.clone(),
                None,
                None,
                QuirksMode::NoQuirks,
                AllowImportRules::No,
            );
            let guard = shared_lock.read();
            stylist.append_stylesheet(DocumentStyleSheet(ServoArc::new(sheet)), &guard);
        }

        // 3. Flush Stylist (builds selector maps, cascade data, @layer, @media, @property, etc.)
        {
            let guard = shared_lock.read();
            let guards = StylesheetGuards::same(&guard);
            stylist.flush(&guards);
        }

        let parse_flush_us = t0.elapsed().as_micros() as u64;
        log_flush(raw_sheets.len(), parse_flush_us, stylist.num_selectors());

        let invalidation = build_invalidation_index(raw_sheets, &stylist);
        let dom = DomDoc::new(shared_lock);

        let mut this = Self {
            environment: env,
            stylist,
            dom,
            url_data,
            html_style: CssComputed::default(),
            body_style: CssComputed::default(),
            root_style: CssComputed::default(),
            reads_safe_area,
            has_container_queries,
            container_blocks,
            pseudo_mask,
            invalidation,
            parse_flush_us,
        };

        // 4. Pre-resolve synthetic <html> -> <body> -> <div id="root"> chain.
        let (html_cv, html_decl) = this.cascade_dom_node(DomKind::Html, None, None, None);
        this.stylist.device().set_root_style(&html_cv);
        this.stylist
            .device()
            .set_root_font_size(html_cv.get_font().font_size.computed_size().px());
        this.dom.store_primary_style(DomKind::Html, html_cv.clone());
        let is_dark = env.color_scheme == ColorScheme::Dark;
        this.html_style = project_computed_values(&html_cv, None, env.line_width_scale, html_decl, is_dark);

        let (body_cv, body_decl) = this.cascade_dom_node(DomKind::Body, Some(&html_cv), None, None);
        this.dom.store_primary_style(DomKind::Body, body_cv.clone());
        this.body_style = project_computed_values(
            &body_cv,
            Some(&this.html_style),
            env.line_width_scale,
            body_decl,
            is_dark,
        );

        let (root_cv, root_decl) = this.cascade_dom_node(DomKind::Root, Some(&body_cv), None, None);
        this.dom.store_primary_style(DomKind::Root, root_cv.clone());
        this.root_style = project_computed_values(
            &root_cv,
            Some(&this.body_style),
            env.line_width_scale,
            root_decl,
            is_dark,
        );

        this
    }

    pub(crate) fn html_style(&self) -> &CssComputed {
        &self.html_style
    }

    pub(crate) fn body_style(&self) -> &CssComputed {
        &self.body_style
    }

    pub(crate) fn root_style(&self) -> &CssComputed {
        &self.root_style
    }

    pub(crate) fn canvas_background(&self) -> Rgba {
        let painted = |c: Option<Rgba>| c.filter(|c| c.a > 0.0);
        painted(self.html_style.background_color)
            .or(painted(self.body_style.background_color))
            .unwrap_or_else(|| self.html_style.canvas_color())
    }

    pub(crate) fn reads_safe_area(&self) -> bool {
        self.reads_safe_area
    }

    pub(crate) fn has_container_queries(&self) -> bool {
        self.has_container_queries
    }

    pub(crate) fn invalidation(&self) -> &InvalidationIndex {
        &self.invalidation
    }

    pub(crate) fn has_pseudo_rules(&self) -> bool {
        self.pseudo_mask != 0
    }

    pub(crate) fn has_pseudo_rules_for(&self, pe: BakePseudo) -> bool {
        let bit = match pe {
            BakePseudo::Before => 1 << 0,
            BakePseudo::After => 1 << 1,
            BakePseudo::Backdrop => 1 << 2,
            BakePseudo::Placeholder => 1 << 3,
        };
        self.pseudo_mask & bit != 0
    }

    pub(crate) fn resolve_node_shared(
        &self,
        node: *const Node,
        parent: &Arc<CssComputed>,
    ) -> (Arc<CssComputed>, bool) {
        let kind = DomKind::Host(node);
        let parent_cv = self.parent_cv_for(kind);
        let (cv, declared) = self.cascade_dom_node(kind, parent_cv.as_deref(), None, None);
        self.dom.store_primary_style(kind, cv.clone());
        let is_dark = self.environment.color_scheme == ColorScheme::Dark;
        let style = project_computed_values(
            &cv,
            Some(parent.as_ref()),
            self.environment.line_width_scale,
            declared,
            is_dark,
        );
        (Arc::new(style), false)
    }

    pub(crate) fn resolve_node_style_attribute(
        &self,
        node: *const Node,
        style_attr: &str,
        parent: Option<&CssComputed>,
    ) -> CssComputed {
        let kind = DomKind::Host(node);
        let parent_cv = self.parent_cv_for(kind);
        let (cv, declared) = self.cascade_dom_node(kind, parent_cv.as_deref(), Some(style_attr), None);
        self.dom.store_primary_style(kind, cv.clone());
        let is_dark = self.environment.color_scheme == ColorScheme::Dark;
        project_computed_values(&cv, parent, self.environment.line_width_scale, declared, is_dark)
    }

    pub(crate) fn resolve_node_pseudo(
        &self,
        node: *const Node,
        pe: BakePseudo,
        base_style: &CssComputed,
    ) -> Option<CssComputed> {
        let kind = DomKind::Host(node);
        let orig_cv = self
            .dom
            .get_primary_style(kind)
            .or_else(|| self.dom.get_primary_style(DomKind::Root));
        let stylo_pe = map_pseudo(pe);

        let guard = self.dom.shared_lock.read();
        let guards = StylesheetGuards::same(&guard);
        let el = self.dom.node(kind);
        let mut selector_caches = SelectorCaches::default();
        let mut matching_ctx = MatchingContext::<'_, style::selector_parser::SelectorImpl>::new(
            MatchingMode::ForStatelessPseudoElement,
            None,
            &mut selector_caches,
            QuirksMode::NoQuirks,
            NeedsSelectorFlags::No,
            MatchingForInvalidation::No,
        );
        matching_ctx.extra_data.originating_element_style = orig_cv.as_deref();
        let anims = style::properties::AnimationDeclarations::default();
        let mut applicable = ApplicableDeclarationList::new();
        self.stylist.push_applicable_declarations(
            el,
            Some(&stylo_pe),
            None,
            None,
            &anims,
            RuleInclusion::All,
            &mut applicable,
            &mut matching_ctx,
        );
        if applicable.is_empty() {
            return None;
        }
        let rule_node = self.stylist.rule_tree().compute_rule_node(&mut applicable, &guards);
        let declared = collect_declared(&rule_node, &guard);
        let inputs = CascadeInputs {
            rules: Some(rule_node),
            visited_rules: None,
            flags: matching_ctx.extra_data.cascade_input_flags,
            included_cascade_flags: RuleCascadeFlags::empty(),
        };
        let mut cond = RuleCacheConditions::default();
        let mut tree_caches = TreeCountingCaches::default();
        let cv = self.stylist.cascade_style_and_visited(
            Some(el),
            Some(&stylo_pe),
            &inputs,
            &guards,
            orig_cv.as_deref(),
            orig_cv.as_deref(),
            CascadeReparenting::No,
            &PositionTryFallbacksTryTactic::default(),
            None,
            &mut cond,
            &mut tree_caches,
        );
        let is_dark = self.environment.color_scheme == ColorScheme::Dark;
        Some(project_computed_values(
            &cv,
            Some(base_style),
            self.environment.line_width_scale,
            declared,
            is_dark,
        ))
    }

    pub(crate) fn resolve_xml_element(
        &self,
        xml: *const XmlElem,
        inline_style: Option<&str>,
        parent: &CssComputed,
    ) -> CssComputed {
        let kind = DomKind::Xml(xml);
        let parent_cv = self.parent_cv_for(kind);
        let (cv, declared) = self.cascade_dom_node(kind, parent_cv.as_deref(), inline_style, None);
        self.dom.store_primary_style(kind, cv.clone());
        let is_dark = self.environment.color_scheme == ColorScheme::Dark;
        project_computed_values(&cv, Some(parent), self.environment.line_width_scale, declared, is_dark)
    }

    fn parent_cv_for(&self, kind: DomKind) -> Option<ServoArc<ComputedValues>> {
        let node = self.dom.node(kind);
        let mut cur = style::dom::TNode::parent_element(&node);
        while let Some(p) = cur {
            if let Some(cv) = self.dom.get_primary_style(p.kind) {
                return Some(cv);
            }
            cur = style::dom::TNode::parent_element(&p);
        }
        self.dom.get_primary_style(DomKind::Root)
    }

    fn cascade_dom_node(
        &self,
        kind: DomKind,
        parent_cv: Option<&ComputedValues>,
        inline_style: Option<&str>,
        pseudo: Option<&StyloPseudo>,
    ) -> (ServoArc<ComputedValues>, HashMap<String, String>) {
        let inline_block: Option<ServoArc<Locked<style::properties::PropertyDeclarationBlock>>> =
            inline_style.and_then(|raw| {
                let (substituted, _) = preprocess_css(raw, self.environment.safe_area);
                let trimmed = substituted.trim();
                if trimmed.is_empty() {
                    return None;
                }
                let block = parse_style_attribute(
                    trimmed,
                    &self.url_data,
                    None,
                    QuirksMode::NoQuirks,
                    CssRuleType::Style,
                );
                Some(ServoArc::new(self.dom.shared_lock.wrap(block)))
            });

        let guard = self.dom.shared_lock.read();
        let guards = StylesheetGuards::same(&guard);
        let el: DomNode<'_> = self.dom.node(kind);
        let mut selector_caches = SelectorCaches::default();
        let mut matching_ctx = MatchingContext::new(
            MatchingMode::Normal,
            None,
            &mut selector_caches,
            QuirksMode::NoQuirks,
            NeedsSelectorFlags::Yes,
            MatchingForInvalidation::No,
        );
        let anims = style::properties::AnimationDeclarations::default();
        let mut applicable = ApplicableDeclarationList::new();
        self.stylist.push_applicable_declarations(
            el,
            pseudo,
            inline_block.as_ref().map(|b| b.borrow_arc()),
            None,
            &anims,
            RuleInclusion::All,
            &mut applicable,
            &mut matching_ctx,
        );
        if let DomKind::Host(node_ptr) = kind {
            for cb in &self.container_blocks {
                if cb.matches_node(node_ptr) {
                    cb.stylist.push_applicable_declarations(
                        el,
                        pseudo,
                        None,
                        None,
                        &anims,
                        RuleInclusion::All,
                        &mut applicable,
                        &mut matching_ctx,
                    );
                }
            }
        }
        let rule_node = self.stylist.rule_tree().compute_rule_node(&mut applicable, &guards);
        let declared = collect_declared(&rule_node, &guard);
        let inputs = CascadeInputs {
            rules: Some(rule_node),
            visited_rules: None,
            flags: matching_ctx.extra_data.cascade_input_flags,
            included_cascade_flags: RuleCascadeFlags::empty(),
        };
        let mut cond = RuleCacheConditions::default();
        let mut tree_caches = TreeCountingCaches::default();
        let cv = self.stylist.cascade_style_and_visited(
            Some(el),
            pseudo,
            &inputs,
            &guards,
            parent_cv,
            parent_cv,
            CascadeReparenting::No,
            &PositionTryFallbacksTryTactic::default(),
            None,
            &mut cond,
            &mut tree_caches,
        );
        (cv, declared)
    }
}

fn collect_declared(
    rule_node: &StrongRuleNode,
    guard: &style::shared_lock::SharedRwLockReadGuard,
) -> HashMap<String, String> {
    let mut declared = HashMap::new();
    for node in rule_node.self_and_ancestors() {
        let Some(src) = node.style_source() else { continue };
        let block = src.borrow().read(guard);
        for decl in block.declarations() {
            let name = decl.id().name().into_owned();
            declared.entry(name).or_insert_with(|| {
                let mut val = String::new();
                let _ = decl.to_css(&mut val);
                val
            });
        }
    }
    declared
}

/// Conservative invalidation index derived from Stylo's cascade data + raw sheets so
/// `Doc::invalidate_selectors()` restyles relational/sibling/`:has()` targets on DOM changes.
fn build_invalidation_index(raw_sheets: &[&str], _stylist: &Stylist) -> InvalidationIndex {
    let mut idx = InvalidationIndex::default();
    let has_any_has = raw_sheets.iter().any(|s| s.contains(":has("));
    let has_any_sibling = raw_sheets.iter().any(|s| s.contains('+') || s.contains('~'));
    idx.relational_any = true;
    idx.siblings = has_any_sibling;
    idx.structural_any = true;
    idx.states = BakeElementState(0x7f);
    idx.relational_states = BakeElementState(0x7f);
    if has_any_has {
        idx.has = true;
        idx.has_any = true;
        idx.has_relational = true;
        idx.has_siblings = has_any_sibling;
    }
    idx
}

fn log_flush(sheet_count: usize, flush_us: u64, num_selectors: usize) {
    #[cfg(target_os = "android")]
    {
        // Emit once per flush to logcat stderr / debug output.
        eprintln!(
            "[StyloEngine] flushed {sheet_count} author sheet(s), {num_selectors} selectors in {flush_us} us"
        );
    }
    #[cfg(not(target_os = "android"))]
    let _ = (sheet_count, flush_us, num_selectors);
}
