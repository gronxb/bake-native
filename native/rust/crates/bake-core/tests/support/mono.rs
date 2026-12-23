//! Geist Mono variable, Latin fixture metrics (600 advance, hhea 1005/-295, 1000 units/em).
use bake_core::doc::{Doc, HostFontMetrics};
use bake_host::MockHostConfig;

pub fn install(doc: &mut Doc<MockHostConfig>) {
    doc.styled_measure = Some(|_, families, s, size, _, _, _, _, _, _| {
        (families.first()?.as_str() == "FixtureMono").then(|| (s.chars().count() as f32 * size * 0.6, size * 1.3))
    });
    doc.styled_font_metrics = Some(|_, families, size, _, _| {
        (families.first()?.as_str() == "FixtureMono").then(|| HostFontMetrics {
            ascent: (1.005 * size).round(),
            descent: (0.295 * size).round(),
            normal_line_height: (1.3 * size).round(),
            ..Default::default()
        })
    });
}
