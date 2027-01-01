// Run the same authored primitives through both renderer compilers.
export const unsupported = ['matches', 'closest', 'querySelectorAll', 'animate', 'style', 'dispatchEvent'];
export const refCases = [
  ...['view', 'input'].flatMap((tag) =>
    ['box.current', 'event.currentTarget', 'event.target'].flatMap((receiver) =>
      unsupported.map((member) => ({
        tag,
        member,
        expression: receiver + '.' + member + (member === 'style' ? '.color' : '()'),
      })),
    ),
  ),
  // A ref must not set the variable behind a keyframe's `filter` (#574).
  {
    tag: 'view',
    member: 'style',
    expression: "box.current.style.setProperty('--tw-enter-blur', '3px')",
  },
  {
    tag: 'view',
    member: 'setNativeProps',
    expression: "box.current.setNativeProps({ style: { '--tw-enter-blur': '3px' } })",
  },
  { tag: 'input', member: 'setOpacity', expression: 'box.current.setOpacity(1)' },
  {
    tag: 'input',
    member: 'addEventListener',
    expression: "const { currentTarget: el } = event; el.ownerDocument.addEventListener('keydown', fn)",
  },
  { tag: 'view', member: 'closest', expression: "const {current: el} = box; el.closest('.x')" },
  {
    tag: 'view',
    member: 'matches',
    expression: "if (import.meta.env.BAKE_TARGET !== 'web') event.currentTarget.matches('.x')",
  },
  { tag: 'view', member: 'getBoundingClientRect', expression: 'box.current?.getBoundingClientRect()' },
  { tag: 'view', member: 'offsetWidth', expression: 'box.current.offsetWidth' },
  { tag: 'view', member: 'scrollTop', expression: 'box.current.scrollTop' },
  { tag: 'view', member: 'scrollTop', expression: 'box.current.scrollTop = 0' },
  { tag: 'view', member: 'addEventListener', expression: "box.current.addEventListener('click', fn)" },
  {
    tag: 'view',
    member: 'addEventListener',
    expression: "event.currentTarget.ownerDocument.addEventListener('click', fn)",
  },
];

/** A scroll offset of an element: a write is refused on native, a read is not. */
export const scrollWrites: { member: string; body: string; tag?: string }[] = [
  ...['event.currentTarget', 'event.target'].flatMap((el) =>
    ['scrollTop', 'scrollLeft'].flatMap((member) => [
      { member, body: `${el}.${member} = 0;` },
      { member, body: `${el}.${member} += 10;` },
      { member, body: `${el}.${member}++;` },
      { member, body: `--${el}.${member};` },
    ]),
  ),
  { member: 'scrollTop', body: "event.currentTarget['scrollTop'] = 0;" },
  { member: 'scrollTop', body: 'const el = event.currentTarget; el.scrollTop = 0;' },
  { member: 'scrollTop', body: 'const { currentTarget: el } = event; el.scrollTop = 0;' },
  { member: 'scrollLeft', body: '[event.target.scrollLeft] = [0];' },
  { member: 'scrollTop', body: '({ top: event.target.scrollTop } = { top: 0 });' },
  { member: 'scrollTop', body: 'box.current.scrollTop = 0;', tag: 'input' },
];
export const scrollReads = `
  const top = event.currentTarget.scrollTop + event.target.scrollLeft;
  const { scrollTop } = event.currentTarget;
  const model = { scrollTop: 0 };
  model.scrollTop = top + scrollTop;
  model[event.currentTarget.scrollTop] = 1;
  event.currentTarget.scrollTo({ top: 0 });
  if (import.meta.env.BAKE_TARGET === 'web') event.currentTarget.scrollTop = 0;
`;

/** The error of a refused View ref member names what to use in its place. */
export const refReplacements = [
  {
    use: 'getBoundingClientRect()',
    names: ['Instead: call measureInWindow(', 'or read the size in onLayout'],
  },
  // A size before any transform: onLayout comes first, because measureInWindow includes transforms.
  ...['offsetWidth', 'offsetHeight', 'clientHeight'].map((use) => ({
    use,
    names: ['Instead: read the box in onLayout', 'measureInWindow(', 'painted box in the window'],
  })),
  ...['scrollTop', 'scrollHeight', 'scrollTo(0, 0)', 'scrollIntoView()'].map((use) => ({
    use,
    names: ['onScroll', 'scrollTo on a <ScrollView> ref'],
  })),
];

export function primitiveSource(tag: string, body: string, template: boolean) {
  const node = '<' + tag + ' ref={box} ' + (tag === 'input' ? 'onFocus' : 'onKeyDown') + '={handle} />';
  return `export function App() ${template ? '@' : ''}{
    const box = { current: null };
    function handle(event) { ${body} }
    ${template ? node : 'return ' + node + ';'}
  }`;
}

export const valid = `
  const el = box.current;
  if (el.animate) console.log('available');
  if (import.meta.env.BAKE_TARGET === 'web') el.matches('.x');
  import.meta.env.BAKE_TARGET === 'web' && el.matches('.x');
  const result = import.meta.env.BAKE_TARGET !== 'web' ? null : el.style;
  el.setTransform(1, 2);
  el.setOpacity(1);
  el.measureInWindow(fn);
  event.currentTarget.getBoundingClientRect();
  event.currentTarget.scrollTop;
  event.currentTarget.ownerDocument.activeElement?.focus();
`;

const platform = 'import.meta.env.BAKE_TARGET';
const call = "box.current.matches('.x')";
export const guardCases = ['ios', 'mac', 'android', 'windows'].flatMap((target) => {
  const isApple = target === 'ios' || target === 'mac';
  return [false, true].flatMap((live) => {
    const op = live ? '!==' : '===';
    const cond = platform + ' ' + op + " 'web'";
    const reverse = platform + (live ? " === 'web'" : " !== 'web'");
    const examples = {
      direct: `if (${cond}) ${call}`,
      early: `if (${reverse}) return;\n      ${call}`,
      alias: `const isWeb = ${platform} === 'web'; if (${live ? '!' : ''}isWeb) ${call}`,
      conjunction: `if (${cond} && ready) ${call}`,
      optional: `if (import.meta.env?.BAKE_TARGET ${op} 'web') ${call}`,
      platformAlias: `const platform = ${platform}; if (platform ${op} 'web') ${call}`,
      ternary: `const result = ${cond} ? ${call} : false`,
      scoped: `const isWeb = ${platform} === 'web'; { const isWeb = ${platform} !== 'web'; if (${live ? '' : '!'}isWeb) ${call} }`,
      logical: `${cond} && ${call}`,
      apple: `const isApple = ${platform} === 'ios' || ${platform} === 'mac';\n      if (${live === isApple ? '' : '!'}isApple) ${call}`,
    };
    return Object.entries(examples).map(([name, body]) => ({ name, target, live, body }));
  });
});
