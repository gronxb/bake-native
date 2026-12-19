import { validateInlineCssVarValue } from '@bake-native/core/host';

// Dynamic values are checked here, then sent unchanged to bake-css for evaluation.
// Accept a variable with a dimension fallback or length sums and scaled terms.
const dimension = /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:px|%|rem|em|vw|vh)$/;
const variable = /^var\(\s*--[\w-]+\s*(?:,\s*([^\s(),]+)\s*)?\)$/;
const scalar = /^-?(?:\d+(?:\.\d+)?|\.\d+)$/;

function lengthTerm(term, nonNegative = false) {
  const ref = variable.exec(term);
  if (ref && (!ref[1] || ref[1] === '0')) return true;
  const value = ref ? ref[1] : term;
  return (
    dimension.test(value) && Number.isFinite(Math.fround(parseFloat(value))) && (!nonNegative || parseFloat(value) >= 0)
  );
}

export function isComputedLength(value, nonNegative = false) {
  if (typeof value !== 'string' || !/^(?:var|calc)\(/.test(value)) return false;
  if (validateInlineCssVarValue('', value, { allowUrl: false, maxLength: 256 })) return false;
  if (value.startsWith('var(')) return lengthTerm(value, nonNegative);
  if (!value.endsWith(')')) return false;
  return value
    .slice(5, -1)
    .trim()
    .split(/\s+[+-]\s+/)
    .every((term) => {
      const parts = term.split(/\s*([*/])\s*/);
      if (parts.length === 1) return lengthTerm(term);
      if (parts.length !== 3) return false;
      const [a, op, b] = parts;
      if (op === '*' && scalar.test(a) && Number.isFinite(Math.fround(a))) return lengthTerm(b);
      return lengthTerm(a) && scalar.test(b) && Number.isFinite(Math.fround(b)) && (op !== '/' || Math.fround(b) !== 0);
    });
}

// Canonical transition shorthand for the native motion properties. Do not accept
// arbitrary property names, functions, or additional CSS declarations here.
export const transitionProperties = Object.freeze([
  'all',
  'opacity',
  'transform',
  'translate',
  'scale',
  'rotate',
  'color',
  'background-color',
  'height',
  'border-color',
  'border-top-color',
  'border-bottom-color',
  'border-left-color',
  'border-right-color',
  'outline-color',
  'box-shadow',
  'filter',
]);
const timing = /^(?:ease|ease-in|ease-out|ease-in-out|linear)$/;
const time = /^(-?(?:\d+(?:\.\d+)?|\.\d+))(ms|s)$/;

export function isTransition(value) {
  if (typeof value !== 'string') return false;
  if (value === 'none') return true;
  return value.split(',').every((item) => {
    const tokens = item.trim().split(/\s+/);
    if (transitionProperties.includes(tokens[0])) tokens.shift();
    const duration = time.exec(tokens.shift());
    if (!duration || !Number.isFinite(Number(duration[1])) || Number(duration[1]) < 0) return false;
    if (timing.test(tokens[0])) tokens.shift();
    if (!tokens.length) return true;
    const delay = time.exec(tokens.shift());
    return !tokens.length && !!delay && Number.isFinite(Number(delay[1]));
  });
}
