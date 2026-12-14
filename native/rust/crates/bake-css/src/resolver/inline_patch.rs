//! Fast-path inline patching for `transform` and `opacity` without running a full cascade.

use crate::computed::ComputedStyle;
use crate::lengths::{self, LenCtx};
use crate::motion;
use crate::properties::Prop;
use crate::stylesheet;
use crate::text::{self, parse_double};

use super::StyleResolver;

impl StyleResolver {
    /// `old`, this element's computed style from this resolver (same parent, same matched
    /// rules), with its inline `transform` now `value`, without a cascade: the commit of a loop
    /// that moves views by their inline transform alone. `None` when only a cascade gives the
    /// answer: a rule (author or user agent) declares `transform`, or the value is a CSS-wide
    /// keyword, uses `var()` / `env()` / `attr()`, is `!important` or is invalid. The value
    /// computes as in the cascade (`resolve_motion`): lengths against the element's font size,
    /// the root's and the viewport. The value is parsed once (the cascade validates it, then
    /// computes it: twice).
    pub fn with_inline_transform(&self, old: &ComputedStyle, value: &str) -> Option<ComputedStyle> {
        let (ops, raw) = self.inline_transform_ops(old, value)?;
        Some(self.patch_transform(old, ops, raw))
    }

    /// What the inline `transform` `value` computes to on the element whose style is `old`, and
    /// the text the cascade would declare for it: the two arguments of
    /// [`Self::patch_inline_transform_ops`], which then is [`Self::with_inline_transform`] in
    /// place. `None`: only a cascade gives the answer (see [`Self::with_inline_transform`]).
    pub fn inline_transform_ops<'v>(&self, old: &ComputedStyle, value: &'v str) -> Option<(Vec<motion::TransformOp>, &'v str)> {
        if self.declares_transform() {
            return None;
        }
        if ["var(", "env(", "attr("].iter().any(|f| text::contains_lower(value, f)) {
            return None;
        }
        // The declaration the cascade would read (`inline::declarations`): the trimmed value, not
        // important; a CSS-wide keyword or an invalid value is no transform list.
        let (raw, important) = stylesheet::split_important(text::trim(value));
        let raw = text::trim(raw);
        if important || raw.is_empty() {
            return None;
        }
        let ctx = LenCtx {
            em: old.font_size,
            rem: self.html_style().font_size,
            vw: self.environment.viewport_width,
            vh: self.environment.viewport_height,
        };
        let ops = motion::transform(raw, &|t| lengths::lin(t).map(|l| ctx.length_lin(&l)))?;
        Some((ops, raw))
    }

    /// [`Self::with_inline_transform`] for a value already computed: `ops` are what `text` (a
    /// plain transform list of px lengths, degrees and numbers, as a numeric transform prints;
    /// bake-document `Transform::text`) computes to. None when a rule declares `transform`.
    pub fn with_inline_transform_ops(&self, old: &ComputedStyle, ops: Vec<motion::TransformOp>, text: &str) -> Option<ComputedStyle> {
        if self.declares_transform() {
            return None;
        }
        Some(self.patch_transform(old, ops, text))
    }

    /// Some rule (author or user agent) declares `transform`: an inline value may lose to it, so
    /// it is not patched in ([`Self::with_inline_transform`]).
    pub fn declares_inline_transform_rule(&self) -> bool {
        self.declares_transform()
    }

    /// Some rule (author or user agent) declares `transform`: an inline value may lose to it.
    fn declares_transform(&self) -> bool {
        *self.declares_transform.get_or_init(|| self.decls.iter().any(|d| d.prop == Some(Prop::Transform)))
    }

    /// Replace a numeric inline opacity when matching and cascade cannot change its answer.
    pub fn with_inline_opacity(&self, old: &ComputedStyle, value: f64) -> Option<ComputedStyle> {
        if self.important_opacity || self.invalidation.reads_inline_style || !(0.0..=1.0).contains(&value) {
            return None;
        }
        let declared = text::format_number(value);
        let mut style = old.clone();
        style.opacity = parse_double(&declared)?;
        style.declared.insert("opacity".to_owned(), declared);
        Some(style)
    }

    /// [`Self::with_inline_transform_ops`] in place: `style` gets the new transform (false, and
    /// `style` untouched, when a rule declares `transform`). With `Arc::make_mut` on a style no
    /// one else holds, nothing is copied.
    pub fn patch_inline_transform_ops(&self, style: &mut ComputedStyle, ops: Vec<motion::TransformOp>, text: &str) -> bool {
        if self.declares_transform() {
            return false;
        }
        style.set_own_transform(ops);
        style.declared.set_transform(text);
        self.count(|c| c.inline_transforms += 1);
        true
    }

    fn patch_transform(&self, old: &ComputedStyle, ops: Vec<motion::TransformOp>, declared: &str) -> ComputedStyle {
        let mut s = old.clone();
        s.set_own_transform(ops);
        s.declared.set_transform(declared);
        self.count(|c| c.inline_transforms += 1);
        s
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::stylesheet::StyleSheet;
    use crate::types::{ColorScheme, MediaEnvironment};

    #[test]
    fn inline_opacity_fast_path_guards() {
        let env = MediaEnvironment::new(ColorScheme::Light, 800.0, 600.0);
        let plain = StyleResolver::new(&[], env.clone());
        let base = ComputedStyle::default();
        let patched = plain.with_inline_opacity(&base, 0.5).unwrap();
        assert_eq!(patched.opacity, 0.5);
        assert_eq!(patched.declared.get("opacity").map(String::as_str), Some("0.5"));
        assert!(plain.with_inline_opacity(&base, -0.1).is_none());
        assert!(plain.with_inline_opacity(&base, 1.1).is_none());

        let imp_sheet = StyleSheet::new(".a { opacity: 1 !important; }");
        let imp = StyleResolver::new(&[&imp_sheet], env.clone());
        assert!(imp.with_inline_opacity(&base, 0.5).is_none());

        let attr_sheet = StyleSheet::new("[style] { color: red; }");
        let attr = StyleResolver::new(&[&attr_sheet], env);
        assert!(attr.with_inline_opacity(&base, 0.5).is_none());
    }

    #[test]
    fn inline_transform_ops_rejects_dynamic_or_important_values() {
        let env = MediaEnvironment::new(ColorScheme::Light, 800.0, 600.0);
        let resolver = StyleResolver::new(&[], env);
        let base = ComputedStyle::default();
        assert!(resolver.inline_transform_ops(&base, "translateX(var(--x))").is_none());
        assert!(resolver.inline_transform_ops(&base, "translateX(env(safe-area-inset-left))").is_none());
        assert!(resolver.inline_transform_ops(&base, "translateX(10px) !important").is_none());
        assert!(resolver.inline_transform_ops(&base, "   ").is_none());
        assert!(resolver.inline_transform_ops(&base, "translateX(10px)").is_some());
    }
}
