// @ts-ignore -- bake-native/compiler is built into packages/cli/dist/compiler.js without .d.ts
import { styleCss } from 'bake-native/compiler';
import { validateStyleProperty } from '../src/primitives.contract.js';

// Primitive styles have their own contract. For intrinsic hosts, preserve static CSS
// linting and defer only the operands whose values will first be known at render.
export function checkInlineStyle(
  value,
  owner,
  site,
  { scope, alternatives, reference, literal, propName, report, addCss, onDynamic },
) {
  function checkStyle(node, component, at) {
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
            val.property?.name === 'style'))
      )
        continue;
      if (val?.type === 'MemberExpression') {
        const ref = reference(val, scope);
        if (
          ref?.module === '@bake-native/react' &&
          (ref.name === 'StyleSheet.absoluteFill' || ref.name === 'StyleSheet.absoluteFillObject')
        )
          continue;
      }
      if (
        component === 'Pressable' &&
        (val?.type === 'ArrowFunctionExpression' || val?.type === 'FunctionExpression')
      ) {
        if (val.body && val.body.type !== 'BlockStatement') checkStyle(val.body, component, at);
        continue;
      }
      if (val?.type !== 'ObjectExpression') {
        if (onDynamic && ['Identifier', 'MemberExpression', 'CallExpression', 'ChainExpression'].includes(val?.type)) {
          onDynamic(node, at);
          continue;
        }
        report(
          at,
          'react-style',
          'Use an inline style object with explicit keys or a local StyleSheet.create entry so the build can check each native property.',
        );
        continue;
      }
      for (const p of val.properties) {
        if (p.type === 'SpreadElement') {
          checkStyle(p.argument, component, p);
          continue;
        }
        if (p.type !== 'Property' || typeof propName(p) !== 'string') {
          report(p, 'react-style', 'Write explicit style properties so the build can check every native style.');
          continue;
        }
        if (component !== null) {
          for (const branch of alternatives(p.value, scope)) {
            try {
              validateStyleProperty(propName(p), literal(branch), component);
            } catch (e) {
              report(p, 'react-style', e.message, propName(p));
            }
          }
        }
      }
      if (component === null) {
        const css = styleCss(val, (expr) => alternatives(expr, scope, new Set(), false));
        if (css) addCss(val, css);
      }
    }
  }

  checkStyle(value, owner, site);
}
