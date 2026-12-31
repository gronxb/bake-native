// Pure React inline style & static literal extraction shared by `packages/react/compiler/compiler.ts`.
// Validates primitive styles via `validateStyleProperty` (names of `StyleSheet`, values of the shared contract) and intrinsic styles via
// `@bake-native/compiler`'s `inlineStyleIssues` (the single source of truth shared with runtime).

import { componentStyleMessage, inlineStyleIssues, referencedStyles, styleCss } from 'bake-native/compiler';
import { alternatives, isReactModule, nameOf, propName, reference } from './source-bindings.ts';

export function literal(node: any): any {
  if (node?.type === 'Literal') return node.value;
  if (node?.type === 'Identifier' && (node.name === 'NaN' || node.name === 'Infinity')) {
    return node.name === 'NaN' ? Number.NaN : Number.POSITIVE_INFINITY;
  }
  if (node?.type === 'UnaryExpression' && (node.operator === '-' || node.operator === '+')) {
    if (node.argument?.type === 'Identifier' && node.argument.name === 'Infinity') {
      return node.operator === '-' ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY;
    }
    const arg = literal(node.argument);
    if (typeof arg === 'number') return node.operator === '-' ? -arg : +arg;
  }
  if (node?.type === 'ArrowFunctionExpression' || node?.type === 'FunctionExpression') return () => {};
  if (node?.type === 'ObjectExpression') {
    const result: Record<string, any> = {};
    for (const p of node.properties) {
      if (p.type !== 'Property' || propName(p) === undefined || literal(p.value) === undefined) return;
      result[propName(p)] = literal(p.value);
    }
    return result;
  }
}

export interface ReactStyleCheckContext {
  scope: any;
  native: boolean;
  file: string;
  source: string;
  loc: (file: string, source: string, start: number) => { file: string; line: number; column: number };
  report: (node: any, id: string, message: string, subject?: string) => void;
  validateStyleProperty: (name: string, value: any) => void;
  styles: { file: string; line: number; column: number; css: string; component?: true }[];
}

export function checkReactStyle(
  ctx: ReactStyleCheckContext,
  node: any,
  component: string | null,
  at: any,
  svgTag?: string,
): void {
  const { scope, native, file, source, loc, report, validateStyleProperty, styles } = ctx;
  const reading = { resolve: (expr: any) => alternatives(expr, scope, new Set(), false), sides: scope.sides };
  for (const val of alternatives(node, scope)) {
    if (val?.type === 'Literal' && !val.value) continue;
    if (val?.type === 'Identifier' && val.name === 'undefined') continue;
    if (
      component !== null &&
      ((val?.type === 'Identifier' && scope.at(val).params.has(val.name)) ||
        (val?.type === 'MemberExpression' &&
          !val.computed &&
          val.object?.type === 'Identifier' &&
          scope.at(val).params.has(val.object.name) &&
          nameOf(val.property) === 'style'))
    ) {
      continue;
    }
    if (val?.type === 'MemberExpression') {
      const ref = reference(val, scope);
      if (
        isReactModule(ref?.module) &&
        (ref.name === 'StyleSheet.absoluteFill' || ref.name === 'StyleSheet.absoluteFillObject')
      ) {
        continue;
      }
    }
    if (component === 'Pressable' && (val?.type === 'ArrowFunctionExpression' || val?.type === 'FunctionExpression')) {
      if (val.body && val.body.type !== 'BlockStatement') checkReactStyle(ctx, val.body, component, at, svgTag);
      continue;
    }
    if (val?.type !== 'ObjectExpression') {
      report(
        at,
        'react-style',
        'Use an inline style object with explicit keys or a local StyleSheet.create entry so the build can check each native property.',
      );
      continue;
    }
    for (const p of val.properties) {
      if (p.type === 'SpreadElement') {
        checkReactStyle(ctx, p.argument, component, p, svgTag);
        continue;
      }
      if (p.type !== 'Property' || typeof propName(p) !== 'string') {
        report(p, 'react-style', 'Write explicit style properties so the build can check every native style.');
        continue;
      }
      if (component !== null) {
        for (const branch of alternatives(p.value, scope)) {
          try {
            // No property of a component takes a list (a React Native `transform` array).
            validateStyleProperty(propName(p), branch?.type === 'ArrayExpression' ? [] : literal(branch));
          } catch (e: any) {
            report(p, 'react-style', e.message, propName(p));
          }
        }
      }
    }
    if (!svgTag) {
      const css = styleCss(val, reading, component !== null || native);
      if (css) styles.push({ ...loc(file, source, val.start), css });
    }
    if (component === null && native) {
      // A spread was checked at its own declaration above.
      const findings = svgTag
        ? inlineStyleIssues(
            { ...val, properties: val.properties.filter((p: any) => p.type !== 'SpreadElement') },
            reading,
            { svgTag },
          )
        : inlineStyleIssues(val, reading);
      for (const err of findings) report({ start: err.start || val.start }, err.id, err.message, err.subject);
    }
  }
}

/**
 * The `style` prop of a component. Its elements get the object as a value the build cannot follow, so
 * the object is checked where it is written. Any other value of the prop is left to the component.
 */
export function checkComponentStyle(ctx: ReactStyleCheckContext, node: any): void {
  const { scope, file, source, loc, report, styles } = ctx;
  const reading = { resolve: (expr: any) => alternatives(expr, scope, new Set(), false), sides: scope.sides };
  for (const val of alternatives(node, scope)) {
    if (val?.type !== 'ObjectExpression') continue;
    // The object itself, and each one it spreads by name.
    for (const part of [val, ...referencedStyles(val, reading.resolve, scope.sides)]) {
      const css = styleCss(part, reading, true);
      if (css) styles.push({ ...loc(file, source, part.start), css, component: true });
    }
    for (const err of inlineStyleIssues(val, reading)) {
      report({ start: err.start || val.start }, err.id, componentStyleMessage(err.message), err.subject);
    }
  }
}
