// Static checks for Octane List props and build-time constant number evaluation.
import { issue } from '@bake-native/core/host';
import { FUNCTION_TYPES, isPropsCall, lit, walkAst } from './ast-utils.ts';
import { deadBranches, walkLive } from './dead-branches.ts';

export const LIST_RULES: Record<string, [string, string]> = {
  'list-variable-height': [
    'List requires a build-time positive constant `itemHeight` (fixed rows) or `estimatedItemHeight` (dynamic rows, mutually exclusive)',
    'a number `itemHeight` or `estimatedItemHeight` known at build time',
  ],
  'list-nested-scroll': [
    'an unstyled List follows the page scroll (inside an inner scroll container it computes its window from the wrong offset, and dynamic/timeline lists require an explicit scrollport style)',
    'give List its own height/flex style or remove the scrolling parent',
  ],
  'list-grid': [
    'List lays out one column (a grid or a wrapped row list places its slots wrongly)',
    'one row per item; group items into one row component yourself',
  ],
  'list-prop-unknown': [
    'List does not support this prop',
    'only data, itemHeight, estimatedItemHeight, renderItem, renderSlot, keyExtractor, recycleItems, recycleViews, overscan, initialCount, poolSize, stickyToBottom, alignToEnd, inverted, layout, numColumns, isFullWidth, onScroll, onVisibleItemsChange, class, className, style, ref',
  ],
};

const LIST_PROPS = new Set([
  'data',
  'className',
  'poolSize',
  'itemHeight',
  'estimatedItemHeight',
  'renderItem',
  'renderSlot',
  'keyExtractor',
  'recycleItems',
  'recycleViews',
  'overscan',
  'initialCount',
  'stickyToBottom',
  'alignToEnd',
  'inverted',
  'layout',
  'numColumns',
  'isFullWidth',
  'onScroll',
  'onVisibleItemsChange',
  'class',
  'style',
  'ref',
  'key',
]);

const TIMELINE_SCROLLPORT_PROPS = new Set([
  'estimatedItemHeight',
  'stickyToBottom',
  'alignToEnd',
  'inverted',
  'onScroll',
  'onVisibleItemsChange',
  'ref',
]);

// Props of other list APIs that mean an unsupported list mode, not a typo.
const LIST_LIMIT_PROPS: Record<string, string> = {
  getItemHeight: 'list-variable-height',
  itemSize: 'list-variable-height',
  getItemLayout: 'list-variable-height',
  estimatedItemSize: 'list-variable-height',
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

/** List uses of the bundle whose props break a build-time list contract. */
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
    ) {
      lists.add(n.id.name);
    }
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
      let estimatedHeight: any = null;
      let hasData = false;
      let hasRenderer = false;
      let hasStyle = false;
      let needsStyle = false;
      let hasMasonry = false;
      let numColumnsNode: any = null;
      let isFullWidthNode: any = null;
      const windowProps: Array<[string, any]> = [];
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
        if (key === 'data') hasData = true;
        if (key === 'renderItem' || key === 'renderSlot') hasRenderer = true;
        if (key === 'style') hasStyle = true;
        if (key === 'layout') {
          const mode = lit(val);
          if (mode === 'masonry') {
            hasMasonry = true;
            needsStyle = true;
          } else if (mode !== undefined && mode !== 'list') {
            out.push(listIssue('list-prop-unknown', `invalid \`layout\` "${mode}" on <List>`, 'layout', e.start));
          }
        }
        if (key === 'numColumns') numColumnsNode = { start: e.start, val };
        if (key === 'isFullWidth') {
          let resolved = val;
          const seen = new Set();
          while (resolved?.type === 'Identifier' && consts.has(resolved.name) && !seen.has(resolved)) {
            seen.add(resolved);
            resolved = consts.get(resolved.name);
          }
          const explicitUndefined =
            (resolved?.type === 'Identifier' && resolved.name === 'undefined') ||
            (resolved?.type === 'UnaryExpression' && resolved.operator === 'void');
          if (!explicitUndefined) {
            isFullWidthNode = { start: e.start, val: resolved };
            if (
              lit(resolved) !== undefined ||
              resolved?.type === 'ArrayExpression' ||
              resolved?.type === 'ObjectExpression'
            ) {
              out.push(
                listIssue('list-prop-unknown', 'invalid non-function `isFullWidth` on <List>', 'isFullWidth', e.start),
              );
            }
          }
        }
        if (key === 'itemHeight') {
          height = val;
          continue;
        }
        if (key === 'estimatedItemHeight') {
          estimatedHeight = val;
          needsStyle = true;
          continue;
        }
        if (key === 'overscan' || key === 'initialCount' || key === 'poolSize') {
          windowProps.push([key, val]);
        }
        if (TIMELINE_SCROLLPORT_PROPS.has(key) && lit(val) !== false) {
          needsStyle = true;
        }
        if (LIST_LIMIT_PROPS[key]) out.push(listIssue(LIST_LIMIT_PROPS[key], `\`${key}\` on <List>`, key, e.start));
        else if (!LIST_PROPS.has(key))
          out.push(listIssue('list-prop-unknown', `the prop \`${key}\` on <List>`, key, e.start));
      }
      if (numColumnsNode && !hasMasonry) {
        const v = constNumber(numColumnsNode.val, (id) => consts.get(id.name));
        if (v === undefined || v > 1) {
          out.push(listIssue('list-grid', '`numColumns` on <List>', 'numColumns', numColumnsNode.start));
        }
      }
      if (isFullWidthNode && !hasMasonry) {
        out.push(
          listIssue(
            'list-grid',
            '`isFullWidth` on <List> requires `layout="masonry"`',
            'isFullWidth',
            isFullWidthNode.start,
          ),
        );
      }
      if (!hasData) {
        out.push(listIssue('list-prop-unknown', 'a <List> missing required `data`', 'data', n.start));
      }
      if (!hasRenderer) {
        out.push(listIssue('list-prop-unknown', 'a <List> missing required `renderItem`', 'renderItem', n.start));
      }
      for (const [wKey, wVal] of windowProps) {
        const v = constNumber(wVal, (id) => consts.get(id.name));
        const valid =
          wKey === 'overscan'
            ? v !== undefined && Number.isFinite(v) && v >= 0
            : v !== undefined && Number.isSafeInteger(v) && v > 0;
        if (!valid) {
          out.push(
            listIssue(
              'list-prop-unknown',
              `invalid build-time constant \`${wKey}\` on <List>`,
              wKey,
              wVal?.start ?? n.start,
            ),
          );
        }
      }
      const checkHeightProp = (propName: string, expr: any) => {
        if (FUNCTION_TYPES.has(expr.type)) {
          out.push(
            listIssue(
              'list-variable-height',
              `a function \`${propName}\` (a height per row) on <List>`,
              propName,
              expr.start,
            ),
          );
          return;
        }
        const v = constNumber(expr, (id) => consts.get(id.name));
        if (v === undefined)
          out.push(
            listIssue(
              'list-variable-height',
              `an \`${propName}\` not known at build time on <List>`,
              propName,
              expr.start,
            ),
          );
        else if (!(Number.isFinite(v) && v > 0))
          out.push(listIssue('list-variable-height', `\`${propName}={${v}}\` on <List>`, propName, expr.start));
      };
      if (!height && !estimatedHeight) {
        out.push(
          listIssue(
            'list-variable-height',
            'a <List> without `itemHeight` or `estimatedItemHeight`',
            'itemHeight',
            n.start,
          ),
        );
      } else if (height && estimatedHeight) {
        out.push(
          listIssue(
            'list-variable-height',
            'both `itemHeight` and `estimatedItemHeight` on <List>',
            'estimatedItemHeight',
            estimatedHeight.start,
          ),
        );
        checkHeightProp('itemHeight', height);
        checkHeightProp('estimatedItemHeight', estimatedHeight);
      } else if (height) {
        checkHeightProp('itemHeight', height);
      } else if (estimatedHeight) {
        checkHeightProp('estimatedItemHeight', estimatedHeight);
      }
      if (needsStyle && !hasStyle) {
        out.push(listIssue('list-nested-scroll', 'a dynamic or timeline <List> without `style`', 'style', n.start));
      }
    },
    deadBranches(program),
  );
  return out;
}
