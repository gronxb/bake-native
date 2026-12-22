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
  { tag: 'view', member: 'addEventListener', expression: "box.current.addEventListener('click', fn)" },
  {
    tag: 'view',
    member: 'addEventListener',
    expression: "event.currentTarget.ownerDocument.addEventListener('click', fn)",
  },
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
  event.currentTarget.ownerDocument.activeElement?.focus();
`;
