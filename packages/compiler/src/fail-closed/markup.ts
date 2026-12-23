// Bundle markup analysis: host plans, root prop params, scroll writes, row record styles, and markupIssues.
import { CUSTOM_TYPE, CUSTOM_VIEW_POINTS, issue } from '@bake-native/core/host';
import type { PostcssLoader } from '../list-layout.ts';
import { elementRefIssues } from './api-rules.ts';
import {
  FUNCTION_TYPES,
  isPlanCall,
  isPropsCall,
  isSignalHandleInit,
  lit,
  styleCss,
  value,
  walkAst,
} from './ast-utils.ts';
import { deadBranches, walkLive } from './dead-branches.ts';
import type { HostProp, HostProps } from './host-handler-props.ts';
import { hostStyleChecks } from './host-styles.ts';
import { inlineStyleIssues } from './inline-styles.ts';
import { alternatives, bindings, type CallRules, referencedStyles } from './source-bindings.ts';
import { listIssues } from './list.ts';
import { octanePrimitiveIssues } from './octane-primitives.ts';
import { freeReferences } from './scope.ts';
import { nativeMarkupIssues, SUPPORT, svgCssIssues, VIEW_ELEMENTS } from './support.ts';
import { targetSides } from './target-sides.ts';

function emittedName(node: any): string | undefined {
  return node?.type === 'MemberExpression' ? node.property?.name : node?.name;
}

function canvasId(node: any): boolean {
  return (
    Number(lit(node)) === CUSTOM_TYPE.Canvas ||
    (node?.type === 'MemberExpression' &&
      node.property?.name === 'Canvas' &&
      /^CUSTOM_TYPE(?:\$\d+)?$/.test(emittedName(node.object) ?? ''))
  );
}

/** An ID that only an app-registered view has: a number from 100, or the ID made from the view's name. */
function appViewId(node: any): boolean {
  return (
    Number(lit(node)) >= 100 ||
    (node?.type === 'CallExpression' && /^customViewTypeId(?:\$\d+)?$/.test(emittedName(node.callee) ?? ''))
  );
}

const customViewPointsIssue = (start: number) => {
  const { what, why, instead } = CUSTOM_VIEW_POINTS;
  return { ...issue('custom-view-points', 'points', what, null, why, instead), start };
};

/** The props of a custom view's call. React JSX and Octane component calls carry them in different forms. */
function customCallProps(node: any): Map<any, any> | null {
  if (node.type !== 'CallExpression') return null;
  const args = node.arguments;
  const offset = lit(args[0]) === 'native' ? 1 : 0;
  const view = args[offset];
  if (lit(view) !== 'bake-custom' && !/^CustomView(?:\$\d+)?$/.test(emittedName(view) ?? '')) return null;
  const props = args[offset + 1];
  if (isPropsCall(props)) {
    return new Map(props.arguments[0].elements.map(({ elements: [, key, val] }: any) => [lit(key), val]));
  }
  if (props?.type !== 'ObjectExpression') return null;
  return new Map(props.properties.map((p: any) => [p.key?.name ?? lit(p.key), p.value]));
}

function checkCustomCall(node: any, views: Set<string>, out: any[]): void {
  const props = customCallProps(node);
  if (!props) return;
  if (canvasId(props.get('customTypeId'))) views.add('canvas');
  if (props.has('points') && appViewId(props.get('customTypeId'))) out.push(customViewPointsIssue(node.start));
}

/**
 * The root component's props as its first parameter declares them: the `App` function whose
 * position `inRoot(start)` says is in src/App.tsrx. `{ keys: [{ name, hasDefault, start }],
 * whole }`: the destructured keys (and whether each has a default), `whole` when the parameter
 * is one name (`App(props)`, read key by key) or a rest element; null when there is no such
 * function or it takes nothing.
 */
export function rootPropParams(
  program: any,
  inRoot: (start: number) => boolean,
): { keys: { name: string; hasDefault: boolean; start: number }[]; whole: boolean; start?: number } | null {
  let found: { keys: { name: string; hasDefault: boolean; start: number }[]; whole: boolean; start?: number } | null =
    null;
  walkAst(program, (n) => {
    if (
      found ||
      !(n.type === 'FunctionDeclaration' || n.type === 'FunctionExpression') ||
      n.id?.name !== 'App' ||
      !inRoot(n.start)
    )
      return;
    const p = n.params[0];
    if (!p) return void (found = { keys: [], whole: false });
    const pattern = p.type === 'AssignmentPattern' ? p.left : p;
    if (pattern.type !== 'ObjectPattern') return void (found = { keys: [], whole: true, start: p.start });
    const keys: { name: string; hasDefault: boolean; start: number }[] = [];
    let whole = false;
    for (const prop of pattern.properties) {
      if (prop.type === 'RestElement') {
        whole = true;
        continue;
      }
      const name = prop.key?.name ?? prop.key?.value;
      if (typeof name !== 'string') continue;
      keys.push({ name, hasDefault: prop.value?.type === 'AssignmentPattern', start: prop.start });
    }
    found = { keys, whole };
  });
  return found;
}

/** Scroll offsets are read-only on native element handles. Resolve known JSX refs and const aliases. */
function elementScrollWrites(program: any, dead: Set<any>, hostRefs: any[]): any[] {
  if (!hostRefs.length) return [];
  const writes: any[] = [];
  const consts: any[] = [];
  const property = (n: any): any => (n.computed ? lit(n.property) : n.property.name);
  const visitTarget = (n: any): void => {
    if (!n) return;
    if (n.type === 'MemberExpression') {
      if (['scrollLeft', 'scrollTop'].includes(property(n))) writes.push(n);
    } else if (n.type === 'ArrayPattern') n.elements.forEach(visitTarget);
    else if (n.type === 'ObjectPattern') n.properties.forEach((p: any) => visitTarget(p.value ?? p.argument));
    else if (n.type === 'RestElement') visitTarget(n.argument);
    else if (n.type === 'AssignmentPattern') visitTarget(n.left);
  };
  walkLive(
    program,
    (n, parent) => {
      if (n.type === 'AssignmentExpression' || n.type === 'ForOfStatement' || n.type === 'ForInStatement')
        visitTarget(n.left);
      if (n.type === 'UpdateExpression') visitTarget(n.argument);
      if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier' && parent?.kind === 'const') consts.push(n);
    },
    dead,
  );
  if (!writes.length) return [];

  const scopes = new WeakMap<any, Set<string> | undefined>();
  freeReferences(program, undefined, scopes);
  const bindings = new Map<Set<string>, Map<string, any>>();
  for (const { id, init } of consts) {
    const scope = scopes.get(id);
    if (!scope) continue;
    if (!bindings.has(scope)) bindings.set(scope, new Map());
    bindings.get(scope)!.set(id.name, init);
  }
  const refs = new Map<Set<string>, Set<string>>();
  for (const id of hostRefs) {
    if (id?.type !== 'Identifier') continue;
    const scope = scopes.get(id);
    if (!scope) continue;
    if (!refs.has(scope)) refs.set(scope, new Set());
    refs.get(scope)!.add(id.name);
  }
  const isElement = (receiver: any): boolean => {
    const seen = new Set<any>();
    while (receiver?.type === 'Identifier' && !seen.has(receiver)) {
      seen.add(receiver);
      const s = scopes.get(receiver);
      receiver = s ? bindings.get(s)?.get(receiver.name) : undefined;
    }
    if (receiver?.type === 'ChainExpression') receiver = receiver.expression;
    const objScope =
      receiver?.type === 'MemberExpression' && receiver.object.type === 'Identifier'
        ? scopes.get(receiver.object)
        : undefined;
    return (
      receiver?.type === 'MemberExpression' &&
      property(receiver) === 'current' &&
      receiver.object.type === 'Identifier' &&
      Boolean(objScope && refs.get(objScope)?.has(receiver.object.name))
    );
  };
  return writes
    .filter((n) => isElement(n.object))
    .map((n) => {
      const name = property(n);
      return {
        ...issue(
          'element-scroll-write',
          name,
          `assigning to an element's \`${name}\``,
          null,
          'native element handles expose scroll offsets as read-only',
          'read the offset or keep the assignment in a web-only branch on import.meta.env.BAKE_TARGET',
        ),
        start: n.property.start,
      };
    });
}

// Search in assignment order from the end. A spread or an unknown computed key can
// replace an earlier value, so the build cannot attribute that literal to the host.
function lastRowField(record: any, name: string): any {
  for (let i = record.properties.length - 1; i >= 0; i--) {
    const field = record.properties[i];
    if (field.type !== 'Property') return;
    const key = field.computed ? lit(field.key) : (field.key.name ?? lit(field.key));
    if (key === undefined) return;
    if (String(key) === name) return field.value;
  }
}

// A compiled @for can read a style from a record in a locally constructed row array.
// Follow the row parameter to the array and the literal records passed into it.
function rowRecordStyles(component: any, possibleLoops: Set<any>, dead: Set<any>, members: WeakMap<any, any[]>): void {
  const body = component.arguments[1]?.body;
  if (!body) return;
  const walkBody = (bodyNode: any, visit: (n: any) => void): void =>
    walkLive(
      bodyNode,
      (n) => {
        if (FUNCTION_TYPES.has(n.type) || n.type === 'ClassBody') return false;
        visit(n);
      },
      dead,
    );
  const scopes = new WeakMap<any, Set<string> | undefined>();
  freeReferences(component, undefined, scopes);
  const locals = new Map<
    Set<string>,
    Map<string, { initial?: any; assignments: any[]; items: any[]; otherUse?: boolean }>
  >();
  const binding = (id: any) => {
    if (id?.type !== 'Identifier') return;
    const scope = scopes.get(id);
    if (!scope) return;
    if (!locals.has(scope)) locals.set(scope, new Map());
    const names = locals.get(scope)!;
    if (!names.has(id.name)) names.set(id.name, { assignments: [], items: [] });
    return names.get(id.name);
  };
  const loops: any[] = [];
  walkBody(body, (n) => {
    if (possibleLoops.has(n)) loops.push(n);
    const variable = n.type === 'VariableDeclarator';
    if (variable || (n.type === 'AssignmentExpression' && n.operator === '=')) {
      const source = variable ? n.init : n.right;
      const local = binding(variable ? n.id : n.left);
      if (local) {
        if (variable) local.initial = source;
        else local.assignments.push(source);
        if (source?.type === 'ArrayExpression') local.items.push(...source.elements);
      }
    }
    if (n.type === 'CallExpression' && n.callee.type === 'MemberExpression') {
      const receiver = binding(n.callee.object);
      if (receiver) {
        if (!n.callee.computed && n.callee.property.name === 'push') receiver.items.push(...n.arguments);
        else receiver.otherUse = true;
      }
    }
    if (n.type === 'AssignmentExpression' && n.left.type === 'MemberExpression') {
      const receiver = binding(n.left.object);
      if (receiver) receiver.otherUse = true;
    }
  });
  for (const loop of loops) {
    const render = loop.arguments[2];
    const row = binding(render?.params?.[0]);
    const source = binding(loop.arguments[0]);
    if (!row || source?.initial?.type !== 'ArrayExpression' || source.assignments.length || source.otherUse) continue;
    const records: any[] = [];
    for (const item of source.items) {
      if (!item || item.start >= loop.start) continue;
      if (item.type === 'ObjectExpression') {
        records.push(item);
        continue;
      }
      const local = binding(item);
      if (!local || local.otherUse) continue;
      const assigned = local.assignments.filter((val) => val.start < item.start);
      if (assigned.length === 0 && local.initial?.type === 'ObjectExpression') records.push(local.initial);
      if (
        assigned.length === 1 &&
        local.initial?.type !== 'ObjectExpression' &&
        assigned[0].type === 'ObjectExpression'
      )
        records.push(assigned[0]);
    }
    if (!records.length) continue;
    walkBody(render.body, (n) => {
      if (n.type !== 'MemberExpression' || n.computed || binding(n.object) !== row) return;
      const hits: any[] = [];
      for (const record of records) {
        const fieldVal = lastRowField(record, n.property.name);
        if (fieldVal?.type === 'ObjectExpression') hits.push(fieldVal);
      }
      if (hits.length) members.set(n, hits);
    });
  }
}

/** `StyleSheet` of @bake-native/octane in the bundle, which may have renamed it. */
const styleSheetMethod = (call: any): string | undefined =>
  /^StyleSheet(?:\$\d+)?$/.test(call.callee.object?.name ?? '') ? call.callee.property.name : undefined;

const styleSheetCalls: CallRules = {
  expand: (call, choices) =>
    ['flatten', 'compose'].includes(styleSheetMethod(call) ?? '') ? call.arguments.flatMap(choices) : undefined,
  object: (call) => (styleSheetMethod(call) === 'create' ? call.arguments[0] : undefined),
};

/** BakeNative's `Platform` in a bundle: the object of that name whose `OS` is a getter. */
const isBundledPlatform = (node: any, scope: any): boolean =>
  node.type === 'Identifier' &&
  /^Platform(?:\$\d+)?$/.test(node.name) &&
  !!scope
    .at(node)
    .values.get(node.name)
    ?.properties?.some((p: any) => p.kind === 'get' && p.key.name === 'OS');

/**
 * Markup findings of a native bundle: every host plan the bundle still references, with the
 * slot values of its uses. Returns { issues: [{..., start}], styles: [{ css, start }], events: Set, views: Set }.
 */
export function markupIssues(
  program: any,
  target: string,
  opts?: { code?: string; renderer?: string; postcss?: PostcssLoader },
): { issues: any[]; styles: { css: string; start: number }[]; events: Set<string>; views: Set<string> } {
  const code = opts?.code;
  const hasScrollWrite = !code || code.includes('scrollTop') || code.includes('scrollLeft');
  const hasBakeList = !code || code.includes('bake-list');
  const views = new Set<string>();
  if (opts?.renderer === 'react') {
    const out: any[] = [];
    const hasCustom = !code || code.includes('customTypeId');
    const dead = hasScrollWrite || hasCustom ? deadBranches(program) : new Set<any>();
    if (hasCustom)
      walkLive(
        program,
        (n) => {
          checkCustomCall(n, views, out);
        },
        dead,
      );
    if (hasScrollWrite) out.push(...elementScrollWrites(program, dead, []));
    if (hasBakeList) out.push(...listIssues(program));
    return { issues: out, styles: [], events: new Set<string>(), views };
  }
  const plans = new Map<string, { plan: any; node: any }>();
  const uses = new Map<string, any[]>();
  const refs = new Map<string, number>();
  const out: any[] = [],
    styles: { css: string; start: number }[] = [],
    events = new Set<string>();
  const viewPlans: [string, string][] = [];
  const sheets: string[] = [];
  const hostRefs: any[] = [];
  const hostBindings: HostProps[] = [];
  const components = new Map<string, Map<string, number>>();
  const componentProps = new Set<any>();
  const rowMembers = new WeakMap<any, any[]>();
  let scope: any;
  /** The names of the bundle, read only when a style uses one. */
  const allNames = () =>
    (scope ??= bindings(program, {
      bundled: true,
      sides: (root) => targetSides(root, { target, isPlatform: isBundledPlatform }),
    }));
  const names = { at: (node: any) => allNames().at(node), sides: (choice: any) => allNames().sides(choice) };
  const follow = (expr: any, expandArrays = true): any[] =>
    alternatives(expr, names, { calls: styleSheetCalls, expandArrays });
  const reading = { resolve: (expr: any): any[] => follow(expr, false), sides: names.sides };
  // A style object used by several elements is one place in the source: it is read and reported once.
  const cssOf = new Map<any, string | null>();
  const reported = new Set<string>();
  const once = (key: string): boolean => !reported.has(key) && !!reported.add(key);
  const addStyle = (slot: any): void => {
    const values = rowMembers.get(slot) ?? [slot];
    // The value itself, and each style it reaches by name: a finding then points to that object.
    for (const val of values.flatMap((v) => [v, ...referencedStyles(v, follow, names.sides)])) {
      if (!cssOf.has(val)) cssOf.set(val, styleCss(val, reading));
      const css = cssOf.get(val);
      if (css) styles.push({ css, start: val.start });
    }
  };
  const checkInlineStyle = (slot: any, tag: string, nth = 0, inSvg = false): void => {
    if (target === 'web' || inSvg || tag === 'svg' || SUPPORT.elements.supported[tag]?.svg) return;
    for (const val of rowMembers.get(slot) ?? [slot]) {
      for (const finding of inlineStyleIssues(val, reading)) {
        // A style reached by name has its own place in the source. One in the slot is looked up from its element.
        const byName = finding.start < val.start || finding.start >= val.end;
        if (!byName) out.push({ ...finding, tag, nth });
        else if (once(`${finding.start}:${finding.id}:${finding.subject}`)) out.push(finding);
      }
    }
  };
  const inits = new Map<string, any>();
  const dead = deadBranches(program);
  walkLive(
    program,
    (n, parent) => {
      checkCustomCall(n, views, out);
      if (opts?.postcss && n.type === 'CallExpression' && /^registerUniversalStyles(?:\$\d+)?$/.test(n.callee.name)) {
        const registered = value(n.arguments[1]);
        if (Array.isArray(registered)) {
          for (const sheet of registered) if (typeof sheet?.css === 'string') sheets.push(sheet.css);
        }
      }
      if (
        n.type === 'VariableDeclarator' &&
        n.id.type === 'Identifier' &&
        n.init?.type === 'CallExpression' &&
        n.init.callee?.type === 'Identifier' &&
        /defineUniversalComponent/.test(n.init.callee.name)
      ) {
        const inner = new Map<string, number>();
        const loops = new Set<any>();
        walkLive(
          n.init,
          (m, p) => {
            if (
              m.type === 'CallExpression' &&
              m.callee.type === 'Identifier' &&
              /^universalFor(?:\$\d+)?$/.test(m.callee.name)
            )
              loops.add(m);
            if (m.type === 'Identifier' && !(p?.type === 'MemberExpression' && p.property === m && !p.computed))
              inner.set(m.name, (inner.get(m.name) ?? 0) + 1);
          },
          dead,
        );
        if (loops.size) rowRecordStyles(n.init, loops, dead, rowMembers);
        components.set(n.id.name, inner);
      }
      if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier' && isPlanCall(n.init)) {
        const plan = value(n.init.arguments[1]);
        if (plan) plans.set(n.id.name, { plan, node: n.init.arguments[1] });
      }
      if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier' && n.init) inits.set(n.id.name, n.init);
      if (
        n.type === 'Identifier' &&
        !(parent?.type === 'VariableDeclarator' && parent.id === n) &&
        !(parent?.type === 'MemberExpression' && parent.property === n && !parent.computed)
      ) {
        refs.set(n.name, (refs.get(n.name) ?? 0) + 1);
      }
      if (
        n.type === 'CallExpression' &&
        n.arguments.length >= 2 &&
        n.arguments[0]?.type === 'Identifier' &&
        n.arguments[1]?.type === 'ArrayExpression'
      ) {
        const list = uses.get(n.arguments[0].name) ?? [];
        list.push(n.arguments[1]);
        uses.set(n.arguments[0].name, list);
      }
      if (
        n.type === 'CallExpression' &&
        lit(n.arguments[0]) === 'native' &&
        n.arguments.length === 3 &&
        !isPlanCall(n)
      ) {
        if (isPropsCall(n.arguments[2])) componentProps.add(n.arguments[2]);
        const tag = lit(n.arguments[1]);
        if (typeof tag === 'string') {
          const keys: [any, null][] =
            n.arguments[2]?.type === 'ObjectExpression'
              ? n.arguments[2].properties
                  .filter((p: any) => p.type === 'Property' && !p.computed)
                  .map((p: any): [any, null] => [p.key.name ?? p.key.value, null])
              : [];
          const marked = keys.filter(([k]) => k === 'data-bake-view');
          if ((marked.length && tag.startsWith('bake-')) || VIEW_ELEMENTS.has(tag) || tag === 'bake-image')
            views.add(tag);
          for (const i of nativeMarkupIssues(tag, marked, [], target)) out.push({ ...i, start: n.arguments[1].start });
        }
      }
    },
    dead,
  );
  const checkStyles = hostStyleChecks(sheets, opts?.postcss);
  for (const [name, { plan, node }] of plans) {
    if (!refs.get(name)) continue;
    const values = uses.get(name) ?? [];
    const ordinal = new Map<string, number>();
    const visitHost = (h: any, inSvg = false, inText = false): void => {
      if (!h || typeof h !== 'object') return;
      if (Array.isArray(h)) {
        h.forEach((c) => visitHost(c, inSvg, inText));
        return;
      }
      if (h.kind === 'host') {
        const custom = h.type === 'bake-custom';
        if (custom && Number(h.props?.customTypeId) === CUSTOM_TYPE.Canvas) viewPlans.push([name, 'canvas']);
        let appView = custom && Number(h.props?.customTypeId) >= 100;
        if (h.type === 'bake-image') views.add(h.type);
        const hostStyles = styles.length;
        const nth = ordinal.get(h.type) ?? 0;
        ordinal.set(h.type, nth + 1);
        const props: [string, string | null][] = Object.entries(h.props ?? {}).map(([k, v]) => [
          k,
          typeof v === 'string' ? v : null,
        ]);
        const handlers: string[] = [];
        const bindingProps = new Map<any, HostProp[]>();
        function record(v: any, prop: HostProp): void {
          if (!bindingProps.has(v)) bindingProps.set(v, []);
          bindingProps.get(v)!.push(prop);
        }
        for (const [k, slot] of h.bindings ?? []) {
          if (k === 'ref') {
            for (const v of values) {
              hostRefs.push(v.elements[slot]);
              record(v, { name: k, value: v.elements[slot] });
            }
          }
          if (/^on[A-Z]/.test(k)) {
            handlers.push(k);
            for (const v of values) {
              const handler = v.elements[slot];
              record(v, { name: k, value: handler });
              if (handler?.type === 'Identifier' && isSignalHandleInit(inits.get(handler.name))) {
                out.push({
                  ...issue(
                    'event-signal-handle',
                    k,
                    `a signal handle as \`${k}\` on <${h.type}>`,
                    null,
                    'signal handles bind ordinary props, which a write updates, and an event handler is not one',
                    `a function that reads it, such as ${k}={(event) => ${handler.name}.get()(event)}`,
                  ),
                  start: handler.start,
                });
              }
            }
            continue;
          }
          const vals = values.map((v) => v.elements[slot]);
          if (custom && k === 'customTypeId') {
            if (vals.some(canvasId)) viewPlans.push([name, 'canvas']);
            appView ||= vals.some(appViewId);
          }
          const same = vals.length && vals.every((v) => typeof lit(v) === 'string' && lit(v) === lit(vals[0]));
          props.push([k, same ? lit(vals[0]) : null]);
          if (k === 'style') {
            vals.forEach((slot) => {
              addStyle(slot);
              checkInlineStyle(slot, h.type, nth, inSvg);
            });
          }
        }
        if (typeof h.propsSlot === 'number') {
          for (const v of values) {
            const call = v.elements[h.propsSlot];
            if (!isPropsCall(call) || componentProps.has(call)) continue;
            for (const e of call.arguments[0].elements) {
              const [op, k, val] = e.elements;
              if (lit(op) === 'spread') {
                record(v, { value: val });
                const obj = val?.type === 'ObjectExpression' ? val : null;
                if (!obj) {
                  out.push({
                    ...issue(
                      'markup-spread',
                      'spread',
                      `a spread of props onto <${h.type}>`,
                      null,
                      'its keys are not known at build time, so they cannot be checked',
                      'pass the props one by one',
                    ),
                    start: e.start,
                  });
                  continue;
                }
                for (const p of obj.properties) {
                  if (p.type !== 'Property' || p.computed) continue;
                  const name = p.key.name ?? lit(p.key);
                  props.push([name, typeof lit(p.value) === 'string' ? lit(p.value) : null]);
                  if (name === 'style') {
                    addStyle(p.value);
                    checkInlineStyle(p.value, h.type, nth, inSvg);
                  }
                }
                continue;
              }
              const key = lit(k);
              if (custom && key === 'customTypeId') {
                if (canvasId(val)) viewPlans.push([name, 'canvas']);
                appView ||= appViewId(val);
              }
              if (typeof key !== 'string') continue;
              if (/^on[A-Z]/.test(key)) {
                handlers.push(key);
                record(v, { name: key, value: val });
              } else {
                if (key === 'ref') record(v, { name: key, value: val });
                props.push([key, typeof lit(val) === 'string' ? lit(val) : null]);
              }
              if (key === 'style') {
                addStyle(val);
                checkInlineStyle(val, h.type, nth, inSvg);
              }
            }
          }
        }
        for (const attrs of bindingProps.values()) hostBindings.push({ attrs });
        const typeProp = node.properties.find((p: any) => (p.key.name ?? p.key.value) === 'type');
        const at = values[0]?.start ?? typeProp?.start ?? node.start;
        const seen = new Set<string>();
        if ((h.type.startsWith('bake-') && props.some(([k]) => k === 'data-bake-view')) || VIEW_ELEMENTS.has(h.type))
          viewPlans.push([name, h.type]);
        for (const handlerName of handlers) {
          const e = SUPPORT.events.supported[handlerName]?.event;
          if (e) events.add(e);
        }
        const findings = nativeMarkupIssues(h.type, props, handlers, target, inSvg);
        findings.push(...checkStyles(h.type, props, inSvg, inText));
        if (appView && props.some(([k]) => k === 'points')) findings.push(customViewPointsIssue(at));
        for (const i of findings) {
          const k = `${i.id}:${i.subject}`;
          if (!seen.has(k)) {
            seen.add(k);
            out.push({ ...i, start: at, tag: h.type, nth });
          }
        }
        if (h.props?.style) {
          const css = typeof h.props.style === 'string' ? `x { ${h.props.style} }` : null;
          if (css) styles.push({ css, start: at });
          if (typeof h.props.style === 'string') {
            checkInlineStyle({ type: 'Literal', value: h.props.style, start: at }, h.type, nth, inSvg);
          }
        }
        if (inSvg) {
          for (const { css, start } of styles.slice(hostStyles)) {
            for (const i of svgCssIssues(css, h.type)) {
              const k = `${i.id}:${i.subject}`;
              if (!seen.has(k)) {
                seen.add(k);
                out.push({ ...i, start, tag: h.type, nth });
              }
            }
          }
        }
      }
      const under = inSvg || (h.kind === 'host' && h.type === 'svg');
      const text = h.kind === 'host' ? h.type === 'bake-text' : inText;
      for (const v of Object.values(h)) if (v && typeof v === 'object') visitHost(v, under, text);
    };
    visitHost(plan);
  }
  const used = (name: string): boolean => (refs.get(name) ?? 0) - (components.get(name)?.get(name) ?? 0) > 0;
  for (const [plan, tag] of viewPlans) {
    let inside = 0,
      live = false;
    for (const [comp, ids] of components) {
      const c = ids.get(plan) ?? 0;
      if (!c) continue;
      inside += c;
      if (used(comp)) live = true;
    }
    if (live || (refs.get(plan) ?? 0) > inside) views.add(tag);
  }
  out.push(
    ...(hasScrollWrite ? elementScrollWrites(program, dead, hostRefs) : []),
    ...(hostBindings.length ? elementRefIssues(program, dead, [], undefined, undefined, hostBindings) : []),
    ...(hasBakeList ? listIssues(program) : []),
    ...octanePrimitiveIssues(program, dead, addStyle, (slot, tag) => checkInlineStyle(slot, tag, 0, false)),
  );
  return { issues: out, styles: styles.filter(({ css, start }) => once(`${start}:${css}`)), events, views };
}
