// Octane compiles the body of every template block (@for, @if, a component's children, …) to a
// host plan of its own. The parent plan has a slot where the block stands, and the parent's values
// hold the block's plan. These helpers find the elements around a plan from that nesting.
import { isPlanCall, lit } from './ast-utils.ts';
import { walkLive } from './dead-branches.ts';

/** What the elements around a host mean for its checks. */
export interface Enclosing {
  inSvg: boolean;
  /** Directly inside a text element, so its own text is an inline run. */
  inText: boolean;
}

const ROOT: Enclosing = { inSvg: false, inText: false };

/** The context of the children of the plan node `node`. */
export function inside(node: any, around: Enclosing): Enclosing {
  if (node.kind !== 'host') return around;
  return { inSvg: around.inSvg || node.type === 'svg', inText: node.type === 'bake-text' };
}

/** The plan name and slot values of `universalValue(plan, [...])`, or of the compact
 *  `universalFor(items, key, (item) => [...], …, plan)`. */
export function planUse(node: any): { name: string; values: any } | undefined {
  if (node.type !== 'CallExpression') return;
  const [first, second, render] = node.arguments;
  if (first?.type === 'Identifier' && second?.type === 'ArrayExpression') return { name: first.name, values: second };
  const plan = node.arguments[7];
  if (plan?.type === 'Identifier' && render?.type === 'ArrowFunctionExpression') {
    const values = render.body.type === 'ParenthesizedExpression' ? render.body.expression : render.body;
    if (values.type === 'ArrayExpression') return { name: plan.name, values };
  }
}

/** The context of each child slot of a plan that stands in `around`. */
function childSlots(plan: any, around: Enclosing): Map<number, Enclosing> {
  const slots = new Map<number, Enclosing>();
  const visit = (node: any, context: Enclosing): void => {
    if (node.kind === 'slot') slots.set(node.slot, context);
    for (const child of node.children ?? []) visit(child, inside(node, context));
  };
  visit(plan, around);
  return slots;
}

/**
 * What stands around each plan. A plan is one place in the source, so it has one answer. A plan
 * in no child slot of another plan (the root of a component) stands in nothing.
 */
export function enclosingContexts(
  plans: Map<string, { plan: any }>,
  uses: Map<string, any[]>,
  dead: Set<any>,
): (name: string) => Enclosing {
  const planOf = new Map<any, string>();
  for (const [name, list] of uses) if (plans.has(name)) for (const values of list) planOf.set(values, name);

  // The slot each block's plan stands in, from the parent's values.
  const places = new Map<string, { parent: string; slot: number; passed: boolean }>();
  const find = (value: any, parent: string, slot: number, passed: boolean): void =>
    walkLive(
      value,
      (node) => {
        const name = planOf.get(node);
        if (name !== undefined) {
          places.set(name, { parent, slot, passed });
          return false; // Its values name the blocks inside it.
        }
        if (!passed && isComponentCall(node)) {
          for (const arg of node.arguments) find(arg, parent, slot, true);
          return false;
        }
      },
      dead,
    );
  for (const [values, parent] of planOf) {
    values.elements.forEach((value: any, slot: number) => find(value, parent, slot, false));
  }

  const slots = new Map<string, Map<number, Enclosing>>();
  const contextOf = (name: string): Enclosing => {
    const place = places.get(name);
    if (!place) return ROOT;
    if (!slots.has(place.parent)) {
      slots.set(place.parent, new Map());
      slots.set(place.parent, childSlots(plans.get(place.parent)!.plan, contextOf(place.parent)));
    }
    const context = slots.get(place.parent)!.get(place.slot) ?? ROOT;
    // A component can put its children in a box of its own, so their text may not be inline.
    return place.passed ? { ...context, inText: false } : context;
  };
  return contextOf;
}

const isComponentCall = (node: any): boolean =>
  node.type === 'CallExpression' &&
  node.arguments.length === 3 &&
  lit(node.arguments[0]) === 'native' &&
  !isPlanCall(node);
