// Closed-by-default rules for timers, FormData, fetch/Request/Response/Blob/File, and Worker options
// that unconditionally throw at runtime in `web-fetch.js` or native JSI timers/workers.
import { issue } from '@bake-native/core/host';
import { lit } from './ast-utils.ts';
import { unwrap } from './binding-utils.ts';
import { walkLive } from './dead-branches.ts';
import { staticPropName, type FreeReference } from './scope.ts';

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

  type ExprKind = 'blob' | 'file' | 'request' | 'constructed-response' | 'fetched-response';

  const isNullishArg = (arg: any): boolean => {
    const u = unwrap(arg);
    if (!u) return true;
    if (u.type === 'Literal' && u.value === null) return true;
    if (u.type === 'Identifier' && u.name === 'undefined') return true;
    if (u.type === 'UnaryExpression' && u.operator === 'void') return true;
    return false;
  };

  const kindByBinding = new Map<Set<string>, Map<string, ExprKind>>();
  const setKind = (id: any, kind: ExprKind) => {
    if (id?.type !== 'Identifier') return;
    const s = scopes.get(id);
    if (!s) return;
    if (!kindByBinding.has(s)) kindByBinding.set(s, new Map());
    kindByBinding.get(s)!.set(id.name, kind);
  };

  const exprKind = (node: any): ExprKind | null => {
    const u = unwrap(node);
    if (!u) return null;
    if (u.type === 'AwaitExpression') return exprKind(u.argument);
    if (u.type === 'NewExpression') {
      if (isCallee(u.callee, fileNodes)) return 'file';
      if (isCallee(u.callee, blobNodes)) return 'blob';
      if (isCallee(u.callee, requestNodes)) return 'request';
      if (isCallee(u.callee, responseNodes)) {
        if (!u.arguments?.length || isNullishArg(u.arguments[0])) return null;
        return 'constructed-response';
      }
    }
    if (u.type === 'CallExpression') {
      if (isCallee(u.callee, fetchNodes)) return 'fetched-response';
      const callee = unwrap(u.callee);
      if (
        callee?.type === 'MemberExpression' &&
        isCallee(callee.object, responseNodes) &&
        staticPropName(callee.property, callee.computed) === 'json'
      ) {
        return 'constructed-response';
      }
    }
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
        }
        if (kind === 'constructed-response' && prop === 'body') {
          out.push({
            ...issue(
              'global-response-body',
              'Response.body',
              '`Response.body` on a constructed Response',
              null,
              'native constructed Response buffers its body and does not expose a ReadableStream (reading .body throws E_UNSUPPORTED; only fetched responses expose a byte stream)',
              'use `await response.text()`, `await response.json()`, `await response.bytes()`, `await response.arrayBuffer()`, or `await response.blob()`',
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
