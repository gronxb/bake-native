// Global usage detection, runtime global allow-list, element API detection, and globalIssues.
import { keyboardIssues } from './keyboard.ts';
import { issue } from '@bake-native/core/host';
import { walkAst } from './ast-utils.ts';
import { deadBranches } from './dead-branches.ts';
import {
  apiEventListenerIssues,
  elementRefIssues,
  fetchAndBodyIssues,
  formDataArgIssues,
  globalMemberIssues,
  timerStringIssues,
} from './api-rules.ts';
import { regexpFlagIssues } from './regexp-rules.ts';
import { computedStyleIssues, dialogIssues, documentEventIssues } from './globals-rules.ts';
import { collectMemberRead, type MemberRead } from './global-values.ts';
import { GlobalObjectFlow } from './global-object-flow.ts';
import { freeReferences, type FreeReference } from './scope.ts';
import { SUPPORT } from './support.ts';
import { unreachableBranches } from './unreachable.ts';
import { handedOnFinding } from './value-flow.ts';

// One index drives native global checks, conditional runtime imports and the support list.
const bundleByGlobal = /* @__PURE__ */ (() =>
  new Map(
    Object.entries<string[]>(SUPPORT.globals.bundles).flatMap(([bundle, names]) =>
      names.map((name) => [name, bundle] as const),
    ),
  ))();
export const runtimeGlobals: string[] = /* @__PURE__ */ (() => [
  ...SUPPORT.globals.runtime,
  ...bundleByGlobal.keys(),
])();

/** The globals of a program that a bundle includes on demand. */
function usageCollector(programs: any[], canvas: boolean, fileNames?: readonly string[]) {
  const bundles = new Set<string>();
  const names = new Set<string>();
  const reads: MemberRead[] = [];
  return {
    reads,
    /** Adds the reads from the global object. Where it leaves the bundle's sight, every group counts. */
    finish(): void {
      const flow = new GlobalObjectFlow(programs, bundleByGlobal.keys(), canvas, fileNames);
      const leaks = flow.leaks();
      for (const { name, object } of reads) if (flow.countsReadOf(object)) this.add(name);
      for (const name of leaks.names) this.add(name);
      if (!leaks.escapes.length) return;
      this.usage.everything = true;
      for (const bundle of bundleByGlobal.values()) bundles.add(bundle);
    },
    /** `everything`: the global object cannot be followed, so names may be read that are not in `names`. */
    usage: { bundles, names, everything: false },
    /** Whether a read of this name could add something. */
    wanted: (name: string): boolean => bundleByGlobal.has(name) && !names.has(name),
    add(name: string): void {
      const bundle = bundleByGlobal.get(name);
      if (!bundle) return;
      bundles.add(bundle);
      names.add(name);
    },
  };
}

/** `canvas`: whether the app has a canvas, where `self` is the global object. */
export function globalUsage(programs: any[], canvas = false) {
  const collector = usageCollector(programs, canvas);
  const { usage, wanted, add, reads } = collector;
  for (const program of programs) {
    for (const ref of freeReferences(program)) add(ref.name);
    walkAst(program, (n, parent) => collectMemberRead(n, parent, wanted, reads));
  }
  collector.finish();
  return usage;
}

/**
 * Single-pass capability scanner for native bundle Pass 1: computes `elementApi`,
 * `viewRef`, `visibility`, `customProperties`, and `globalUsage` in one `freeReferences`
 * + one `walkAst` per chunk instead of six separate full-bundle AST traversals.
 */
export function scanBundleCapabilities(programs: any[], canvas = false, fileNames?: readonly string[]) {
  const collector = usageCollector(programs, canvas, fileNames);
  const { usage, wanted, add, reads } = collector;
  let elementApi = false;
  let viewRef = false;
  let visibility = false;
  let customProperties = false;

  for (const program of programs) {
    for (const ref of freeReferences(program)) {
      const rname = ref.name;
      if (rname === 'getComputedStyle' || rname === '__bakeActiveElement') elementApi = true;
      else if (rname === '__bakeDocument') visibility = true;
      add(rname);
    }
    walkAst(program, (n, parent) => {
      collectMemberRead(n, parent, wanted, reads);
      if (n.type === 'MemberExpression' && !n.computed && n.property?.type === 'Identifier') {
        const m = n.property.name;
        if (!elementApi && ELEMENT_API_MEMBERS.has(m)) elementApi = true;
        if (!viewRef && VIEW_REF_MEMBERS.has(m)) viewRef = true;
      } else if (
        !customProperties &&
        n.type === 'CallExpression' &&
        n.callee?.type === 'MemberExpression' &&
        !n.callee.computed &&
        n.callee.property?.type === 'Identifier' &&
        n.callee.property.name === 'getPropertyValue'
      ) {
        const arg = n.arguments?.[0];
        const s =
          arg?.type === 'Literal' && typeof arg.value === 'string'
            ? arg.value
            : arg?.type === 'TemplateLiteral'
              ? arg.quasis?.[0]?.value?.cooked
              : undefined;
        if (s === undefined || s.startsWith('--')) customProperties = true;
      }
    });
  }

  collector.finish();
  return {
    elementApi,
    viewRef,
    visibility,
    customProperties,
    usage,
  };
}

/** Members of element handles (element-api.js) and the globals it installs. */
export const ELEMENT_API_MEMBERS = new Set([
  'getBoundingClientRect',
  'getClientRects',
  'offsetLeft',
  'offsetTop',
  'offsetWidth',
  'offsetHeight',
  'offsetParent',
  'clientLeft',
  'clientTop',
  'clientWidth',
  'clientHeight',
  'scrollLeft',
  'scrollTop',
  'scrollWidth',
  'scrollHeight',
  'focus',
  'blur',
  'contains',
  'addEventListener',
  'removeEventListener',
]);
const ELEMENT_API_GLOBALS = ['getComputedStyle', '__bakeActiveElement'];

/** Enable native View refs when the bundle names one of these methods. */
export const VIEW_REF_MEMBERS = new Set(['setTransform', 'setOpacity', 'measureInWindow']);

export function usesViewRef(program: any): boolean {
  let found = false;
  walkAst(program, (n) => {
    if (
      !found &&
      n.type === 'MemberExpression' &&
      !n.computed &&
      n.property.type === 'Identifier' &&
      VIEW_REF_MEMBERS.has(n.property.name)
    )
      found = true;
  });
  return found;
}

/** Whether a bundle names an element API: a member of element handles (`ref.current.focus()`) or
 *  getComputedStyle / document.activeElement. `bake build` then includes element-api.js. */
export function usesElementApi(program: any): boolean {
  if (freeReferences(program).some((r) => ELEMENT_API_GLOBALS.includes(r.name))) return true;
  let found = false;
  walkAst(program, (n) => {
    if (
      !found &&
      n.type === 'MemberExpression' &&
      !n.computed &&
      n.property.type === 'Identifier' &&
      ELEMENT_API_MEMBERS.has(n.property.name)
    )
      found = true;
  });
  return found;
}

export function globalAllowed(name: string): boolean {
  const g = SUPPORT.globals;
  return (
    g.hermes.includes(name) ||
    runtimeGlobals.includes(name) ||
    g.runtimePrefixes.some((p: string) => name.startsWith(p))
  );
}

/** What to use instead of a global, and the question that makes the build accept the use. */
function withQuestion(instead: string, ref: FreeReference): string {
  if (ref.name === 'visualViewport') return instead; // refused behind a question too
  const where = ref.uses?.some((use) => !use.from) ? 'where the variable is used' : 'first';
  return `${instead}, or test it ${where}: \`typeof ${ref.member ? 'globalThis.' : ''}${ref.name} !== 'undefined'\``;
}

/**
 * Global findings of a program: [{ id, subject, message, start }]. `readStart`: where the global is read, when the
 * finding stands at a use of it in another place. Intl is the Intl lint's.
 */
export function globalIssues(
  program: any,
  renderer = 'octane',
  predeclared?: Iterable<string>,
  outRefs?: FreeReference[],
): any[] {
  const g = SUPPORT.globals;
  const out: any[] = keyboardIssues(program);
  const scopes = new WeakMap<any, Set<string> | undefined>();
  const guardedPaths = new WeakMap<any, Set<string>>();
  const refs = freeReferences(program, undefined, scopes, guardedPaths, predeclared, true);
  if (outRefs) outRefs.push(...refs);
  const dead = new Set([...deadBranches(program), ...unreachableBranches(program, scopes)]);
  const deadRanges: [number, number][] = [...dead].map((d) => [d.start, d.end]);
  const isDead = (pos: number): boolean => deadRanges.some(([a, b]) => pos >= a && pos < b);
  const refNames = new Set<string>();
  for (const r of refs) refNames.add(r.name);
  const handledDocumentRefs = new Set<any>();
  const memberFindings = globalMemberIssues(program, dead, refs, scopes, guardedPaths, undefined, handledDocumentRefs);
  for (const r of refs) {
    const uses = r.uses?.filter((use) => !isDead(use.node.start)) ?? [];
    if (isDead(r.node.start) || (r.uses?.length && !uses.length)) continue;
    if (r.name === 'document' && handledDocumentRefs.has(r.node)) continue;
    if ((r.guarded && r.name !== 'visualViewport') || r.name === 'Intl' || globalAllowed(r.name)) continue;
    const e = g.unsupported[r.name];
    const what = r.member ? `globalThis.${r.name}` : `the global \`${r.name}\``;
    const instead = typeof e?.instead === 'object' ? e.instead[renderer] : e?.instead;
    const id = e ? `global-${r.name}` : 'global-unknown';
    const handedOn = handedOnFinding(uses, `globalThis.${r.name}`, id, instead);
    if (handedOn) {
      const { message, start = r.node.start } = handedOn;
      out.push({ id, subject: r.name, message, start, ...(start !== r.node.start && { readStart: r.node.start }) });
      continue;
    }
    const entry = e && { ...e, instead: withQuestion(instead, r) };
    out.push({
      ...issue(
        id,
        r.name,
        what,
        entry,
        'the native runtime does not define it',
        withQuestion('branch on import.meta.env.BAKE_TARGET', r),
      ),
      start: r.node.start,
    });
  }
  if (refNames.has('getComputedStyle')) out.push(...computedStyleIssues(program, dead, refs));
  out.push(...memberFindings);
  if (refNames.has('setTimeout') || refNames.has('setInterval')) out.push(...timerStringIssues(program, dead, refs));
  if (refNames.has('RegExp')) out.push(...regexpFlagIssues(program, dead, refs, guardedPaths));
  if (refNames.has('FormData')) out.push(...formDataArgIssues(program, dead, refs));
  out.push(...fetchAndBodyIssues(program, dead, refs, scopes));
  out.push(...apiEventListenerIssues(program, dead, refs, scopes));
  if (refNames.has('__bakeActiveElement')) out.push(...elementRefIssues(program, dead, [], scopes, guardedPaths));
  if (refNames.has('alert') || refNames.has('confirm') || refNames.has('prompt')) {
    out.push(...dialogIssues(program, isDead, refs));
  }
  if (refNames.has('__bakeDocument')) out.push(...documentEventIssues(program, isDead));
  return out;
}
