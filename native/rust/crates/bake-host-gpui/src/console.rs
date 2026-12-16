//! Standard output and error for a desktop host built as a Windows GUI app.
//!
//! A release desktop host uses the GUI subsystem (`windows_subsystem = "windows"`), so Windows does
//! not open a console window beside it. It still writes console logs and uncaught errors to stderr:
//! - Redirected streams (`app.exe 2> err.txt`, or pipes from `bake dev`) arrive as inherited
//!   handles and work unchanged.
//! - Started from a terminal without redirection, a GUI process has no standard handles. It
//!   attaches to the terminal's console and points only the missing streams at it.
//! - Started from Explorer, there is no parent console, so it stays without one.

/// A standard stream the host writes to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Stream {
    Output,
    Error,
}

/// The streams to point at the parent's console: those the process did not inherit.
pub fn streams_to_attach(has_stdout: bool, has_stderr: bool) -> Vec<Stream> {
    let mut streams = Vec::new();
    if !has_stdout {
        streams.push(Stream::Output);
    }
    if !has_stderr {
        streams.push(Stream::Error);
    }
    streams
}

/// Give a GUI-subsystem host the parent terminal's console for the streams it did not inherit.
/// A no-op on other platforms, and when both streams are already present.
pub fn attach_parent_console() {
    #[cfg(target_os = "windows")]
    windows_console::attach();
}

#[cfg(target_os = "windows")]
mod windows_console {
    use super::{Stream, streams_to_attach};
    use windows::Win32::Foundation::{GENERIC_READ, GENERIC_WRITE, HANDLE};
    use windows::Win32::Storage::FileSystem::{
        CreateFileW, FILE_ATTRIBUTE_NORMAL, FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING,
    };
    use windows::Win32::System::Console::{
        ATTACH_PARENT_PROCESS, AttachConsole, GetStdHandle, STD_ERROR_HANDLE, STD_HANDLE, STD_OUTPUT_HANDLE,
        SetStdHandle,
    };
    use windows::core::w;

    fn id(stream: Stream) -> STD_HANDLE {
        match stream {
            Stream::Output => STD_OUTPUT_HANDLE,
            Stream::Error => STD_ERROR_HANDLE,
        }
    }

    fn inherited(stream: Stream) -> Option<HANDLE> {
        // SAFETY: GetStdHandle only reads this process's standard handle table.
        unsafe { GetStdHandle(id(stream)) }.ok().filter(|h| !h.is_invalid() && !h.0.is_null())
    }

    pub(super) fn attach() {
        let (stdout, stderr) = (inherited(Stream::Output), inherited(Stream::Error));
        let missing = streams_to_attach(stdout.is_some(), stderr.is_some());
        if missing.is_empty() {
            return;
        }
        // SAFETY: plain Win32 calls; the console handle we open lives for the rest of the process.
        unsafe {
            if AttachConsole(ATTACH_PARENT_PROCESS).is_err() {
                return; // Started from Explorer or a service: no console to write to.
            }
            // AttachConsole points every standard handle at the console, including one the shell
            // redirected (cmd passes `2> err.txt` but not its console stdout): put those back.
            for (stream, handle) in [(Stream::Output, stdout), (Stream::Error, stderr)] {
                if let Some(handle) = handle {
                    let _ = SetStdHandle(id(stream), handle);
                }
            }
            let Ok(console) = CreateFileW(
                w!("CONOUT$"),
                (GENERIC_READ | GENERIC_WRITE).0,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                None,
                OPEN_EXISTING,
                FILE_ATTRIBUTE_NORMAL,
                None,
            ) else {
                return;
            };
            for stream in missing {
                let _ = SetStdHandle(id(stream), console);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_inherited_streams_and_attaches_the_missing_ones() {
        assert_eq!(streams_to_attach(true, true), vec![]);
        assert_eq!(streams_to_attach(true, false), vec![Stream::Error]);
        assert_eq!(streams_to_attach(false, true), vec![Stream::Output]);
        assert_eq!(streams_to_attach(false, false), vec![Stream::Output, Stream::Error]);
    }
}
