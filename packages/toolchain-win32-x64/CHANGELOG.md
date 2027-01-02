# @bake-native/toolchain-win32-x64

## 0.17.0

No changes in this release.

## 0.16.0

No changes in this release.

## 0.15.0

### Minor Changes

- da2d58e: On macOS and Windows, set `app.desktop.window.titleBar` to `'overlay'` in `bake.config.ts` and place `<Window.TitleBar>` at the top of your React or Octane app. Use its `Leading`, `Center` and `Trailing` sections for navigation, a title and actions. The window keeps its native controls and you can drag it by the empty space. Rebuild your desktop app to use the new host.

## 0.14.0

No changes in this release.

## 0.13.0

No changes in this release.

## 0.12.0

No changes in this release.

## 0.11.0

### Patch Changes

- 1ee0928: On macOS desktop, apply accessibility actions (`AXPress`, `AXScrollDownByPage`, value/selection updates, and focus) synchronously on the main thread and refresh the `NSAccessibility` element tree before returning to assistive technology, eliminating stale-tree and mid-enumeration races. Subclass `BakeA11yElement` from `NSAccessibilityElement` so element handles keep stable identity when root scroll containers appear or disappear during modal and drawer transitions. Across desktop hosts, also sync the accessibility bridge from the background tick loop whenever timers, rAFs, async commands, or CSS animation completions mutate the document while OS window redraws are paused (for example when a window is occluded or backgrounded).

## 0.10.0

### Patch Changes

- be47d31: The desktop host:
  - Supports `Platform.delay`.
  - Reports a node that the window shows none of as offscreen to UI Automation, as Chromium does.
  - Treats an accessibility press as a full click, so the popover source rule and sheets apply.
  - Sends `blur` and `focus` when script moves focus.
  - Lets a click that light-dismisses a popover reach the control under it.
  - Exposes a native select's options as a menu on macOS, and opens a node's context menu on an accessibility show-menu action.
- be47d31: The desktop host respects more of what the web and the mobile hosts do. A text field fires `change` on Return, a drag keeps receiving pointer events after the pointer leaves the element it started on (pointer capture), the secondary mouse button reaches apps as `pointerdown`/`pointerup` with `button: 2`, and a slider's value can be read and set through the accessibility API. The host also accepts `--args-file <path>` (further arguments as a JSON array of strings), ignores Cocoa `-Name value` arguments instead of taking one as the bundle, and `--fresh-state` starts without the saved screen group.
- be47d31: The desktop host's built-in `Share.share()` rejects with `E_ARGUMENT` when there is nothing to share (no `text` and no `url`), as the other platforms and the `share` registry module do; before, it resolved `shared`. On Windows, an element that can take keyboard focus by its `tabindex` (a resizable panel's separator, for example) is keyboard-focusable in UI Automation, so a client can focus it and send it keys.
- be47d31: `measureText` and `createMeasureContext().measureText` on native targets measure in the font's own family list and style (`15px "Helvetica Neue", Arial, sans-serif`, `italic 16px Inter`), as the page lays that text out. Before, every native measure used the host's default font, so text laid out from the measured widths (Pretext, shrink-wrapped chat bubbles) wrapped one word early where the default font was narrower than the page's. Native hosts get it through the new `bake_doc_measure_font_text`.
- be47d31: A popover shown with `showPopover({ source })` or `togglePopover({ source })` now treats its source as part of it, as the web does: a press on the trigger of an open menu reaches the trigger, whose handler closes the menu, instead of the light dismiss closing it first. On the desktop hosts, a press on another menubar trigger now opens that menu; before, the new menu was light-dismissed by the same press. A `popovertarget` button now shows, hides or toggles its popover on every native target (`popovertargetaction` is respected), with the button as the source. Native hosts get the source through the new `bake_node_show_popover_from(node, light_dismiss, source)`.

## 0.9.0

### Patch Changes

- 1ad7553: `ActivityIndicator` draws in its `color` on every target. iOS also follows `size`: a 36-point box shows the large system spinner. The web, macOS and Windows draw a turning ring where they drew nothing.
- dd432bd: VoiceOver and UI automation now reach the navigation chrome in the desktop host (macOS and Windows). The `<TabBar>` tabs show up as tabs (`AXRadioButton`/`AXTabButton` on macOS, `TabItem` on Windows) with their name, selected and disabled state. Pressing one selects that tab, the same as a click. The `<Header>` title, subtitle and bar buttons are exposed too, and the header is a banner landmark as on the web. Before, the tab bar was an empty `AXTabGroup` with no children and the header title was missing, so tabs could only be clicked by screen position.
- 50aa659: Fix the `bake dev` error modal on iOS, Android, macOS and Windows in apps whose CSS resets every element, such as Tailwind's Preflight in shadcn/ui apps and `create-bake-app`'s shadcn templates. The app's CSS removed the modal's padding and changed its line height, so its layout collapsed. The modal now renders in its own style scope, the native counterpart of the shadow root it uses on the web: only its own stylesheet applies and it inherits nothing from the app, so it looks the same whatever CSS the app ships.
- 1ad7553: `Chart` on macOS and Windows draws as on iOS and Android: the points as given (no scaling), a 1.5-point line with a 6-point dot on the last point, and nothing for an odd count.
- bf7b1df: `console.log` in a native app (iOS, Android, macOS, Windows) and in its Web Workers now prints objects, arrays, `Map`/`Set`, errors and other values readably in the `bake dev` / `bake run` terminal, like Node's `util.inspect`, instead of `[object Object]`. `console.log('worker reply', { digest: 'ab12', rounds: 3 })` prints `worker reply { digest: 'ab12', rounds: 3 }`. The output stays on one line and is bounded: depth 2, 100 items per container, `[Circular]` for cycles, and getters are shown as `[Getter]` without running them. Errors print their stack. Numbers print in full (`1234567`, not `1.23457e+06`) and BigInts keep their `n`. Strings are printed unchanged.
- 2fe7de9: `Switch` no longer draws a grey frame around the native switch. It took the user-agent styles of a text field (padding, a 2px inset border, a field background); it now takes a checkbox's, as `<input type="checkbox" role="switch">` does on the web.
- cbb4d8d: Fix the `bake dev` error modal on desktop:
  
  - It now uses the system UI font (Segoe UI on Windows) instead of the platform default. On Windows the default is Times New Roman, so an app that sets no font on its root showed the modal in a serif font.
  - It no longer covers the window's title bar. On Windows the title bar stays above the modal, so minimize, maximize and close keep working. A desktop modal now reads the title bar's height as `env(safe-area-inset-top)`, so the error modal's content starts below the title bar on Windows and below the traffic lights on macOS.
- ba9239c: A packaged Windows app no longer opens an empty console window beside it. The desktop host (`bakenative-app`, which `bake package` copies as your app's exe) is now built as a Windows GUI app. It still writes console logs and uncaught errors to stderr:
  
  - `cmd /c "MyApp.exe 2> crash.txt"`, Git Bash redirection and pipes capture them as before, so `bake symbolicate --target windows` keeps working.
  - Started from a terminal without redirection, the app prints them in that terminal.
  - Windows PowerShell does not wait for a windowed app, so `& .\MyApp.exe 2> crash.txt` captures nothing there. Run it through `cmd /c` as above.
  
  The release toolchain build now refuses a console-subsystem `bakenative-app`. Apps made from the Windows template print to the terminal they are started from in the same way.

## 0.8.1

### Patch Changes

- e580eab: `fetch`, streams, remote images and `wss://` WebSockets in the desktop hosts (macOS, Windows, Linux) now trust the certificates the operating system trusts. They verify through the OS (CryptoAPI on Windows, Security.framework on macOS, the system roots on Linux) instead of a copy of its root store taken at startup. On Windows that copy missed roots Windows installs only when a connection asks for them, so `fetch('https://example.com/')` failed with `invalid peer certificate: UnknownIssuer` while curl and Node got 200. Certificate checks stay strict: a wrong host name or an expired certificate is still rejected.
- e580eab: HTTPS `fetch`, streams and remote images in the desktop hosts (Windows, macOS and Linux) no longer fail when a server's TLS handshake takes longer than 250 ms. Such requests failed with `write request failed: ... (os error 10060)` on Windows and a would-block error elsewhere, for example `https://badssl.com/` from Asia. The 250 ms is how often a request checks for abort. Like the web's `fetch`, a slow handshake or a slow read is now not an error by itself: only an `AbortSignal` or the request's own time limit ends the request. Aborting during the handshake still stops it within that interval.
- e580eab: Fix the `bake dev` error modal on Windows (#69):
  
  - The desktop host no longer cuts off the bottom of a `position: fixed` modal dialog. A modal covers the whole window, title bar included, but a fixed box was clipped to the page area below the title bar, so the modal's last 34px never painted. In the error modal that hid the Copy for AI, Reload and Dismiss buttons.
  - The error modal no longer claims "App state kept" after a render error no error boundary caught. React unmounts the app in that case, so Dismiss shows an empty window. The modal now says "App unmounted" until an update renders the app again.
- e580eab: Print JS errors and console output from release macOS and Windows apps. The desktop host kept every `console.*` line and uncaught error in memory, so a release app printed nothing and its crash stack could not reach `bake symbolicate`. It now writes them to stderr, and on macOS also writes errors to the unified log (`log stream --process <App>`), which catches apps started from Finder or `bake run mac --release`. A release core also logs unhandled promise rejections as `Uncaught (in promise) <stack>` on every platform, where before they were dropped.

## 0.8.0

No changes in this release.

## 0.7.2

No changes in this release.

## 0.7.1

No changes in this release.

## 0.7.0

No changes in this release.

## 0.6.0

No changes in this release.

## 0.5.0

No changes in this release.

## 0.4.0

No changes in this release.

## 0.3.0

No changes in this release.

## 0.2.0

No changes in this release.

## 0.1.0

### Patch Changes

- 96eec81: Convert all internal `.mjs` sources to `.ts`, make all workspace manifests and `tsdown` build outputs pure ESM `.js` (keeping the IIFE transform at the Hermes boundary), upgrade TypeScript to 7 with `tsrs`, and add `oxlint`, `oxfmt`, and Nx workspace orchestration.
