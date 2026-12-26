//! The document's single LRU is shared by Taffy, inline layout and text balancing.
//! Borrow only the host and cache so Taffy may mutate its own tree during measurement.
use super::*;
use bake_services::{MeasuredSize, TextMeasureCache, text_cache::TextMeasureKeyRef};
use std::cell::RefCell;

pub(super) struct Measurement<'a, H> {
    pub host: &'a mut H,
    pub hooks: DocHooks,
    pub run_advances: Option<RunAdvancesFn>,
    pub word_advances: Option<WordAdvancesFn>,
    pub cache: &'a mut TextMeasureCache,
    pub char_advances: Option<CharAdvancesFn>,
    pub fonts: &'a RefCell<FontCache>,
    pub signs: &'a mut text_sign::SignCache,
    pub kerning: &'a mut inline_text::kerning::KerningCache,
    pub dpr: f32,
}

impl DocHooks {
    pub(crate) fn measure(&self, req: &bake_host::TextMeasureReq) -> Option<bake_host::Size> {
        let measure = self.measure_text?;
        let mut size = bake_host::Size::ZERO;
        // SAFETY: the caller lends the request buffers and set_hooks requires a live context.
        unsafe {
            measure(
                self.ctx,
                req.text_ptr,
                req.text_len,
                req.font_size,
                req.weight,
                req.max_lines,
                req.max_width,
                &mut size.width,
                &mut size.height,
            );
        }
        Some(size)
    }
}

impl<H: NativeHostConfig> Measurement<'_, H> {
    pub unsafe fn font_metrics(&self, styled: Option<StyledFontMetricsFn>, node: &Node) -> Option<HostFontMetrics> {
        self.hooks.kept_font_metrics(styled, node, self.fonts, self.dpr)
    }

    pub fn available(&self) -> bool {
        self.hooks.measure_text.is_some() || self.host.supports_measure_text()
    }

    pub fn measure(
        &mut self,
        node: Option<&Node>,
        text: &str,
        fs: f32,
        weight: u16,
        lines: u8,
        width: f32,
    ) -> (f32, f32) {
        let family = node.map_or("", text_measure::family);
        let italic = node.is_some_and(|n| n.computed.inherited.font_style != 0);
        // The engine applies letter spacing and line height after native shaping.
        let req = bake_host::TextMeasureReq {
            text_ptr: text.as_ptr(),
            text_len: text.len(),
            font_family_ptr: family.as_ptr(),
            font_family_len: family.len(),
            font_size: fs,
            weight,
            italic: italic.into(),
            max_lines: lines,
            max_width: width,
            ..Default::default()
        };
        let size = self.request(&req, text, family);
        (size.width, size.height)
    }

    fn request(
        &mut self,
        req: &bake_host::TextMeasureReq,
        text: &str,
        family: &str,
    ) -> bake_host::Size {
        let key = TextMeasureKeyRef::new(
            text,
            family,
            req.font_size,
            req.weight,
            req.italic != 0,
            req.max_lines,
            req.max_width,
            req.letter_spacing,
            req.line_height,
            self.dpr,
        );
        let size = self.cache.get_or_measure_ref(key, || {
            let s = self.hooks.measure(req).unwrap_or_else(|| self.host.measure_text(req));
            MeasuredSize {
                width: s.width,
                height: s.height,
            }
        });
        bake_host::Size::new(size.width, size.height)
    }

    pub unsafe fn styled(
        &mut self,
        callback: StyledMeasureFn,
        n: &Node,
        text: &str,
        lines: u8,
        width: f32,
        numeric: u8,
    ) -> Option<(f32, f32)> {
        let i = &n.computed.inherited;
        let families = text_measure::node_font_families(n);
        let italic = i.font_style != 0;
        let key = TextMeasureKeyRef::new(
            text,
            "",
            i.font_size,
            i.font_weight,
            italic,
            lines,
            width,
            0.,
            0.,
            self.dpr,
        )
        .with_style(callback as usize, i.word_break, numeric, families);
        if let Some(s) = self.cache.get_ref(&key) {
            return Some((s.width, s.height));
        }
        let (w, h) = callback(
            self.hooks.ctx,
            families,
            text,
            i.font_size,
            i.font_weight,
            italic,
            lines,
            width,
            i.word_break,
            numeric,
        )?;
        self.cache.insert(
            key.into_owned(),
            MeasuredSize {
                width: w,
                height: h,
            },
        );
        Some((w, h))
    }

    /// The width of `sign`, which a cut line of `n` ends in, kept in the same cache.
    pub unsafe fn ellipsis_width(&mut self, callback: EllipsisWidthFn, n: &Node, sign: &str, numeric: u8) -> Option<f32> {
        let i = &n.computed.inherited;
        let families = text_measure::node_font_families(n);
        let italic = i.font_style != 0;
        let key = TextMeasureKeyRef::new(sign, "", i.font_size, i.font_weight, italic, 1, f32::INFINITY, 0., 0., self.dpr)
            .with_style(callback as usize, 0, numeric, families);
        if let Some(size) = self.cache.get_ref(&key) {
            return Some(size.width);
        }
        let width = callback(self.hooks.ctx, families, sign, i.font_size, i.font_weight, italic, numeric)?;
        self.cache.insert(key.into_owned(), MeasuredSize { width, height: 0. });
        Some(width)
    }
}

impl<H: NativeHostConfig> Doc<H> {
    pub(super) fn measurement(&mut self) -> Measurement<'_, H> {
        Measurement {
            hooks: self.hooks,
            run_advances: self.run_advances,
            word_advances: self.word_advances,
            host: &mut self.host,
            cache: &mut self.core.text_cache,
            char_advances: self.core.char_advances,
            fonts: &self.core.fonts,
            signs: &mut self.core.signs,
            kerning: &mut self.core.kerning,
            dpr: self.core.dpr,
        }
    }

    /// Measure through the same host and cache as layout.
    ///
    /// # Safety
    /// Both strings in `req` must remain valid UTF-8 for the duration of this call.
    pub unsafe fn measure_text(&mut self, req: &bake_host::TextMeasureReq) -> bake_host::Size {
        let text = req.text_str();
        if self.measurement().available() {
            self.measurement().request(req, text, req.font_family_str())
        } else {
            let (w, h) = self.measure_text_readonly(
                text,
                req.font_size,
                req.weight,
                req.max_lines,
                req.max_width,
            );
            bake_host::Size::new(w, h)
        }
    }

    pub unsafe fn measure_text_raw(
        &mut self,
        text: &str,
        font_size: f32,
        weight: u16,
        max_lines: u8,
        max_width: f32,
    ) -> (f32, f32) {
        if self.measurement().available() {
            self.measurement()
                .measure(None, text, font_size, weight, max_lines, max_width)
        } else {
            self.measure_text_readonly(text, font_size, weight, max_lines, max_width)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_host::MockHostConfig;

    #[test]
    fn only_identical_requests_share_measurements() {
        let mut host = MockHostConfig::new();
        let mut cache = TextMeasureCache::new(8);
        let mut m = Measurement {
            hooks: DocHooks::default(),
            run_advances: None,
            word_advances: None,
            host: &mut host,
            cache: &mut cache,
            char_advances: None,
            fonts: &Default::default(),
            signs: &mut Default::default(),
            kerning: &mut Default::default(),
            dpr: 1.,
        };
        for (text, size, weight, lines, width) in [
            ("sample", 14., 400, 1, 20.),
            ("sample", 14., 400, 1, 21.),
            ("sample", 14., 400, 2, 20.),
            ("sample", 14., 700, 1, 20.),
            ("sample", 15., 400, 1, 20.),
            ("another", 14., 400, 1, 20.),
        ] {
            let measured = m.measure(None, text, size, weight, lines, width);
            assert_eq!(m.measure(None, text, size, weight, lines, width), measured);
        }
        assert_eq!(cache.stats().hits, 6);
        assert_eq!(host.calls.len(), 6);
    }
}
