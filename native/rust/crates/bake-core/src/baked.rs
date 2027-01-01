//! Binary `.baked` reader and writer for BakeNative.
//! Fail-closed: validates the entire buffer (magic, version, style schema, kind table,
//! app.hbc identity, 4-byte section alignment, overflow-safe bounds, parent order, UTF-8)
//! before mutating `Doc`. Builds nodes through the exact same `Doc` setters JSI uses so
//! baked nodes and JS-created nodes are identical for `viewsCreatedOnAdopt = 0` hydration.

use std::borrow::Cow;
use std::ffi::CStr;
use std::os::raw::c_char;

use crate::doc::{DocCore, is_text_run};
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

/// Header flag: the first render read the color scheme and drew the light one, so a dark document refuses the file
/// and mounts from JavaScript instead of showing light first (packages/core/src/signal/baked-format.js).
pub const BAKED_FLAG_LIGHT_ONLY: u16 = 1;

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
    LightOnly = 15,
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
            BakedError::LightOnly => c"baked for a light color scheme, and this document is dark",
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
            15 => BakedError::LightOnly.as_cstr(),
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
/// A row keeps the 24-bit handler mask in three bytes: bits 16 to 23, then the low 16 bits.
fn read_handlers(b: &[u8], off: usize) -> u32 {
    (b[off] as u32) << 16 | read_u16(b, off + 1) as u32
}
fn write_handlers(out: &mut [u8], handlers: u32) {
    debug_assert!(handlers >> 24 == 0, "handler mask over 24 bits: {handlers:#x}");
    out[0] = (handlers >> 16) as u8;
    out[1..3].copy_from_slice(&(handlers as u16).to_le_bytes());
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
    doc: &mut DocCore,
    bytes: &[u8],
    expected_hbc_identity: Option<u64>,
) -> Result<BakedHeader, BakedError> {
    load_baked_with_params(doc, bytes, expected_hbc_identity, None)
}

pub fn load_baked_with_params(
    doc: &mut DocCore,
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
    if flags & BAKED_FLAG_LIGHT_ONLY != 0 && doc.dark_mode {
        return Err(BakedError::LightOnly);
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
        // The document supplies its own root, outside the serialized child records.
        if kind == Tag::Root {
            return Err(BakedError::BadKind);
        }
        let handlers = read_handlers(bytes, off + 1);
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

    // Phase 2: Fresh nodes have no views, so no update can require a host call.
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
                doc.update_style(node, key, val, unit);
            }
            if let Some(t) = item.text {
                let resolved = substitute_baked_params(t, &params);
                (*node).text = Some(resolved.into_owned().into_boxed_str());
            }
            if !item.floats.is_empty() {
                doc.update_custom_floats(node, &item.floats);
            }
            if let Some(p) = item.payload {
                let resolved = substitute_baked_params(p, &params);
                if item.kind == Tag::Image {
                    doc.set_image_source(node, &resolved);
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
            // The file has no mark for an element without a text. Only a text without an element can be empty.
            if !is_text_run(&*node) && (*node).text.as_deref() == Some("") {
                (*node).text = None;
            }
            let parent_ptr = if item.parent == NO_PARENT {
                root
            } else {
                created[item.parent as usize]
            };
            doc.link_child(parent_ptr, node, std::ptr::null_mut());
            let is_open = |name: &str| {
                (*node)
                    .get_attr(name)
                    .is_some_and(|v| !v.eq_ignore_ascii_case("false") && v != "0")
            };
            if item.kind == Tag::Modal
                && (*node).get_attr("data-bake-level").is_some()
                && (is_open("open") || is_open("visible"))
            {
                doc.show_modal(node);
            }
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

mod encode;
pub use encode::encode_baked_from_doc;

#[cfg(test)]
mod handler_tests;
#[cfg(test)]
mod param_tests;
