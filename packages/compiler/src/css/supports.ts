// @supports condition parser, evaluator, and AST lowering.
import { closing } from './utils.ts';

export interface SupportsCondition {
  unknown?: boolean;
  test?: string;
  not?: SupportsCondition;
  and?: SupportsCondition[];
  or?: SupportsCondition[];
}

class InvalidNegation extends Error {}

/** The condition as a tree: { not }, { and: [] }, { or: [] }, { test: 'prop: value' } or { unknown }. */
export function parseCondition(text: string): SupportsCondition {
  let i = 0;
  const space = () => {
    while (/\s/.test(text[i] ?? '')) i++;
  };
  const word = (w: string): boolean => {
    space();
    if (text.slice(i, i + w.length).toLowerCase() !== w || !/[\s(]/.test(text[i + w.length] ?? '')) return false;
    i += w.length;
    return true;
  };
  function inner(): SupportsCondition {
    space();
    if (text[i] !== '(') {
      // selector(), font-tech(), ...: a function test this build cannot answer.
      const open = text.indexOf('(', i),
        end = open < 0 ? -1 : closing(text, open);
      if (end < 0) throw new Error('unreadable');
      i = end;
      return { unknown: true };
    }
    const end = closing(text, i);
    if (end < 0) throw new Error('unreadable');
    const body = text.slice(i + 1, end - 1).trim();
    i = end;
    if (/^(?:\(|not[\s(])/i.test(body) || !/^-{0,2}[a-z][\w-]*\s*:/i.test(body)) return parseCondition(body);
    return { test: body };
  }
  if (word('not')) {
    const operand = inner();
    space();
    if (i < text.length) throw new InvalidNegation('Unexpected tokens after @supports negation');
    return { not: operand };
  }
  const first = inner(),
    rest: SupportsCondition[] = [];
  let op: 'and' | 'or' | null = null;
  for (;;) {
    const next = word('and') ? 'and' : word('or') ? 'or' : null;
    if (!next) break;
    if (op && op !== next) throw new Error('unreadable');
    op = next;
    rest.push(inner());
  }
  space();
  if (i < text.length) throw new Error('unreadable');
  return op ? ({ [op]: [first, ...rest] } as SupportsCondition) : first;
}

/** The declaration that only the native engine supports. */
const isNative = (test: string): boolean => /^-bake-native\s*:\s*true$/i.test(test);

/** Who a query that asks for the native host and nothing else is for. Brackets around it do not count:
 *  the engine reads it the same way (`native_gate` in supports.rs). */
export function hostOf(params: string): 'native' | 'web' | null {
  let node: SupportsCondition;
  try {
    node = parseCondition(params);
  } catch {
    return null;
  }
  let native = true;
  for (; node.not; node = node.not) native = !native;
  if (node.test === undefined || !isNative(node.test)) return null;
  return native ? 'native' : 'web';
}

export function evaluateCondition(node: SupportsCondition, answers: Map<string, boolean>): boolean {
  if (node.unknown) return false;
  if (node.test !== undefined) return isNative(node.test) || answers.get(node.test) === true;
  if (node.not) return !evaluateCondition(node.not, answers);
  return node.and
    ? node.and.every((n) => evaluateCondition(n, answers))
    : node.or!.some((n) => evaluateCondition(n, answers));
}

function collectTests(node: SupportsCondition, out: Set<string>): void {
  if (node.test !== undefined) {
    if (!isNative(node.test)) out.add(node.test);
  } else for (const child of node.not ? [node.not] : (node.and ?? node.or ?? [])) collectTests(child, out);
}

/** Answers each `@supports` with the engine's own checks: the block's rules stay or go. A query
 *  that asks for the native host only is the engine's and stays as written. */
export function lowerSupports(root: any, supports: (declarations: string[]) => boolean[]): void {
  const rules: { rule: any; condition: SupportsCondition }[] = [];
  const asked = new Set<string>();
  root.walkAtRules('supports', (rule: any) => {
    if (hostOf(rule.params)) return;
    let condition: SupportsCondition;
    try {
      condition = parseCondition(rule.params);
    } catch (error) {
      if (error instanceof InvalidNegation) rule.remove();
      return;
    }
    collectTests(condition, asked);
    rules.push({ rule, condition });
  });
  if (!rules.length) return;
  const list = [...asked];
  const answers = new Map(supports(list).map((ok, i) => [list[i], ok]));
  // Inner queries first: an outer block that goes takes them along.
  for (const { rule, condition } of rules.reverse()) {
    if (!rule.parent) continue;
    if (evaluateCondition(condition, answers)) rule.replaceWith(rule.nodes ?? []);
    else rule.remove();
  }
}
