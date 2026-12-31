// Where a value goes that may be missing: into a variable that is written once, out of a function as its result, or
// into a parameter. The scope walk records every step; the questions are answered when the whole program is read.
import { FUNCTION_TYPES } from './ast-utils.ts';
import { staticPropName, unwrapExpr } from './guards.ts';
import { PROVED_BY, proves } from './questions.ts';

/** What is known to exist at a place: the tests around it, innermost first. */
export interface Tests {
  features: ReadonlySet<string>;
  outer: Tests | undefined;
}

export function isTestedAt(tests: Tests | undefined, name: string): boolean {
  for (let t = tests; t; t = t.outer) if (proves(t.features, name)) return true;
  return PROVED_BY[name] !== undefined && isTestedAt(tests, PROVED_BY[name]);
}

/**
 * Where a value is kept, by the node that stands for it: the expression a variable holds, a function for its result,
 * or the name of a parameter.
 */
export type Keeper = any;

/** A use that no test protects. */
export interface Use {
  node: any;
  parent?: any;
  /** The function that handed the value on, when one did. */
  from?: { name: string; how: 'result' | 'argument' };
  /** Not every use of the value can be seen from here on. */
  unknown?: boolean;
}

interface Step {
  node: any;
  parent: any;
  tests: Tests | undefined;
  to: Keeper | undefined;
}

/** The expressions with a value that can be followed, out of those that an expression can have. */
function outcomes(expr: any, out: any[] = []): any[] {
  const n = unwrapExpr(expr);
  if (n?.type === 'ConditionalExpression') outcomes(n.alternate, outcomes(n.consequent, out));
  else if (n?.type === 'LogicalExpression') outcomes(n.right, out);
  else if (n?.type === 'SequenceExpression') outcomes(n.expressions.at(-1), out);
  else if (n?.type === 'MemberExpression' || n?.type === 'Identifier' || n?.type === 'CallExpression') out.push(n);
  return out;
}

export class ValueFlow {
  private readonly handedTo = new Map<any, Keeper>();
  private readonly steps = new Map<Keeper, Step[]>();
  /** Functions with a use that is no plain call, and that use. */
  private readonly escaped = new Map<any, any>();
  /** By the name of a parameter: its function. */
  private readonly functionOf = new Map<any, any>();
  /** By the name of a parameter: what its function is called. */
  private readonly calledAs = new Map<any, string>();
  /** Keepers whose uses are all protected, whatever the value is called. */
  private readonly harmless = new Set<Keeper>();
  private readonly keys = new Map<Keeper, string>();

  /** The value of `expr` goes to `to`. */
  handOn(expr: any, to: Keeper): void {
    for (const node of outcomes(expr)) this.handedTo.set(node, to);
  }
  addParameters(fn: any): void {
    for (const p of fn.params) if (p.type === 'Identifier') this.functionOf.set(p, fn);
  }
  isParameter(node: any): boolean {
    return this.functionOf.has(node);
  }
  /** The arguments of a plain call go to the parameters. `keeps`: whether a parameter holds nothing else. */
  handOnArguments(call: any, fn: any, keeps: (param: any) => boolean): void {
    const count = Math.min(call.arguments.length, fn.params.length);
    for (let i = 0; i < count; i++) {
      const argument = call.arguments[i];
      const param = fn.params[i];
      if (argument.type === 'SpreadElement') return;
      if (param.type !== 'Identifier' || !keeps(param)) continue;
      this.functionOf.set(param, fn);
      this.calledAs.set(param, call.callee.name);
      this.handOn(argument, param);
    }
  }
  target(node: any): Keeper | undefined {
    return this.handedTo.get(node);
  }
  escape(fn: any, use: any): void {
    if (fn && !this.escaped.has(fn)) this.escaped.set(fn, use);
  }
  add(keeper: Keeper, step: Step): void {
    const steps = this.steps.get(keeper);
    if (steps) steps.push(step);
    else this.steps.set(keeper, [step]);
  }
  /** A name for a value whose global is not known yet, for the tests of it. No global has such a name. */
  key(keeper: Keeper): string {
    let key = this.keys.get(keeper);
    if (!key) this.keys.set(keeper, (key = `@${this.keys.size}`));
    return key;
  }

  /** The uses of the global `name` that no test protects, once `keeper` has it. */
  usesOf(keeper: Keeper, name: string): Use[] {
    const out: Use[] = [];
    const done = new Set<Keeper>();
    const open = new Set<Keeper>();
    /** Whether nothing was found, without the help of a test of `name`. */
    const follow = (at: Keeper, before?: Use['from']): boolean => {
      if (done.has(at) || this.harmless.has(at)) return this.harmless.has(at);
      const parameterOf = this.functionOf.get(at);
      const fn = parameterOf ?? (FUNCTION_TYPES.has(at.type) ? at : undefined);
      const from: Use['from'] = parameterOf
        ? { name: this.calledAs.get(at)!, how: 'argument' }
        : fn
          ? { name: '', how: 'result' }
          : before;
      if (open.has(at)) {
        if (fn) out.push({ node: at, from, unknown: true });
        return false;
      }
      const escape = this.escaped.get(fn);
      if (escape) {
        done.add(at);
        out.push({ node: escape, from, unknown: true });
        return false;
      }
      open.add(at);
      let clean = true;
      for (const { node, parent, tests, to } of this.steps.get(at) ?? []) {
        // A function's step is a call of it.
        const here = at === fn ? ({ name: node.callee.name, how: 'result' } as const) : from;
        if (isTestedAt(tests, name)) clean = false;
        else if (to) clean = follow(to, here) && clean;
        else {
          out.push({ node, parent, from: here });
          clean = false;
        }
      }
      open.delete(at);
      done.add(at);
      if (clean) this.harmless.add(at);
      return clean;
    };
    follow(keeper);
    return out;
  }
}

/** An unprotected use with its question: `f()?.add`. */
function withQuestionMark({ node, parent }: Use): string | undefined {
  const text = node.type === 'CallExpression' ? `${node.callee.name}()` : node.type === 'Identifier' ? node.name : '';
  const member = parent?.type === 'MemberExpression' && unwrapExpr(parent.object) === node;
  const name = member && !parent.computed ? staticPropName(parent.property, false) : undefined;
  return text && name ? `${text}?.${name}` : undefined;
}

export interface HandedOnFinding {
  message: string;
  /** Where the value is used; without it the finding stands at the read. */
  start?: number;
}

/** What to tell the author when a function hands on the global: at its unprotected use, or that nobody can see it. */
export function handedOnFinding(
  uses: Use[],
  global: string,
  id: string,
  instead?: string,
): HandedOnFinding | undefined {
  // A variable in the same function has the older message.
  if (!uses.length || uses.some((use) => !use.from)) return;
  const other = instead ? `, or ${instead}` : '';
  const seen = uses.find((use) => !use.unknown);
  if (seen) {
    const { name, how } = seen.from!;
    const handed = how === 'result' ? `\`${name}()\` returns` : `\`${name}()\` is called with`;
    const mark = withQuestionMark(seen);
    const test = `test the ${how === 'result' ? 'result' : 'value'} first`;
    return {
      message: `${handed} \`${global}\`, which is undefined on native targets, and it is used here without a check. Instead: ${mark ? `\`${mark}\`, or ` : ''}${test}${other} (${id}).`,
      start: seen.node.start,
    };
  }
  if (uses[0].from!.how === 'argument') return;
  return {
    message: `This function returns \`${global}\`, which is undefined on native targets, and its callers cannot all be checked here. Instead: return \`${global} ?? null\` and test the result where you use it${other || ', or branch on import.meta.env.BAKE_TARGET'} (${id}).`,
  };
}
