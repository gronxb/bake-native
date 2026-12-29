import { type FailClosedRuleSpec, SUPPORT_DOCS } from './spec.ts';
import { SUPPORT } from '../support.ts';

/** Element Handles & Page DOM. */
export const DOM_ELEMENT_RULES: readonly FailClosedRuleSpec[] = [
  {
    id: 'element-computed-style',
    category: 'dom-elements',
    severity: 'error',
    summary: 'Allow only supported getComputedStyle() properties and custom properties',
    why: 'Native elements answer only the allow-listed computed style properties and `--*` custom properties; what any other property reads as at run time, an empty string or a value, is not defined.',
    fix: 'Read one of the allow-listed properties or `getPropertyValue("--name")` on an element ref.',
    docs: `${SUPPORT_DOCS}#element-apis`,
    allowlist: () => SUPPORT.element?.computedStyle ?? [],
  },
  {
    id: 'element-computed-style-pseudo',
    category: 'dom-elements',
    severity: 'error',
    summary: 'Disallow pseudo-element second argument to getComputedStyle()',
    why: 'Native getComputedStyle ignores the pseudo-element argument and only resolves the element itself.',
    fix: 'Omit the pseudo-element argument or branch on `import.meta.env.BAKE_TARGET`.',
    docs: `${SUPPORT_DOCS}#element-apis`,
  },
  {
    id: 'element-scroll-write',
    category: 'dom-elements',
    severity: 'error',
    summary: 'Disallow writing element.scrollTop / scrollLeft',
    why: 'Native element handles expose scroll offsets as read-only properties.',
    fix: 'Use `element.scrollTo(...)` / `element.scrollIntoView(...)` or read-only scroll metrics.',
    docs: `${SUPPORT_DOCS}#element-apis`,
  },
  {
    id: 'element-ref-member',
    category: 'dom-elements',
    severity: 'error',
    summary: 'Allow only supported native element handle properties and methods on refs',
    why: 'Native element handles expose host operations. Browser members like `querySelector`, `innerHTML`, `classList`, and `appendChild` do not exist.',
    fix: 'Use declarative JSX props/state, a supported element handle API, or branch on `import.meta.env.BAKE_TARGET`.',
    docs: `${SUPPORT_DOCS}#element-apis`,
    allowlist: () => SUPPORT.element?.members ?? [],
  },
  {
    id: 'element-ref-event',
    category: 'dom-elements',
    severity: 'error',
    summary: 'Allow only supported event types in element.addEventListener()',
    why: 'Native element handles only deliver events listed in `element.events`; registering any other event throws E_UNSUPPORTED or is accepted without a promise that it is delivered.',
    fix: 'Use a supported ref event type or attach a JSX event handler.',
    docs: `${SUPPORT_DOCS}#element-apis`,
    allowlist: () => SUPPORT.element?.events ?? [],
  },
  {
    id: 'canvas-context',
    category: 'dom-elements',
    severity: 'error',
    summary: 'Allow only getContext("webgpu") on a native Canvas view',
    why: 'The native Canvas view only implements experimental WebGPU render passes; 2d/webgl contexts return null.',
    fix: 'Use `getContext("webgpu")`, SVG elements, or `measureText` from `@bake-native/core`.',
    docs: `${SUPPORT_DOCS}#elements`,
    allowlist: () => ['webgpu'],
  },
];
