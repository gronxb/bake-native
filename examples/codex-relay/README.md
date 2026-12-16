# Codex Relay (`@bake-native/example-codex-relay`)

A full 8-screen remote coding-agent companion app built on **BakeNative** (`@bake-native/react` + Tailwind v4), targeting **Web, iOS, Android, macOS, and Windows** from a single codebase with zero `css.webOnly` overrides and zero `rn-doctor` migration warnings.

## Screens (8 / 8 Complete)

| # | Route | Screen File | Highlights |
| --- | --- | --- | --- |
| 1 | `pair` | `src/screens/pair.tsx` | Link & QR pairing onboarding, `codex-relay://pair` URL validation, approval code flow, `KvStorage` + `Clipboard` + `Linking` native modules |
| 2 | `chat` | `src/screens/chat.tsx` | Main chat shell, `ConnectionBanner`, collapsible `PlanProgressBanner`, deterministic Markdown + code blocks, `ProtocolActivityCard`, `RunningFooter`, multiline `ChatComposer`, control rail, top-layer `ChatModelPickerSheet` & `RuntimeModeSheet`, adaptive 3-pane desktop layout |
| 3 | `chat` (drawer) | `src/components/drawer/ThreadDrawerContent.tsx` | Searchable thread history drawer (persistent sidebar on desktop, accessible modal drawer on mobile), new thread creation |
| 4 | `settings` | `src/screens/settings.tsx` | Server URL validation & live/fixture toggle, `KvStorage`-backed notification & runtime defaults (`SelectListbox`, `PowerSelector`, `FastToggle`), diagnostics clipboard export |
| 5 | `preview` | `src/screens/preview.tsx` | 5-tab Workspace Preview surface (`File` / `Git` / `Markdown` / `Web` / `SSH`) with roving `ArrowLeft`/`ArrowRight` keyboard focus |
| 6 | `file-editor` | `src/screens/workspace-file-editor.tsx` | Fullscreen workspace file editor with breadcrumb header, language badge, dirty state indicator, Save / Revert / Copy, `Ctrl/Cmd+S` shortcut, `Escape` / `CloseWatcher` navigation, and `KvStorage` edit persistence |
| 7 | `ssh` | `src/screens/ssh.tsx` | Fullscreen SSH session with connection header, disconnect/reconnect toggle, `role="log"` transcript, quick-command chips (`git status`, `pnpm test`, `ls -la`), command input with `ArrowUp`/`ArrowDown` history, clear & copy |
| 8 | `image-viewer` | `src/screens/image-viewer.tsx` | Fullscreen image viewer (`role="main"`) with `Fit` / `100%` / `150%` / `200%` zoom controls (`aria-pressed`), caption & resolution metadata, Copy URL / Open external (`Clipboard` / `Linking`), `Escape` & `CloseWatcher` dismiss |

## Transport Modes (`RelayClient`)

`src/lib/relay-client.ts` exposes a clean `RelayClient` interface with two implementations:

- **`FixtureRelayClient`** (default): 100% deterministic, zero-network adapter used on frame 0, unit tests, and Chromium `parity5` comparisons across all 5 targets.
- **`HttpRelayClient`** (live mode): Targets the persisted `serverUrl` from `settings-storage.ts` / `pairing-storage.ts` via `fetch`, attaches optional Bearer auth headers, and gracefully surfaces offline/HTTP errors into `ConnectionBanner` without crashing. Enable via **Settings → Live HTTP relay** or `?live=1` on web.

## Building All 5 Targets

From the repository root:

```bash
# Build all 5 targets at once (web, ios, mac, android, windows)
pnpm --filter @bake-native/example-codex-relay build

# Or build individual targets:
pnpm --filter @bake-native/example-codex-relay build:web
pnpm --filter @bake-native/example-codex-relay build:ios
pnpm --filter @bake-native/example-codex-relay build:android
pnpm --filter @bake-native/example-codex-relay build:mac
pnpm --filter @bake-native/example-codex-relay build:windows
```

### Desktop Packaging & Launch Verification (macOS & Windows)

- **macOS (`dist/mac/`)**: Compiled via `bake build --target mac` (bundles `app.hbc` + `frame.baked` + `BakeNativeBundleModules.swift` for `Clipboard`, `KvStorage`, and `Linking`). Verified headless and rendered pixel-for-pixel against Chromium with:
  ```bash
  PARITY5_ONLY='codex-relay-pair,codex-relay-chat,codex-relay-settings,codex-relay-preview,codex-relay-editor' \
    node tests/e2e/parity5/mac.ts
  ```
- **Windows (`dist/windows/`)**: Compiled via `bake build --target windows` (bundles `app.hbc` + `frame.baked` + Rust native modules `clipboard.rs`, `kv_storage.rs`, `linking.rs` for GPUI + UI Automation).

## Quality & Verification Commands

```bash
# Typecheck (0 errors)
pnpm --filter @bake-native/example-codex-relay typecheck

# RN migration hygiene (0 items)
node tools/rn-doctor.ts examples/codex-relay

# Unit & headless reconciler tests (8 suites)
pnpm vitest run examples/codex-relay/src/

# 5-target Chromium parity5 headless checks
node tests/e2e/parity5/headless.ts \
  --only codex-relay-pair,codex-relay-chat,codex-relay-settings,codex-relay-preview,codex-relay-editor

# End-to-end Chromium user journey (tests/e2e/platform/codex-relay)
node tests/e2e/prepare.ts web --only examples/codex-relay
pnpm e2e:web platform/codex-relay
```
