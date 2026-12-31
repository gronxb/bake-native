// Closed-by-default import validation for native bundles:
// - Node.js built-in modules (`node:*` and bare built-in names)
// - Unsupported `react-dom` subpaths and named exports beyond packages/react/src/dom.js
import { parseSync } from '@tsrx/oxc/parser';
import { issue } from '@bake-native/core/host';
import { walkAst } from './ast-utils.ts';
import { lookupFailClosedRule } from './rules.ts';
import { SUPPORT } from './support.ts';

/** Check the emitted native chunk only. Resolved lazy imports are already chunk loads.
 * Hermes parses even unreachable expressions that survived tree shaking. */
export function unresolvedImportIssues(program: any) {
  const findings: { start: number; id: string; subject: string; message: string }[] = [];
  walkAst(program, (node) => {
    if (node.type !== 'ImportExpression') return;
    const rule = lookupFailClosedRule('unresolved-import');
    findings.push({
      start: node.start,
      ...issue(rule.id, 'import()', 'an unresolved `import()`', null, rule.why, rule.fix),
    });
  });
  return findings;
}

export const NODE_BUILTINS: Set<string> = /* @__PURE__ */ new Set<string>(SUPPORT.imports?.nodeBuiltins ?? []);

export const REACT_DOM_EXPORTS: Set<string> = /* @__PURE__ */ new Set<string>(
  SUPPORT.imports?.reactDom ?? ['createPortal', 'flushSync'],
);

export const REACT_DOM_UNSUPPORTED_SUBPATHS: Set<string> = /* @__PURE__ */ new Set([
  'react-dom/client',
  'react-dom/server',
  'react-dom/server.browser',
  'react-dom/server.node',
  'react-dom/server.edge',
  'react-dom/static',
  'react-dom/test-utils',
]);

/** Fail-closed finding for importing an unsupported `react-dom/*` subpath into a native bundle. */
export function reactDomSubpathIssue(mod: string): { id: string; subject: string; message: string } {
  const allowedText = [...REACT_DOM_EXPORTS].join(', ');
  return issue(
    'react-dom-unsupported',
    mod,
    `importing \`${mod}\``,
    null,
    'native React apps mount through BakeNative rather than the browser DOM renderer',
    `export your root component from \`src/App.tsx\` (or use \`${allowedText}\` from \`react-dom\`)`,
  );
}

/** True when `specifier` names a Node.js built-in module (`node:fs`, `fs`, `fs/promises`, `path/posix`, ...). */
export function isNodeBuiltin(specifier: string): boolean {
  if (!specifier || specifier.startsWith('.') || specifier.startsWith('/') || specifier.startsWith('\0')) return false;
  if (specifier.startsWith('node:')) return true;
  const base = specifier.split('/', 1)[0];
  return NODE_BUILTINS.has(base);
}

/**
 * Fail-closed finding for importing a Node.js built-in module into a native bundle. `browser` is the
 * package that imports it and its file for browsers, which the app can choose with an alias.
 */
export function nodeBuiltinIssue(
  specifier: string,
  browser?: { name: string; file: string },
): { id: string; subject: string; message: string } {
  const base = specifier.replace(/^node:/, '').split('/', 1)[0];
  const insteadByBuiltin: Record<string, string> = {
    crypto: 'Web Crypto (`crypto.getRandomValues`, `crypto.randomUUID`), or a native module',
    buffer: '`Uint8Array`, `ArrayBuffer`, `TextEncoder` / `TextDecoder`',
    url: 'global `URL` and `URLSearchParams`',
    http: 'global `fetch()`',
    https: 'global `fetch()`',
    perf_hooks: '`performance.now()`',
    worker_threads: 'Dedicated `new Worker(new URL("./worker.ts", import.meta.url), { type: "module" })`',
    fs: 'a native module, or bundled assets',
    path: 'plain string helpers or `URL`',
    os: '`Platform` from `@bake-native/core` or a native module',
    process: '`import.meta.env`',
  };
  const instead =
    insteadByBuiltin[base] ?? "a Web/Hermes API, a native module, or branch on `import.meta.env.BAKE_TARGET === 'web'`";
  return issue(
    'node-builtin-import',
    specifier,
    `importing Node.js built-in \`${specifier}\``,
    null,
    'native targets run in Hermes with no Node.js standard library',
    browser
      ? `${instead}. Or, if \`${browser.file}\`, the file of \`${browser.name}\` for browsers, works without a DOM, choose it with \`vite.resolve.alias\` in bake.config.ts`
      : instead,
  );
}

function lineCol(text: string, offset: number): { line: number; column: number } {
  const before = text.slice(0, Math.max(0, offset));
  const lines = before.split('\n');
  return { line: lines.length, column: lines[lines.length - 1].length + 1 };
}

/**
 * Checks a source file's `react-dom` imports against the closed native `react-dom` surface
 * (`SUPPORT.imports.reactDom`: `createPortal`, `flushSync`). Type-only imports are ignored.
 */
export function reactDomImportIssues(
  source: string,
  file: string,
): { id: string; subject: string; line: number; column: number; start: number; local?: string; message: string }[] {
  if (!source.includes('react-dom')) return [];
  let program: any;
  try {
    const parsed = parseSync(file, source);
    if (parsed.errors?.length) return [];
    program = parsed.program;
  } catch {
    return [];
  }
  const out: {
    id: string;
    subject: string;
    line: number;
    column: number;
    start: number;
    local?: string;
    message: string;
  }[] = [];
  const allowedText = [...REACT_DOM_EXPORTS].join(', ');
  for (const stmt of program?.body ?? []) {
    if (stmt.type !== 'ImportDeclaration' || stmt.importKind === 'type') continue;
    const mod = stmt.source?.value;
    if (typeof mod !== 'string') continue;

    if (REACT_DOM_UNSUPPORTED_SUBPATHS.has(mod)) {
      const start = stmt.source.start ?? stmt.start ?? 0;
      const pos = lineCol(source, start);
      out.push({
        ...pos,
        start,
        ...reactDomSubpathIssue(mod),
      });
      continue;
    }

    if (mod === 'react-dom') {
      for (const spec of stmt.specifiers ?? []) {
        if (spec.importKind === 'type') continue;
        if (spec.type === 'ImportSpecifier') {
          const importedName = spec.imported?.name ?? spec.imported?.value;
          if (typeof importedName === 'string' && !REACT_DOM_EXPORTS.has(importedName)) {
            const start = spec.imported?.start ?? spec.start ?? 0;
            const pos = lineCol(source, start);
            out.push({
              ...pos,
              start,
              local: spec.local?.name,
              ...issue(
                'react-dom-unsupported',
                `react-dom:${importedName}`,
                `\`${importedName}\` from \`react-dom\``,
                null,
                `native \`react-dom\` exports only ${allowedText}`,
                `use ${allowedText}, or branch on \`import.meta.env.BAKE_TARGET === 'web'\``,
              ),
            });
          }
        }
      }
    }
  }
  return out;
}
