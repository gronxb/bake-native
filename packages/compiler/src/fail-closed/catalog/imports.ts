import { type FailClosedRuleSpec, SUPPORT_DOCS } from './spec.ts';
import { SUPPORT } from '../support.ts';

/** Imports. */
export const IMPORT_RULES: readonly FailClosedRuleSpec[] = [
  {
    id: 'unresolved-import',
    category: 'imports',
    severity: 'error',
    summary: 'Resolve dynamic imports before compiling native bundles',
    why: 'Hermes cannot compile an import() expression left in a native bundle',
    fix: 'use a static import or choose between literal paths such as `import("./feature.js")` at the call sites',
    docs: `${SUPPORT_DOCS}#javascript-globals`,
  },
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
];
