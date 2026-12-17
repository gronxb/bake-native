/*
This oracle owns declarative HTML popover invoker classification and activation in
`packages/core/src/signal/popover-target.js`. It observes `isPopoverInvoker(rec)` and
`popoverInvocation(path, byId)` over element records `{ id, type, props, popoverOpen }`.

```ts
isPopoverInvoker({ id: 1, type: 'input', props: { type: 'SUBMIT', popovertarget: 'menu' } }) // → true
popoverInvocation([span, btn, page], byId) // → { target, source: btn, force: true } when menu is closed
popoverInvocation([submitInput, form], byId) // → null (submit button with form owner submits instead)
popoverInvocation([showBtn], byId) // → null when menu is already open (show is a no-op)
```

An `<input type="SUBMIT" popovertarget="menu" form="f">` or `<button type="" popovertarget="menu">`
inside a `<form>` looks like a popover invoker, yet HTML specifies that submit buttons with a form
owner submit the form rather than invoking their popover target. Treating `<input>` `type`
case-sensitively or missing the HTML rule that an empty/invalid `<button type>` defaults to
`submit` lets form-submitting controls trigger popovers instead.

Three parts govern the contract. Invoker eligibility: only `<button>` and button-like `<input>`
(`button`, `submit`, `reset`, `image`, ASCII case-insensitively) carrying a non-empty
`popoverTarget` / `popovertarget` qualify. Submit-button suppression: on `<button>`, missing or
unrecognized `type` defaults to `submit` (only `button` and `reset` are non-submit); on `<input>`,
`submit` and `image` (ASCII case-insensitively) submit; any submit button with a `form` prop or an
ancestor `<form>` after it in the click path returns `null`. Target & action resolution: the
nearest button on the click path (even if it has no target) owns the click; a disabled button
(`disabled === true || disabled === 'true'`), a missing or non-popover target (`popover == null ||
popover === false`), `show` on an open popover, or `hide` on a closed popover returns `null`, while
`toggle` or any unrecognized action toggles `force: !open`.

For every element record `{ id, type, props }`, `isPopoverInvoker(rec)` returns `true` iff the
element is a button control (`<button>` or `<input>` of ASCII-lowercased type `button`, `submit`,
`reset`, or `image`) with a non-empty `popoverTarget` or `popovertarget` (HTML Living Standard
§4.10.5, §6.11). For every click path and target lookup `byId`, `popoverInvocation(path, byId)`
resolves the nearest button on the path, suppresses disabled buttons and submit buttons with a form
owner, verifies the target has a popover attribute, and applies `popoverTargetAction` /
`popovertargetaction` (`show`, `hide`, or default/invalid `toggle`) to return `{ target, source,
force }` or `null` (HTML Living Standard §4.10.5, §4.10.6, §6.11).

The independent model implements the HTML Living Standard rules directly from the generated path
and target descriptors without importing production. Constructed histories force every edge:
input button case-insensitivity, button missing/invalid type inside a form, ancestor vs descendant
`<form>`, nested buttons, disabled states, non-popover targets, camelCase vs lowercase prop
precedence, and `show`/`hide`/`toggle`/invalid actions. The driver records return values and
caught errors as plain data.

Limits: form ownership is determined from an ancestor `<form>` on the path or a non-nullish `form`
prop without resolving the `form` id against `byId`; disabled follows Signal prop semantics
(`disabled === true || disabled === 'true'`).
*/
import fc from 'fast-check';
import { differs, oracleProperty, pass } from '@tanstack/oracles';
import type { Observation } from '@tanstack/oracles';
import { isPopoverInvoker, popoverInvocation } from './popover-target.js';

interface PropsSpec {
  type?: string | null;
  popoverTarget?: string | number | null;
  popovertarget?: string | number | null;
  popoverTargetAction?: string | null;
  popovertargetaction?: string | null;
  disabled?: boolean | string | null;
  form?: string | null;
}

interface NodeSpec {
  id: number;
  tag: 'button' | 'input' | 'span' | 'div' | 'form';
  hasProps: boolean;
  props: PropsSpec;
}

interface TargetSpec {
  exists: boolean;
  id: string;
  hasProps: boolean;
  popover: string | boolean | null | undefined;
  popoverOpen: boolean | undefined;
}

interface InvokerHistory {
  node: NodeSpec;
}

interface InvocationHistory {
  path: NodeSpec[];
  target: TargetSpec;
}

interface InvocationResult {
  targetId: number;
  sourceId: number;
  force: boolean;
}

const valueAt = (obs: ReadonlyArray<Observation>, checkpoint: string) =>
  obs.find((o) => o.checkpoint === checkpoint)?.value;

const swap = (trace: ReadonlyArray<Observation>, checkpoint: string, f: (v: any) => unknown) =>
  trace.map((o) => (o.checkpoint === checkpoint ? { ...o, value: f(o.value) } : o));

// ---- Materializing plain records from specs ----

function materializeNode(spec: NodeSpec): { id: number; type: string; props?: Record<string, unknown> } {
  if (!spec.hasProps) return { id: spec.id, type: spec.tag };
  const props: Record<string, unknown> = {};
  if (spec.props.type !== undefined) props.type = spec.props.type;
  if (spec.props.popoverTarget !== undefined) props.popoverTarget = spec.props.popoverTarget;
  if (spec.props.popovertarget !== undefined) props.popovertarget = spec.props.popovertarget;
  if (spec.props.popoverTargetAction !== undefined) props.popoverTargetAction = spec.props.popoverTargetAction;
  if (spec.props.popovertargetaction !== undefined) props.popovertargetaction = spec.props.popovertargetaction;
  if (spec.props.disabled !== undefined) props.disabled = spec.props.disabled;
  if (spec.props.form !== undefined) props.form = spec.props.form;
  return { id: spec.id, type: spec.tag, props };
}

// ---- Independent HTML Living Standard model ----

const HTML_INPUT_BUTTON_STATES = new Set(['button', 'submit', 'reset', 'image']);

function modelIsButtonControl(node: NodeSpec): boolean {
  if (node.tag === 'button') return true;
  if (node.tag !== 'input') return false;
  const rawType = node.hasProps ? node.props.type : undefined;
  if (rawType == null) return false;
  return HTML_INPUT_BUTTON_STATES.has(String(rawType).toLowerCase());
}

function modelTargetId(node: NodeSpec): string | null {
  if (!node.hasProps) return null;
  const raw =
    node.props.popoverTarget !== undefined && node.props.popoverTarget !== null
      ? node.props.popoverTarget
      : node.props.popovertarget;
  if (raw == null || raw === '') return null;
  return String(raw);
}

/** HTML §4.10.5 & §4.10.6: submit buttons are <button> whose type is neither button nor reset, or <input> of type submit/image. */
function modelIsSubmitButton(node: NodeSpec): boolean {
  const rawType = node.hasProps ? node.props.type : undefined;
  if (node.tag === 'button') {
    if (rawType == null) return true;
    const lowered = String(rawType).toLowerCase();
    return lowered !== 'button' && lowered !== 'reset';
  }
  if (node.tag === 'input') {
    if (rawType == null) return false;
    const lowered = String(rawType).toLowerCase();
    return lowered === 'submit' || lowered === 'image';
  }
  return false;
}

function modelIsInvoker(h: InvokerHistory): boolean {
  return modelIsButtonControl(h.node) && modelTargetId(h.node) !== null;
}

/** HTML §6.11 popover target attribute activation behavior. */
function modelInvocation(h: InvocationHistory): InvocationResult | null {
  const idx = h.path.findIndex(modelIsButtonControl);
  if (idx === -1) return null;
  const invoker = h.path[idx]!;
  const targetId = modelTargetId(invoker);
  if (targetId === null) return null;
  if (invoker.hasProps && (invoker.props.disabled === true || invoker.props.disabled === 'true')) return null;

  const hasFormAttr = invoker.hasProps && invoker.props.form != null;
  const hasAncestorForm = h.path.slice(idx + 1).some((ancestor) => ancestor.tag === 'form');
  if (modelIsSubmitButton(invoker) && (hasFormAttr || hasAncestorForm)) return null;

  if (!h.target.exists || h.target.id !== targetId) return null;
  if (!h.target.hasProps || h.target.popover == null || h.target.popover === false) return null;

  const open = Boolean(h.target.popoverOpen);
  const rawAction =
    invoker.hasProps && invoker.props.popoverTargetAction != null
      ? invoker.props.popoverTargetAction
      : invoker.hasProps && invoker.props.popovertargetaction != null
        ? invoker.props.popovertargetaction
        : 'toggle';
  const action = String(rawAction).toLowerCase();
  if (action === 'show' && open) return null;
  if (action === 'hide' && !open) return null;
  return { targetId: 900, sourceId: invoker.id, force: !open };
}

// ---- Invertible arbitraries ----

const typeAttrArb = fc.constantFrom<string | null | undefined>(
  undefined,
  null,
  '',
  'button',
  'BUTTON',
  'submit',
  'SUBMIT',
  'reset',
  'RESET',
  'image',
  'IMAGE',
  'text',
  'invalid',
);

const targetAttrArb = fc.constantFrom<string | number | null | undefined>(undefined, null, '', 'menu', 'other', 42);

const actionAttrArb = fc.constantFrom<string | null | undefined>(
  undefined,
  null,
  '',
  'toggle',
  'show',
  'SHOW',
  'hide',
  'HIDE',
  'bogus',
);

const disabledAttrArb = fc.constantFrom<boolean | string | null | undefined>(
  undefined,
  null,
  false,
  true,
  'true',
  'false',
);

const formAttrArb = fc.constantFrom<string | null | undefined>(undefined, null, 'checkout-form');

const propsSpecArb: fc.Arbitrary<PropsSpec> = fc.record({
  type: typeAttrArb,
  popoverTarget: targetAttrArb,
  popovertarget: targetAttrArb,
  popoverTargetAction: actionAttrArb,
  popovertargetaction: actionAttrArb,
  disabled: disabledAttrArb,
  form: formAttrArb,
});

const nodeSpecArb: fc.Arbitrary<NodeSpec> = fc.record({
  id: fc.integer({ min: 1, max: 50 }),
  tag: fc.constantFrom<NodeSpec['tag']>('button', 'input', 'span', 'div', 'form'),
  hasProps: fc.boolean(),
  props: propsSpecArb,
});

const targetSpecArb: fc.Arbitrary<TargetSpec> = fc.record({
  exists: fc.boolean(),
  id: fc.constantFrom('menu', 'other', '42'),
  hasProps: fc.boolean(),
  popover: fc.constantFrom<string | boolean | null | undefined>(
    undefined,
    null,
    false,
    true,
    '',
    'auto',
    'manual',
    'hint',
  ),
  popoverOpen: fc.constantFrom<boolean | undefined>(undefined, false, true),
});

const emptyProps: PropsSpec = {
  type: undefined,
  popoverTarget: undefined,
  popovertarget: undefined,
  popoverTargetAction: undefined,
  popovertargetaction: undefined,
  disabled: undefined,
  form: undefined,
};

const invokerArbitrary: fc.Arbitrary<InvokerHistory> = fc.record({ node: nodeSpecArb });
const invocationArbitrary: fc.Arbitrary<InvocationHistory> = fc.record({
  path: fc.array(nodeSpecArb, { minLength: 0, maxLength: 5 }),
  target: targetSpecArb,
});

// ============================================================================
// Law 1: isPopoverInvoker classification
// ============================================================================

const INVOKER_STATES = [
  'button-invoker',
  'input-button-invoker',
  'non-button-rejected',
  'empty-target-rejected',
  'missing-props-rejected',
] as const;

function invokerReached(h: InvokerHistory, _trace: ReadonlyArray<Observation>, expected: boolean): string[] {
  const out: string[] = [];
  if (expected && h.node.tag === 'button') out.push('button-invoker');
  if (expected && h.node.tag === 'input') out.push('input-button-invoker');
  if (!expected && !modelIsButtonControl(h.node)) out.push('non-button-rejected');
  if (!expected && modelIsButtonControl(h.node) && h.node.hasProps && modelTargetId(h.node) === null) {
    out.push('empty-target-rejected');
  }
  if (!expected && !h.node.hasProps) out.push('missing-props-rejected');
  return out;
}

const invokerConstructed = [
  {
    name: 'button with camelCase popoverTarget',
    enters: ['button-invoker'],
    build: (): InvokerHistory => ({
      node: { id: 1, tag: 'button', hasProps: true, props: { ...emptyProps, type: 'button', popoverTarget: 'menu' } },
    }),
  },
  {
    name: 'uppercase input type=IMAGE with lowercase popovertarget',
    enters: ['input-button-invoker'],
    build: (): InvokerHistory => ({
      node: { id: 2, tag: 'input', hasProps: true, props: { ...emptyProps, type: 'IMAGE', popovertarget: 'menu' } },
    }),
  },
  {
    name: 'input type=text with popovertarget is not an invoker',
    enters: ['non-button-rejected'],
    build: (): InvokerHistory => ({
      node: { id: 3, tag: 'input', hasProps: true, props: { ...emptyProps, type: 'text', popovertarget: 'menu' } },
    }),
  },
  {
    name: 'button with empty string popoverTarget is not an invoker',
    enters: ['empty-target-rejected'],
    build: (): InvokerHistory => ({
      node: { id: 4, tag: 'button', hasProps: true, props: { ...emptyProps, type: 'button', popoverTarget: '' } },
    }),
  },
  {
    name: 'input without props object is not an invoker',
    enters: ['non-button-rejected', 'missing-props-rejected'],
    build: (): InvokerHistory => ({
      node: { id: 5, tag: 'input', hasProps: false, props: emptyProps },
    }),
  },
];

oracleProperty<InvokerHistory, boolean>({
  id: 'popover-invoker-classification',
  owns: ['packages/core/src/signal/popover-target.js'],
  law: {
    statement:
      'For every element record, isPopoverInvoker(rec) is true iff the record is a <button> or an <input> of ASCII-lowercased type button/submit/reset/image with a non-empty popoverTarget or popovertarget.',
    authority:
      'HTML Living Standard §4.10.5 (input button states) & §6.11 (popovertarget attribute), plus BakeNative camelCase JSX alias popoverTarget.',
    limits: 'Inspects only a single element record; does not resolve whether the target id exists or is a popover.',
  },
  histories: {
    arbitrary: invokerArbitrary,
    states: [...INVOKER_STATES],
    runs: 100,
    fixedSeeds: [20261210],
    constructed: invokerConstructed,
  },
  model: modelIsInvoker,
  reached: invokerReached,
  driver(h, observe) {
    try {
      observe('result', isPopoverInvoker(materializeNode(h.node)));
    } catch (error) {
      observe('error', error instanceof Error ? { name: error.name, message: error.message } : String(error));
    }
  },
  check(_h, obs, expected) {
    return (
      differs('error', 'popover-invoker-classification', valueAt(obs, 'error'), undefined, 'isPopoverInvoker threw') ??
      differs('result', 'popover-invoker-classification', valueAt(obs, 'result'), expected) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'treats text inputs as popover invokers',
      law: 'popover-invoker-classification',
      history: { constructed: 'input type=text with popovertarget is not an invoker' },
      corrupt: (trace) => swap(trace, 'result', () => true),
    },
    {
      name: 'rejects uppercase input type=IMAGE',
      law: 'popover-invoker-classification',
      history: { constructed: 'uppercase input type=IMAGE with lowercase popovertarget' },
      corrupt: (trace) => swap(trace, 'result', () => false),
    },
  ],
});

// ============================================================================
// Law 2: popoverInvocation activation resolution
// ============================================================================

const INVOCATION_STATES = [
  'opens-closed-popover',
  'closes-open-popover',
  'show-noop-when-open',
  'hide-noop-when-closed',
  'disabled-bool-suppressed',
  'disabled-string-suppressed',
  'submit-input-uppercase-in-form-suppressed',
  'submit-button-invalid-type-in-form-suppressed',
  'submit-with-form-attr-suppressed',
  'non-submit-in-form-invokes',
  'descendant-form-does-not-suppress',
  'inner-button-blocks-outer-invoker',
  'non-popover-target-suppressed',
  'target-missing-props-suppressed',
  'numeric-target-id-invokes',
] as const;

function invocationReached(
  h: InvocationHistory,
  _trace: ReadonlyArray<Observation>,
  expected: InvocationResult | null,
): string[] {
  const out: string[] = [];
  if (expected?.force === true) out.push('opens-closed-popover');
  if (expected?.force === false) out.push('closes-open-popover');

  const idx = h.path.findIndex(modelIsButtonControl);
  if (idx === -1) return out;
  const invoker = h.path[idx]!;
  const targetId = modelTargetId(invoker);

  if (
    expected === null &&
    targetId === null &&
    h.path.slice(idx + 1).some((n) => modelIsButtonControl(n) && modelTargetId(n) !== null)
  ) {
    out.push('inner-button-blocks-outer-invoker');
  }
  if (expected === null && invoker.hasProps && invoker.props.disabled === true && targetId !== null) {
    out.push('disabled-bool-suppressed');
  }
  if (expected === null && invoker.hasProps && invoker.props.disabled === 'true' && targetId !== null) {
    out.push('disabled-string-suppressed');
  }
  const hasAncestorForm = h.path.slice(idx + 1).some((n) => n.tag === 'form');
  const hasDescendantForm = h.path.slice(0, idx).some((n) => n.tag === 'form');
  const hasFormAttr = invoker.hasProps && invoker.props.form != null;

  if (
    expected === null &&
    invoker.tag === 'input' &&
    invoker.hasProps &&
    (invoker.props.type === 'SUBMIT' || invoker.props.type === 'IMAGE') &&
    (hasAncestorForm || hasFormAttr) &&
    targetId !== null
  ) {
    out.push('submit-input-uppercase-in-form-suppressed');
  }
  if (
    expected === null &&
    invoker.tag === 'button' &&
    invoker.hasProps &&
    (invoker.props.type === '' || invoker.props.type === 'invalid') &&
    (hasAncestorForm || hasFormAttr) &&
    targetId !== null
  ) {
    out.push('submit-button-invalid-type-in-form-suppressed');
  }
  if (expected === null && modelIsSubmitButton(invoker) && hasFormAttr && !hasAncestorForm && targetId !== null) {
    out.push('submit-with-form-attr-suppressed');
  }
  if (expected !== null && !modelIsSubmitButton(invoker) && hasAncestorForm) {
    out.push('non-submit-in-form-invokes');
  }
  if (expected !== null && modelIsSubmitButton(invoker) && hasDescendantForm && !hasAncestorForm && !hasFormAttr) {
    out.push('descendant-form-does-not-suppress');
  }
  if (
    expected === null &&
    targetId !== null &&
    h.target.exists &&
    h.target.id === targetId &&
    (!h.target.hasProps || h.target.popover == null || h.target.popover === false)
  ) {
    out.push('non-popover-target-suppressed');
    if (!h.target.hasProps) out.push('target-missing-props-suppressed');
  }
  const isDisabled = invoker.hasProps && (invoker.props.disabled === true || invoker.props.disabled === 'true');
  const isFormSuppressed = modelIsSubmitButton(invoker) && (hasFormAttr || hasAncestorForm);
  const hasValidPopoverTarget =
    targetId !== null &&
    h.target.exists &&
    h.target.id === targetId &&
    h.target.hasProps &&
    h.target.popover != null &&
    h.target.popover !== false;
  const rawAction =
    invoker.hasProps && invoker.props.popoverTargetAction != null
      ? invoker.props.popoverTargetAction
      : invoker.hasProps && invoker.props.popovertargetaction != null
        ? invoker.props.popovertargetaction
        : 'toggle';
  const action = String(rawAction).toLowerCase();
  if (expected === null && !isDisabled && !isFormSuppressed && hasValidPopoverTarget) {
    if (action === 'show' && Boolean(h.target.popoverOpen)) out.push('show-noop-when-open');
    if (action === 'hide' && !h.target.popoverOpen) out.push('hide-noop-when-closed');
  }
  if (
    expected !== null &&
    invoker.hasProps &&
    typeof (invoker.props.popoverTarget ?? invoker.props.popovertarget) === 'number'
  ) {
    out.push('numeric-target-id-invokes');
  }
  return out;
}

const openMenuTarget: TargetSpec = { exists: true, id: 'menu', hasProps: true, popover: 'auto', popoverOpen: true };
const closedMenuTarget: TargetSpec = { exists: true, id: 'menu', hasProps: true, popover: 'auto', popoverOpen: false };

const invocationConstructed = [
  {
    name: 'child span inside toggle button opens closed popover',
    enters: ['opens-closed-popover'],
    build: (): InvocationHistory => ({
      path: [
        { id: 1, tag: 'span', hasProps: true, props: emptyProps },
        { id: 2, tag: 'button', hasProps: true, props: { ...emptyProps, type: 'button', popoverTarget: 'menu' } },
      ],
      target: closedMenuTarget,
    }),
  },
  {
    name: 'toggle button closes open popover',
    enters: ['closes-open-popover'],
    build: (): InvocationHistory => ({
      path: [
        {
          id: 2,
          tag: 'button',
          hasProps: true,
          props: { ...emptyProps, type: 'button', popovertarget: 'menu', popovertargetaction: 'toggle' },
        },
      ],
      target: openMenuTarget,
    }),
  },
  {
    name: 'show action on already open popover returns null',
    enters: ['show-noop-when-open'],
    build: (): InvocationHistory => ({
      path: [
        {
          id: 2,
          tag: 'button',
          hasProps: true,
          props: { ...emptyProps, type: 'button', popoverTarget: 'menu', popoverTargetAction: 'SHOW' },
        },
      ],
      target: openMenuTarget,
    }),
  },
  {
    name: 'hide action on already closed popover returns null',
    enters: ['hide-noop-when-closed'],
    build: (): InvocationHistory => ({
      path: [
        {
          id: 2,
          tag: 'button',
          hasProps: true,
          props: { ...emptyProps, type: 'button', popovertarget: 'menu', popovertargetaction: 'HIDE' },
        },
      ],
      target: closedMenuTarget,
    }),
  },
  {
    name: 'disabled boolean suppresses popover invocation',
    enters: ['disabled-bool-suppressed'],
    build: (): InvocationHistory => ({
      path: [
        {
          id: 2,
          tag: 'button',
          hasProps: true,
          props: { ...emptyProps, type: 'button', popoverTarget: 'menu', disabled: true },
        },
      ],
      target: closedMenuTarget,
    }),
  },
  {
    name: 'disabled string true suppresses popover invocation',
    enters: ['disabled-string-suppressed'],
    build: (): InvocationHistory => ({
      path: [
        {
          id: 2,
          tag: 'button',
          hasProps: true,
          props: { ...emptyProps, type: 'button', popoverTarget: 'menu', disabled: 'true' },
        },
      ],
      target: closedMenuTarget,
    }),
  },
  {
    name: 'uppercase input type=SUBMIT inside form submits instead of invoking popover',
    enters: ['submit-input-uppercase-in-form-suppressed'],
    build: (): InvocationHistory => ({
      path: [
        { id: 4, tag: 'input', hasProps: true, props: { ...emptyProps, type: 'SUBMIT', popovertarget: 'menu' } },
        { id: 5, tag: 'form', hasProps: true, props: emptyProps },
      ],
      target: closedMenuTarget,
    }),
  },
  {
    name: 'button with invalid type inside form defaults to submit and suppresses popover',
    enters: ['submit-button-invalid-type-in-form-suppressed'],
    build: (): InvocationHistory => ({
      path: [
        { id: 2, tag: 'button', hasProps: true, props: { ...emptyProps, type: 'invalid', popoverTarget: 'menu' } },
        { id: 5, tag: 'form', hasProps: true, props: emptyProps },
      ],
      target: closedMenuTarget,
    }),
  },
  {
    name: 'submit input with form attribute suppresses popover even without ancestor form',
    enters: ['submit-input-uppercase-in-form-suppressed', 'submit-with-form-attr-suppressed'],
    build: (): InvocationHistory => ({
      path: [
        {
          id: 4,
          tag: 'input',
          hasProps: true,
          props: { ...emptyProps, type: 'IMAGE', popovertarget: 'menu', form: 'checkout-form' },
        },
      ],
      target: closedMenuTarget,
    }),
  },
  {
    name: 'reset button inside form still invokes popover',
    enters: ['opens-closed-popover', 'non-submit-in-form-invokes'],
    build: (): InvocationHistory => ({
      path: [
        { id: 2, tag: 'button', hasProps: true, props: { ...emptyProps, type: 'RESET', popoverTarget: 'menu' } },
        { id: 5, tag: 'form', hasProps: true, props: emptyProps },
      ],
      target: closedMenuTarget,
    }),
  },
  {
    name: 'descendant form before submit button on path is not a form owner',
    enters: ['opens-closed-popover', 'descendant-form-does-not-suppress'],
    build: (): InvocationHistory => ({
      path: [
        { id: 5, tag: 'form', hasProps: true, props: emptyProps },
        { id: 2, tag: 'button', hasProps: true, props: { ...emptyProps, type: 'submit', popoverTarget: 'menu' } },
      ],
      target: closedMenuTarget,
    }),
  },
  {
    name: 'inner button without popoverTarget shadows outer invoker button',
    enters: ['inner-button-blocks-outer-invoker'],
    build: (): InvocationHistory => ({
      path: [
        { id: 1, tag: 'button', hasProps: true, props: { ...emptyProps, type: 'button' } },
        { id: 2, tag: 'button', hasProps: true, props: { ...emptyProps, type: 'button', popoverTarget: 'menu' } },
      ],
      target: closedMenuTarget,
    }),
  },
  {
    name: 'target with popover=false is not a valid popover',
    enters: ['non-popover-target-suppressed'],
    build: (): InvocationHistory => ({
      path: [{ id: 2, tag: 'button', hasProps: true, props: { ...emptyProps, type: 'button', popoverTarget: 'menu' } }],
      target: { exists: true, id: 'menu', hasProps: true, popover: false, popoverOpen: false },
    }),
  },
  {
    name: 'target without props object returns null without throwing',
    enters: ['non-popover-target-suppressed', 'target-missing-props-suppressed'],
    build: (): InvocationHistory => ({
      path: [{ id: 2, tag: 'button', hasProps: true, props: { ...emptyProps, type: 'button', popoverTarget: 'menu' } }],
      target: { exists: true, id: 'menu', hasProps: false, popover: undefined, popoverOpen: false },
    }),
  },
  {
    name: 'numeric popoverTarget id coerces to string for byId lookup',
    enters: ['opens-closed-popover', 'numeric-target-id-invokes'],
    build: (): InvocationHistory => ({
      path: [{ id: 2, tag: 'button', hasProps: true, props: { ...emptyProps, type: 'button', popoverTarget: 42 } }],
      target: { exists: true, id: '42', hasProps: true, popover: '', popoverOpen: false },
    }),
  },
];

oracleProperty<InvocationHistory, InvocationResult | null>({
  id: 'popover-invocation-resolution',
  owns: ['packages/core/src/signal/popover-target.js'],
  law: {
    statement:
      'For every click path and byId lookup, popoverInvocation resolves the nearest button on the path, suppresses disabled buttons and submit buttons with a form owner, requires a connected popover target, and applies show/hide/toggle action semantics.',
    authority:
      'HTML Living Standard §4.10.5 (input submit/image ASCII case-insensitive), §4.10.6 (button missing/invalid type defaults to submit), §6.11 (popover target attribute activation behavior).',
    limits:
      'Form ownership uses ancestor <form> or non-nullish form prop without resolving form id via byId; disabled follows Signal prop semantics (true or "true").',
  },
  histories: {
    arbitrary: invocationArbitrary,
    states: [...INVOCATION_STATES],
    runs: 100,
    fixedSeeds: [20261210],
    constructed: invocationConstructed,
  },
  model: modelInvocation,
  reached: invocationReached,
  driver(h, observe) {
    try {
      const path = h.path.map(materializeNode);
      const targetRec = h.target.exists
        ? {
            id: 900,
            type: 'div',
            ...(h.target.hasProps
              ? {
                  props: {
                    id: h.target.id,
                    ...(h.target.popover !== undefined ? { popover: h.target.popover } : {}),
                  },
                }
              : {}),
            ...(h.target.popoverOpen !== undefined ? { popoverOpen: h.target.popoverOpen } : {}),
          }
        : undefined;
      const byId = (id: string) => (targetRec && id === h.target.id ? targetRec : undefined);
      const res = popoverInvocation(path, byId);
      observe('result', res === null ? null : { targetId: res.target.id, sourceId: res.source.id, force: res.force });
    } catch (error) {
      observe('error', error instanceof Error ? { name: error.name, message: error.message } : String(error));
    }
  },
  check(_h, obs, expected) {
    return (
      differs('error', 'popover-invocation-resolution', valueAt(obs, 'error'), undefined, 'popoverInvocation threw') ??
      differs('result', 'popover-invocation-resolution', valueAt(obs, 'result'), expected) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'allows uppercase input type=SUBMIT inside form to invoke popover',
      law: 'popover-invocation-resolution',
      history: { constructed: 'uppercase input type=SUBMIT inside form submits instead of invoking popover' },
      corrupt: (trace) => swap(trace, 'result', () => ({ targetId: 900, sourceId: 4, force: true })),
    },
    {
      name: 'toggles instead of ignoring show on an open popover',
      law: 'popover-invocation-resolution',
      history: { constructed: 'show action on already open popover returns null' },
      corrupt: (trace) => swap(trace, 'result', () => ({ targetId: 900, sourceId: 2, force: false })),
    },
    {
      name: 'suppresses submit button when form is a descendant rather than ancestor',
      law: 'popover-invocation-resolution',
      history: { constructed: 'descendant form before submit button on path is not a form owner' },
      corrupt: (trace) => swap(trace, 'result', () => null),
    },
  ],
});
