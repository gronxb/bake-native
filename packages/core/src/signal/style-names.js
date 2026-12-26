// Which names a style object takes besides those that style.js has a rule for: every property that the CSS
// engine draws. The engine says so itself. A development bundle and the build have its list
// (bake-css-props.js), and a release app asks once for each name it uses.
import { RN_ONLY_NON_CSS_KEYS, styleKey, toCssPropName } from './extra-css.js';
import { validateInlineStyleKey } from './inline-style-contract.js';

const IS_DEV = typeof __BAKE_DEV__ === 'undefined' || __BAKE_DEV__;
const NATIVE = typeof __BAKE_TARGET__ !== 'undefined' && __BAKE_TARGET__ !== 'web';

const A_NAME = /^-?[a-z][a-z-]*$/i;
// Container queries are outside the CSS subset. A stylesheet does not refuse these names yet.
const NOT_IN_A_STYLE = /^container/;

/** What is wrong with the CSS property `prop`, or a falsy value. The answer is about the name, so no value is in it. */
function refusal(prop) {
  if (!A_NAME.test(prop) || NOT_IN_A_STYLE.test(prop)) return 'it is not a property of a style';
  // The engine has a list of what a transition can name, and a word for every property is not in it.
  return globalThis.__bn.lintInlineStyle(`${prop}: ${prop === 'transition-property' ? 'none' : 'unset'}`);
}

function warn(name, reason) {
  const message = `The style property "${name}" has no effect: ${reason}`;
  if (globalThis.__bakeReportWarning)
    globalThis.__bakeReportWarning({ kind: 'warning', message, stack: '', code: 'style-property' });
  else console.warn(message);
}

// Not these two: style.js has a rule for them, and the host gets their value as text.
const asked = new Map([
  ['fontFamily', true],
  ['textDecoration', true],
]);

/** Whether an element's style takes `name`. A release app says once for each name that it does not. */
export function takesStyleName(name) {
  let takes = asked.get(name);
  if (takes === undefined) {
    const key = styleKey(name);
    if (IS_DEV) takes = !RN_ONLY_NON_CSS_KEYS.has(key) && validateInlineStyleKey(name) === null;
    else {
      // The host of the build's first screen (mock-host.js) refuses what it gets, so no name is dropped there.
      // Before there is a host, the engine itself ignores a name it does not know. Neither answer is kept.
      const bn = globalThis.__bn;
      if (NATIVE && (bn?.inlineStyleError || typeof bn?.lintInlineStyle !== 'function'))
        return !RN_ONLY_NON_CSS_KEYS.has(key);
      const prop = toCssPropName(key);
      const reason = RN_ONLY_NON_CSS_KEYS.has(key) ? 'CSS has no such property' : NATIVE && refusal(prop);
      takes = !reason;
      if (reason) warn(name, reason);
      // The browser decides, and it says nothing.
      else if (!NATIVE && globalThis.CSS?.supports?.(prop, 'unset') === false)
        warn(name, 'the browser does not know it');
    }
    asked.set(name, takes);
  }
  return takes;
}
