import { scopedRules } from './migrate-appearance.ts';

// The web panel is the positioned box. Only native needs a full-screen layer.
const panel = `import { Overlay as OverlayLayer } from '@bake-native/octane';

function OverlayPanel(props) @{
  @if (import.meta.env.BAKE_TARGET === 'web') {
    <>{props.children}</>
  } @else {
    <OverlayLayer visible backdropColor={props.backdropColor}>{props.children}</OverlayLayer>
  }
}
`;

type Edit = { start: number; end: number; text: string };

// Accept only static refs opened once, in tree order. Conditional visibility,
// refs shared with callbacks and dynamic styling need an application decision.
export function staticPopovers(program: any, source: string) {
  if (!source.includes('showPopover') || /\bOverlay(?:Layer|Panel)\b/.test(source)) return;
  const hooks = program.body.find((node: any) => node.type === 'ImportDeclaration' && node.source.value === 'octane');
  if (
    !hooks ||
    hooks.specifiers.length !== 2 ||
    !['useRef', 'useEffect'].every((name) =>
      hooks.specifiers.some((s: any) => s.imported?.name === name && s.local.name === name),
    )
  )
    return;
  const refs = new Set<string>();
  const uses = new Map<string, number>();
  function countUses(node: any) {
    if (!node || typeof node !== 'object' || node.type === 'ImportDeclaration') return;
    if (node.type === 'Identifier') uses.set(node.name, (uses.get(node.name) ?? 0) + 1);
    for (const child of Object.values(node)) countUses(child);
  }
  countUses(program);
  const edits: Edit[] = [];
  const panels: any[] = [];
  function walk(node: any, parent?: any) {
    if (node.type !== 'JSXElement') return;
    const attrs = new Map<string, any>(node.openingElement.attributes.map((attr: any) => [attr.name?.name, attr]));
    if (attrs.has('popover')) panels.push({ node, attrs, parent });
    for (const child of node.children) walk(child, attrs.get('class')?.value?.value);
  }
  const functions = program.body
    .map((node: any) => (node.declaration ?? node).body)
    .filter((body: any) => body?.render);
  if (functions.length !== 1) return;
  const [body] = functions;
  const rules = scopedRules(body.render);
  walk(body.render);
  if (
    !panels.length ||
    body.body.length !== panels.length + 1 ||
    uses.get('useRef') !== panels.length ||
    uses.get('useEffect') !== 1
  )
    return;
  const slice = (node: any) => source.slice(node.start, node.end);
  const effect = body.body.at(-1).expression;
  const [callback, deps] = effect?.arguments ?? [];
  if (
    effect?.callee?.name !== 'useEffect' ||
    deps?.elements?.length !== 0 ||
    callback?.body?.body?.length !== panels.length
  )
    return;
  let level = Math.max(
    0,
    ...rules.flatMap((r) => [...r.declarations.matchAll(/z-index\s*:\s*(\d+)/g)].map((m) => Number(m[1]))),
  );
  for (const [i, { node, attrs, parent }] of panels.entries()) {
    const ref = attrs.get('ref')?.value?.expression?.name;
    const name = attrs.get('class')?.value?.value;
    if (
      node.openingElement.name.name !== 'div' ||
      !node.closingElement ||
      attrs.get('popover').value?.value !== 'manual' ||
      !ref ||
      refs.has(ref) ||
      uses.get(ref) !== 3 ||
      (attrs.has('data-testid') && !attrs.get('data-testid').value) ||
      !/^[\w-]+$/.test(name ?? '') ||
      [...attrs.keys()].some((key) => !['ref', 'popover', 'class', 'data-testid'].includes(key))
    )
      return;
    const declaration = body.body[i];
    if (
      slice(declaration).replace(/\s|;/g, '') !== 'const' + ref + '=useRef(null)' ||
      slice(callback.body.body[i]).replace(/\s|;/g, '') !== ref + '.current?.showPopover()'
    )
      return;
    refs.add(ref);
    const rule = rules.find((r) => r.selector === '.' + name);
    if (!rule || panels.some((p) => p.node !== node && p.attrs.get('class')?.value?.value === name)) return;
    const backdrop = rules.find((r) => r.selector === '.' + name + '::backdrop');
    const color = backdrop?.declarations.match(/^\s*background-color:\s*([\w#(),. %]+);?\s*$/)?.[1];
    if (backdrop && !color) return;
    const anchored = /\bposition-anchor\s*:/.test(rule.declarations);
    const defaults = anchored
      ? ''
      : ' inset: 0; margin: auto; width: fit-content; height: fit-content; border: solid; padding: 0.25em; background-color: Canvas; color: CanvasText;';
    edits.push({ start: rule.body, end: rule.body, text: ' position: fixed; z-index: ' + ++level + ';' + defaults });
    if (backdrop)
      edits.push({
        start: backdrop.start,
        end: backdrop.end,
        text: '@supports not (-bake-native: true) { .' + name + ' { box-shadow: 0 0 0 100vmax ' + color + '; } }',
      });
    const container = rules.find((r) => r.selector === '.' + parent);
    // An identity transform still establishes a fixed containing block. Only
    // remove it on web when doing so leaves the ancestor's geometry intact.
    const transform = container?.declarations.match(/(?:^|;)\s*transform\s*:\s*([^;]+)/)?.[1].trim();
    if (transform && !/^translate[XY]?\(0(?:px)?(?:,\s*0(?:px)?)?\)$/.test(transform)) return;
    if (container && transform) {
      edits.push({
        start: container.end,
        end: container.end,
        text: '\n      @supports not (-bake-native: true) { .' + parent + ' { transform: none; z-index: auto; } }',
      });
    }
    const id = attrs.get('data-testid');
    const start =
      '<OverlayPanel' +
      (color ? ' backdropColor="' + color + '"' : '') +
      '><view class="' +
      name +
      '"' +
      (id ? ' testID=' + slice(id.value) : '') +
      '>';
    edits.push(
      { start: node.start, end: node.openingElement.end, text: start },
      { start: node.closingElement.start, end: node.end, text: '</view></OverlayPanel>' },
    );
  }
  edits.push(
    { start: hooks.start, end: hooks.end, text: panel },
    { start: body.body[0].start, end: body.render.start, text: '' },
  );
  return { edits, converted: panels.length };
}
