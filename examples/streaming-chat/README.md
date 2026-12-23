# examples/streaming-chat

T3 Code-inspired cross-platform streaming chat workspace built from one `.tsrx` source for **desktop (`bake-host-gpui` on macOS/Windows)**, **web**, and **mobile (iOS/Android)**.

Designed to exercise and guard desktop↔mobile completeness parity:
- **IME / cursor / selection**: Korean & English input in `<textarea>`, caret navigation, `Shift+Enter` newline vs `Enter` send
- **`fetch` + chunked SSE streaming**: `GET /api/threads` via `fetch()`, real-time token streaming via `POST /api/chat/stream` (`native.HttpStream` on GPUI desktop, `ReadableStream` on web, `fetch` fallback on mobile)
- **Async image decoding**: remote PNG assistant avatars & streamed attachment cards decoded off-thread without stalling frames
- **Accessibility**: `<nav>`, `<main>`, headings, `role="status"` + `aria-live="polite"` streaming announcements, `aria-expanded` reasoning accordions
- **CSS `transform` rotate / scale**: rotated streaming indicator & accordion chevrons (`rotate(90deg)`), scaled ready send button (`scale(1.06)`)

## Run locally

```sh
node packages/core/bake.ts build --target web,windows --root examples/streaming-chat
node examples/streaming-chat/server.ts
```

## Test

The web flow, and the same flow on the desktop host:

```sh
pnpm exec vitest run tests/e2e/streaming-chat
cargo build --manifest-path native/rust/Cargo.toml -p bake-host-gpui --bin bake_gpui_check
pnpm exec vitest run tests/native-programs/streaming-chat.test.ts
```
