// Closed-by-default static rules for partial-spec Web/JS globals, page elements,
// timers, FormData, Fetch/Body/Blob/File, API event listeners, and element ref handles.
// All allow-lists are read from native-support.json (single source of truth).
import { issue } from '@bake-native/core/host';
import { lit, walkAst } from './ast-utils.ts';
import { walkLive } from './dead-branches.ts';
import { freeReferences, staticPropName, type FreeReference } from './scope.ts';
import { SUPPORT } from './support.ts';

const OBJECT_PROTO_MEMBERS = new Set([
  'toString',
  'valueOf',
  'hasOwnProperty',
  'isPrototypeOf',
  'propertyIsEnumerable',
  'toLocaleString',
  'constructor',
]);

const FUNCTION_PROTO_MEMBERS = new Set([
  ...OBJECT_PROTO_MEMBERS,
  'name',
  'length',
  'call',
  'apply',
  'bind',
  'arguments',
  'caller',
]);

const CONSTRUCTOR_GLOBALS = new Set(['URL', 'AbortSignal', 'Response', 'WebSocket', 'FileReader', 'DOMException']);

const MEMBER_RULE_IDS: Record<string, string> = {
  console: 'global-console',
  performance: 'global-performance',
  crypto: 'global-crypto',
  URL: 'global-url-member',
  AbortSignal: 'global-abort-signal-member',
  Response: 'global-response-member',
  WebSocket: 'global-websocket-member',
  FileReader: 'global-filereader-member',
  DOMException: 'global-dom-exception-member',
  visualViewport: 'global-visual-viewport-member',
  document: 'global-document-member',
};

function unwrap(n: any): any {
  while (
    n &&
    (n.type === 'ParenthesizedExpression' ||
      n.type === 'ChainExpression' ||
      n.type === 'TSAsExpression' ||
      n.type === 'TSNonNullExpression' ||
      n.type === 'TSSatisfiesExpression')
  ) {
    n = n.expression;
  }
  return n;
}

function isFeatureTestPosition(node: any, parent: any): boolean {
  if (!parent) return false;
  if (parent.type === 'UnaryExpression' && (parent.operator === 'typeof' || parent.operator === '!')) return true;
  if (parent.type === 'BinaryExpression' && (/^[!=]==?$/.test(parent.operator) || parent.operator === 'in'))
    return true;
  if (parent.type === 'IfStatement' && parent.test === node) return true;
  if (parent.type === 'ConditionalExpression' && parent.test === node) return true;
  if (parent.type === 'WhileStatement' && parent.test === node) return true;
  if (parent.type === 'LogicalExpression' && parent.left === node) return true;
  // Optional call or optional chaining on the member itself: `performance.mark?.('x')` or `crypto.subtle?.digest`
  if (parent.type === 'CallExpression' && parent.optional && parent.callee === node) return true;
  if (parent.type === 'MemberExpression' && parent.optional && parent.object === node) return true;
  if (parent.type === 'ChainExpression') return true;
  return false;
}

function buildConstBindings(
  program: any,
  dead: Set<any>,
  scopes: WeakMap<any, Set<string> | undefined>,
): Map<Set<string>, Map<string, any>> {
  const bindings = new Map<Set<string>, Map<string, any>>();
  walkLive(
    program,
    (n, parent) => {
      if (n.type === 'VariableDeclarator' && n.id?.type === 'Identifier' && n.init && parent?.kind === 'const') {
        const s = scopes.get(n.id);
        if (!s) return;
        if (!bindings.has(s)) bindings.set(s, new Map());
        bindings.get(s)!.set(n.id.name, n.init);
      }
    },
    dead,
  );
  return bindings;
}

function resolveConstChain(
  node: any,
  scopes: WeakMap<any, Set<string> | undefined>,
  bindings: Map<Set<string>, Map<string, any>>,
): any {
  let cur = unwrap(node);
  const seen = new Set<any>();
  while (cur?.type === 'Identifier' && !seen.has(cur)) {
    seen.add(cur);
    const s = scopes.get(cur);
    const next = s ? bindings.get(s)?.get(cur.name) : undefined;
    if (!next) break;
    cur = unwrap(next);
  }
  return cur;
}

function isGlobalThisNode(
  node: any,
  scopes: WeakMap<any, Set<string> | undefined>,
  bindings: Map<Set<string>, Map<string, any>>,
): boolean {
  const cur = resolveConstChain(node, scopes, bindings);
  return cur?.type === 'Identifier' && cur.name === 'globalThis' && !scopes.get(cur);
}

/**
 * Closed-by-default member allow-listing for every partial-spec global in `SUPPORT.globals.members`
 * (`console`, `performance`, `crypto`, `URL`, `AbortSignal`, `Response`, `WebSocket`, `FileReader`,
 * `DOMException`, `visualViewport`, and rewritten `__bakeDocument`).
 *
 * Catches dot reads (`performance.mark`), computed string literals (`console['table']`),
 * destructuring (`const { createObjectURL } = URL`), `globalThis.X.member`, and local `const`
 * aliases (`const p = performance; p.mark()`). Respects `typeof` feature tests, polarity-aware
 * guards, optional call guards, and dead template branches.
 */
export function globalMemberIssues(
  program: any,
  dead: Set<any>,
  refs: FreeReference[],
  scopes: WeakMap<any, Set<string> | undefined>,
  guardedPaths: WeakMap<any, Set<string>>,
  onlyGlobals?: Set<string>,
): any[] {
  const membersMap: Record<string, string[]> = SUPPORT.globals.members ?? {};
  const unsupportedMeta: Record<string, { why: string; instead: string }> = SUPPORT.globals.memberUnsupported ?? {};
  const unsupportedGlobals: Record<string, { why: string; instead: string }> = SUPPORT.globals.unsupported ?? {};

  const freeNodesByName = new Map<string, Set<any>>();
  let hasRelevantRef = false;
  for (const r of refs) {
    if (
      r.name === '__bakeDocument' ||
      (r.name !== 'document' && Object.hasOwn(membersMap, r.name) && (!onlyGlobals || onlyGlobals.has(r.name)))
    ) {
      hasRelevantRef = true;
    }
    if (r.member) continue;
    let set = freeNodesByName.get(r.name);
    if (!set) freeNodesByName.set(r.name, (set = new Set()));
    set.add(r.node);
  }
  if (!hasRelevantRef) return [];

  const bindings = buildConstBindings(program, dead, scopes);

  const targetGlobalName = (expr: any): string | null => {
    const cur = resolveConstChain(expr, scopes, bindings);
    if (!cur) return null;
    if (cur.type === 'Identifier') {
      if (cur.name === '__bakeDocument' && freeNodesByName.get('__bakeDocument')?.has(cur)) return 'document';
      // Raw `document` is already rejected as `global-document`; only check members on rewritten `__bakeDocument`.
      if (cur.name === 'document') return null;
      if (Object.hasOwn(membersMap, cur.name) && freeNodesByName.get(cur.name)?.has(cur)) return cur.name;
      return null;
    }
    if (cur.type === 'MemberExpression' && isGlobalThisNode(cur.object, scopes, bindings)) {
      const prop = staticPropName(cur.property, cur.computed);
      if (prop === '__bakeDocument') return 'document';
      if (prop === 'document') return null;
      if (prop && Object.hasOwn(membersMap, prop)) return prop;
    }
    return null;
  };

  const out: any[] = [];
  const report = (globalName: string, prop: string, startNode: any, guardNode: any): void => {
    if (onlyGlobals && !onlyGlobals.has(globalName)) return;
    const allowed = membersMap[globalName];
    if (!allowed) return;
    if (allowed.includes(prop)) return;
    if (CONSTRUCTOR_GLOBALS.has(globalName) ? FUNCTION_PROTO_MEMBERS.has(prop) : OBJECT_PROTO_MEMBERS.has(prop)) return;
    // Polarity-aware guard: e.g. `if (typeof performance.mark === 'function') performance.mark('a')`
    const activeGuards = guardedPaths.get(guardNode);
    if (activeGuards?.has(`${globalName}.${prop}`)) return;

    const fullKey = `${globalName}.${prop}`;
    const customEntry = unsupportedMeta[fullKey] ?? unsupportedGlobals[fullKey];
    const baseRule = MEMBER_RULE_IDS[globalName] ?? `global-${globalName.toLowerCase()}-member`;
    const ruleId = globalName === 'crypto' && unsupportedGlobals[fullKey] ? `global-crypto-${prop}` : baseRule;
    const allowedText = allowed.filter((m) => m !== 'prototype').join(', ');
    out.push({
      ...issue(
        ruleId,
        fullKey,
        fullKey,
        customEntry ?? null,
        `native ${globalName} supports only ${allowedText || 'its documented members'}`,
        globalName === 'console'
          ? 'console.log'
          : `one of ${allowedText || 'the supported members'}, or guard with typeof ${fullKey} !== 'undefined'`,
      ),
      start: startNode.start,
    });
  };

  walkLive(
    program,
    (node, parent) => {
      // 1. MemberExpression: `performance.mark`, `console['table']`, `globalThis.URL.createObjectURL`
      if (node.type === 'MemberExpression') {
        const g = targetGlobalName(node.object);
        if (!g) return;
        const prop = staticPropName(node.property, node.computed);
        if (!prop) return;
        if (isFeatureTestPosition(node, parent)) return;
        report(g, prop, node.property, node);
        return;
      }

      // 2. Destructuring: `const { mark } = performance`, `const { subtle } = crypto`
      if (node.type === 'VariableDeclarator' && node.id?.type === 'ObjectPattern' && node.init) {
        const g = targetGlobalName(node.init);
        if (!g) return;
        for (const p of node.id.properties) {
          if (p.type !== 'Property') continue;
          if (p.value?.type === 'AssignmentPattern') continue; // default value fallback
          const prop = staticPropName(p.key, p.computed);
          if (!prop) continue;
          report(g, prop, p.key, node);
        }
      }
    },
    dead,
  );

  return out;
}

/**
 * Closed-by-default member checking on `document.documentElement` (`__bakePageHtml`) and
 * `document.body` (`__bakePageBody`), plus their `.classList`.
 */
export function pageElementIssues(
  program: any,
  dead: Set<any>,
  scopes: WeakMap<any, Set<string> | undefined>,
  guardedPaths: WeakMap<any, Set<string>>,
): any[] {
  const allowedMembers = new Set<string>(SUPPORT.element.pageMembers ?? []);
  const allowedClassList = new Set<string>(SUPPORT.element.pageClassListMembers ?? []);
  const bindings = buildConstBindings(program, dead, scopes);

  const pageWhich = (expr: any): 'document.documentElement' | 'document.body' | null => {
    const cur = resolveConstChain(expr, scopes, bindings);
    if (
      cur?.type === 'MemberExpression' &&
      !cur.computed &&
      isGlobalThisNode(cur.object, scopes, bindings) &&
      cur.property?.type === 'Identifier'
    ) {
      if (cur.property.name === '__bakePageHtml') return 'document.documentElement';
      if (cur.property.name === '__bakePageBody') return 'document.body';
    }
    if (cur?.type === 'Identifier' && !scopes.get(cur)) {
      if (cur.name === '__bakePageHtml') return 'document.documentElement';
      if (cur.name === '__bakePageBody') return 'document.body';
    }
    return null;
  };

  const pageClassListWhich = (expr: any): 'document.documentElement' | 'document.body' | null => {
    const cur = resolveConstChain(expr, scopes, bindings);
    if (cur?.type === 'MemberExpression' && staticPropName(cur.property, cur.computed) === 'classList') {
      return pageWhich(cur.object);
    }
    return null;
  };

  const out: any[] = [];
  walkLive(
    program,
    (node, parent) => {
      if (node.type === 'MemberExpression') {
        const prop = staticPropName(node.property, node.computed);
        if (!prop || OBJECT_PROTO_MEMBERS.has(prop)) return;
        if (isFeatureTestPosition(node, parent)) return;

        const clOwner = pageClassListWhich(node.object);
        if (clOwner) {
          if (!allowedClassList.has(prop)) {
            out.push({
              ...issue(
                'page-element-member',
                `${clOwner}.classList.${prop}`,
                `${clOwner}.classList.${prop}`,
                null,
                `native ${clOwner}.classList supports only ${[...allowedClassList].join(', ')}`,
                'one of those classList members, or branch on import.meta.env.BAKE_TARGET',
              ),
              start: node.property.start,
            });
          }
          return;
        }

        const owner = pageWhich(node.object);
        if (owner && !allowedMembers.has(prop)) {
          const activeGuards = guardedPaths.get(node);
          if (activeGuards?.has(`${owner}.${prop}`)) return;
          const hint = SUPPORT.element.unsupportedMembers?.[prop];
          out.push({
            ...issue(
              'page-element-member',
              `${owner}.${prop}`,
              `${owner}.${prop}`,
              hint ?? null,
              `native ${owner} supports only ${[...allowedMembers].join(', ')}`,
              `use one of ${[...allowedMembers].join(', ')}, an element handle from a ref, or branch on import.meta.env.BAKE_TARGET`,
            ),
            start: node.property.start,
          });
        }
      }

      if (node.type === 'VariableDeclarator' && node.id?.type === 'ObjectPattern' && node.init) {
        const owner = pageWhich(node.init);
        if (!owner) return;
        for (const p of node.id.properties) {
          if (p.type !== 'Property' || p.value?.type === 'AssignmentPattern') continue;
          const prop = staticPropName(p.key, p.computed);
          if (!prop || allowedMembers.has(prop) || OBJECT_PROTO_MEMBERS.has(prop)) continue;
          const hint = SUPPORT.element.unsupportedMembers?.[prop];
          out.push({
            ...issue(
              'page-element-member',
              `${owner}.${prop}`,
              `${owner}.${prop}`,
              hint ?? null,
              `native ${owner} supports only ${[...allowedMembers].join(', ')}`,
              `use one of ${[...allowedMembers].join(', ')}, or branch on import.meta.env.BAKE_TARGET`,
            ),
            start: p.key.start,
          });
        }
      }
    },
    dead,
  );
  return out;
}

/** Rejects string-eval first arguments to `setTimeout("...", ...)` / `setInterval("...", ...)`. */
export function timerStringIssues(program: any, dead: Set<any>, refs: FreeReference[]): any[] {
  const timerNodes = new Set(
    refs.filter((r) => r.name === 'setTimeout' || r.name === 'setInterval').map((r) => r.node),
  );
  if (!timerNodes.size) return [];
  const out: any[] = [];
  walkLive(
    program,
    (node) => {
      if (node.type !== 'CallExpression') return;
      const c = unwrap(node.callee);
      const isTimer =
        (c?.type === 'Identifier' && timerNodes.has(c)) ||
        (c?.type === 'MemberExpression' && !c.computed && timerNodes.has(c.property));
      if (!isTimer) return;
      const arg0 = unwrap(node.arguments?.[0]);
      const isString = (arg0?.type === 'Literal' && typeof arg0.value === 'string') || arg0?.type === 'TemplateLiteral';
      if (!isString) return;
      const fnName = c.type === 'Identifier' ? c.name : c.property.name;
      out.push({
        ...issue(
          'global-timer-string',
          fnName,
          `\`${fnName}("...")\` with a string callback`,
          null,
          'native JSI timers execute function callbacks only (no string code evaluation in Hermes)',
          `pass a function: \`${fnName}(() => { ... }, delay)\``,
        ),
        start: arg0.start,
      });
    },
    dead,
  );
  return out;
}

/** Rejects `new FormData(formElement)`: native FormData has no HTMLFormElement binding. */
export function formDataArgIssues(program: any, dead: Set<any>, refs: FreeReference[]): any[] {
  const fdNodes = new Set(refs.filter((r) => r.name === 'FormData').map((r) => r.node));
  if (!fdNodes.size) return [];
  const out: any[] = [];
  walkLive(
    program,
    (node) => {
      if (node.type !== 'NewExpression') return;
      const c = unwrap(node.callee);
      const isFd =
        (c?.type === 'Identifier' && fdNodes.has(c)) ||
        (c?.type === 'MemberExpression' && !c.computed && fdNodes.has(c.property));
      if (!isFd || !node.arguments?.length) return;
      const arg0 = unwrap(node.arguments[0]);
      if (arg0?.type === 'Identifier' && arg0.name === 'undefined') return;
      out.push({
        ...issue(
          'global-formdata-arg',
          'FormData',
          '`new FormData(form)` with a constructor argument',
          null,
          'native FormData is an in-memory multipart container with no HTMLFormElement binding',
          'construct `new FormData()` and call `formData.append(key, value)` for each field',
        ),
        start: arg0.start,
      });
    },
    dead,
  );
  return out;
}

/**
 * Checks fetch / Request / Response / Blob / File / Worker option and method limitations that
 * unconditionally throw `UNSUPPORTED` at runtime in `packages/core/src/web-fetch.js` & `bake_worker.cpp`.
 */
export function fetchAndBodyIssues(
  program: any,
  dead: Set<any>,
  refs: FreeReference[],
  scopes: WeakMap<any, Set<string> | undefined>,
): any[] {
  const freeByName = (name: string) => new Set(refs.filter((r) => r.name === name).map((r) => r.node));
  const fetchNodes = freeByName('fetch');
  const requestNodes = freeByName('Request');
  const responseNodes = freeByName('Response');
  const blobNodes = freeByName('Blob');
  const fileNodes = freeByName('File');
  const workerNodes = freeByName('Worker');
  if (
    !fetchNodes.size &&
    !requestNodes.size &&
    !responseNodes.size &&
    !blobNodes.size &&
    !fileNodes.size &&
    !workerNodes.size
  ) {
    return [];
  }

  const isCallee = (c: any, set: Set<any>): boolean => {
    const u = unwrap(c);
    return (
      (u?.type === 'Identifier' && set.has(u)) || (u?.type === 'MemberExpression' && !u.computed && set.has(u.property))
    );
  };

  // Track const bindings initialized from Blob / File / Request / Response / fetch
  const kindByBinding = new Map<Set<string>, Map<string, 'blob' | 'file' | 'body'>>();
  const setKind = (id: any, kind: 'blob' | 'file' | 'body') => {
    if (id?.type !== 'Identifier') return;
    const s = scopes.get(id);
    if (!s) return;
    if (!kindByBinding.has(s)) kindByBinding.set(s, new Map());
    kindByBinding.get(s)!.set(id.name, kind);
  };

  const exprKind = (node: any): 'blob' | 'file' | 'body' | null => {
    const u = unwrap(node);
    if (!u) return null;
    if (u.type === 'AwaitExpression') return exprKind(u.argument);
    if (u.type === 'NewExpression') {
      if (isCallee(u.callee, fileNodes)) return 'file';
      if (isCallee(u.callee, blobNodes)) return 'blob';
      if (isCallee(u.callee, requestNodes) || isCallee(u.callee, responseNodes)) return 'body';
    }
    if (u.type === 'CallExpression' && isCallee(u.callee, fetchNodes)) return 'body';
    if (u.type === 'Identifier') {
      const s = scopes.get(u);
      return (s ? kindByBinding.get(s)?.get(u.name) : undefined) ?? null;
    }
    return null;
  };

  const out: any[] = [];
  walkLive(
    program,
    (node) => {
      if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' && node.init) {
        const k = exprKind(node.init);
        if (k) setKind(node.id, k);
      }

      // `fetch(url, init)` and `new Request(url, init)`
      const isFetchCall = node.type === 'CallExpression' && isCallee(node.callee, fetchNodes);
      const isRequestNew = node.type === 'NewExpression' && isCallee(node.callee, requestNodes);
      if (isFetchCall || isRequestNew) {
        const urlLit = lit(node.arguments?.[0]);
        if (typeof urlLit === 'string') {
          const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(urlLit)?.[1]?.toLowerCase();
          if (scheme && scheme !== 'http' && scheme !== 'https') {
            out.push({
              ...issue(
                'global-fetch-scheme',
                `${scheme}:`,
                `fetch URL scheme \`${scheme}:\``,
                null,
                'native fetch supports only http: and https: URLs',
                'use an http(s): URL, a bundled asset import, or a native module',
              ),
              start: node.arguments[0].start,
            });
          }
        }
        const initObj = unwrap(node.arguments?.[1]);
        if (initObj?.type === 'ObjectExpression') {
          for (const p of initObj.properties) {
            if (p.type !== 'Property') continue;
            const k = staticPropName(p.key, p.computed);
            if (k === 'redirect' && lit(p.value) === 'manual') {
              out.push({
                ...issue(
                  'global-fetch-option',
                  'redirect:manual',
                  "`fetch(..., { redirect: 'manual' })`",
                  null,
                  "native fetch does not support redirect: 'manual' (it rejects with E_UNSUPPORTED)",
                  "use redirect: 'follow' (default) or 'error'",
                ),
                start: p.start,
              });
            }
          }
        }
      }

      // `new Worker(url, options)` option validation
      if (node.type === 'NewExpression' && isCallee(node.callee, workerNodes)) {
        const optsObj = unwrap(node.arguments?.[1]);
        if (optsObj?.type === 'ObjectExpression') {
          for (const p of optsObj.properties) {
            if (p.type !== 'Property') continue;
            const k = staticPropName(p.key, p.computed);
            if (k === 'credentials') {
              out.push({
                ...issue(
                  'worker-option',
                  'Worker.credentials',
                  '`new Worker(..., { credentials })`',
                  null,
                  'native Dedicated Workers run bundled Hermes bytecode and have no browser cookie/CORS credentials mode',
                  'remove `credentials` (only `type` and `name` are supported)',
                ),
                start: p.start,
              });
            }
            if (k === 'type') {
              const v = lit(p.value);
              if (typeof v === 'string' && v !== 'classic' && v !== 'module') {
                out.push({
                  ...issue(
                    'worker-option',
                    `Worker.type:${v}`,
                    `\`new Worker(..., { type: '${v}' })\``,
                    null,
                    "Worker `type` accepts only 'classic' or 'module'",
                    "use `type: 'module'` or `type: 'classic'`",
                  ),
                  start: p.value.start,
                });
              }
            }
          }
        }
      }

      // Tracked Blob/File/Response/Request unsupported members
      if (node.type === 'MemberExpression') {
        const prop = staticPropName(node.property, node.computed);
        if (!prop) return;
        const kind = exprKind(node.object);
        if ((kind === 'blob' || kind === 'file') && prop === 'stream') {
          out.push({
            ...issue(
              'global-blob-stream',
              `${kind === 'file' ? 'File' : 'Blob'}.stream`,
              `\`${kind === 'file' ? 'File' : 'Blob'}.prototype.stream()\``,
              null,
              'native Blob/File does not implement ReadableStream (Blob.stream() throws E_UNSUPPORTED)',
              'use `await blob.bytes()`, `await blob.arrayBuffer()`, or `await blob.text()`',
            ),
            start: node.property.start,
          });
        } else if (kind === 'file' && prop === 'webkitRelativePath') {
          out.push({
            ...issue(
              'global-file-member',
              'File.webkitRelativePath',
              '`File.webkitRelativePath`',
              null,
              'native File is an in-memory subclass of Blob with only name, lastModified, size, and type',
              'use `file.name`',
            ),
            start: node.property.start,
          });
        } else if (kind === 'body' && prop === 'formData') {
          out.push({
            ...issue(
              'global-body-formdata',
              'Body.formData',
              '`response.formData()` / `request.formData()`',
              null,
              'native Response/Request body parsing does not implement formData() (it rejects with E_UNSUPPORTED)',
              'use `await res.text()` with `new URLSearchParams(...)` or `await res.json()`',
            ),
            start: node.property.start,
          });
        }
      }
    },
    dead,
  );
  return out;
}

/**
 * Closed-by-default `addEventListener` / `removeEventListener` event type checking on tracked
 * `CloseWatcher`, `WebSocket`, `FileReader`, `Worker`, and `AbortSignal` instances.
 */
export function apiEventListenerIssues(
  program: any,
  dead: Set<any>,
  refs: FreeReference[],
  scopes: WeakMap<any, Set<string> | undefined>,
): any[] {
  const eventsByApi: Record<string, string[]> = SUPPORT.globals.eventsByApi ?? {};
  const ctorNames = ['CloseWatcher', 'WebSocket', 'FileReader', 'Worker', 'AbortController', 'AbortSignal'] as const;
  const freeSets = new Map<string, Set<any>>();
  let anyCtor = false;
  for (const name of ctorNames) {
    const s = new Set(refs.filter((r) => r.name === name).map((r) => r.node));
    if (s.size) anyCtor = true;
    freeSets.set(name, s);
  }
  if (!anyCtor) return [];

  const isFree = (c: any, name: string): boolean => {
    const u = unwrap(c);
    const set = freeSets.get(name)!;
    return (
      (u?.type === 'Identifier' && set.has(u)) || (u?.type === 'MemberExpression' && !u.computed && set.has(u.property))
    );
  };

  const apiByBinding = new Map<Set<string>, Map<string, string>>();
  const record = (id: any, api: string) => {
    if (id?.type !== 'Identifier') return;
    const s = scopes.get(id);
    if (!s) return;
    if (!apiByBinding.has(s)) apiByBinding.set(s, new Map());
    apiByBinding.get(s)!.set(id.name, api);
  };

  const apiOf = (expr: any): string | null => {
    const u = unwrap(expr);
    if (!u) return null;
    if (u.type === 'NewExpression') {
      for (const name of ['CloseWatcher', 'WebSocket', 'FileReader', 'Worker', 'AbortController']) {
        if (isFree(u.callee, name)) return name;
      }
    }
    if (u.type === 'CallExpression' && u.callee?.type === 'MemberExpression') {
      const prop = staticPropName(u.callee.property, u.callee.computed);
      if (isFree(u.callee.object, 'AbortSignal') && (prop === 'abort' || prop === 'timeout' || prop === 'any')) {
        return 'AbortSignal';
      }
    }
    if (u.type === 'MemberExpression' && staticPropName(u.property, u.computed) === 'signal') {
      if (apiOf(u.object) === 'AbortController') return 'AbortSignal';
    }
    if (u.type === 'Identifier') {
      const s = scopes.get(u);
      return (s ? apiByBinding.get(s)?.get(u.name) : undefined) ?? null;
    }
    return null;
  };

  const out: any[] = [];
  walkLive(
    program,
    (node) => {
      if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' && node.init) {
        const api = apiOf(node.init);
        if (api) record(node.id, api);
      }
      if (node.type !== 'CallExpression') return;
      const c = unwrap(node.callee);
      if (c?.type !== 'MemberExpression') return;
      const method = staticPropName(c.property, c.computed);
      if (method !== 'addEventListener' && method !== 'removeEventListener') return;
      const api = apiOf(c.object);
      if (!api || !eventsByApi[api]) return;
      const type = lit(node.arguments?.[0]);
      if (typeof type !== 'string') return;
      const allowed = eventsByApi[api];
      if (allowed.includes(type)) return;
      out.push({
        ...issue(
          'api-event-unsupported',
          `${api}:${type}`,
          `${api}.${method}('${type}')`,
          null,
          `native ${api} dispatches only ${allowed.map((e) => `'${e}'`).join(', ')}`,
          `listen for one of ${allowed.map((e) => `'${e}'`).join(', ')}, or branch on import.meta.env.BAKE_TARGET`,
        ),
        start: node.arguments[0].start,
      });
    },
    dead,
  );
  return out;
}

/**
 * Closed-by-default checks on native element handles:
 *   - tracked host refs (`hostRefs`: identifiers bound to `ref={myRef}` on host elements)
 *   - `document.activeElement` (`globalThis.__bakeActiveElement()`)
 *
 * Checks:
 *   1. Member access against `SUPPORT.element.members` (`element-ref-member`)
 *   2. `addEventListener('<type>', ...)` / `removeEventListener('<type>', ...)` against
 *      `SUPPORT.element.events` (`element-ref-event`)
 *   3. `getContext('<type>')` against `['webgpu']` (`canvas-context`)
 */
export function elementRefIssues(
  program: any,
  dead: Set<any>,
  hostRefs: any[],
  scopes?: WeakMap<any, Set<string> | undefined>,
  guardedPaths?: WeakMap<any, Set<string>>,
): any[] {
  const allowedMembers = new Set<string>(SUPPORT.element.members ?? []);
  const allowedEvents = new Set<string>(SUPPORT.element.events ?? []);
  const unsupportedMembers: Record<string, { why: string; instead: string }> = SUPPORT.element.unsupportedMembers ?? {};

  const resolvedScopes = scopes ?? new WeakMap<any, Set<string> | undefined>();
  const resolvedGuards = guardedPaths ?? new WeakMap<any, Set<string>>();
  if (!scopes) freeReferences(program, undefined, resolvedScopes, resolvedGuards);

  const bindings = buildConstBindings(program, dead, resolvedScopes);
  const refsByScope = new Map<Set<string>, Set<string>>();
  for (const id of hostRefs) {
    if (id?.type !== 'Identifier') continue;
    const s = resolvedScopes.get(id);
    if (!s) continue;
    if (!refsByScope.has(s)) refsByScope.set(s, new Set());
    refsByScope.get(s)!.add(id.name);
  }

  const isActiveElementCall = (n: any): boolean => {
    const u = unwrap(n);
    if (u?.type !== 'CallExpression') return false;
    const c = unwrap(u.callee);
    return (
      (c?.type === 'MemberExpression' &&
        !c.computed &&
        c.property?.name === '__bakeActiveElement' &&
        isGlobalThisNode(c.object, resolvedScopes, bindings)) ||
      (c?.type === 'Identifier' && c.name === '__bakeActiveElement' && !resolvedScopes.get(c))
    );
  };

  const isElementHandle = (receiver: any): boolean => {
    const cur = resolveConstChain(receiver, resolvedScopes, bindings);
    if (!cur) return false;
    if (isActiveElementCall(cur)) return true;
    if (cur.type === 'MemberExpression' && staticPropName(cur.property, cur.computed) === 'current') {
      if (cur.object?.type === 'Identifier') {
        const s = resolvedScopes.get(cur.object);
        return Boolean(s && refsByScope.get(s)?.has(cur.object.name));
      }
    }
    return false;
  };

  const out: any[] = [];
  walkLive(
    program,
    (node, parent) => {
      // 1. `el.addEventListener('type', ...)` / `el.removeEventListener('type', ...)` and `el.getContext('2d')`
      if (node.type === 'CallExpression') {
        const c = unwrap(node.callee);
        if (c?.type === 'MemberExpression' && isElementHandle(c.object)) {
          const method = staticPropName(c.property, c.computed);
          if (method === 'addEventListener' || method === 'removeEventListener') {
            const type = lit(node.arguments?.[0]);
            if (typeof type === 'string' && !allowedEvents.has(type.toLowerCase())) {
              out.push({
                ...issue(
                  'element-ref-event',
                  `element:${type}`,
                  `element.${method}('${type}')`,
                  null,
                  `native element handles deliver only ${[...allowedEvents].join(', ')} (other events throw E_UNSUPPORTED)`,
                  'use a JSX event handler or one of the supported ref events',
                ),
                start: node.arguments[0].start,
              });
            }
          } else if (method === 'getContext') {
            const ctxType = lit(node.arguments?.[0]);
            if (typeof ctxType === 'string' && ctxType !== 'webgpu') {
              out.push({
                ...issue(
                  'canvas-context',
                  ctxType,
                  `canvas.getContext('${ctxType}')`,
                  null,
                  "native <canvas> supports only experimental 'webgpu' contexts (other context types return null)",
                  "use `getContext('webgpu')`, SVG elements, or `measureText` from `@bake-native/core` for text measurement",
                ),
                start: node.arguments[0].start,
              });
            }
          }
        }
      }

      // 2. Member read on an element handle: `ref.current.querySelector(...)`, `el.innerHTML`
      if (node.type === 'MemberExpression' && isElementHandle(node.object)) {
        const prop = staticPropName(node.property, node.computed);
        if (!prop || allowedMembers.has(prop) || OBJECT_PROTO_MEMBERS.has(prop)) return;
        // Skip internal/JS protocol probes (e.g. `then`, `$$typeof`) and feature tests (`typeof el.foo`)
        if (prop === 'then' || prop.startsWith('__') || isFeatureTestPosition(node, parent)) return;
        const hint = unsupportedMembers[prop];
        out.push({
          ...issue(
            'element-ref-member',
            prop,
            `element handle member \`.${prop}\``,
            hint ?? null,
            `native element handles expose only the documented layout, focus, popover/dialog, media, and ViewRef members (see the support list)`,
            'use JSX props and component state, a supported element API, or branch on import.meta.env.BAKE_TARGET',
          ),
          start: node.property.start,
        });
      }

      // 3. Destructuring on an element handle: `const { innerHTML } = ref.current`
      if (node.type === 'VariableDeclarator' && node.id?.type === 'ObjectPattern' && node.init) {
        if (!isElementHandle(node.init)) return;
        for (const p of node.id.properties) {
          if (p.type !== 'Property' || p.value?.type === 'AssignmentPattern') continue;
          const prop = staticPropName(p.key, p.computed);
          if (
            !prop ||
            allowedMembers.has(prop) ||
            OBJECT_PROTO_MEMBERS.has(prop) ||
            prop === 'then' ||
            prop.startsWith('__')
          )
            continue;
          const hint = unsupportedMembers[prop];
          out.push({
            ...issue(
              'element-ref-member',
              prop,
              `element handle member \`.${prop}\``,
              hint ?? null,
              'native element handles expose only the documented layout, focus, popover/dialog, media, and ViewRef members (see the support list)',
              'use JSX props and component state, a supported element API, or branch on import.meta.env.BAKE_TARGET',
            ),
            start: p.key.start,
          });
        }
      }
    },
    dead,
  );
  return out;
}
