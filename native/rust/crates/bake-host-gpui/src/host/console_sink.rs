//! Where JS console output goes when no `bake dev` server receives it.
//!
//! A release desktop app has no dev connection, so without a sink every `console.*` line and
//! every uncaught error (`Uncaught Error: …` with its Hermes stack) was kept only in memory.
//! [`system_console_sink`] writes each line to stderr, the console of a desktop process, as
//! Android writes every level to Logcat. On macOS errors also go to the unified log, as the iOS
//! host's `NSLog` does, so an app started from Finder or `open` (where stderr goes nowhere) still
//! leaves the raw stack that `bake symbolicate` maps.

use std::io::Write;

/// Receives one console line: `level` 0 = log/info, 1 = warn, 2 = error.
pub type ConsoleSink = Box<dyn FnMut(i32, &str)>;

/// The console level from which a line also goes to the OS log.
const OS_LOG_LEVEL: i32 = 2;

/// The unified log keeps about 1 KiB of a `syslog` message; longer stacks go in several entries.
#[cfg(target_os = "macos")]
const OS_LOG_CHUNK: usize = 900;

/// stderr for every level, and on macOS the unified log for errors.
pub fn system_console_sink() -> ConsoleSink {
    Box::new(|level, msg| {
        write_line(&mut std::io::stderr().lock(), msg);
        if level >= OS_LOG_LEVEL {
            os_log_error(msg);
        }
    })
}

/// One message per write. A failed write (a closed pipe) is ignored: it must never panic, since
/// this runs inside an `extern "C"` callback where a panic aborts the app.
pub(crate) fn write_line(out: &mut impl Write, msg: &str) {
    let mut line = String::with_capacity(msg.len() + 1);
    line.push_str(msg);
    line.push('\n');
    let _ = out.write_all(line.as_bytes());
    let _ = out.flush();
}

/// Splits `msg` into pieces of at most `max` bytes, at line ends where it can, so each OS log
/// entry keeps whole stack frames and the entries read in order give the whole message.
#[cfg(any(target_os = "macos", test))]
fn os_log_chunks(msg: &str, max: usize) -> Vec<&str> {
    let mut chunks = Vec::new();
    let mut rest = msg;
    while rest.len() > max {
        let mut cut = max;
        while !rest.is_char_boundary(cut) {
            cut -= 1;
        }
        let line_end = if rest.as_bytes()[cut] == b'\n' {
            Some(cut)
        } else {
            rest[..cut].rfind('\n').filter(|&i| i > 0)
        };
        match line_end {
            Some(i) => {
                chunks.push(&rest[..i]);
                rest = &rest[i + 1..];
            }
            None => {
                chunks.push(&rest[..cut]);
                rest = &rest[cut..];
            }
        }
    }
    chunks.push(rest);
    chunks
}

#[cfg(target_os = "macos")]
fn os_log_error(msg: &str) {
    use std::ffi::{CString, c_char, c_int};
    unsafe extern "C" {
        fn syslog(priority: c_int, format: *const c_char, ...);
    }
    const LOG_ERR: c_int = 3;
    for chunk in os_log_chunks(msg, OS_LOG_CHUNK) {
        let Ok(text) = CString::new(chunk.replace('\0', "")) else { continue };
        // `%s`, so the message is never read as a format string.
        unsafe { syslog(LOG_ERR, c"%s".as_ptr(), text.as_ptr()) };
    }
}

#[cfg(not(target_os = "macos"))]
fn os_log_error(_msg: &str) {}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::host::BakeDesktopHost;
    use std::{cell::RefCell, rc::Rc};

    fn capture(host: &mut BakeDesktopHost) -> Rc<RefCell<Vec<(i32, String)>>> {
        let lines = Rc::new(RefCell::new(Vec::new()));
        let out = lines.clone();
        host.set_console_sink(Some(Box::new(move |level, msg| {
            out.borrow_mut().push((level, msg.to_owned()))
        })));
        lines
    }

    fn run(js: &str) -> Vec<(i32, String)> {
        let mut host = BakeDesktopHost::new(200.0, 100.0, 1.0);
        let lines = capture(&mut host);
        host.boot_hermes_and_eval(js.as_bytes(), "crash.js").unwrap();
        for _ in 0..4 {
            host.flush_due_timers();
        }
        lines.take()
    }

    #[test]
    fn uncaught_timer_error_reaches_the_sink_with_its_stack() {
        let lines = run(r#"
            function explodeHere() { throw new Error('dogfood crash'); }
            setTimeout(function () { explodeHere(); }, 0);
        "#);
        let error = lines
            .iter()
            .find(|(level, msg)| *level == 2 && msg.starts_with("Uncaught "))
            .unwrap_or_else(|| panic!("no uncaught error in {lines:?}"));
        assert!(error.1.contains("dogfood crash"), "{error:?}");
        assert!(error.1.contains("at explodeHere"), "no stack frame: {error:?}");
    }

    #[test]
    fn every_console_level_reaches_the_sink() {
        let lines = run("console.log('a'); console.warn('b'); console.error('c');");
        assert_eq!(lines, [(0, "a".into()), (1, "b".into()), (2, "c".into())]);
    }

    #[test]
    fn dev_protocol_lines_never_reach_the_sink() {
        let lines = run("console.log('\\u0001bake:dev shown'); console.log('kept');");
        assert_eq!(lines, [(0, "kept".into())]);
    }

    #[test]
    fn os_log_chunks_keep_whole_frames_and_the_whole_message() {
        let frame = "    at f (address at chunks/app-main.hbc:1:53222)";
        let mut msg = String::from("Uncaught (in promise) Error: x");
        for _ in 0..40 {
            msg.push('\n');
            msg.push_str(frame);
        }
        let chunks = os_log_chunks(&msg, 900);
        assert!(chunks.len() > 1, "{} bytes in one entry", msg.len());
        assert!(chunks.iter().all(|c| c.len() <= 900));
        assert!(chunks[1..].iter().all(|c| c.starts_with(frame)), "{chunks:?}");
        assert_eq!(chunks.join("\n"), msg);
        assert_eq!(os_log_chunks("short", 900), ["short"]);
        // A single line longer than the limit splits on a char boundary.
        let long = "é".repeat(700);
        let parts = os_log_chunks(&long, 900);
        assert!(parts.iter().all(|c| c.len() <= 900));
        assert_eq!(parts.concat(), long);
    }

    #[test]
    fn write_line_ends_each_message_and_ignores_a_closed_pipe() {
        let mut out = Vec::new();
        write_line(&mut out, "Uncaught Error: x\n    at f (address at app.hbc:1:42)");
        assert_eq!(out, b"Uncaught Error: x\n    at f (address at app.hbc:1:42)\n");

        struct Closed;
        impl Write for Closed {
            fn write(&mut self, _: &[u8]) -> std::io::Result<usize> {
                Err(std::io::ErrorKind::BrokenPipe.into())
            }
            fn flush(&mut self) -> std::io::Result<()> {
                Err(std::io::ErrorKind::BrokenPipe.into())
            }
        }
        write_line(&mut Closed, "dropped");
    }
}
