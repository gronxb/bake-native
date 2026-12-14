// Static checks for Octane List props and build-time constant number evaluation.
import { issue } from '@bake-native/core/host';
import { FUNCTION_TYPES, isPropsCall, lit, walkAst } from './ast-utils.ts';
import { deadBranches, walkLive } from './dead-branches.ts';

export const LIST_RULES: Record<string, [string, string]> = {
  'list-variable-height': [
    'List lays out rows of one fixed height (rows of different heights land in the wrong place)',
    'a number `itemHeight` known at build time and rows exactly that tall',
  ],
  'list-nested-scroll': [
    'an unstyled List follows the page scroll (inside an inner scroll container it computes its window from the wrong offset and leaves rows blank)',
    'give List its own height or remove the scrolling parent',
  ],
  'list-grid': [
    'List lays out one column (a grid or a wrapped row list places its slots wrongly)',
    'one row per item; group items into one row component yourself',
  ],
  'list-prop-unknown': [
    'List does not support this prop',
    'only data, itemHeight, renderItem, renderSlot, overscan, initialCount, poolSize, class, className, style',
  ],
};

const LIST_PROPS = new Set([
  'data',
  'className',
  'poolSize',
  'itemHeight',
  'renderItem',
  'renderSlot',
  'overscan',
  'initialCount',
  'class',
  'style',
  'key',
]);

// Props of other list APIs that mean a v0.1 limit, not a typo.
const LIST_LIMIT_PROPS: Record<string, string> = {
  estimatedItemHeight: 'list-variable-height',
  getItemHeight: 'list-variable-height',
  itemSize: 'list-variable-height',
  getItemLayout: 'list-variable-height',
  estimatedItemSize: 'list-variable-height',
  numColumns: 'list-grid',
  columns: 'list-grid',
  columnCount: 'list-grid',
  horizontal: 'list-grid',
  grid: 'list-grid',
  scrollContainer: 'list-nested-scroll',
  scrollParent: 'list-nested-scroll',
  customScrollParent: 'list-nested-scroll',
};

const listIssue = (id: string, what: string, subject: string, start: number) => {
  const [why, instead] = LIST_RULES[id];
  return { ...issue(id, subject, what, null, why, instead), start, tag: 'List', nth: 0 };
};

/** The number a build-time constant expression evaluates to (literals, `const` names, + - * /), else undefined. */
export function constNumber(n: any, initializer: (id: any) => any, depth = 0): number | undefined {
  if (!n || depth > 16) return undefined;
  if (['ParenthesizedExpression', 'TSAsExpression', 'TSSatisfiesExpression'].includes(n.type))
    return constNumber(n.expression, initializer, depth + 1);
  if (n.type === 'Literal') return typeof n.value === 'number' ? n.value : undefined;
  if (n.type === 'Identifier') return constNumber(initializer(n), initializer, depth + 1);
  if (n.type === 'UnaryExpression' && ['-', '+'].includes(n.operator)) {
    const v = constNumber(n.argument, initializer, depth + 1);
    return v === undefined ? v : n.operator === '-' ? -v : v;
  }
  if (n.type === 'BinaryExpression' && ['+', '-', '*', '/'].includes(n.operator)) {
    const a = constNumber(n.left, initializer, depth + 1),
      b = constNumber(n.right, initializer, depth + 1);
    if (a === undefined || b === undefined) return undefined;
    return n.operator === '+' ? a + b : n.operator === '-' ? a - b : n.operator === '*' ? a * b : a / b;
  }
  return undefined;
}

/** List uses of the bundle whose props break a v0.1 limit. */
export function listIssues(program: any): any[] {
  const lists = new Set<string>();
  const consts = new Map<string, any>();
  const ambiguous = new Set<string>();
  walkAst(program, (n) => {
    if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier') {
      if (consts.has(n.id.name) || !n.init) ambiguous.add(n.id.name);
      else consts.set(n.id.name, n.init);
    }
    if (n.type === 'AssignmentExpression' && n.left.type === 'Identifier') ambiguous.add(n.left.name);
    if (n.type === 'UpdateExpression' && n.argument.type === 'Identifier') ambiguous.add(n.argument.name);
  });
  for (const name of ambiguous) consts.delete(name);
  walkAst(program, (n) => {
    if (
      n.type === 'VariableDeclarator' &&
      n.id.type === 'Identifier' &&
      n.init?.type === 'CallExpression' &&
      lit(n.init.arguments[0]) === 'native' &&
      n.init.arguments[1]?.type === 'FunctionExpression' &&
      n.init.arguments[1].id?.name === 'BakeList'
    )
      lists.add(n.id.name);
  });
  const out: any[] = [];
  if (!lists.size) return out;
  walkLive(
    program,
    (n) => {
      if (n.type !== 'CallExpression' || lit(n.arguments[0]) !== 'native' || n.arguments.length !== 3) return;
      if (n.arguments[1]?.type !== 'Identifier' || !lists.has(n.arguments[1].name)) return;
      const call = n.arguments[2];
      if (!isPropsCall(call)) return;
      let height: any = null;
      for (const e of call.arguments[0].elements) {
        const [op, k, val] = e.elements;
        if (lit(op) === 'spread') {
          out.push({
            ...issue(
              'markup-spread',
              'spread',
              'a spread of props onto <List>',
              null,
              'its keys are not known at build time, so they cannot be checked',
              'pass the props one by one',
            ),
            start: e.start,
            tag: 'List',
            nth: 0,
          });
          continue;
        }
        const key = lit(k);
        if (typeof key !== 'string') continue;
        if (key === 'itemHeight') {
          height = val;
          continue;
        }
        if (LIST_LIMIT_PROPS[key]) out.push(listIssue(LIST_LIMIT_PROPS[key], `\`${key}\` on <List>`, key, e.start));
        else if (!LIST_PROPS.has(key))
          out.push(listIssue('list-prop-unknown', `the prop \`${key}\` on <List>`, key, e.start));
      }
      if (!height) {
        out.push(listIssue('list-variable-height', 'a <List> without `itemHeight`', 'itemHeight', n.start));
      } else if (FUNCTION_TYPES.has(height.type)) {
        out.push(
          listIssue(
            'list-variable-height',
            'a function `itemHeight` (a height per row) on <List>',
            'itemHeight',
            height.start,
          ),
        );
      } else {
        const v = constNumber(height, (id) => consts.get(id.name));
        if (v === undefined)
          out.push(
            listIssue(
              'list-variable-height',
              'an `itemHeight` not known at build time on <List>',
              'itemHeight',
              height.start,
            ),
          );
        else if (!(Number.isFinite(v) && v > 0))
          out.push(listIssue('list-variable-height', `\`itemHeight={${v}}\` on <List>`, 'itemHeight', height.start));
      }
    },
    deadBranches(program),
  );
  return out;
}
