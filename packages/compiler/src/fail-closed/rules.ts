// Declarative Fail-Closed Rule Registry (modeled on react-doctor's rule catalog).
// Every fail-closed rule has a stable ID, category, severity, explanation, fix guidance,
// and docs reference so `bake check --list-rules`, `bake check --explain <rule>`,
// terminal reports, and JSON/agent consumers share one authoritative source.
import { SUPPORT } from './support.ts';

export type FailClosedCategory =
  | 'globals'
  | 'global-members'
  | 'dom-elements'
  | 'markup'
  | 'events'
  | 'css'
  | 'intl'
  | 'imports'
  | 'modules'
  | 'workers'
  | 'ui'
  | 'first-screen'
  | 'aot';

export interface FailClosedRuleSpec {
  id: string;
  /** Optional prefix match for parameterized rule families (e.g. `global-`, `css-`, `element-`). */
  prefix?: string;
  category: FailClosedCategory;
  severity: 'error' | 'warning';
  summary: string;
  why: string;
  fix: string;
  docs: string;
  /** Optional dynamic allowlist snapshot pulled from native-support.json for `--explain`. */
  allowlist?: () => string[];
}

export const FAIL_CLOSED_CATEGORIES: Record<FailClosedCategory, { label: string; order: number }> = {
  globals: { label: 'Globals & Web APIs', order: 1 },
  'global-members': { label: 'Partial Global Members', order: 2 },
  'dom-elements': { label: 'Element Handles & Page DOM', order: 3 },
  markup: { label: 'Markup, Attributes & Primitives', order: 4 },
  events: { label: 'Events & Listeners', order: 5 },
  css: { label: 'CSS & Styling', order: 6 },
  intl: { label: 'Intl & Locales', order: 7 },
  imports: { label: 'Imports & Runtime Modules', order: 8 },
  modules: { label: 'Native Modules & Permissions', order: 9 },
  workers: { label: 'Dedicated Workers', order: 10 },
  ui: { label: 'Universal UI & SwiftUI', order: 11 },
  'first-screen': { label: 'First-Screen Bake & Resumability', order: 12 },
  aot: { label: 'AOT Fast Path', order: 13 },
};

const SUPPORT_DOCS = '/docs/reference/support';

export const FAIL_CLOSED_RULES: readonly FailClosedRuleSpec[] = [
  // --- Globals & Web APIs ---
  {
    id: 'global-unknown',
    category: 'globals',
    severity: 'error',
    summary: 'Disallow unlisted free globals on native targets',
    why: 'Hermes only defines ECMAScript built-ins and the BakeNative runtime allow-list; any other free identifier throws ReferenceError on device.',
    fix: 'Use a supported Web/BakeNative API, guard with a positive `typeof X !== "undefined"` check, or branch on `import.meta.env.BAKE_TARGET`.',
    docs: `${SUPPORT_DOCS}#javascript-globals`,
    allowlist: () => [...(SUPPORT.globals?.hermes ?? []), ...(SUPPORT.globals?.runtime ?? [])],
  },
  {
    id: 'global-timer-string',
    category: 'globals',
    severity: 'error',
    summary: 'Disallow string code arguments to setTimeout / setInterval',
    why: 'BakeNative JSI timers execute function callbacks only and never evaluate string code in Hermes.',
    fix: 'Pass a callback function: `setTimeout(() => { ... }, delay)`.',
    docs: `${SUPPORT_DOCS}#javascript-globals`,
  },
  {
    id: 'global-formdata-arg',
    category: 'globals',
    severity: 'error',
    summary: 'Disallow HTMLFormElement arguments to new FormData()',
    why: 'Native FormData is an in-memory multipart container without DOM form element binding.',
    fix: 'Construct `new FormData()` with no arguments and call `append(key, value)`.',
    docs: `${SUPPORT_DOCS}#javascript-globals`,
  },
  {
    id: 'global-fetch-scheme',
    category: 'globals',
    severity: 'error',
    summary: 'Restrict fetch() / Request URLs to http: and https:',
    why: 'Native fetch transport only handles http: and https: schemes; other schemes reject with TypeError at runtime.',
    fix: 'Use an http(s): URL, a static asset import, or a native module.',
    docs: `${SUPPORT_DOCS}#javascript-globals`,
  },
  {
    id: 'global-fetch-option',
    category: 'globals',
    severity: 'error',
    summary: 'Disallow unsupported fetch() / Request options (redirect: "manual")',
    why: 'Native fetch does not support `redirect: "manual"` and rejects with E_UNSUPPORTED at runtime.',
    fix: 'Use `redirect: "follow"` (default) or `"error"`.',
    docs: `${SUPPORT_DOCS}#javascript-globals`,
  },
  {
    id: 'global-blob-stream',
    category: 'globals',
    severity: 'error',
    summary: 'Disallow Blob.prototype.stream() / File.prototype.stream()',
    why: 'Native Blob/File does not implement WHATWG ReadableStream and throws E_UNSUPPORTED.',
    fix: 'Read bytes with `await blob.bytes()`, `await blob.arrayBuffer()`, or `await blob.text()`.',
    docs: `${SUPPORT_DOCS}#javascript-globals`,
  },
  {
    id: 'global-file-member',
    category: 'globals',
    severity: 'error',
    summary: 'Disallow unsupported File members (webkitRelativePath)',
    why: 'Native File only implements `name`, `lastModified`, `size`, and `type`.',
    fix: 'Use `file.name`.',
    docs: `${SUPPORT_DOCS}#javascript-globals`,
  },
  {
    id: 'global-body-formdata',
    category: 'globals',
    severity: 'error',
    summary: 'Disallow Response.prototype.formData() / Request.prototype.formData()',
    why: 'Native Fetch body parsing does not implement `.formData()` and rejects with E_UNSUPPORTED.',
    fix: 'Parse with `await res.text()` + `new URLSearchParams(...)` or `await res.json()`.',
    docs: `${SUPPORT_DOCS}#javascript-globals`,
  },
  {
    id: 'global-confirm-sync',
    category: 'globals',
    severity: 'error',
    summary: 'Require awaiting confirm() and prompt() on native targets',
    why: 'Native system dialogs cannot block the UI thread, so confirm() and prompt() return Promises on native.',
    fix: 'Use `await confirm(msg)` or `await prompt(msg)` inside an async function (works on both web and native).',
    docs: `${SUPPORT_DOCS}#javascript-globals`,
  },
  {
    id: 'global-dialog-then',
    category: 'globals',
    severity: 'error',
    summary: 'Disallow calling .then()/.catch()/.finally() directly on alert/confirm/prompt',
    why: 'On web, alert/confirm/prompt return non-Promise values so chaining `.then()` throws TypeError.',
    fix: 'Use `await confirm(msg)` or `Promise.resolve(confirm(msg)).then(...)`.',
    docs: `${SUPPORT_DOCS}#javascript-globals`,
  },
  {
    id: 'global-alert-unawaited',
    category: 'globals',
    severity: 'warning',
    summary: 'Warn when alert() is followed by statements without await',
    why: 'Native alert() is non-blocking, so subsequent statements run immediately while the dialog is visible.',
    fix: 'Use `await alert(msg)` if subsequent code should wait for the user to dismiss the dialog.',
    docs: `${SUPPORT_DOCS}#javascript-globals`,
  },

  // --- Partial Global Members (closed allowlists from native-support.json) ---
  {
    id: 'global-console',
    category: 'global-members',
    severity: 'error',
    summary: 'Allow only supported console.* methods',
    why: 'The native console bridge only registers the allow-listed console methods.',
    fix: 'Use `console.log`, `console.info`, `console.warn`, `console.error`, or `console.debug`.',
    docs: `${SUPPORT_DOCS}#javascript-globals`,
    allowlist: () => SUPPORT.globals?.members?.console ?? SUPPORT.globals?.console ?? [],
  },
  {
    id: 'global-performance',
    category: 'global-members',
    severity: 'error',
    summary: 'Allow only performance.now() on native performance',
    why: 'Native JSI performance only implements `performance.now()`; User Timing and Performance Timeline APIs are not defined.',
    fix: 'Measure deltas with `performance.now()`, or guard with `typeof performance.mark === "function"`.',
    docs: `${SUPPORT_DOCS}#javascript-globals`,
    allowlist: () => SUPPORT.globals?.members?.performance ?? ['now'],
  },
  {
    id: 'global-crypto-subtle',
    category: 'global-members',
    severity: 'error',
    summary: 'Disallow crypto.subtle on native targets',
    why: 'Native Web Crypto provides OS CSPRNG (`getRandomValues`, `randomUUID`) only; SubtleCrypto is not implemented.',
    fix: 'Use a native module for cryptographic operations, or branch on `import.meta.env.BAKE_TARGET`.',
    docs: `${SUPPORT_DOCS}#javascript-globals`,
    allowlist: () => SUPPORT.globals?.crypto ?? [],
  },
  {
    id: 'global-crypto',
    category: 'global-members',
    severity: 'error',
    summary: 'Allow only crypto.getRandomValues and crypto.randomUUID',
    why: 'Native `crypto` only exposes `getRandomValues` and `randomUUID`.',
    fix: 'Use `crypto.getRandomValues` / `crypto.randomUUID`, or branch on `import.meta.env.BAKE_TARGET`.',
    docs: `${SUPPORT_DOCS}#javascript-globals`,
    allowlist: () => SUPPORT.globals?.crypto ?? [],
  },
  {
    id: 'global-url-member',
    category: 'global-members',
    severity: 'error',
    summary: 'Allow only supported static URL.* members (no createObjectURL/revokeObjectURL)',
    why: 'Native Rust-backed URL exposes `parse` and `canParse`, not browser object URLs.',
    fix: 'Use `URL.parse` / `URL.canParse`, or pass a `data:` / bundled asset / `https:` URL.',
    docs: `${SUPPORT_DOCS}#javascript-globals`,
    allowlist: () => SUPPORT.globals?.members?.URL ?? [],
  },
  {
    id: 'global-abort-signal-member',
    category: 'global-members',
    severity: 'error',
    summary: 'Allow only supported static AbortSignal.* members',
    why: 'Native AbortSignal implements only `abort`, `timeout`, and `any`.',
    fix: 'Use `AbortSignal.abort`, `AbortSignal.timeout`, or `AbortSignal.any`.',
    docs: `${SUPPORT_DOCS}#javascript-globals`,
    allowlist: () => SUPPORT.globals?.members?.AbortSignal ?? [],
  },
  {
    id: 'global-response-member',
    category: 'global-members',
    severity: 'error',
    summary: 'Allow only supported static Response.* members',
    why: 'Native Response implements only `error`, `json`, and `redirect`.',
    fix: 'Use `Response.error`, `Response.json`, or `Response.redirect`.',
    docs: `${SUPPORT_DOCS}#javascript-globals`,
    allowlist: () => SUPPORT.globals?.members?.Response ?? [],
  },
  {
    id: 'global-websocket-member',
    category: 'global-members',
    severity: 'error',
    summary: 'Allow only supported static WebSocket.* constants',
    why: 'Native WebSocket exposes only `CONNECTING`, `OPEN`, `CLOSING`, and `CLOSED`.',
    fix: 'Use the standard WebSocket ready-state constants.',
    docs: `${SUPPORT_DOCS}#javascript-globals`,
    allowlist: () => SUPPORT.globals?.members?.WebSocket ?? [],
  },
  {
    id: 'global-filereader-member',
    category: 'global-members',
    severity: 'error',
    summary: 'Allow only supported static FileReader.* constants',
    why: 'Native FileReader exposes only `EMPTY`, `LOADING`, and `DONE`.',
    fix: 'Use the standard FileReader ready-state constants.',
    docs: `${SUPPORT_DOCS}#javascript-globals`,
    allowlist: () => SUPPORT.globals?.members?.FileReader ?? [],
  },
  {
    id: 'global-dom-exception-member',
    category: 'global-members',
    severity: 'error',
    summary: 'Allow only supported static DOMException.* constants',
    why: 'Native DOMException defines only its documented legacy error code constants.',
    fix: 'Match `err.name` (e.g. `"AbortError"`, `"TimeoutError"`) instead of legacy numeric constants.',
    docs: `${SUPPORT_DOCS}#javascript-globals`,
    allowlist: () => SUPPORT.globals?.members?.DOMException ?? [],
  },
  {
    id: 'global-visual-viewport-member',
    category: 'global-members',
    severity: 'error',
    summary: 'Allow only supported visualViewport.* members',
    why: 'Native visualViewport exposes only geometry fields (`width`, `height`, `offset*`, `page*`, `scale`) and `resize`/`scroll` listeners.',
    fix: 'Use one of the supported visualViewport properties or branch on `import.meta.env.BAKE_TARGET`.',
    docs: `${SUPPORT_DOCS}#javascript-globals`,
    allowlist: () => SUPPORT.globals?.members?.visualViewport ?? [],
  },
  {
    id: 'global-document-member',
    category: 'global-members',
    severity: 'error',
    summary: 'Allow only supported native document members',
    why: 'Native document supports only `activeElement`, `documentElement`, `body`, `visibilityState`, `hidden`, and `visibilitychange`/`pointerdown` listeners.',
    fix: 'Use element handles from refs or branch on `import.meta.env.BAKE_TARGET`.',
    docs: `${SUPPORT_DOCS}#javascript-globals`,
    allowlist: () => SUPPORT.globals?.members?.document ?? [],
  },

  // --- Element Handles & Page DOM ---
  {
    id: 'element-computed-style',
    category: 'dom-elements',
    severity: 'error',
    summary: 'Allow only supported getComputedStyle() properties and custom properties',
    why: 'Native elements answer only the allow-listed computed style properties and `--*` custom properties; any other property throws E_UNSUPPORTED.',
    fix: 'Read one of the allow-listed properties or `getPropertyValue("--name")` on an element ref.',
    docs: `${SUPPORT_DOCS}#element-apis`,
    allowlist: () => SUPPORT.element?.computedStyle ?? [],
  },
  {
    id: 'element-computed-style-pseudo',
    category: 'dom-elements',
    severity: 'error',
    summary: 'Disallow pseudo-element second argument to getComputedStyle()',
    why: 'Native getComputedStyle ignores the pseudo-element argument and only resolves the element itself.',
    fix: 'Omit the pseudo-element argument or branch on `import.meta.env.BAKE_TARGET`.',
    docs: `${SUPPORT_DOCS}#element-apis`,
  },
  {
    id: 'element-scroll-write',
    category: 'dom-elements',
    severity: 'error',
    summary: 'Disallow writing element.scrollTop / scrollLeft',
    why: 'Native element handles expose scroll offsets as read-only properties.',
    fix: 'Use `element.scrollTo(...)` / `element.scrollIntoView(...)` or read-only scroll metrics.',
    docs: `${SUPPORT_DOCS}#element-apis`,
  },
  {
    id: 'element-ref-member',
    category: 'dom-elements',
    severity: 'error',
    summary: 'Allow only supported native element handle properties and methods on refs',
    why: 'Native element handles are lightweight host handles, not full browser HTMLElement instances; DOM methods like `querySelector`, `innerHTML`, `classList`, and `appendChild` do not exist.',
    fix: 'Use declarative JSX props/state, a supported element handle API, or branch on `import.meta.env.BAKE_TARGET`.',
    docs: `${SUPPORT_DOCS}#element-apis`,
    allowlist: () => SUPPORT.element?.members ?? [],
  },
  {
    id: 'element-ref-event',
    category: 'dom-elements',
    severity: 'error',
    summary: 'Allow only supported event types in element.addEventListener()',
    why: 'Native element handles only deliver events listed in `element.events`; registering any other event throws E_UNSUPPORTED.',
    fix: 'Use a supported ref event type or attach a JSX event handler.',
    docs: `${SUPPORT_DOCS}#element-apis`,
    allowlist: () => SUPPORT.element?.events ?? [],
  },
  {
    id: 'page-element-member',
    category: 'dom-elements',
    severity: 'error',
    summary: 'Allow only supported members on document.documentElement and document.body',
    why: 'Native page elements only mirror classes, id, attributes, and inline style to the CSS cascade; DOM tree/layout methods do not exist on them.',
    fix: 'Use `className`, `classList`, `id`, `style`, or `*Attribute` on page elements, or use a component ref.',
    docs: `${SUPPORT_DOCS}#element-apis`,
    allowlist: () => SUPPORT.element?.pageMembers ?? [],
  },
  {
    id: 'canvas-context',
    category: 'dom-elements',
    severity: 'error',
    summary: 'Allow only getContext("webgpu") on native <canvas>',
    why: 'Native <canvas> only implements experimental WebGPU render passes; 2d/webgl contexts return null.',
    fix: 'Use `getContext("webgpu")`, SVG elements, or `measureText` from `@bake-native/core`.',
    docs: `${SUPPORT_DOCS}#elements`,
    allowlist: () => ['webgpu'],
  },

  // --- Markup, Attributes & Primitives ---
  {
    id: 'element-table-tr-parent',
    category: 'markup',
    severity: 'error',
    summary: 'Disallow <tr> directly inside <table> without a row group',
    why: 'A <tr> outside <thead>, <tbody>, or <tfoot> inherits `vertical-align: baseline`, which fails closed when the table renders.',
    fix: 'Wrap <tr> rows inside <tbody>, <thead>, or <tfoot>.',
    docs: `${SUPPORT_DOCS}#elements`,
  },
  {
    id: 'markup-spread',
    category: 'markup',
    severity: 'error',
    summary: 'Disallow unchecked prop spreads on host elements and primitives',
    why: 'Unknown dynamic prop keys cannot be verified against the native allow-list at build time.',
    fix: 'Pass props explicitly one by one.',
    docs: `${SUPPORT_DOCS}#attributes`,
  },
  {
    id: 'list-variable-height',
    category: 'markup',
    severity: 'error',
    summary: 'Require a build-time positive constant itemHeight on <List>',
    why: 'Native virtualized List lays out fixed-height rows; dynamic or missing itemHeight causes blank or misaligned slots.',
    fix: 'Pass a build-time positive number literal or `const` to `itemHeight`.',
    docs: '/docs/guides/lists',
  },
  {
    id: 'list-nested-scroll',
    category: 'markup',
    severity: 'error',
    summary: 'Disallow unsupported nested scroll props on <List>',
    why: 'An unstyled List follows page scroll and computes its window wrongly inside another scroll parent.',
    fix: 'Give List its own height or remove the outer scroll container.',
    docs: '/docs/guides/lists',
  },
  {
    id: 'list-grid',
    category: 'markup',
    severity: 'error',
    summary: 'Disallow multi-column / horizontal grid props on <List>',
    why: 'Virtualized List lays out a single vertical column.',
    fix: 'Group items into one row component yourself.',
    docs: '/docs/guides/lists',
  },
  {
    id: 'list-prop-unknown',
    category: 'markup',
    severity: 'error',
    summary: 'Disallow unsupported props on <List>',
    why: 'List only reads its documented prop surface.',
    fix: 'Use only the documented List props.',
    docs: '/docs/guides/lists',
  },
  {
    id: 'safe-area-edges',
    category: 'markup',
    severity: 'error',
    summary: 'Validate SafeAreaView edges prop syntax and values',
    why: 'SafeAreaView edges must be valid edge literals ("top", "right", "bottom", "left").',
    fix: 'Pass an array of valid edge strings such as `edges={["top", "bottom"]}`.',
    docs: '/docs/guides/safe-area',
  },
  {
    id: 'image-prop-value',
    category: 'markup',
    severity: 'error',
    summary: 'Validate Image source, resizeMode, and alt props',
    why: 'Native Image only accepts supported source shapes and resizeMode values.',
    fix: 'Pass a static image import, `{ uri: "..." }`, and a valid `resizeMode`.',
    docs: '/docs/guides/images',
  },
  {
    id: 'header-icon',
    category: 'markup',
    severity: 'error',
    summary: 'Validate Header item icon names across targets',
    why: 'Header icons must exist in BakeNative’s cross-platform icon table so Android and web render the same symbol as Apple SF Symbols.',
    fix: 'Use an icon name listed in header-icons.json.',
    docs: '/docs/guides/ui',
  },

  // --- Events & Listeners ---
  {
    id: 'document-event',
    category: 'events',
    severity: 'error',
    summary: 'Allow only visibilitychange and pointerdown on document.addEventListener()',
    why: 'The native document shim dispatches only `visibilitychange` and `pointerdown`.',
    fix: 'Listen on a component ref handle or branch on `import.meta.env.BAKE_TARGET`.',
    docs: `${SUPPORT_DOCS}#event-handlers`,
    allowlist: () => SUPPORT.globals?.eventsByApi?.document ?? [],
  },
  {
    id: 'visual-viewport-event',
    category: 'events',
    severity: 'error',
    summary: 'Allow only resize and scroll on visualViewport.addEventListener()',
    why: 'Native visualViewport dispatches only `resize` and `scroll`.',
    fix: 'Listen for `"resize"` or `"scroll"`, or branch on `import.meta.env.BAKE_TARGET`.',
    docs: `${SUPPORT_DOCS}#event-handlers`,
    allowlist: () => SUPPORT.globals?.eventsByApi?.visualViewport ?? [],
  },
  {
    id: 'api-event-unsupported',
    category: 'events',
    severity: 'error',
    summary: 'Allow only supported event types on CloseWatcher, WebSocket, FileReader, Worker, and AbortSignal',
    why: 'Each native Web API implementation only dispatches its documented event types; any other listener never fires.',
    fix: 'Listen for one of the API’s supported event types.',
    docs: `${SUPPORT_DOCS}#javascript-globals`,
  },
  {
    id: 'event-signal-handle',
    category: 'events',
    severity: 'error',
    summary: 'Disallow passing a signal handle directly as an event handler',
    why: 'Event handlers must be callable functions, not reactive signal handles.',
    fix: 'Wrap the read in an arrow function: `onClick={(e) => handler$.get()(e)}`.',
    docs: `${SUPPORT_DOCS}#event-handlers`,
  },

  // --- Intl ---
  {
    id: 'intl-unsupported',
    category: 'intl',
    severity: 'error',
    summary: 'Allow only Hermes ICU Intl APIs (or declared FormatJS extensions)',
    why: 'Hermes natively provides only Collator, DateTimeFormat, NumberFormat, and getCanonicalLocales.',
    fix: 'Use one of the supported Intl APIs, declare `locales` in bake.config.ts for FormatJS extensions, or guard with `typeof Intl.<Name> !== "undefined"`.',
    docs: `${SUPPORT_DOCS}#javascript-globals`,
    allowlist: () => ['Collator', 'DateTimeFormat', 'NumberFormat', 'getCanonicalLocales'],
  },

  // --- Imports ---
  {
    id: 'node-builtin-import',
    category: 'imports',
    severity: 'error',
    summary: 'Disallow Node.js built-in module imports in native bundles',
    why: 'Native apps run on Hermes with no Node.js standard library (`fs`, `path`, `crypto`, `child_process`, etc.).',
    fix: 'Use a supported Web/Hermes API, a native module, or keep the import inside a web-only branch or `.web.ts` file.',
    docs: `${SUPPORT_DOCS}#javascript-globals`,
  },
  {
    id: 'react-dom-unsupported',
    category: 'imports',
    severity: 'error',
    summary: 'Allow only supported react-dom exports (createPortal, flushSync)',
    why: 'Native React renders through BakeNative’s native reconciler, not browser `react-dom/client` or legacy DOM APIs.',
    fix: 'Use `createPortal` / `flushSync` from `react-dom`, or branch on `import.meta.env.BAKE_TARGET === "web"`.',
    docs: '/docs/guides/react-native',
    allowlist: () => SUPPORT.imports?.reactDom ?? ['createPortal', 'flushSync'],
  },
  {
    id: 'react-native-module',
    category: 'imports',
    severity: 'error',
    summary: 'Verify installed major version of shimmed Radix/shadcn browser libraries',
    why: 'BakeNative’s native stand-in modules track a specific major version of each supported browser UI package.',
    fix: 'Install the matching major version or render the component only on web.',
    docs: '/docs/guides/react-native',
  },

  // --- Workers ---
  {
    id: 'worker-missing',
    category: 'workers',
    severity: 'error',
    summary: 'Require Dedicated Worker entry files to resolve on disk',
    why: 'Native Dedicated Workers are bundled ahead of time into Hermes bytecode chunks.',
    fix: 'Fix the relative path in `new Worker(new URL("./worker.ts", import.meta.url))`.',
    docs: '/docs/guides/web-apis',
  },
  {
    id: 'worker-specifier',
    category: 'workers',
    severity: 'error',
    summary: 'Require static relative URL specifiers for new Worker()',
    why: 'Native workers cannot fetch arbitrary runtime URLs or blob URLs; they must be statically analyzable for AOT bytecode bundling.',
    fix: 'Use `new Worker(new URL("./my.worker.ts", import.meta.url), { type: "module" })`.',
    docs: '/docs/guides/web-apis',
  },
  {
    id: 'worker-global',
    category: 'workers',
    severity: 'error',
    summary: 'Allow only Dedicated Worker runtime globals inside worker bundles',
    why: 'Worker runtimes are slim Hermes VMs without DOM, UI, fetch, WebSocket, or native module bridges.',
    fix: 'Move UI, network, or native-module calls to the main thread and communicate via `postMessage`.',
    docs: '/docs/guides/web-apis',
  },
  {
    id: 'worker-import-scripts',
    category: 'workers',
    severity: 'error',
    summary: 'Disallow importScripts() inside Dedicated Workers',
    why: 'Native workers run bundled Hermes bytecode and cannot synchronously load remote scripts.',
    fix: 'Use static ES `import` statements so dependencies are bundled into the worker chunk.',
    docs: '/docs/guides/web-apis',
  },
  {
    id: 'worker-nested',
    category: 'workers',
    severity: 'error',
    summary: 'Disallow nested new Worker() inside a Dedicated Worker',
    why: 'BakeNative Dedicated Workers do not support spawning nested workers.',
    fix: 'Spawn workers from the main thread and coordinate via `postMessage`.',
    docs: '/docs/guides/web-apis',
  },
  {
    id: 'worker-option',
    category: 'workers',
    severity: 'error',
    summary: 'Validate new Worker(url, options) options',
    why: 'Native workers only support `{ type: "classic" | "module", name?: string }` (no `credentials`).',
    fix: 'Remove unsupported Worker options.',
    docs: '/docs/guides/web-apis',
  },

  // --- Modules & Permissions ---
  {
    id: 'host-emit',
    category: 'modules',
    severity: 'error',
    summary: 'Disallow removed host.emit() API',
    why: 'JS-to-native calls now go through typed native modules registered on the host.',
    fix: 'Call `native.<Module>.<method>(...)` instead.',
    docs: '/docs/guides/native-modules',
  },
  {
    id: 'permission-missing',
    category: 'modules',
    severity: 'error',
    summary: 'Require bake.config.ts to declare every @permission used by linked modules or views',
    why: 'iOS Info.plist usage descriptions and Android manifest permissions must be declared explicitly before packaging.',
    fix: 'Add `permissions: { <name>: "Reason..." }` to `bake.config.ts`.',
    docs: '/docs/guides/native-modules',
  },

  // --- First Screen ---
  {
    id: 'first-screen-read',
    category: 'first-screen',
    severity: 'error',
    summary: 'Disallow non-deterministic or device-dependent reads during baked first render',
    why: 'Baked Frame 0 snapshots run at build time without the device clock, window size, random source, or runtime host props.',
    fix: 'Render a deterministic default/pending state and read runtime values in an effect or handler after the first commit.',
    docs: '/docs/concepts/instant-first-frame',
  },
  {
    id: 'resumable-no-wake',
    category: 'first-screen',
    severity: 'error',
    summary: 'Require resumable: "interaction" screens to have an interactive wake trigger',
    why: 'With `resumable: "interaction"`, Hermes only starts when the user interacts with a handler on the baked first screen.',
    fix: 'Add an interactive handler on the initial screen or use `resumable: true`.',
    docs: '/docs/concepts/resumability',
  },

  // --- Parameterized Rule Families (prefix fallback matching) ---
  {
    id: 'global-*',
    prefix: 'global-',
    category: 'globals',
    severity: 'error',
    summary: 'Disallow unsupported browser / Node.js globals on native targets',
    why: 'The native Hermes runtime does not define browser DOM or Node.js globals.',
    fix: 'Use a supported Web/BakeNative API, guard with `typeof X !== "undefined"`, or branch on `import.meta.env.BAKE_TARGET`.',
    docs: `${SUPPORT_DOCS}#javascript-globals`,
  },
  {
    id: 'element-*',
    prefix: 'element-',
    category: 'markup',
    severity: 'error',
    summary: 'Allow only supported HTML/SVG/native elements on the target platform',
    why: 'Unsupported or target-specific tags cannot be laid out or painted on this native target.',
    fix: 'Use a supported element from the support list or branch on `import.meta.env.BAKE_TARGET`.',
    docs: `${SUPPORT_DOCS}#elements`,
  },
  {
    id: 'attribute-*',
    prefix: 'attribute-',
    category: 'markup',
    severity: 'error',
    summary: 'Allow only supported attributes and allowed enum values on native elements',
    why: 'Attributes not read by the native layout/semantic/paint engine would be silently ignored.',
    fix: 'Remove the unsupported attribute or use a supported alternative.',
    docs: `${SUPPORT_DOCS}#attributes`,
  },
  {
    id: 'event-*',
    prefix: 'event-',
    category: 'events',
    severity: 'error',
    summary: 'Allow only supported event handlers for the element and target',
    why: 'Native hosts never deliver unsupported event handlers, so listeners would silently never fire.',
    fix: 'Use a supported handler such as `onClick` / `onPointer*` / `onKeyDown` or branch on `import.meta.env.BAKE_TARGET`.',
    docs: `${SUPPORT_DOCS}#event-handlers`,
  },
  {
    id: 'css-*',
    prefix: 'css-',
    category: 'css',
    severity: 'error',
    summary: 'Allow only CSS properties, values, selectors, and at-rules the native engine renders',
    why: 'Unsupported CSS would render differently from Chromium or be silently dropped on native hosts.',
    fix: 'Use supported CSS or list intentional web-only declarations under `css.webOnly` in `bake.config.ts`.',
    docs: `${SUPPORT_DOCS}#css`,
  },
  {
    id: 'svg-css',
    category: 'css',
    severity: 'error',
    summary: 'Disallow CSS properties that inline SVG rendering does not draw',
    why: 'Inline SVG only draws its supported SVG attributes and CSS properties.',
    fix: 'Use supported SVG attributes and properties.',
    docs: `${SUPPORT_DOCS}#elements`,
  },
  {
    id: 'ui-*',
    prefix: 'ui-',
    category: 'ui',
    severity: 'error',
    summary: 'Enforce Universal UI and SwiftUI component, prop, modifier, and target contracts',
    why: 'Unsupported UI components/props or Apple-only SwiftUI views on Android/Windows would draw nothing.',
    fix: 'Use documented Universal UI props or guard SwiftUI views with `import.meta.env.BAKE_TARGET`.',
    docs: '/docs/guides/ui',
  },
  {
    id: 'module-*',
    prefix: 'module-',
    category: 'modules',
    severity: 'error',
    summary: 'Require native module implementations and specs to match every called target',
    why: 'Calling an unimplemented or mismatched native module throws at runtime on device.',
    fix: 'Implement the module for this target, guard with `BAKE_TARGET`, or use `NativeModuleRegistry.get(...)`.',
    docs: '/docs/guides/native-modules',
  },
  {
    id: 'view-*',
    prefix: 'view-',
    category: 'markup',
    severity: 'error',
    summary: 'Validate native view specs, props, values, and target implementations',
    why: 'Every rendered native view must match its `.native.ts` spec and have an implementation on the target.',
    fix: 'Update the view spec and run `bake native view gen`, or guard by target.',
    docs: '/docs/guides/native-views',
  },
  {
    id: 'react-*',
    prefix: 'react-',
    category: 'markup',
    severity: 'error',
    summary: 'Validate React primitive props, styles, and element types statically',
    why: 'React native primitives and styles must resolve to supported native properties.',
    fix: 'Use explicit inline objects, `StyleSheet.create`, and documented primitive props.',
    docs: '/docs/guides/react-native',
  },
  {
    id: 'aot-*',
    prefix: 'aot-',
    category: 'aot',
    severity: 'error',
    summary: 'Enforce Octane AOT fast-path template purity, keys, control flow, and signal bindings',
    why: 'Leaving the AOT path causes runtime fallbacks or stale updates.',
    fix: 'Follow the rule guidance or run `bake check --aot`.',
    docs: '/docs/concepts/one-engine',
  },
];

const EXACT_RULES = new Map<string, FailClosedRuleSpec>(
  FAIL_CLOSED_RULES.filter((r) => !r.prefix).map((r) => [r.id, r]),
);

const PREFIX_RULES = FAIL_CLOSED_RULES.filter((r) => Boolean(r.prefix)).sort(
  (a, b) => b.prefix!.length - a.prefix!.length,
);

const FALLBACK_RULE: FailClosedRuleSpec = {
  id: 'fail-closed',
  category: 'markup',
  severity: 'error',
  summary: 'Fail-closed compatibility check',
  why: 'This input is not supported on native targets.',
  fix: 'See the support list for supported alternatives.',
  docs: SUPPORT_DOCS,
};

/** Resolve any finding rule ID (exact or parameterized like `global-window` or `css-filter-function`). */
export function lookupFailClosedRule(ruleId: string | undefined): FailClosedRuleSpec {
  if (!ruleId) return FALLBACK_RULE;
  const exact = EXACT_RULES.get(ruleId);
  if (exact) return exact;
  for (const r of PREFIX_RULES) {
    if (ruleId.startsWith(r.prefix!)) return r;
  }
  return FALLBACK_RULE;
}

/** Format the full fail-closed rule catalog grouped by category (for `bake check --list-rules`). */
export function formatRuleCatalog(opts: { category?: string; json?: boolean } = {}): string {
  const filtered = opts.category ? FAIL_CLOSED_RULES.filter((r) => r.category === opts.category) : FAIL_CLOSED_RULES;

  if (opts.json) {
    return JSON.stringify(
      {
        categories: FAIL_CLOSED_CATEGORIES,
        rules: filtered.map(({ allowlist, ...rest }) => ({
          ...rest,
          ...(allowlist ? { allowlist: allowlist() } : {}),
        })),
      },
      null,
      2,
    );
  }

  const byCat = new Map<FailClosedCategory, FailClosedRuleSpec[]>();
  for (const r of filtered) {
    const list = byCat.get(r.category) ?? [];
    list.push(r);
    byCat.set(r.category, list);
  }
  const ordered = [...byCat.entries()].sort(
    ([a], [b]) => FAIL_CLOSED_CATEGORIES[a].order - FAIL_CLOSED_CATEGORIES[b].order,
  );
  const lines: string[] = [
    `BakeNative Fail-Closed Rules (${filtered.length} rules across ${ordered.length} categories)`,
    'Everything not explicitly supported fails closed at build time.',
    '',
  ];
  for (const [cat, rules] of ordered) {
    lines.push(`${FAIL_CLOSED_CATEGORIES[cat].label} [${cat}] (${rules.length})`);
    for (const r of rules) {
      const badge = r.severity === 'warning' ? 'warn ' : 'error';
      lines.push(`  ${badge}  ${r.id.padEnd(32)} ${r.summary}`);
    }
    lines.push('');
  }
  lines.push('Run `bake check --explain <rule-id>` for details and supported allow-lists.');
  return lines.join('\n');
}

/** Format detailed documentation for a single rule ID (for `bake check --explain <rule-id>`). */
export function formatRuleExplanation(ruleId: string, opts: { json?: boolean } = {}): string {
  const rule = lookupFailClosedRule(ruleId);
  const allowlist = rule.allowlist ? rule.allowlist() : undefined;
  if (opts.json) {
    const { allowlist: _fn, ...rest } = rule;
    return JSON.stringify({ query: ruleId, ...rest, ...(allowlist ? { allowlist } : {}) }, null, 2);
  }
  const lines = [
    `Rule:     ${ruleId}${rule.id !== ruleId ? ` (matches ${rule.id})` : ''}`,
    `Category: ${FAIL_CLOSED_CATEGORIES[rule.category].label} [${rule.category}]`,
    `Severity: ${rule.severity}`,
    `Summary:  ${rule.summary}`,
    '',
    `Why:      ${rule.why}`,
    `Fix:      ${rule.fix}`,
    `Docs:     ${rule.docs}`,
  ];
  if (allowlist?.length) {
    lines.push('', `Allowed (${allowlist.length}):`, `  ${allowlist.join(', ')}`);
  }
  return lines.join('\n');
}
