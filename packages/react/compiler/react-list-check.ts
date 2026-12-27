// @ts-ignore -- bake-native/compiler is built into packages/cli/dist/compiler.js without .d.ts
import { constNumber } from 'bake-native/compiler';
import { requiredListProps, validateListProp } from '../src/list.contract.js';

const TIMELINE_SCROLLPORT_PROPS = new Set([
  'estimatedItemHeight',
  'stickyToBottom',
  'alignToEnd',
  'inverted',
  'masonry',
  'onScroll',
  'ref',
]);

export function checkReactList(tag, attrs, scope, literal, report, { masonryDefault = false } = {}) {
  const initializer = (id) => scope.at(id).values.get(id.name);
  for (const key of requiredListProps) {
    if (!attrs.some((a) => a.name === key))
      report(tag, 'list-prop-required', `List requires ${key}. Pass ${key} explicitly.`, key);
  }
  const hasItemHeight = attrs.some((a) => a.name === 'itemHeight');
  const hasEstimatedHeight = attrs.some((a) => a.name === 'estimatedItemHeight');
  if (!hasItemHeight && !hasEstimatedHeight) {
    report(
      tag,
      'list-prop-required',
      `List requires itemHeight or estimatedItemHeight. Pass one explicitly.`,
      'itemHeight',
    );
  } else if (hasItemHeight && hasEstimatedHeight) {
    report(
      tag,
      'list-variable-height',
      `List accepts either itemHeight or estimatedItemHeight, not both.`,
      'estimatedItemHeight',
    );
  }

  let needsStyle = masonryDefault;
  let hasStyle = false;
  let hasMasonry = masonryDefault;
  let numColumnsCheck: { node: any; value: number | undefined } | null = null;
  for (const { name: key, node, value } of attrs) {
    if (!key) {
      report(node, 'markup-spread', `Pass props to <List> explicitly so the build can check their names.`);
      continue;
    }
    if (key === 'key') continue;
    if (key === 'ref') {
      needsStyle = true;
      continue;
    }
    if (key === 'style') hasStyle = true;
    let declared = value;
    const seen = new Set();
    while (declared?.type === 'Identifier' && !seen.has(declared)) {
      seen.add(declared);
      declared = initializer(declared);
    }
    if (key === 'renderItem') {
      const info = declared?.params?.[0];
      for (const entry of info?.properties ?? []) {
        if (entry.type !== 'Property') continue;
        const field = entry.key.name ?? entry.key.value;
        if (!['item', 'index'].includes(field)) {
          report(
            entry,
            'list-render-item',
            `List renderItem supplies item and index. Render the row and its separator inside that item.`,
            field,
          );
        }
      }
    }
    let input = literal(declared);
    if (declared?.type === 'ArrayExpression') input = [];
    if (declared?.type === 'ObjectExpression') input = {};
    if (declared?.type === 'ArrowFunctionExpression' || declared?.type === 'FunctionExpression') {
      input = () => {};
    }
    if (key === 'masonry' && input !== false) {
      hasMasonry = true;
    }
    if (TIMELINE_SCROLLPORT_PROPS.has(key) && input !== false) {
      needsStyle = true;
    }
    if (key === 'numColumns') {
      const v = constNumber(value, initializer);
      numColumnsCheck = { node, value: v };
      if (v === undefined) continue; // Runtime responsive numColumns is valid when masonry is enabled.
      input = v;
    }
    if (key === 'gap' || key === 'columnGap' || key === 'rowGap') {
      const v = constNumber(value, initializer);
      if (v === undefined) continue;
      input = v;
    }
    if (key === 'columnWrapperStyle' && input === undefined) {
      continue;
    }
    if (['itemHeight', 'estimatedItemHeight', 'overscan', 'initialCount'].includes(key)) {
      input = constNumber(value, initializer);
      if (input === undefined) {
        report(
          node,
          key === 'itemHeight' || key === 'estimatedItemHeight' ? 'list-variable-height' : 'list-window',
          `Use a numeric literal or local constant for List.${key} so the build can lay out the first frame.`,
          key,
        );
        continue;
      }
    }
    try {
      validateListProp(key, input);
    } catch (e) {
      report(
        node,
        key === 'itemHeight' || key === 'estimatedItemHeight' ? 'list-variable-height' : 'list-prop',
        e.message,
        key,
      );
    }
  }
  if (numColumnsCheck && !hasMasonry && (numColumnsCheck.value === undefined || numColumnsCheck.value > 1)) {
    report(
      numColumnsCheck.node,
      'list-grid',
      `List numColumns > 1 requires masonry={true} (or use MasonryList) with a bounded style scrollport.`,
      'numColumns',
    );
  }
  if (needsStyle && !hasStyle) {
    report(
      tag,
      'list-nested-scroll',
      `List with estimatedItemHeight, masonry, stickyToBottom, alignToEnd, inverted, onScroll, or ref requires an explicit style (such as style={{ flex: 1 }} or style={{ height: 400 }}) so it owns its scrollport.`,
      'style',
    );
  }
}
