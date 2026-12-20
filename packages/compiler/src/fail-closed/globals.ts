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
  pageElementIssues,
  timerStringIssues,
} from './api-rules.ts';
import { computedStyleIssues, dialogIssues, documentEventIssues, visualViewportEventIssues } from './globals-rules.ts';
import { freeReferences, type FreeReference } from './scope.ts';
import { SUPPORT } from './support.ts';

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

export function globalUsage(programs: any[], include?: (ref: FreeReference, chunk: number) => boolean) {
  const bundles = new Set<string>();
  const names = new Set<string>();
  for (const [i, program] of programs.entries()) {
    for (const ref of freeReferences(program)) {
      const bundle = bundleByGlobal.get(ref.name);
      if (!bundle || (include && !include(ref, i))) continue;
      bundles.add(bundle);
      names.add(ref.name);
    }
  }
  return { bundles, names };
}

/**
 * Single-pass capability scanner for native bundle Pass 1: computes `elementApi`, `pageElements`,
 * `popover`, `viewRef`, `visibility`, `customProperties`, and `globalUsage` in one `freeReferences`
 * + one `walkAst` per chunk instead of seven separate full-bundle AST traversals.
 */
export function scanBundleCapabilities(
  programs: any[],
  include?: (ref: FreeReference, chunk: number) => boolean,
) {
  const bundles = new Set<string>();
  const names = new Set<string>();
  let elementApi = false;
  let pageElements = false;
  let popover = false;
  let viewRef = false;
  let visibility = false;
  let customProperties = false;

  for (let i = 0; i < programs.length; i++) {
    const program = programs[i];
    for (const ref of freeReferences(program)) {
      const rname = ref.name;
      if (rname === '__bakePageHtml' || rname === '__bakePageBody') pageElements = true;
      else if (rname === 'getComputedStyle' || rname === '__bakeActiveElement') elementApi = true;
      else if (rname === '__bakeDocument') visibility = true;
      const bundle = bundleByGlobal.get(rname);
      if (bundle && (!include || include(ref, i))) {
        bundles.add(bundle);
        names.add(rname);
      }
    }
    if (elementApi && popover && viewRef && customProperties) continue;
    walkAst(program, (n) => {
      if (n.type === 'MemberExpression' && !n.computed && n.property?.type === 'Identifier') {
        const m = n.property.name;
        if (!elementApi && ELEMENT_API_MEMBERS.has(m)) elementApi = true;
        if (!popover && POPOVER_MEMBERS.has(m)) popover = true;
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

  return {
    elementApi,
    pageElements,
    popover,
    viewRef,
    visibility,
    customProperties,
    usage: { bundles, names },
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

/** The Popover and `<dialog>` APIs' members on element handles (host-runtime.js): in the bundle
 *  only when it names one. */
export const POPOVER_MEMBERS = new Set([
  'showPopover',
  'hidePopover',
  'togglePopover',
  'showModal',
  'close',
  'requestClose',
  'returnValue',
]);

/** Whether a bundle calls (or reads) a Popover API member of an element handle. */
export function usesPopover(program: any): boolean {
  let found = false;
  walkAst(program, (n) => {
    if (
      !found &&
      n.type === 'MemberExpression' &&
      !n.computed &&
      n.property.type === 'Identifier' &&
      POPOVER_MEMBERS.has(n.property.name)
    )
      found = true;
  });
  return found;
}

/** Enable native View refs when the bundle names one of these methods. */
export const VIEW_REF_MEMBERS = new Set(['setTransform', 'setOpacity']);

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

/** Whether a bundle names document.documentElement or document.body (`bake build` rewrites them to
 *  __bakePageHtml / __bakePageBody). `bake build` then includes page-elements.js. */
export function usesPageElements(program: any): boolean {
  return freeReferences(program).some((r) => r.name === '__bakePageHtml' || r.name === '__bakePageBody');
}

export function globalAllowed(name: string): boolean {
  const g = SUPPORT.globals;
  return (
    g.hermes.includes(name) ||
    runtimeGlobals.includes(name) ||
    g.runtimePrefixes.some((p: string) => name.startsWith(p))
  );
}

/** Global findings of a program: [{ id, subject, message, start }]. Intl is the Intl lint's. */
export function globalIssues(
  program: any,
  renderer = 'octane',
  predeclared?: Iterable<string>,
  outRefs?: FreeReference[],
): any[] {
  const g = SUPPORT.globals;
  const out: any[] = keyboardIssues(program);
  const dead = deadBranches(program);
  const deadRanges: [number, number][] = dead.size ? [...dead].map((d) => [d.start, d.end]) : [];
  const isDead = (pos: number): boolean => deadRanges.some(([a, b]) => pos >= a && pos < b);
  const scopes = new WeakMap<any, Set<string> | undefined>();
  const guardedPaths = new WeakMap<any, Set<string>>();
  const refs = freeReferences(program, undefined, scopes, guardedPaths, predeclared);
  if (outRefs) outRefs.push(...refs);
  const refNames = new Set<string>();
  for (const r of refs) {
    refNames.add(r.name);
    if (isDead(r.node.start)) continue;
    if (r.guarded || r.name === 'Intl' || globalAllowed(r.name)) continue;
    const e = g.unsupported[r.name];
    const entry = typeof e?.instead === 'object' ? { ...e, instead: e.instead[renderer] } : e;
    const what = r.member ? `globalThis.${r.name}` : `the global \`${r.name}\``;
    out.push({
      ...issue(
        e ? `global-${r.name}` : 'global-unknown',
        r.name,
        what,
        entry,
        'the native runtime does not define it',
        'guard it with typeof, or branch on import.meta.env.BAKE_TARGET',
      ),
      start: r.node.start,
    });
  }
  if (refNames.has('getComputedStyle')) out.push(...computedStyleIssues(program, dead, refs));
  out.push(...globalMemberIssues(program, dead, refs, scopes, guardedPaths));
  if (refNames.has('__bakePageHtml') || refNames.has('__bakePageBody')) {
    out.push(...pageElementIssues(program, dead, scopes, guardedPaths));
  }
  if (refNames.has('setTimeout') || refNames.has('setInterval')) out.push(...timerStringIssues(program, dead, refs));
  if (refNames.has('FormData')) out.push(...formDataArgIssues(program, dead, refs));
  out.push(...fetchAndBodyIssues(program, dead, refs, scopes));
  out.push(...apiEventListenerIssues(program, dead, refs, scopes));
  if (refNames.has('__bakeActiveElement')) out.push(...elementRefIssues(program, dead, [], scopes, guardedPaths));
  if (refNames.has('alert') || refNames.has('confirm') || refNames.has('prompt')) {
    out.push(...dialogIssues(program, isDead, refs));
  }
  if (refNames.has('__bakeDocument')) out.push(...documentEventIssues(program, isDead));
  if (refNames.has('visualViewport')) out.push(...visualViewportEventIssues(program, isDead, refs));
  return out;
}
