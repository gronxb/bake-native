//! Serialize the live document into a first-screen snapshot.
use super::*;

fn align4(n: usize) -> usize {
    (n + 3) & !3
}

/// A node row has 16 bits for this field. A cut number would load as another view or style range.
fn row_u16(value: u32, field: &str) -> u16 {
    u16::try_from(value).unwrap_or_else(|_| panic!("baked {field} {value} does not fit in 16 bits"))
}

/// Binary `.baked` writer (used by pre-baking tools and Rust<->JS byte-identity cross-check tests).
///
/// # Panics
/// When a custom type id or a node's style count does not fit its 16-bit field.
pub fn encode_baked_from_doc(
    doc: &DocCore,
    css_source: &str,
    flags: u16,
    hbc_identity: u64,
    ref_width: f32,
    ref_height: f32,
) -> Vec<u8> {
    struct FlatRow {
        kind: u8,
        handlers: u32,
        parent: u32,
        first_style: u32,
        style_count: u16,
        custom_type_id: u16,
        text_offset: u32,
        text_len: u32,
        float_first: u32,
        float_count: u32,
        class_offset: u32,
        class_len: u32,
        payload_offset: u32,
        payload_len: u32,
    }

    struct FlatAttr {
        node_index: u32,
        name_offset: u32,
        name_len: u32,
        value_offset: u32,
        value_len: u32,
    }

    let mut rows: Vec<FlatRow> = Vec::new();
    let mut styles: Vec<(u16, u8, f64)> = Vec::new();
    let mut floats: Vec<f32> = Vec::new();
    let mut strings: Vec<u8> = Vec::new();
    let mut attrs: Vec<FlatAttr> = Vec::new();

    fn push_str(strings: &mut Vec<u8>, s: &str) -> (u32, u32) {
        if s.is_empty() {
            return (0, 0);
        }
        let off = strings.len() as u32;
        strings.extend_from_slice(s.as_bytes());
        (off, s.len() as u32)
    }

    unsafe fn visit(
        node: *mut Node,
        parent_row: u32,
        rows: &mut Vec<FlatRow>,
        styles: &mut Vec<(u16, u8, f64)>,
        floats: &mut Vec<f32>,
        strings: &mut Vec<u8>,
        attrs: &mut Vec<FlatAttr>,
    ) {
        let my_row = rows.len() as u32;
        let first_style = styles.len() as u32;
        for e in &(*node).style.entries {
            if e.unit != UNIT_UNSET {
                styles.push((e.key, e.unit, e.value));
            }
        }
        let style_count = row_u16(styles.len() as u32 - first_style, "style count");

        let (text_offset, text_len) = match &(*node).text {
            Some(s) => push_str(strings, s),
            None => (0, 0),
        };

        let (float_first, float_count) = match (*node).custom.as_ref().and_then(|c| c.floats.as_deref()) {
            Some(pts) if !pts.is_empty() => {
                let first = floats.len() as u32;
                floats.extend_from_slice(pts);
                (first, pts.len() as u32)
            }
            _ => (0, 0),
        };

        let (class_offset, class_len) = if (*node).classes.is_empty() {
            (0, 0)
        } else {
            let joined = (*node).classes.join(" ");
            push_str(strings, &joined)
        };

        let payload_str = (*node)
            .image_src
            .as_deref()
            .or_else(|| (*node).custom.as_ref().and_then(|c| c.payload.as_deref()));
        let (payload_offset, payload_len) = match payload_str {
            Some(s) => push_str(strings, s),
            None => (0, 0),
        };

        rows.push(FlatRow {
            kind: (*node).kind as u8,
            handlers: (*node).handlers,
            parent: parent_row,
            first_style,
            style_count,
            custom_type_id: row_u16((*node).custom_type_id(), "custom type"),
            text_offset,
            text_len,
            float_first,
            float_count,
            class_offset,
            class_len,
            payload_offset,
            payload_len,
        });

        let mut node_attrs: Vec<(&str, &str)> = Vec::new();
        if let Some(id) = (*node).id.as_deref() {
            node_attrs.push(("id", id));
        }
        for (k, v) in &(*node).attributes {
            if k == "id" || k == "class" || k == "classname" {
                continue;
            }
            node_attrs.push((k.as_str(), v.as_str()));
        }
        node_attrs.sort_by(|a, b| a.0.cmp(b.0));
        for (k, v) in node_attrs {
            let (name_offset, name_len) = push_str(strings, k);
            let (value_offset, value_len) = push_str(strings, v);
            attrs.push(FlatAttr {
                node_index: my_row,
                name_offset,
                name_len,
                value_offset,
                value_len,
            });
        }

        for &c in &(*node).children {
            visit(c, my_row, rows, styles, floats, strings, attrs);
        }
    }

    unsafe {
        if !doc.root.is_null() {
            // What the page paints itself comes from its styles again.
            for &c in &(&(*doc.root).children)[crate::doc::page_boxes(&*doc.root)..] {
                visit(
                    c,
                    NO_PARENT,
                    &mut rows,
                    &mut styles,
                    &mut floats,
                    &mut strings,
                    &mut attrs,
                );
            }
        }
    }

    let css_bytes = css_source.as_bytes();
    let nodes_offset = HEADER_SIZE;
    let styles_offset = align4(nodes_offset + rows.len() * NODE_ROW_SIZE);
    let floats_offset = align4(styles_offset + styles.len() * STYLE_ROW_SIZE);
    let strings_offset = align4(floats_offset + floats.len() * 4);
    let css_offset = align4(strings_offset + strings.len());
    let attrs_offset = if attrs.is_empty() {
        0
    } else {
        align4(css_offset + css_bytes.len())
    };
    let total_size = if attrs.is_empty() {
        align4(css_offset + css_bytes.len())
    } else {
        align4(attrs_offset + attrs.len() * ATTR_ROW_SIZE)
    };

    let mut out = vec![0u8; total_size];

    // Header (80 B)
    out[0..4].copy_from_slice(&BAKED_MAGIC.to_le_bytes());
    out[4..6].copy_from_slice(&BAKED_VERSION.to_le_bytes());
    out[6..8].copy_from_slice(&flags.to_le_bytes());
    out[8..12].copy_from_slice(&(rows.len() as u32).to_le_bytes());
    out[12..14].copy_from_slice(&STYLE_SCHEMA_VERSION.to_le_bytes());
    out[14..16].copy_from_slice(&KIND_TABLE_VERSION.to_le_bytes());
    out[16..24].copy_from_slice(&hbc_identity.to_le_bytes());
    out[24..28].copy_from_slice(&ref_width.to_le_bytes());
    out[28..32].copy_from_slice(&ref_height.to_le_bytes());
    out[32..36].copy_from_slice(&(nodes_offset as u32).to_le_bytes());
    out[36..40].copy_from_slice(&(styles_offset as u32).to_le_bytes());
    out[40..44].copy_from_slice(&(floats_offset as u32).to_le_bytes());
    out[44..48].copy_from_slice(&(floats.len() as u32).to_le_bytes());
    out[48..52].copy_from_slice(&(strings_offset as u32).to_le_bytes());
    out[52..56].copy_from_slice(&(strings.len() as u32).to_le_bytes());
    out[56..60].copy_from_slice(&(styles.len() as u32).to_le_bytes());
    out[60..64].copy_from_slice(&(css_offset as u32).to_le_bytes());
    out[64..68].copy_from_slice(&(css_bytes.len() as u32).to_le_bytes());
    out[68..72].copy_from_slice(&(attrs_offset as u32).to_le_bytes());
    out[72..76].copy_from_slice(&(attrs.len() as u32).to_le_bytes());

    // Nodes (48 B each)
    for (i, r) in rows.iter().enumerate() {
        let off = nodes_offset + i * NODE_ROW_SIZE;
        out[off] = r.kind;
        write_handlers(&mut out[off + 1..off + 4], r.handlers);
        out[off + 4..off + 8].copy_from_slice(&r.parent.to_le_bytes());
        out[off + 8..off + 12].copy_from_slice(&r.first_style.to_le_bytes());
        out[off + 12..off + 14].copy_from_slice(&r.style_count.to_le_bytes());
        out[off + 14..off + 16].copy_from_slice(&r.custom_type_id.to_le_bytes());
        out[off + 16..off + 20].copy_from_slice(&r.text_offset.to_le_bytes());
        out[off + 20..off + 24].copy_from_slice(&r.text_len.to_le_bytes());
        out[off + 24..off + 28].copy_from_slice(&r.float_first.to_le_bytes());
        out[off + 28..off + 32].copy_from_slice(&r.float_count.to_le_bytes());
        out[off + 32..off + 36].copy_from_slice(&r.class_offset.to_le_bytes());
        out[off + 36..off + 40].copy_from_slice(&r.class_len.to_le_bytes());
        out[off + 40..off + 44].copy_from_slice(&r.payload_offset.to_le_bytes());
        out[off + 44..off + 48].copy_from_slice(&r.payload_len.to_le_bytes());
    }

    // Styles (12 B each)
    for (i, &(key, unit, val)) in styles.iter().enumerate() {
        let off = styles_offset + i * STYLE_ROW_SIZE;
        out[off..off + 2].copy_from_slice(&key.to_le_bytes());
        out[off + 2] = unit;
        out[off + 3] = 0;
        out[off + 4..off + 12].copy_from_slice(&val.to_le_bytes());
    }

    // Floats
    for (i, &f) in floats.iter().enumerate() {
        let off = floats_offset + i * 4;
        out[off..off + 4].copy_from_slice(&f.to_le_bytes());
    }

    // Strings
    out[strings_offset..strings_offset + strings.len()].copy_from_slice(&strings);

    // Embedded stylesheet
    if !css_bytes.is_empty() {
        out[css_offset..css_offset + css_bytes.len()].copy_from_slice(css_bytes);
    }

    // Node attributes (20 B each)
    for (i, a) in attrs.iter().enumerate() {
        let off = attrs_offset + i * ATTR_ROW_SIZE;
        out[off..off + 4].copy_from_slice(&a.node_index.to_le_bytes());
        out[off + 4..off + 8].copy_from_slice(&a.name_offset.to_le_bytes());
        out[off + 8..off + 12].copy_from_slice(&a.name_len.to_le_bytes());
        out[off + 12..off + 16].copy_from_slice(&a.value_offset.to_le_bytes());
        out[off + 16..off + 20].copy_from_slice(&a.value_len.to_le_bytes());
    }

    out
}
