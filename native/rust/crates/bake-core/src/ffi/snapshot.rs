//! Checked binary .baked loading and bytecode identity for C callers.
use crate::baked::{baked_error_cstr, compute_hbc_identity, load_baked_with_params, BakedError};
use super::c_str_slice;
use crate::doc::Doc;
use std::os::raw::c_char;

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_load_baked(doc: *mut Doc, bytes: *const u8, len: usize) -> i32 {
    bake_doc_load_baked_checked(doc, bytes, len, 0)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_load_baked_checked(
    doc: *mut Doc,
    bytes: *const u8,
    len: usize,
    expected_hbc_identity: u64,
) -> i32 {
    bake_doc_load_baked_checked_with_params(doc, bytes, len, expected_hbc_identity, std::ptr::null(), 0)
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_doc_load_baked_checked_with_params(
    doc: *mut Doc,
    bytes: *const u8,
    len: usize,
    expected_hbc_identity: u64,
    params_utf8: *const c_char,
    params_len: usize,
) -> i32 {
    if doc.is_null() || (bytes.is_null() && len > 0) {
        return BakedError::NullArg as i32;
    }
    let slice = if len == 0 {
        &[]
    } else {
        std::slice::from_raw_parts(bytes, len)
    };
    let expected = if expected_hbc_identity == 0 {
        None
    } else {
        Some(expected_hbc_identity)
    };
    let params_opt = if params_utf8.is_null() || params_len == 0 {
        None
    } else {
        c_str_slice(params_utf8, params_len)
    };
    match load_baked_with_params(&mut *doc, slice, expected, params_opt) {
        Ok(_) => BakedError::Ok as i32,
        Err(e) => e as i32,
    }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_compute_hbc_identity(hbc_bytes: *const u8, len: usize) -> u64 {
    if hbc_bytes.is_null() || len < 20 {
        return 0;
    }
    compute_hbc_identity(std::slice::from_raw_parts(hbc_bytes, len))
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_baked_error_str(err: i32) -> *const c_char {
    baked_error_cstr(err)
}
