//! Hermes environment, chunk loading and trace collection for the headless CLI.
use super::json_opt_str;
use bake_jsi::JsiEnvC;
use std::ffi::{CStr, c_char, c_int, c_void};
use std::fs;
use std::time::Instant;

#[derive(Default)]
struct TraceRecord {
    name: &'static str,
    cat: &'static str,
    ph: &'static str,
    ts_us: u64,
    dur_us: Option<u64>,
    tid: u32,
    args_json: Option<String>,
}

#[derive(Default)]
pub(super) struct HeadlessEnv {
    pub(super) logs: Vec<String>,
    pub(super) timers: Vec<(u32, f64)>,
    pub(super) saved_group: Option<String>,
    bundle_dir: Option<std::path::PathBuf>,
    pub(super) chunks_loaded: Vec<String>,
    origin: Option<Instant>,
    trace_events: Vec<TraceRecord>,
}

impl HeadlessEnv {
    pub(super) fn new(bundle_dir: Option<&std::path::Path>, origin: Instant) -> Self {
        Self {
            bundle_dir: bundle_dir.map(std::path::Path::to_path_buf),
            origin: Some(origin),
            ..Default::default()
        }
    }

    pub(super) fn trace_json(&self) -> String {
        json_trace_events(&self.trace_events)
    }

    pub(super) fn callbacks(&mut self) -> JsiEnvC {
        JsiEnvC {
            ctx: std::ptr::from_mut(self).cast(),
            console_log: Some(j_log),
            schedule_timeout: Some(j_timer),
            cancel_timeout: Some(j_cancel_timer),
            set_screen_group: Some(j_set_screen_group),
            platform_os: c"macos".as_ptr(),
            load_chunk: Some(j_load_chunk),
            ..Default::default()
        }
    }

    pub(super) fn now_us(&self) -> u64 {
        self.origin
            .map(|o| o.elapsed().as_micros() as u64)
            .unwrap_or(0)
    }

    pub(super) fn record_instant(
        &mut self,
        name: &'static str,
        cat: &'static str,
        tid: u32,
        args_json: Option<String>,
    ) {
        let ts_us = self.now_us();
        self.trace_events.push(TraceRecord {
            name,
            cat,
            ph: "i",
            ts_us,
            dur_us: None,
            tid,
            args_json,
        });
    }

    pub(super) fn record_span(
        &mut self,
        name: &'static str,
        cat: &'static str,
        tid: u32,
        start_us: u64,
        dur_us: u64,
        args_json: Option<String>,
    ) {
        self.trace_events.push(TraceRecord {
            name,
            cat,
            ph: "X",
            ts_us: start_us,
            dur_us: Some(dur_us),
            tid,
            args_json,
        });
    }
}

unsafe extern "C" fn j_log(ctx: *mut c_void, _lvl: c_int, msg: *const c_char) {
    let e = &mut *(ctx as *mut HeadlessEnv);
    e.logs
        .push(CStr::from_ptr(msg).to_string_lossy().into_owned());
}

unsafe extern "C" fn j_timer(ctx: *mut c_void, id: u32, delay: f64, _rep: u8) {
    let e = &mut *(ctx as *mut HeadlessEnv);
    e.timers.push((id, delay));
}

unsafe extern "C" fn j_cancel_timer(ctx: *mut c_void, id: u32) {
    let e = &mut *(ctx as *mut HeadlessEnv);
    e.timers.retain(|(tid, _)| *tid != id);
}

unsafe extern "C" fn j_set_screen_group(ctx: *mut c_void, group: *const c_char) {
    let e = &mut *(ctx as *mut HeadlessEnv);
    if group.is_null() {
        e.saved_group = None;
    } else {
        let s = CStr::from_ptr(group).to_string_lossy().into_owned();
        e.saved_group = if s.is_empty() { None } else { Some(s) };
    }
}

unsafe extern "C" fn j_release_chunk_box(_release_ctx: *mut c_void, ptr: *const u8, len: usize) {
    if !ptr.is_null() && len > 0 {
        let _ = Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr as *mut u8, len));
    }
}

unsafe extern "C" fn j_load_chunk(
    ctx: *mut c_void,
    chunk_id: *const c_char,
    out_ptr: *mut *const u8,
    out_len: *mut usize,
    out_release: *mut Option<
        unsafe extern "C" fn(release_ctx: *mut c_void, ptr: *const u8, len: usize),
    >,
    out_release_ctx: *mut *mut c_void,
    err_buf: *mut c_char,
    err_cap: usize,
) -> c_int {
    let write_err = |msg: &str| {
        if !err_buf.is_null() && err_cap > 1 {
            let bytes = msg.as_bytes();
            let n = bytes.len().min(err_cap - 1);
            std::ptr::copy_nonoverlapping(bytes.as_ptr(), err_buf as *mut u8, n);
            *err_buf.add(n) = 0;
        }
    };
    if ctx.is_null() || chunk_id.is_null() {
        write_err("null ctx or chunk_id");
        return -1;
    }
    let e = &mut *(ctx as *mut HeadlessEnv);
    let Some(ref dir) = e.bundle_dir else {
        write_err("bundle directory unavailable");
        return -1;
    };
    let rel = CStr::from_ptr(chunk_id).to_string_lossy();
    let candidate = dir.join(rel.as_ref());
    let path = if candidate.is_file() {
        candidate
    } else if rel.ends_with(".hbc") {
        let js_fallback = dir.join(format!("{}.js", &rel[..rel.len() - 4]));
        if js_fallback.is_file() {
            js_fallback
        } else {
            write_err(&format!("chunk not found: {}", rel));
            return -1;
        }
    } else {
        write_err(&format!("chunk not found: {}", rel));
        return -1;
    };
    let t_chunk_start = e.now_us();
    match fs::read(&path) {
        Ok(bytes) if !bytes.is_empty() => {
            let chunk_name = rel.into_owned();
            let boxed: Box<[u8]> = bytes.into_boxed_slice();
            let len = boxed.len();
            let dur_us = e.now_us().saturating_sub(t_chunk_start);
            e.record_span(
                "qrl_chunk_load",
                "chunk",
                2,
                t_chunk_start,
                dur_us,
                Some(format!(
                    "{{\"chunk\":{},\"bytes\":{}}}",
                    json_opt_str(Some(&chunk_name)),
                    len
                )),
            );
            e.chunks_loaded.push(chunk_name);
            let raw = Box::into_raw(boxed) as *mut u8;
            *out_ptr = raw as *const u8;
            *out_len = len;
            *out_release = Some(j_release_chunk_box);
            *out_release_ctx = std::ptr::null_mut();
            1
        }
        Ok(_) => {
            write_err(&format!("empty chunk: {}", rel));
            -1
        }
        Err(err) => {
            write_err(&format!("failed to read chunk {}: {}", rel, err));
            -1
        }
    }
}

fn json_trace_events(events: &[TraceRecord]) -> String {
    let mut out = String::from("[");
    for (idx, ev) in events.iter().enumerate() {
        if idx > 0 {
            out.push(',');
        }
        out.push_str(&format!(
            "{{\"name\":{},\"cat\":{},\"ph\":{},\"tsUs\":{},\"tid\":{}",
            json_opt_str(Some(ev.name)),
            json_opt_str(Some(ev.cat)),
            json_opt_str(Some(ev.ph)),
            ev.ts_us,
            ev.tid
        ));
        if let Some(dur) = ev.dur_us {
            out.push_str(&format!(",\"durUs\":{}", dur));
        }
        if let Some(ref args) = ev.args_json {
            out.push_str(&format!(",\"args\":{}", args));
        }
        out.push('}');
    }
    out.push(']');
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn timer_cancellation_preserves_other_pending_timers() {
        let mut env = HeadlessEnv::new(None, Instant::now());
        let cb = env.callbacks();
        unsafe {
            cb.schedule_timeout.unwrap()(cb.ctx, 1, 10., 0);
            cb.schedule_timeout.unwrap()(cb.ctx, 2, 20., 0);
            cb.cancel_timeout.unwrap()(cb.ctx, 1);
        }
        assert_eq!(env.timers, [(2, 20.)]);
    }
}
