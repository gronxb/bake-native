//! `bakenative-win-probe`: what a process outside a desktop host window needs from Win32 to read
//! the window and drive it. The host draws one top-level window and answers UI Automation for it.
//!
//! One JSON request per stdin line, one JSON reply per stdout line: `{ "id", "ok": true, ... }` or
//! `{ "id", "ok": false, "error", "code" }`. It exits when stdin closes. `hwnd` is the number
//! `window` returned. Points and rectangles are DIPs from the top left of the window's client
//! area; the reply's `scale` is physical pixels per DIP.
//!
//!   { "cmd": "session" }                     this process's session, window station and desktop.
//!                                            `interactive`: a logged-on user session on WinSta0
//!                                            (not session 0, not a service). `shown`: its desktop
//!                                            is the one on screen (not locked)
//!                                            `wheelLines`, `wheelChars`: what one wheel notch
//!                                            (120) scrolls for this user
//!   { "cmd": "window", "pid", "includeHidden"? }
//!                                            the pid's top-level window with the largest client
//!                                            area: `hwnd`, `class`, `title`, `visible`,
//!                                            `minimized`, `scale`, `client` size, `screen` (the
//!                                            client area's origin in screen pixels)
//!   { "cmd": "clear-pointer", "hwnd" }       moves the window beside the real pointer, on the same
//!                                            monitor and in the same size, when the pointer is over
//!                                            it (`moved`). Code `pointer-over` when there is no
//!                                            free place
//!   { "cmd": "uia-tree", "hwnd" }            the window's UI Automation control view, as a screen
//!                                            reader gets it, read in one call, with the `client`
//!                                            size the rectangles are in. Per node: `type`
//!                                            (ControlType), `name`, `id` (AutomationId), `aria`
//!                                            (AriaRole), `help`, `level`, `landmark`, `live`,
//!                                            `rect`, `rid` (runtime id), `patterns`, states
//!                                            (`disabled`, `offscreen`, `focused`, `focusable`,
//!                                            `required`, `invalid`, `dialog`), `toggle`,
//!                                            `expanded`, `selected`, `value`, `readonly`, `range`
//!   { "cmd": "uia-act", "hwnd", "path", "rid"?, "pattern", "value"? }
//!                                            one pattern of the node at `path` (child indexes
//!                                            from the window's element): Invoke, Toggle,
//!                                            ExpandCollapse, SelectionItem, Value, RangeValue,
//!                                            ScrollItem, SetFocus, or `tap` (the first of Invoke,
//!                                            Toggle, SelectionItem, ExpandCollapse it has). With
//!                                            `rid`, a node whose runtime id differs fails with
//!                                            code `stale`
//!   { "cmd": "click", "hwnd", "x", "y", "button"?, "count"?, "holdMs"? }
//!                                            a mouse move, then `count` presses of the `left` or
//!                                            `right` button, each held `holdMs`
//!   { "cmd": "move", "hwnd", "x", "y" }      a mouse move (hover)
//!   { "cmd": "drag", "hwnd", "path", "holdMs"?, "stepMs"? }
//!                                            the left button pressed at the first point of
//!                                            `path`, moved through the others and released
//!   { "cmd": "wheel", "hwnd", "x", "y", "dx"?, "dy"? }
//!                                            the wheel turned over a point: `dy` vertical, `dx`
//!                                            horizontal, 120 a notch. Positive `dy` is the wheel
//!                                            turned away (content moves down); positive `dx` is
//!                                            the wheel tilted right
//!   { "cmd": "key", "hwnd", "vk" | "char", "modifiers"? }
//!                                            one key pressed and released: a virtual key, or the
//!                                            key that types `char` on this keyboard layout, with
//!                                            Shift, Control and Alt held as `modifiers` say
//!                                            (code `no-key` when no key types it)
//!   { "cmd": "text", "hwnd", "text" }        characters typed into what has focus
//!   { "cmd": "capture", "hwnd", "out", "rect"?, "method"? }
//!                                            the client area, or the `rect` of it (`x`, `y`,
//!                                            `width`, `height`), as a PNG at `out`. `method`:
//!                                            `window` (what the window renders, covered or not:
//!                                            it waits for the window's thread), `composed` (what
//!                                            the compositor shows of it, covered or not, asking
//!                                            nothing of the window), `screen` (what the screen
//!                                            shows there), or neither: `window`, `composed` for
//!                                            a window whose thread does not answer, and `screen`
//!                                            when the result is black or there is none. The
//!                                            reply names the `method` used and `nonBlack`, the
//!                                            share of pixels brighter than near-black
//!   { "cmd": "exit" }
//!
//! Input is window messages posted to the window, never `SendInput`: the window need not be in
//! front, and the real pointer and keyboard are left alone. While that pointer is over the window,
//! `click`, `move`, `drag` and `wheel` fail with code `pointer-over`: Windows sends the window its
//! moves too. A key with modifiers is sent rather than posted, because the modifier state it is read
//! with must still be set when it arrives; it waits for the window to take what was posted before it.

#![cfg_attr(not(windows), allow(dead_code))]

mod geometry;
mod messages;
mod protocol;
mod uia_retry;
#[cfg(windows)]
mod win;

#[cfg(not(windows))]
fn main() {
    eprintln!("bakenative-win-probe reads and drives windows on Windows; it does nothing on this OS");
    std::process::exit(1);
}

#[cfg(windows)]
fn main() {
    win::serve();
}
