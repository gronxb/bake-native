// A release bundle on a device does not throw for SVG text or a `<pattern>` whose tag comes from data: an
// error in the middle of an update would break the rest of the screen. The element is left out with its
// children, and the console names each tag once. The build, its first screen and development keep the error.
import SUPPORT from '../native-support.json' with { type: 'json' };
import { issue, svgTextIssue } from '../markup-support.js';

const RELEASE =
  typeof __BAKE_DEV__ !== 'undefined' &&
  !__BAKE_DEV__ &&
  globalThis.__bakeBaking !== true &&
  globalThis.__bakeBakePreview !== true;
const reported = new Set();

function refusal(tag, isText) {
  if (tag === 'pattern') return issue('element-pattern', tag, '<pattern>', SUPPORT.elements.unsupported.pattern);
  return svgTextIssue(tag, isText);
}

/** Whether a release bundle leaves <tag> out of the picture. `isText`: a text primitive seen inside an SVG. */
export function svgLeftOut(tag, isText = false) {
  const refused = RELEASE ? refusal(tag, isText) : undefined;
  if (!refused) return false;
  if (!reported.has(tag)) {
    reported.add(tag);
    console.error(`BakeNative: ${refused.message}`);
  }
  return true;
}
