// Global usage detection, runtime global allow-list, element API detection, and globalIssues.
import { issue } from '@bake-native/core/host';
import { walkAst } from './ast-utils.ts';
import { deadBranches } from './dead-branches.ts';
import {
  computedStyleIssues,
  cryptoIssues,
  dialogIssues,
  documentEventIssues,
  visualViewportEventIssues,
} from './globals-rules.ts';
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
export function globalIssues(program: any, renderer = 'octane'): any[] {
  const g = SUPPORT.globals;
  const out: any[] = [];
  const dead = deadBranches(program);
  const deadRanges: [number, number][] = [...dead].map((d) => [d.start, d.end]);
  const isDead = (pos: number): boolean => deadRanges.some(([a, b]) => pos >= a && pos < b);
  for (const r of freeReferences(program)) {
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
  out.push(...computedStyleIssues(program, dead));
  out.push(...cryptoIssues(program, isDead));
  out.push(...dialogIssues(program, isDead));
  out.push(...documentEventIssues(program, isDead));
  out.push(...visualViewportEventIssues(program, isDead));
  // console.* beyond what the native bridge installs.
  const walk = (node: any): void => {
    if (!node || typeof node.type !== 'string' || dead.has(node)) return;
    if (
      node.type === 'MemberExpression' &&
      !node.computed &&
      node.object.type === 'Identifier' &&
      node.object.name === 'console' &&
      !g.console.includes(node.property.name)
    ) {
      out.push({
        ...issue(
          'global-console',
          `console.${node.property.name}`,
          `console.${node.property.name}`,
          null,
          `the native console has only ${g.console.join(', ')}`,
          'console.log',
        ),
        start: node.property.start,
      });
    }
    for (const k in node) {
      if (k === 'type' || k === 'start' || k === 'end') continue;
      const v = node[k];
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v.type === 'string') walk(v);
    }
  };
  walk(program);
  return out;
}
