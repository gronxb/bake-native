//! The Win32 side of the probe: the request loop and one module per kind of command.

mod capture;
mod composed;
mod input;
mod session;
mod uia;
mod window;

use std::io::{BufRead, Write};

use serde_json::Value;
use windows::Win32::System::Com::{COINIT_MULTITHREADED, CoInitializeEx};
use windows::Win32::UI::HiDpi::{DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, SetProcessDpiAwarenessContext};

use crate::protocol::{Reply, Request, reply_line};

/// Answer requests from stdin until it closes or `exit` arrives.
pub fn serve() {
    unsafe {
        // Window and UI Automation coordinates are physical pixels only for a DPI-aware process.
        let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }
    let mut uia: Option<uia::Uia> = None;
    let mut stdout = std::io::stdout().lock();
    for line in std::io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let (id, result) = match Request::parse(&line) {
            Ok(request) if request.cmd() == "exit" => break,
            Ok(request) => (request.id(), run(&request, &mut uia)),
            Err(message) => (Value::Null, Err(message.into())),
        };
        if writeln!(stdout, "{}", reply_line(id, result)).and_then(|()| stdout.flush()).is_err() {
            break;
        }
    }
}

fn run(request: &Request, uia: &mut Option<uia::Uia>) -> Reply {
    match request.cmd() {
        "session" => session::describe(),
        "window" => window::find(request),
        "clear-pointer" => window::clear_pointer(request),
        "capture" => capture::capture(request),
        "click" => input::click(request),
        "move" => input::pointer_move(request),
        "drag" => input::drag(request),
        "wheel" => input::wheel(request),
        "key" => input::key(request),
        "text" => input::text(request),
        "uia-tree" => automation(uia)?.tree(request),
        "uia-act" => automation(uia)?.act(request),
        other => Err(format!("unknown cmd {other:?}").into()),
    }
}

/// The UI Automation client, made when the first command needs it.
fn automation(slot: &mut Option<uia::Uia>) -> Result<&uia::Uia, String> {
    if slot.is_none() {
        *slot = Some(uia::Uia::new()?);
    }
    Ok(slot.as_ref().expect("just set"))
}
