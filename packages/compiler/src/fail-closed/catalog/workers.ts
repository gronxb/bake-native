import { type FailClosedRuleSpec, SUPPORT_DOCS } from './spec.ts';

/** Workers. */
export const WORKER_RULES: readonly FailClosedRuleSpec[] = [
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
];
