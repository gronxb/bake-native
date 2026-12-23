// Build-time Qwik-style 0-hydration QRL extractor for Octane `--resumable` native builds.
import { createHash } from 'node:crypto';
import { freeReferences, patternNames } from '../fail-closed/scope.ts';
import { matchBakedBindings } from './bindings.ts';

export interface QrlScreenChunk {
  /** Logical chunk ID registered via `__bnChunk.d(logicalId, ...)`. */
  logicalId: string;
  /** Physical content-hashed `.hbc` path (`chunks/qrl-screen[-<slug>]-<hash8>.hbc`). */
  id: string;
  jsRel: string;
  hbcRel: string;
  code: string;
}

export interface ResumableQrlPlan {
  /** Serialized initial state values, indexed by state slot. */
  initialStateJson: string;
  /** Map from stateIdx -> array of JS updater expressions `(s) => { ... }`. */
  updatersJs: string;
  /** Press handlers keyed by baked node index. */
  handlers: { bakedIdx: number; code: string }[];
  /** Single consolidated per-screen QRL chunk (`chunks/qrl-screen[-<slug>]-<hash8>.hbc`). */
  chunk: QrlScreenChunk;
  /** Full component with one-shot state adoption on wake. */
  resumeCode: string;
  /** Number of state slots extracted. */
  stateCount: number;
}

const SAFE_GLOBALS = new Set([
  'undefined',
  'null',
  'true',
  'false',
  'NaN',
  'Infinity',
  'String',
  'Number',
  'Boolean',
  'Array',
  'Object',
  'Math',
  'JSON',
  'Date',
  'RegExp',
  'Error',
  'TypeError',
  'Promise',
  'Map',
  'Set',
  'parseInt',
  'parseFloat',
  'isNaN',
  'isFinite',
  'console',
  'setTimeout',
  'clearTimeout',
  'queueMicrotask',
  'Intl',
]);

function collectAstChildren(node: any): any[] {
  if (!node || typeof node !== 'object') return [];
  const out: any[] = [];
  for (const [k, v] of Object.entries(node)) {
    if (k === 'start' || k === 'end' || k === 'type' || k === 'loc') continue;
    if (Array.isArray(v)) {
      for (const item of v) {
        if (item && typeof item === 'object' && typeof item.type === 'string') out.push(item);
      }
    } else if (v && typeof v === 'object' && typeof (v as any).type === 'string') {
      out.push(v);
    }
  }
  return out;
}

function evalLiteralNode(node: any): { ok: true; value: any } | { ok: false } {
  if (!node) return { ok: false };
  if (node.type === 'Literal') {
    if (
      node.regex ||
      typeof node.value === 'bigint' ||
      (typeof node.value === 'number' && !Number.isFinite(node.value))
    )
      return { ok: false };
    return { ok: true, value: node.value };
  }
  if (
    node.type === 'UnaryExpression' &&
    node.operator === '-' &&
    node.argument?.type === 'Literal' &&
    typeof node.argument.value === 'number'
  ) {
    if (node.argument.value === 0 || !Number.isFinite(node.argument.value)) return { ok: false };
    return { ok: true, value: -node.argument.value };
  }
  if (node.type === 'ArrayExpression') {
    const arr: any[] = [];
    for (const el of node.elements) {
      const r = evalLiteralNode(el);
      if (!r.ok) return { ok: false };
      arr.push(r.value);
    }
    return { ok: true, value: arr };
  }
  if (node.type === 'ObjectExpression') {
    const obj: Record<string, any> = {};
    for (const prop of node.properties) {
      if (prop.type !== 'Property' || prop.computed) return { ok: false };
      const key =
        prop.key.type === 'Identifier' ? prop.key.name : prop.key.type === 'Literal' ? String(prop.key.value) : null;
      if (key === null || key === '__proto__') return { ok: false };
      const val = evalLiteralNode(prop.value);
      if (!val.ok) return { ok: false };
      obj[key] = val.value;
    }
    return { ok: true, value: obj };
  }
  return { ok: false };
}

// Use the same lexical analysis for subscriptions and extracted handlers, including
// computed keys, shadowed parameters and expressions in default arguments.
function references(node: any) {
  return freeReferences(node)
    .filter((ref) => !ref.member)
    .map(({ node }) => node);
}

function isCallTo(node: any, baseName: string): boolean {
  if (node?.type !== 'CallExpression') return false;
  const c = node.callee;
  if (c?.type === 'Identifier') return c.name === baseName;
  if (
    c?.type === 'MemberExpression' &&
    c.object.type === 'Identifier' &&
    !c.computed &&
    c.property?.type === 'Identifier'
  ) {
    return c.property.name === baseName;
  }
  return false;
}

/**
 * Extracts a Qwik-style handler table and a per-screen chunk from a compiled Octane
 * entry chunk (post-Rolldown, post-require-rewrite) paired with the baked `mockBn._root`.
 *
 * Returns `null` when the root component is not a statically extractable Octane universal plan
 * (in which case `--resumable` cleanly uses Phase 1's `chunks/app-main.hbc` wake stub).
 */
export function extractOctaneResumablePlan(
  entryCode: string,
  parseAst: (code: string) => any,
  bakedRoot: any,
  opts: { chunkPrefix?: string } = {},
): ResumableQrlPlan | null {
  if (!bakedRoot || !Array.isArray(bakedRoot.children) || bakedRoot.children.length === 0) return null;
  let ast: any;
  try {
    ast = parseAst(entryCode);
  } catch {
    return null;
  }

  // 1. Collect all `const <planVar> = universalPlan('native', <planLiteral>)` declarations.
  const plans = new Map<string, any>();
  const componentFns: { fn: any; receiver?: string }[] = [];

  (function scan(node: any) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' && node.init) {
      // The entry's `App.App ?? App.default ?? …` holds the component itself once it is inlined.
      let init = node.init;
      while (init.type === 'LogicalExpression' && init.operator === '??') init = init.left;
      if (isCallTo(init, 'universalPlan') && init.arguments.length >= 2) {
        const planLit = evalLiteralNode(init.arguments[1]);
        if (planLit.ok) plans.set(node.id.name, { plan: planLit.value, receiver: init.callee.object?.name });
      } else if (isCallTo(init, 'defineUniversalComponent') && init.arguments.length >= 2) {
        const fn = init.arguments[1];
        if (fn && (fn.type === 'FunctionExpression' || fn.type === 'ArrowFunctionExpression')) {
          componentFns.push({ fn, receiver: init.callee.object?.name });
        }
      }
    }
    for (const c of collectAstChildren(node)) scan(c);
  })(ast);

  // Only handle single-root-component apps/screens cleanly; multi-component hierarchies safely fall back to Phase 1.
  if (componentFns.length !== 1) return null;
  const { fn: rootComp, receiver } = componentFns[0];
  const rendererCall = (expr: any, name: string) => isCallTo(expr, name) && expr.callee.object?.name === receiver;
  if ((rootComp.params?.length ?? 0) > 1) return null;
  if (rootComp.body?.type !== 'BlockStatement') return null;

  // 2. Parse the root component body: `useState` hooks, local const arrow/fn handlers, and final `return universalValue(planVar, [...])`.
  const stateSlots: { idx: number; start: number; initial: any }[] = [];
  const stateByVar = new Map<string, number>();
  const setterToState = new Map<string, number>();
  const localFns = new Map<string, any>();
  let planVarName: string | null = null;
  let slotExprs: any[] | null = null;

  for (const stmt of rootComp.body.body) {
    if (stmt.type === 'VariableDeclaration') {
      for (const decl of stmt.declarations) {
        if (
          decl.id?.type === 'ArrayPattern' &&
          decl.id.elements.length === 2 &&
          decl.id.elements[0]?.type === 'Identifier' &&
          decl.id.elements[1]?.type === 'Identifier' &&
          rendererCall(decl.init, 'useState') &&
          decl.init.arguments.length >= 1
        ) {
          const initLit = evalLiteralNode(decl.init.arguments[0]);
          if (!initLit.ok) return null;
          const idx = stateSlots.length;
          const varName = decl.id.elements[0].name;
          const setterName = decl.id.elements[1].name;
          stateSlots.push({ idx, start: decl.init.arguments[0].start, initial: initLit.value });
          stateByVar.set(varName, idx);
          setterToState.set(setterName, idx);
        } else if (
          decl.id?.type === 'Identifier' &&
          (decl.init?.type === 'ArrowFunctionExpression' || decl.init?.type === 'FunctionExpression')
        ) {
          localFns.set(decl.id.name, decl.init);
        } else {
          return null;
        }
      }
    } else if (stmt.type === 'ReturnStatement' && rendererCall(stmt.argument, 'universalValue')) {
      const args = stmt.argument.arguments;
      if (args.length < 2 || args[0]?.type !== 'Identifier' || args[1]?.type !== 'ArrayExpression') {
        return null;
      }
      planVarName = args[0].name;
      slotExprs = args[1].elements;
    } else {
      return null;
    }
  }

  if (!planVarName || !slotExprs || stateSlots.length === 0) return null;
  const declaration = plans.get(planVarName);
  if (!declaration || declaration.receiver !== receiver) return null;
  const { plan } = declaration;

  // A module-local binding named like a built-in still requires its original scope.
  let globals: Set<number> | undefined;
  function safeGlobal(ref: { name: string; start: number }) {
    if (ref.name === 'require') return !componentBindings.has(ref.name); // Supplied by the chunk factory.
    if (!SAFE_GLOBALS.has(ref.name)) return false;
    globals ??= new Set(references(ast).map((r) => r.start));
    return globals.has(ref.start);
  }

  // 3. Resolve subscriptions against the actual baked tree, including routed frames.
  const componentBindings = new Set([...stateByVar.keys(), ...setterToState.keys(), ...localFns.keys()]);
  for (const param of rootComp.params) for (const name of patternNames(param)) componentBindings.add(name);
  if (componentBindings.has('__bnQ') || componentBindings.has('__bn') || componentBindings.has('String')) return null;
  const slotRefs = slotExprs.map(references);
  const independent = (i: number) => Boolean(slotExprs[i]) && slotRefs[i].every((r) => !componentBindings.has(r.name));
  const bindings = matchBakedBindings(plan, bakedRoot, independent, Boolean(opts.chunkPrefix));
  if (!bindings) return null;
  const { eventBindings, propBindings } = bindings;

  // 4. Build reactive updaters for each state slot from `propBindings`.
  const updatersByState = new Map<number, string[]>();
  const escalatedStates = new Set<number>();

  for (const pb of propBindings) {
    const expr = slotExprs[pb.slotIdx];
    if (!expr) return null;
    const refs = slotRefs[pb.slotIdx];
    const deps = new Set<number>();
    const captures = new Set<string>();
    let pure = true;
    for (const r of refs) {
      if (stateByVar.has(r.name)) {
        const sIdx = stateByVar.get(r.name)!;
        deps.add(sIdx);
        captures.add(`const ${r.name}=arguments[0][${sIdx}];`);
      } else if (componentBindings.has(r.name)) {
        return null;
      } else if (!safeGlobal(r)) {
        pure = false;
      }
    }
    if (!pure) {
      for (const d of deps) escalatedStates.add(d);
      continue;
    }
    if (deps.size === 0) continue;
    const value = entryCode.slice(expr.start, expr.end);
    const fnCall =
      `function(){${[...captures].join('')}` + `__bn.${pb.prop}(__bn.bakedNode(${pb.bakedIdx}),String((${value})));}`;
    for (const d of deps) {
      const list = updatersByState.get(d) ?? [];
      list.push(fnCall);
      updatersByState.set(d, list);
    }
  }

  // 5. Extract all eligible event handlers and consolidate them with this screen's state + DOM
  // updaters into ONE per-screen QRL chunk (`chunks/qrl-screen[-<slug>]-<hash8>.hbc`).
  const handlers: { bakedIdx: number; code: string }[] = [];

  for (const eb of eventBindings) {
    let fnNode = slotExprs[eb.slotIdx];
    if (fnNode?.type === 'Identifier' && localFns.has(fnNode.name)) {
      fnNode = localFns.get(fnNode.name);
    }
    if (!fnNode || (fnNode.type !== 'ArrowFunctionExpression' && fnNode.type !== 'FunctionExpression')) {
      continue;
    }

    const refs = references(fnNode);
    const captures = new Set<string>();
    let extractable = true;

    for (const r of refs) {
      if (stateByVar.has(r.name)) {
        const sIdx = stateByVar.get(r.name)!;
        captures.add(`const ${r.name}=__bnQ.st[${sIdx}];`);
      } else if (setterToState.has(r.name)) {
        const sIdx = setterToState.get(r.name)!;
        if (escalatedStates.has(sIdx)) {
          extractable = false;
          break;
        }
        captures.add(`const ${r.name}=__bnQ.s.bind(null,${sIdx});`);
      } else if (!safeGlobal(r)) {
        extractable = false;
        break;
      }
    }

    if (!extractable) continue;

    const fn = entryCode.slice(fnNode.start, fnNode.end);
    const handlerCode = `function(){${[...captures].join('')}return (${fn})(arguments[0],arguments[1]);}`;
    handlers.push({ bakedIdx: eb.bakedIdx, code: handlerCode });
  }

  if (handlers.length === 0) return null;

  const updaterEntries: string[] = [];
  for (const [sIdx, fns] of [...updatersByState.entries()].sort(([a], [b]) => a - b)) {
    updaterEntries.push(`${sIdx}:[${fns.join(',')}]`);
  }

  const initialStateJson = JSON.stringify(stateSlots.map((s) => s.initial));
  const updatersJs = `{${updaterEntries.join(',')}}`;
  const handlersJs = `{${handlers.map((h) => `${h.bakedIdx}:(${h.code})`).join(',')}}`;
  const logicalId = opts.chunkPrefix ? `qrl-screen-${opts.chunkPrefix}` : 'qrl-screen';
  const code =
    `__bnChunk.d(${JSON.stringify(logicalId)},function(require,module,exports){` +
    `module.exports={st:${initialStateJson},upd:${updatersJs},h:${handlersJs}};` +
    `});\n//# sourceURL=chunks/${logicalId}.js\n`;
  const contentHash = createHash('sha256').update(code).digest('hex').slice(0, 8);
  const jsRel = `chunks/${logicalId}-${contentHash}.js`;
  const hbcRel = `chunks/${logicalId}-${contentHash}.hbc`;

  // Only the mounted screen may consume the snapshot. Later mounts use their original literals.
  let saved = '__bnInitial';
  while (entryCode.includes(saved)) saved += '$';
  let cursor = rootComp.body.start + 1;
  let resumeCode =
    entryCode.slice(0, cursor) +
    `const ${saved}=globalThis.__bnChunk.c[${JSON.stringify(logicalId)}]&&globalThis.__bnResumableState;` +
    `if(${saved})globalThis.__bnResumableState=void 0;`;
  for (const { start, idx } of stateSlots) {
    resumeCode += entryCode.slice(cursor, start) + `${saved}?${saved}[${idx}]:`;
    cursor = start;
  }
  resumeCode += entryCode.slice(cursor);

  return {
    resumeCode,
    initialStateJson,
    updatersJs,
    handlers,
    chunk: { logicalId, id: hbcRel, jsRel, hbcRel, code },
    stateCount: stateSlots.length,
  };
}

/**
 * Extracts `routePath -> logicalChunkId` from a compiled `createRouter` entry chunk
 * (post-require-rewrite, post-sync-route-lowering).
 */
export function extractRouteChunkMap(entryCode: string, parseAst: (code: string) => any): Map<string, string> {
  const out = new Map<string, string>();
  let ast: any;
  try {
    ast = parseAst(entryCode);
  } catch {
    return out;
  }

  // Only a direct synchronous loader establishes the route's module identity.
  const findRequireId = (loader: any): string | null => {
    if (loader.type !== 'ArrowFunctionExpression' || loader.async || loader.params.length) return null;
    const node = loader.body;
    if (
      node.type === 'CallExpression' &&
      node.callee?.type === 'Identifier' &&
      node.callee.name === 'require' &&
      node.arguments?.length === 1 &&
      node.arguments[0]?.type === 'Literal' &&
      typeof node.arguments[0].value === 'string'
    ) {
      return node.arguments[0].value;
    }
    return null;
  };

  (function walk(node: any) {
    if (!node || typeof node !== 'object') return;
    if (
      isCallTo(node, 'route') &&
      node.arguments?.length >= 2 &&
      node.arguments[0]?.type === 'Literal' &&
      typeof node.arguments[0].value === 'string' &&
      node.arguments[1]?.type === 'ObjectExpression'
    ) {
      const routePath = node.arguments[0].value;
      for (const prop of node.arguments[1].properties ?? []) {
        const key =
          prop.type === 'Property' && !prop.computed
            ? prop.key?.type === 'Identifier'
              ? prop.key.name
              : prop.key?.type === 'Literal'
                ? String(prop.key.value)
                : null
            : null;
        if (key === '__bnLoad' || key === 'lazy') {
          const reqId = findRequireId(prop.value);
          if (reqId) out.set(routePath, reqId);
        }
      }
    }
    for (const c of collectAstChildren(node)) walk(c);
  })(ast);

  return out;
}
