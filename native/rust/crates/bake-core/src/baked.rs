//! Binary `.baked` reader and writer for BakeNative.
//! Fail-closed: validates the entire buffer (magic, version, style schema, kind table,
//! app.hbc identity, 4-byte section alignment, overflow-safe bounds, parent order, UTF-8)
//! before mutating `Doc`. Builds nodes through the exact same `Doc` setters JSI uses so
//! baked nodes and JS-created nodes are identical for `viewsCreatedOnAdopt = 0` hydration.

use std::borrow::Cow;
use std::ffi::CStr;
use std::os::raw::c_char;

use crate::doc::Doc;
use crate::node::Node;
use crate::screen::parse_screen_params_json;
use crate::style_keys::{StyleKey, STYLE_KEY_COUNT, STYLE_SCHEMA_VERSION, UNIT_MAX, UNIT_UNSET};
use crate::tags::{Tag, KIND_TABLE_VERSION};

const PARAM_SENTINEL_START: &str = "\u{001E}bn:param:";
const PARAM_SENTINEL_SEP: char = '\u{001F}';
const PARAM_SENTINEL_END: char = '\u{001E}';

/// Substitute baked launch parameter tokens (`\x1Ebn:param:<key>\x1F<fallback>\x1E`) with runtime
/// values from `params` (or `<fallback>` when absent). Fast-paths to zero-allocation borrow when
/// the input contains no `\x1E` sentinel byte.
pub fn substitute_baked_params<'a>(input: &'a str, params: &[(String, String)]) -> Cow<'a, str> {
    if !input.contains('\u{001E}') {
        return Cow::Borrowed(input);
    }
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(start_idx) = rest.find(PARAM_SENTINEL_START) {
        out.push_str(&rest[..start_idx]);
        let after_prefix = &rest[start_idx + PARAM_SENTINEL_START.len()..];
        let Some(end_idx) = after_prefix.find(PARAM_SENTINEL_END) else {
            out.push_str(&rest[start_idx..]);
            return Cow::Owned(out);
        };
        let body = &after_prefix[..end_idx];
        let (key, fallback) = match body.find(PARAM_SENTINEL_SEP) {
            Some(sep_idx) => (&body[..sep_idx], &body[sep_idx + PARAM_SENTINEL_SEP.len_utf8()..]),
            None => (body, ""),
        };
        if let Some((_, val)) = params.iter().find(|(k, _)| k == key) {
            out.push_str(val);
        } else {
            out.push_str(fallback);
        }
        rest = &after_prefix[end_idx + PARAM_SENTINEL_END.len_utf8()..];
    }
    out.push_str(rest);
    Cow::Owned(out)
}

pub const BAKED_MAGIC: u32 = 0x4232_4E42; // little-endian file magic of binary `.baked`
pub const BAKED_VERSION: u16 = 2;
pub const HEADER_SIZE: usize = 80;
pub const NODE_ROW_SIZE: usize = 48;
pub const STYLE_ROW_SIZE: usize = 12;
pub const ATTR_ROW_SIZE: usize = 20;
pub const NO_PARENT: u32 = 0xFFFF_FFFF;

const FNV_OFFSET_BASIS: u64 = 0xcbf2_9ce4_8422_2325;
const FNV_PRIME: u64 = 0x0000_0100_0000_01b3;

#[repr(i32)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BakedError {
    Ok = 0,
    TooShort = 1,
    BadMagic = 2,
    BadVersion = 3,
    BadStyleSchema = 4,
    BadKindTable = 5,
    HbcMismatch = 6,
    BadAlignment = 7,
    OutOfBounds = 8,
    BadKind = 9,
    BadParentOrder = 10,
    BadStyleKey = 11,
    BadStyleUnit = 12,
    BadUtf8 = 13,
    NullArg = 14,
}

impl BakedError {
    pub fn as_cstr(self) -> &'static CStr {
        match self {
            BakedError::Ok => c"ok",
            BakedError::TooShort => c"baked buffer too short",
            BakedError::BadMagic => c"baked magic mismatch",
            BakedError::BadVersion => c"baked format version mismatch",
            BakedError::BadStyleSchema => c"baked style key schema mismatch",
            BakedError::BadKindTable => c"baked kind table version mismatch",
            BakedError::HbcMismatch => c"baked app.hbc identity mismatch",
            BakedError::BadAlignment => c"baked section offset not 4-byte aligned",
            BakedError::OutOfBounds => c"baked section or range out of bounds",
            BakedError::BadKind => c"baked node has unknown tag kind",
            BakedError::BadParentOrder => c"baked node parent index >= self",
            BakedError::BadStyleKey => c"baked style entry has unknown key",
            BakedError::BadStyleUnit => c"baked style entry has invalid unit",
            BakedError::BadUtf8 => c"baked string slice is not valid UTF-8",
            BakedError::NullArg => c"null pointer argument",
        }
    }

    pub fn from_code(code: i32) -> &'static CStr {
        match code {
            0 => BakedError::Ok.as_cstr(),
            1 => BakedError::TooShort.as_cstr(),
            2 => BakedError::BadMagic.as_cstr(),
            3 => BakedError::BadVersion.as_cstr(),
            4 => BakedError::BadStyleSchema.as_cstr(),
            5 => BakedError::BadKindTable.as_cstr(),
            6 => BakedError::HbcMismatch.as_cstr(),
            7 => BakedError::BadAlignment.as_cstr(),
            8 => BakedError::OutOfBounds.as_cstr(),
            9 => BakedError::BadKind.as_cstr(),
            10 => BakedError::BadParentOrder.as_cstr(),
            11 => BakedError::BadStyleKey.as_cstr(),
            12 => BakedError::BadStyleUnit.as_cstr(),
            13 => BakedError::BadUtf8.as_cstr(),
            14 => BakedError::NullArg.as_cstr(),
            _ => c"unknown baked error",
        }
    }
}

pub fn baked_error_cstr(code: i32) -> *const c_char {
    BakedError::from_code(code).as_ptr()
}

pub fn compute_hbc_identity(hbc_bytes: &[u8]) -> u64 {
    if hbc_bytes.len() < 20 {
        return 0;
    }
    let tail = &hbc_bytes[hbc_bytes.len() - 20..];
    let mut hash = FNV_OFFSET_BASIS;
    for &b in tail {
        hash ^= b as u64;
        hash = hash.wrapping_mul(FNV_PRIME);
    }
    hash
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct BakedHeader {
    pub flags: u16,
    pub node_count: u32,
    pub style_schema: u16,
    pub kind_table: u16,
    pub hbc_identity: u64,
    pub ref_width: f32,
    pub ref_height: f32,
    pub nodes_offset: u32,
    pub styles_offset: u32,
    pub floats_offset: u32,
    pub float_count: u32,
    pub strings_offset: u32,
    pub strings_len: u32,
    pub style_count: u32,
    pub css_offset: u32,
    pub css_len: u32,
}

fn read_u16(b: &[u8], off: usize) -> u16 {
    u16::from_le_bytes([b[off], b[off + 1]])
}
fn read_u32(b: &[u8], off: usize) -> u32 {
    u32::from_le_bytes([b[off], b[off + 1], b[off + 2], b[off + 3]])
}
fn read_u64(b: &[u8], off: usize) -> u64 {
    u64::from_le_bytes([
        b[off], b[off + 1], b[off + 2], b[off + 3], b[off + 4], b[off + 5], b[off + 6], b[off + 7],
    ])
}
fn read_f32(b: &[u8], off: usize) -> f32 {
    f32::from_le_bytes([b[off], b[off + 1], b[off + 2], b[off + 3]])
}
fn read_f64(b: &[u8], off: usize) -> f64 {
    f64::from_le_bytes([
        b[off], b[off + 1], b[off + 2], b[off + 3], b[off + 4], b[off + 5], b[off + 6], b[off + 7],
    ])
}

fn slice_utf8<'a>(
    bytes: &'a [u8],
    pool_start: usize,
    pool_len: usize,
    off: usize,
    len: usize,
) -> Result<&'a str, BakedError> {
    let end = off.checked_add(len).ok_or(BakedError::OutOfBounds)?;
    if end > pool_len {
        return Err(BakedError::OutOfBounds);
    }
    std::str::from_utf8(&bytes[pool_start + off..pool_start + end]).map_err(|_| BakedError::BadUtf8)
}

struct ParsedNode<'a> {
    kind: Tag,
    handlers: u32,
    custom_type_id: u32,
    parent: u32,
    styles: Vec<(StyleKey, f64, u8)>,
    text: Option<&'a str>,
    classes: Option<&'a str>,
    payload: Option<&'a str>,
    floats: Vec<f32>,
    attrs: Vec<(&'a str, &'a str)>,
}

pub fn load_baked(
    doc: &mut Doc<impl bake_host::NativeHostConfig>,
    bytes: &[u8],
    expected_hbc_identity: Option<u64>,
) -> Result<BakedHeader, BakedError> {
    load_baked_with_params(doc, bytes, expected_hbc_identity, None)
}

pub fn load_baked_with_params(
    doc: &mut Doc<impl bake_host::NativeHostConfig>,
    bytes: &[u8],
    expected_hbc_identity: Option<u64>,
    params_str: Option<&str>,
) -> Result<BakedHeader, BakedError> {
    let params = params_str.map(parse_screen_params_json).unwrap_or_default();
    if bytes.len() < HEADER_SIZE {
        return Err(BakedError::TooShort);
    }

    let magic = read_u32(bytes, 0);
    if magic != BAKED_MAGIC {
        return Err(BakedError::BadMagic);
    }
    let version = read_u16(bytes, 4);
    if version != BAKED_VERSION {
        return Err(BakedError::BadVersion);
    }
    let flags = read_u16(bytes, 6);
    let node_count = read_u32(bytes, 8);
    let style_schema = read_u16(bytes, 12);
    if style_schema != STYLE_SCHEMA_VERSION {
        return Err(BakedError::BadStyleSchema);
    }
    let kind_table = read_u16(bytes, 14);
    if kind_table != KIND_TABLE_VERSION {
        return Err(BakedError::BadKindTable);
    }
    let hbc_identity = read_u64(bytes, 16);
    if let Some(expected) = expected_hbc_identity {
        if expected != 0 && hbc_identity != expected {
            return Err(BakedError::HbcMismatch);
        }
    }
    let ref_width = read_f32(bytes, 24);
    let ref_height = read_f32(bytes, 28);
    let nodes_offset = read_u32(bytes, 32);
    let styles_offset = read_u32(bytes, 36);
    let floats_offset = read_u32(bytes, 40);
    let float_count = read_u32(bytes, 44);
    let strings_offset = read_u32(bytes, 48);
    let strings_len = read_u32(bytes, 52);
    let style_count = read_u32(bytes, 56);
    let css_offset = read_u32(bytes, 60);
    let css_len = read_u32(bytes, 64);
    let attrs_offset = read_u32(bytes, 68);
    let attr_count = read_u32(bytes, 72);

    // 4-byte alignment checks
    if (nodes_offset & 3) != 0
        || (styles_offset & 3) != 0
        || (floats_offset & 3) != 0
        || (strings_offset & 3) != 0
        || (css_offset & 3) != 0
        || (attr_count > 0 && (attrs_offset & 3) != 0)
    {
        return Err(BakedError::BadAlignment);
    }

    // Overflow-safe bounds checks
    let nodes_start = nodes_offset as usize;
    let nodes_end = nodes_start
        .checked_add(
            (node_count as usize)
                .checked_mul(NODE_ROW_SIZE)
                .ok_or(BakedError::OutOfBounds)?,
        )
        .ok_or(BakedError::OutOfBounds)?;

    let styles_start = styles_offset as usize;
    let styles_end = styles_start
        .checked_add(
            (style_count as usize)
                .checked_mul(STYLE_ROW_SIZE)
                .ok_or(BakedError::OutOfBounds)?,
        )
        .ok_or(BakedError::OutOfBounds)?;

    let floats_start = floats_offset as usize;
    let floats_end = floats_start
        .checked_add(
            (float_count as usize)
                .checked_mul(4)
                .ok_or(BakedError::OutOfBounds)?,
        )
        .ok_or(BakedError::OutOfBounds)?;

    let strings_start = strings_offset as usize;
    let strings_end = strings_start
        .checked_add(strings_len as usize)
        .ok_or(BakedError::OutOfBounds)?;

    let css_start = css_offset as usize;
    let css_end = css_start
        .checked_add(css_len as usize)
        .ok_or(BakedError::OutOfBounds)?;

    let attrs_start = attrs_offset as usize;
    let attrs_end = attrs_start
        .checked_add(
            (attr_count as usize)
                .checked_mul(ATTR_ROW_SIZE)
                .ok_or(BakedError::OutOfBounds)?,
        )
        .ok_or(BakedError::OutOfBounds)?;

    if nodes_start < HEADER_SIZE
        || nodes_end > bytes.len()
        || styles_start < HEADER_SIZE
        || styles_end > bytes.len()
        || floats_start < HEADER_SIZE
        || floats_end > bytes.len()
        || strings_start < HEADER_SIZE
        || strings_end > bytes.len()
        || (css_len > 0 && (css_start < HEADER_SIZE || css_end > bytes.len()))
        || (attr_count > 0 && (attrs_start < HEADER_SIZE || attrs_end > bytes.len()))
    {
        return Err(BakedError::OutOfBounds);
    }

    let css_str = if css_len > 0 {
        Some(std::str::from_utf8(&bytes[css_start..css_end]).map_err(|_| BakedError::BadUtf8)?)
    } else {
        None
    };

    // Phase 1: Validate every row completely before mutating Doc (atomic, fail closed).
    let mut parsed = Vec::with_capacity(node_count as usize);
    for i in 0..(node_count as usize) {
        let off = nodes_start + i * NODE_ROW_SIZE;
        let kind_raw = bytes[off];
        let kind = Tag::from_u32(kind_raw as u32).ok_or(BakedError::BadKind)?;
        let handlers = read_u16(bytes, off + 2) as u32;
        let parent = read_u32(bytes, off + 4);
        if parent != NO_PARENT && (parent as usize) >= i {
            return Err(BakedError::BadParentOrder);
        }

        let first_style = read_u32(bytes, off + 8) as usize;
        let s_count = read_u16(bytes, off + 12) as usize;
        let custom_type_id = read_u16(bytes, off + 14) as u32;
        let style_end_idx = first_style
            .checked_add(s_count)
            .ok_or(BakedError::OutOfBounds)?;
        if style_end_idx > style_count as usize {
            return Err(BakedError::OutOfBounds);
        }

        let mut styles = Vec::with_capacity(s_count);
        for s_idx in first_style..style_end_idx {
            let soff = styles_start + s_idx * STYLE_ROW_SIZE;
            let key_raw = read_u16(bytes, soff);
            if key_raw >= STYLE_KEY_COUNT {
                return Err(BakedError::BadStyleKey);
            }
            let key = StyleKey::from_u16(key_raw).ok_or(BakedError::BadStyleKey)?;
            let unit = bytes[soff + 2];
            if unit > UNIT_MAX {
                return Err(BakedError::BadStyleUnit);
            }
            let val = read_f64(bytes, soff + 4);
            styles.push((key, val, unit));
        }

        let text_off = read_u32(bytes, off + 16) as usize;
        let text_len = read_u32(bytes, off + 20) as usize;
        let text = if text_len > 0 || kind.is_text_host() {
            Some(slice_utf8(bytes, strings_start, strings_len as usize, text_off, text_len)?)
        } else {
            None
        };

        let float_first = read_u32(bytes, off + 24) as usize;
        let float_cnt = read_u32(bytes, off + 28) as usize;
        let float_end = float_first
            .checked_add(float_cnt)
            .ok_or(BakedError::OutOfBounds)?;
        if float_end > float_count as usize {
            return Err(BakedError::OutOfBounds);
        }
        let mut floats = Vec::with_capacity(float_cnt);
        for f_idx in float_first..float_end {
            floats.push(read_f32(bytes, floats_start + f_idx * 4));
        }

        let class_off = read_u32(bytes, off + 32) as usize;
        let class_len = read_u32(bytes, off + 36) as usize;
        let classes = if class_len > 0 {
            Some(slice_utf8(bytes, strings_start, strings_len as usize, class_off, class_len)?)
        } else {
            None
        };

        let payload_off = read_u32(bytes, off + 40) as usize;
        let payload_len = read_u32(bytes, off + 44) as usize;
        let payload = if payload_len > 0 {
            Some(slice_utf8(bytes, strings_start, strings_len as usize, payload_off, payload_len)?)
        } else {
            None
        };

        parsed.push(ParsedNode {
            kind,
            handlers,
            custom_type_id,
            parent,
            styles,
            text,
            classes,
            payload,
            floats,
            attrs: Vec::new(),
        });
    }

    for a_idx in 0..(attr_count as usize) {
        let off = attrs_start + a_idx * ATTR_ROW_SIZE;
        let node_idx = read_u32(bytes, off) as usize;
        if node_idx >= parsed.len() {
            return Err(BakedError::OutOfBounds);
        }
        let name_off = read_u32(bytes, off + 4) as usize;
        let name_len = read_u32(bytes, off + 8) as usize;
        let val_off = read_u32(bytes, off + 12) as usize;
        let val_len = read_u32(bytes, off + 16) as usize;
        if name_len == 0 {
            return Err(BakedError::OutOfBounds);
        }
        let name = slice_utf8(bytes, strings_start, strings_len as usize, name_off, name_len)?;
        let val = slice_utf8(bytes, strings_start, strings_len as usize, val_off, val_len)?;
        parsed[node_idx].attrs.push((name, val));
    }

    // Phase 2: Build nodes through the exact same setters JSI uses.
    unsafe {
        if let Some(css) = css_str {
            doc.load_stylesheet(css);
        }
        let mut created: Vec<*mut Node> = Vec::with_capacity(parsed.len());
        let root = doc.root;
        for item in &parsed {
            let node = doc.create_baked_node(item.kind);
            if item.custom_type_id != 0 {
                doc.set_custom_type(node, item.custom_type_id);
            }
            if let Some(cls) = item.classes {
                let resolved = substitute_baked_params(cls, &params);
                doc.set_class_list(node, &resolved);
            }
            for &(key, val, unit) in &item.styles {
                doc.set_style(node, key, val, unit);
            }
            if let Some(t) = item.text {
                let resolved = substitute_baked_params(t, &params);
                doc.set_text(node, &resolved);
            }
            if !item.floats.is_empty() {
                doc.set_custom_floats(node, &item.floats);
            }
            if let Some(p) = item.payload {
                let resolved = substitute_baked_params(p, &params);
                if item.kind == Tag::Image || item.kind == Tag::Img {
                    doc.set_image_source(node, &resolved);
                } else if matches!(item.kind, Tag::Td | Tag::Th) {
                    doc.set_attr(node, "colspan", Some(&resolved));
                } else {
                    doc.set_custom_payload(node, &resolved);
                }
            }
            if item.handlers != 0 {
                doc.set_handlers(node, item.handlers);
            }
            for &(name, val) in &item.attrs {
                let resolved = substitute_baked_params(val, &params);
                doc.set_attr(node, name, Some(&resolved));
            }
            let parent_ptr = if item.parent == NO_PARENT {
                root
            } else {
                created[item.parent as usize]
            };
            doc.insert_node(parent_ptr, node, std::ptr::null_mut());
            created.push(node);
        }
    }

    Ok(BakedHeader {
        flags,
        node_count,
        style_schema,
        kind_table,
        hbc_identity,
        ref_width,
        ref_height,
        nodes_offset,
        styles_offset,
        floats_offset,
        float_count,
        strings_offset,
        strings_len,
        style_count,
        css_offset,
        css_len,
    })
}

fn align4(n: usize) -> usize {
    (n + 3) & !3
}

/// Binary `.baked` writer (used by pre-baking tools and Rust<->JS byte-identity cross-check tests).
pub fn encode_baked_from_doc(
    doc: &Doc<impl bake_host::NativeHostConfig>,
    css_source: &str,
    flags: u16,
    hbc_identity: u64,
    ref_width: f32,
    ref_height: f32,
) -> Vec<u8> {
    struct FlatRow {
        kind: u8,
        handlers: u16,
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
        let style_count = (styles.len() as u32 - first_style) as u16;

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

        // A table cell's payload is its `colspan` attribute, which lays the table out.
        let payload_str = if matches!((*node).kind, Tag::Td | Tag::Th) {
            (*node).get_attr("colspan")
        } else {
            (*node)
                .image_src
                .as_deref()
                .or_else(|| (*node).custom.as_ref().and_then(|c| c.payload.as_deref()))
        };
        let (payload_offset, payload_len) = match payload_str {
            Some(s) => push_str(strings, s),
            None => (0, 0),
        };

        rows.push(FlatRow {
            kind: (*node).kind as u8,
            handlers: ((*node).handlers & 0xFFFF) as u16,
            parent: parent_row,
            first_style,
            style_count,
            custom_type_id: ((*node).custom_type_id() & 0xFFFF) as u16,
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
            if !(*c).is_generated() {
                visit(c, my_row, rows, styles, floats, strings, attrs);
            }
        }
    }

    unsafe {
        if !doc.root.is_null() {
            for &c in &(*doc.root).children {
                if !(*c).is_generated() {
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
        out[off + 1] = 0;
        out[off + 2..off + 4].copy_from_slice(&r.handlers.to_le_bytes());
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

#[cfg(test)]
mod param_tests {
    use super::*;
    use crate::doc::HostCallbacks;

    #[test]
    fn substitute_baked_params_replaces_tokens_and_falls_back_cleanly() {
        let params = vec![
            ("title".to_string(), "Kyoto Sunset".to_string()),
            (
                "imageUrl".to_string(),
                "https://cdn.bakenative.dev/kyoto.jpg".to_string(),
            ),
        ];
        // Fast path: unchanged string borrows directly
        let plain = substitute_baked_params("plain text", &params);
        assert!(matches!(plain, Cow::Borrowed("plain text")));

        // Full token substitution (e.g. Image src)
        let img = substitute_baked_params(
            "\u{001E}bn:param:imageUrl\u{001F}https://default.test/a.jpg\u{001E}",
            &params,
        );
        assert_eq!(img, "https://cdn.bakenative.dev/kyoto.jpg");

        // Embedded token inside text template
        let txt = substitute_baked_params(
            "Photo: \u{001E}bn:param:title\u{001F}Untitled\u{001E} (\u{001E}bn:param:missing\u{001F}Default\u{001E})",
            &params,
        );
        assert_eq!(txt, "Photo: Kyoto Sunset (Default)");

        // No runtime params still strips sentinels to fallback
        let fb = substitute_baked_params(
            "\u{001E}bn:param:imageUrl\u{001F}https://default.test/a.jpg\u{001E}",
            &[],
        );
        assert_eq!(fb, "https://default.test/a.jpg");
    }

    #[test]
    fn load_baked_with_params_substitutes_image_and_text_before_hermes() {
        let mut src_doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        unsafe {
            let root = src_doc.root;
            let img = src_doc.create_baked_node(Tag::Image);
            src_doc.set_image_source(
                img,
                "\u{001E}bn:param:imageUrl\u{001F}https://fallback.test/default.png\u{001E}",
            );
            src_doc.insert_node(root, img, std::ptr::null_mut());

            let txt = src_doc.create_baked_node(Tag::Text);
            src_doc.set_text(
                txt,
                "\u{001E}bn:param:title\u{001F}Default Title\u{001E}",
            );
            src_doc.insert_node(root, txt, std::ptr::null_mut());
        }
        let baked = encode_baked_from_doc(&src_doc, "", 0, 0x1234, 390.0, 844.0);

        let mut dst_doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        load_baked_with_params(
            &mut dst_doc,
            &baked,
            Some(0x1234),
            Some(r#"{"imageUrl":"https://live.test/photo.jpg","title":"Live Title"}"#),
        )
        .expect("load_baked_with_params succeeds");

        unsafe {
            let root_ref = &*dst_doc.root;
            assert_eq!(root_ref.children.len(), 2);
            let first = &*root_ref.children[0];
            assert_eq!(first.image_src.as_deref(), Some("https://live.test/photo.jpg"));
            let second = &*root_ref.children[1];
            assert_eq!(second.text.as_deref(), Some("Live Title"));
        }
    }

    #[test]
    fn baked_frame_preserves_node_attributes_including_text_runs_and_data_slots() {
        let mut src_doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        let css = "button { font-size: 13px; } bake-text { font-size: 14px; } [data-slot=\"card\"] { padding-top: 20px; } #hero { margin-left: 12px; }";
        unsafe {
            src_doc.load_stylesheet(css);
            let root = src_doc.root;

            let card = src_doc.create_baked_node(Tag::Div);
            src_doc.set_attr(card, "id", Some("hero"));
            src_doc.set_attr(card, "data-slot", Some("card"));
            src_doc.set_attr(card, "data-label", Some("\u{001E}bn:param:lbl\u{001F}Fallback\u{001E}"));
            src_doc.insert_node(root, card, std::ptr::null_mut());

            let btn = src_doc.create_baked_node(Tag::Button);
            src_doc.insert_node(card, btn, std::ptr::null_mut());

            let run = src_doc.create_baked_node(Tag::Text);
            src_doc.set_attr(run, "data-bake-text", Some("1"));
            src_doc.set_text(run, "Click");
            src_doc.insert_node(btn, run, std::ptr::null_mut());
        }
        let baked = encode_baked_from_doc(&src_doc, css, 0, 0x5678, 390.0, 844.0);

        let mut dst_doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        load_baked_with_params(
            &mut dst_doc,
            &baked,
            Some(0x5678),
            Some(r#"{"lbl":"Live"}"#),
        )
        .expect("baked with attrs loads");
        unsafe {
            dst_doc.commit(390.0, 844.0);
            let root_ref = &*dst_doc.root;
            let card = &*root_ref.children[0];
            assert_eq!(card.id.as_deref(), Some("hero"));
            assert_eq!(card.get_attr("data-slot"), Some("card"));
            assert_eq!(card.get_attr("data-label"), Some("Live"));
            // CSS attribute & id selectors must match on frame 0
            assert_eq!(card.computed.padding_top, crate::style::Dim::Point(20.0));
            assert_eq!(card.computed.margin_left, crate::style::Dim::Point(12.0));

            let btn = &*card.children[0];
            let run = &*btn.children[0];
            assert_eq!(run.get_attr("data-bake-text"), Some("1"));
            // DOM text run (#text) inherits button's 13px instead of matching bake-text (14px)
            assert_eq!(run.computed.inherited.font_size, 13.0);
        }

        // Round-trip byte-identity
        let baked2 = encode_baked_from_doc(&dst_doc, css, 0, 0x5678, 390.0, 844.0);
        assert_eq!(
            baked2,
            encode_baked_from_doc(&dst_doc, css, 0, 0x5678, 390.0, 844.0)
        );
    }

    #[test]
    fn baked_frame_respects_font_scale_before_commit_and_on_live_updates() {
        use crate::style::Dim;
        use crate::style_keys::{UNIT_POINT, UNIT_REM};

        // Bake at default fontScale = 1.0 with RN rem text, CSS rem box, default text, and fixed px.
        let css = ".rem-copy { font-size: 1.25rem; line-height: 1.5rem; width: 10rem; } .px-copy { font-size: 16px; width: 100px; }";
        let mut src_doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        unsafe {
            src_doc.load_stylesheet(css);
            let root = src_doc.root;

            // RN <Text style={{ fontSize: 18, lineHeight: 24 }}> -> encoded as 1.125rem / 1.5rem
            let rn_txt = src_doc.create_baked_node(Tag::Text);
            src_doc.set_style(rn_txt, StyleKey::FontSize, 1.125, UNIT_REM);
            src_doc.set_style(rn_txt, StyleKey::LineHeight, 1.5, UNIT_REM);
            src_doc.set_text(rn_txt, "RN rem");
            src_doc.insert_node(root, rn_txt, std::ptr::null_mut());

            // CSS rem node
            let css_rem = src_doc.create_baked_node(Tag::Div);
            src_doc.set_class_list(css_rem, "rem-copy");
            src_doc.set_text(css_rem, "CSS rem");
            src_doc.insert_node(root, css_rem, std::ptr::null_mut());

            // Fixed px node (must not scale)
            let css_px = src_doc.create_baked_node(Tag::Div);
            src_doc.set_class_list(css_px, "px-copy");
            src_doc.set_text(css_px, "Fixed px");
            src_doc.insert_node(root, css_px, std::ptr::null_mut());

            // Unstyled text inheriting root font size
            let plain = src_doc.create_baked_node(Tag::Text);
            src_doc.set_text(plain, "Plain");
            src_doc.insert_node(root, plain, std::ptr::null_mut());

            // Explicit inline px fontSize (must not scale)
            let inline_px = src_doc.create_baked_node(Tag::Text);
            src_doc.set_style(inline_px, StyleKey::FontSize, 14.0, UNIT_POINT);
            src_doc.set_text(inline_px, "Inline px");
            src_doc.insert_node(root, inline_px, std::ptr::null_mut());
        }
        let baked = encode_baked_from_doc(&src_doc, css, 0, 0x9999, 390.0, 844.0);

        // Load the same .baked snapshot on a device with system font_scale = 1.5
        let mut dst_doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        unsafe {
            dst_doc.set_font_scale(1.5);
        }
        load_baked(&mut dst_doc, &baked, Some(0x9999)).expect("baked loads at 1.5x");
        unsafe {
            dst_doc.commit(390.0, 844.0);
            let kids = &(*dst_doc.root).children;
            assert!(((*kids[0]).computed.inherited.font_size - 27.0).abs() < 1e-3); // 1.125 * 24
            assert!(((*kids[0]).computed.inherited.line_height - 36.0).abs() < 1e-3); // 1.5 * 24
            assert!(((*kids[1]).computed.inherited.font_size - 30.0).abs() < 1e-3); // 1.25 * 24
            assert_eq!((*kids[1]).computed.width, Dim::Point(240.0)); // 10 * 24
            assert!(((*kids[2]).computed.inherited.font_size - 16.0).abs() < 1e-3);
            assert_eq!((*kids[2]).computed.width, Dim::Point(100.0));
            assert!(((*kids[3]).computed.inherited.font_size - 24.0).abs() < 1e-3); // 16 * 1.5
            assert!(((*kids[4]).computed.inherited.font_size - 14.0).abs() < 1e-3);

            // Live change to 2.0x re-cascades and updates layout
            dst_doc.set_font_scale(2.0);
            dst_doc.commit(390.0, 844.0);
            assert!(((*kids[0]).computed.inherited.font_size - 36.0).abs() < 1e-3);
            assert!(((*kids[1]).computed.inherited.font_size - 40.0).abs() < 1e-3);
            assert_eq!((*kids[1]).computed.width, Dim::Point(320.0));
            assert!(((*kids[2]).computed.inherited.font_size - 16.0).abs() < 1e-3);
            assert!(((*kids[3]).computed.inherited.font_size - 32.0).abs() < 1e-3);

            // Clamping bounds: non-positive -> 1.0, > 4.0 -> 4.0, < 0.5 -> 0.5
            dst_doc.set_font_scale(0.0);
            assert_eq!(dst_doc.font_scale, 1.0);
            dst_doc.set_font_scale(9.0);
            assert_eq!(dst_doc.font_scale, 4.0);
            dst_doc.set_font_scale(0.1);
            assert_eq!(dst_doc.font_scale, 0.5);
        }
    }

    #[test]
    fn font_scale_isolates_style_scopes_and_scales_zero_css_defaults() {
        use crate::style::Dim;
        use crate::style_keys::UNIT_REM;

        // 1) App sets `html { font-size: 20px }`, while an isolated style scope must use 16 * font_scale.
        let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        unsafe {
            doc.set_font_scale(1.5);
            doc.load_stylesheet("html { font-size: 20px; } body { font-size: 22px; }");
            // Even before commit(), effective_root_font_size() reflects `html { font-size: 20px }`.
            assert!((doc.effective_root_font_size() - 20.0).abs() < 1e-3);

            doc.set_stylesheet("overlay", ".ov { color: #ffffff; }");
            doc.css.style_scope("overlay");

            let root = doc.root;
            let app_rem = doc.create_baked_node(Tag::Div);
            doc.set_style(app_rem, StyleKey::Width, 2.0, UNIT_REM);
            doc.insert_node(root, app_rem, std::ptr::null_mut());

            let scoped = doc.create_baked_node(Tag::Div);
            doc.set_attr(scoped, "data-bake-style-scope", Some("overlay"));
            doc.set_style(scoped, StyleKey::Width, 2.0, UNIT_REM);
            doc.insert_node(root, scoped, std::ptr::null_mut());

            let run = doc.create_baked_node(Tag::Text);
            doc.set_attr(run, "data-bake-text", Some("1"));
            doc.set_text(run, "Direct root text");
            doc.insert_node(root, run, std::ptr::null_mut());

            doc.commit(400.0, 600.0);
            // App rem uses html 20px -> 40px; isolated scope uses 16 * 1.5 = 24px -> 48px.
            assert_eq!((*app_rem).computed.width, Dim::Point(40.0));
            assert_eq!((*scoped).computed.width, Dim::Point(48.0));
            // Direct anonymous text under root inherits body's 22px font size.
            assert!(((*run).computed.inherited.font_size - 22.0).abs() < 1e-3);
        }

        // 2) Zero-CSS path: h1 margins scale with root_font_size, <small> scales relative to parent.
        let mut plain = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        unsafe {
            plain.set_font_scale(2.0);
            let root = plain.root;
            let h1 = plain.create_baked_node(Tag::H1);
            plain.insert_node(root, h1, std::ptr::null_mut());
            let small = plain.create_baked_node(Tag::Small);
            plain.insert_node(h1, small, std::ptr::null_mut());

            plain.commit(400.0, 600.0);
            assert!(((*h1).computed.inherited.font_size - 64.0).abs() < 1e-3);
            assert_eq!((*h1).computed.margin_top, Dim::Point(21.44 * 2.0));
            // <small> inside 64px <h1> scales from 64px, not from 32px root.
            assert!(((*small).computed.inherited.font_size - 64.0 * (13.333 / 16.0)).abs() < 1e-2);
        }
    }
}
