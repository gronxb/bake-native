import {
  kebab,
  upperFirst,
  viewBanner,
  viewDoc,
  viewMarker,
  type ViewClientOptions,
  type ViewEnumType,
  type ViewEvent,
  type ViewProp,
  type ViewSpec,
  type ViewType,
} from './types.ts';

const tsViewType = (t: ViewType | null): string =>
  t === null ? 'void' : t.kind === 'string' || t.kind === 'number' || t.kind === 'boolean' ? t.kind : t.name;

export function viewDeclarations(
  v: ViewSpec,
  source: string,
  {
    from = '@bake-native/core',
    box = `BakeNativeViewBoxProps<${v.name}Ref>`,
    boxFields = '',
    result = 'any',
  }: { from?: string; box?: string; boxFields?: string; result?: string } = {},
): string {
  const out = [viewBanner('//', v, source)];
  out.push(`import type { BakeNativeViewBoxProps, BakeNativeViewRef } from '${from}';\n`);
  for (const t of v.types) {
    if (t.kind === 'enum') out.push(`export type ${t.name} = ${t.cases.map((c) => `'${c}'`).join(' | ')};\n`);
    else
      out.push(
        `export interface ${t.name} {\n${t.fields.map((f) => `  ${f.name}: ${tsViewType(f.type)};\n`).join('')}}\n`,
      );
  }
  out.push(`\nexport interface ${v.name}Props extends ${box} {\n${boxFields}`);
  for (const p of v.props)
    out.push(
      viewDoc('  ', p.doc + (p.default !== undefined ? ` Default: ${JSON.stringify(p.default)}.` : '')) +
        `  ${p.name}?: ${tsViewType(p.type)};\n`,
    );
  for (const e of v.events)
    out.push(viewDoc('  ', e.doc) + `  ${e.name}?: (${e.payload ? `event: ${e.payload.name}` : ''}) => void;\n`);
  out.push(
    `}\n\n/** \`ref\` of <${v.name}>: its commands. Each settles once; a view that is gone rejects with \`E_DETACHED\`. */\n`,
  );
  out.push(`export interface ${v.name}Ref extends BakeNativeViewRef {\n`);
  for (const c of v.commands)
    out.push(
      viewDoc('  ', c.doc) +
        `  ${c.name}(${c.parameters.map((p) => `${p.name}: ${tsViewType(p.type)}`).join(', ')}): Promise<${tsViewType(c.returns)}>;\n`,
    );
  out.push(`}\n\n${viewDoc('', v.doc)}export declare function ${v.name}(props: ${v.name}Props): ${result};\n`);
  out.push(
    `/** The spec's signature (requires.views). */\nexport declare const ${v.name}Signature: '${v.signature}';\n`,
  );
  return out.join('');
}

// Native listeners receive event values in slot order, with enum values encoded as indices.
function nativeEventHandler(e: ViewEvent): string {
  const call = e.payload
    ? `{ ${e.payload.fields.map((f, i) => (f.type.kind === 'enum' ? `${f.name}: ${JSON.stringify(f.type.cases)}[v[${i}]]` : `${f.name}: v[${i}]`)).join(', ')} }`
    : '';
  return `props.${e.name} && ((v) => props.${e.name}(${call}))`;
}

// JavaScript shared by generated clients: the wire contract, property writes and event decoding.
// Each adapter emits its own component, hooks and public box types.
export function viewClientParts(v: ViewSpec, { source, web }: ViewClientOptions) {
  const webRegistration: string[] = [];
  if (web) {
    webRegistration.push(`import { define${v.name}Element } from '${web}';`);
    webRegistration.push('');
    webRegistration.push(`const WEB = import.meta.env.BAKE_TARGET === 'web';`);
    webRegistration.push(`// The web implementation registers <${v.tag}> (tree-shaken from native bundles).`);
    webRegistration.push(`if (WEB) define${v.name}Element();`);
  }
  const wire: string[] = [];
  const marker = JSON.stringify(viewMarker(v));
  wire.push('');
  wire.push(`/** What the core reads from <${v.tag}> (bake_document::native_view::MARKER). */`);
  wire.push(`const VIEW = ${marker};`);
  const enums = new Map<string, string[]>(
    v.props
      .filter((p): p is ViewProp & { type: ViewEnumType } => p.type.kind === 'enum')
      .map((p) => [p.type.name, p.type.cases]),
  );
  for (const [name, cases] of enums) wire.push(`const ${name.toUpperCase()} = ${JSON.stringify(cases)};`);
  wire.push(`export const ${v.name}Signature = '${v.signature}';`);
  wire.push('');
  wire.push(
    `/** The props in slot order (name order), enums as their case index, unset as null (the host's default). */`,
  );
  wire.push(`function slots(p) {`);
  wire.push(
    `  return [${v.props.map((p) => (p.type.kind === 'enum' ? `index(${p.type.name.toUpperCase()}, p.${p.name})` : `p.${p.name} ?? null`)).join(', ')}];`,
  );
  wire.push(`}`);
  if (enums.size) {
    wire.push(`function index(cases, value) {`);
    wire.push(`  const i = cases.indexOf(value);`);
    wire.push(`  return i < 0 ? null : i;`);
    wire.push(`}`);
  }
  wire.push('');
  const commands: string[] = [];
  for (const c of v.commands) {
    const args = c.parameters.map((p) => p.name).join(', ');
    commands.push(`    ${c.name}(${args}) { return viewCommand(el.current, '${v.name}', '${c.name}', [${args}]); },`);
  }
  return {
    header: viewBanner('//', v, source),
    doc: viewDoc('', v.doc),
    webRegistration,
    wire,
    commands,
    webSetters: v.props.map((p) => `    e.${p.name} = props.${p.name};`),
    events: v.events.map((e) => ({
      web: `on${e.type}`,
      webHandler: `props.${e.name} && ((ev) => props.${e.name}(${e.payload ? 'ev.detail' : ''}))`,
      native: `on${upperFirst(e.type)}`,
      nativeHandler: nativeEventHandler(e),
    })),
  };
}

export function webBase(v: ViewSpec, source: string): string {
  const L = [viewBanner('//', v, source)];
  L.push(
    `// The web implementation of <${v.tag}> extends this base: \`${kebab(v.name).replace(/-./g, (m) => m[1]!.toUpperCase())}ElementBase(HTMLElement)\``,
  );
  L.push(`// gives a class with the typed properties (applied in one \`update(changed)\` per task), the`);
  L.push(`// emit methods (CustomEvent, \`detail\` = the payload; throttled as the spec says) and command`);
  L.push(`// stubs to override (methods returning a Promise). A factory, so a native bundle that never`);
  L.push(`// calls it drops the code.`);
  L.push('');
  L.push(
    `export const ${v.name.toUpperCase()}_DEFAULTS = /* @__PURE__ */ Object.freeze(${JSON.stringify(Object.fromEntries(v.props.map((p) => [p.name, p.default ?? null])))});`,
  );
  L.push('');
  L.push(`export function ${kebab(v.name).replace(/-./g, (m) => m[1]!.toUpperCase())}ElementBase(HTMLElementClass) {`);
  L.push(`  const DEFAULTS = ${v.name.toUpperCase()}_DEFAULTS;`);
  L.push(`  return class ${v.name}ElementBase extends HTMLElementClass {`);
  L.push(`    #props = { ...DEFAULTS };`);
  L.push(`    #queued = false;`);
  L.push(`    #changed = new Set(Object.keys(DEFAULTS));`);
  for (const p of v.props) {
    L.push(`    get ${p.name}() { return this.#props.${p.name}; }`);
    L.push(`    set ${p.name}(value) { this.#set('${p.name}', value ?? DEFAULTS.${p.name}); }`);
  }
  L.push(`    #set(name, value) {`);
  L.push(`      if (Object.is(this.#props[name], value)) return;`);
  L.push(`      this.#props[name] = value;`);
  L.push(`      this.#changed.add(name);`);
  L.push(`      if (this.#queued) return;`);
  L.push(`      this.#queued = true;`);
  L.push(`      queueMicrotask(() => { this.#queued = false; this.flush(); });`);
  L.push(`    }`);
  L.push(`    /** Applies the props changed since the last call: \`update(changed)\` (all of them the first time). */`);
  L.push(`    flush() {`);
  L.push(`      if (!this.isConnected || !this.#changed.size) return;`);
  L.push(`      const changed = this.#changed;`);
  L.push(`      this.#changed = new Set();`);
  L.push(`      this.update(changed);`);
  L.push(`    }`);
  L.push(`    connectedCallback() {`);
  L.push(`      if (!this.style.display) this.style.display = 'inline-block';`);
  if (v.size.natural) {
    const [w, h] = v.size.natural;
    L.push(`      // A replaced element, as on native: the natural size (and ratio) unless CSS sizes the box.`);
    L.push(`      const cs = getComputedStyle(this);`);
    L.push(`      if (!this.style.width && cs.width === 'auto') this.style.width = '${w}px';`);
    L.push(`      if (!this.style.aspectRatio && cs.aspectRatio === 'auto') this.style.aspectRatio = '${w} / ${h}';`);
  }
  L.push(`      this.flush();`);
  L.push(`    }`);
  L.push(`    /** Override: apply \`changed\` (a Set of prop names) from \`this\`. */`);
  L.push(`    update(_changed) {}`);
  for (const c of v.commands) {
    L.push(`    /** Override${c.doc ? `: ${c.doc}` : ''} */`);
    L.push(`    async ${c.name}(${c.parameters.map((p) => p.name).join(', ')}) {`);
    L.push(
      `      throw Object.assign(new Error('${v.name}.${c.name} is not implemented on the web'), { code: 'E_UNIMPLEMENTED' });`,
    );
    L.push(`    }`);
  }
  for (const e of v.events) {
    const arg = e.payload ? 'detail' : '';
    const fire = `this.dispatchEvent(new CustomEvent('${e.type}', { detail: ${arg || 'null'} }))`;
    const what = e.payload ? ` with { ${e.payload.fields.map((f) => f.name).join(', ')} }` : '';
    const name = `emit${e.name.slice(2)}`;
    if (e.throttleMs) {
      L.push(`    #${e.type} = { last: -Infinity, held: null, timer: 0 };`);
      L.push(
        `    /** Fires \`${e.type}\`${what}, at most every ${e.throttleMs} ms (the newest held one fires when the window ends). */`,
      );
      L.push(`    ${name}(${arg}) {`);
      L.push(`      const t = this.#${e.type};`);
      L.push(`      const now = performance.now();`);
      L.push(`      if (now - t.last >= ${e.throttleMs}) {`);
      L.push(`        t.last = now;`);
      L.push(`        ${fire};`);
      L.push(`        return;`);
      L.push(`      }`);
      L.push(`      t.held = { detail: ${arg || 'null'} };`);
      L.push(`      if (t.timer) return;`);
      L.push(`      t.timer = setTimeout(() => {`);
      L.push(`        t.timer = 0;`);
      L.push(`        t.last = performance.now();`);
      L.push(`        const held = t.held;`);
      L.push(`        t.held = null;`);
      L.push(`        if (held) this.dispatchEvent(new CustomEvent('${e.type}', held));`);
      L.push(`      }, t.last + ${e.throttleMs} - now);`);
      L.push(`    }`);
    } else {
      L.push(`    /** Fires \`${e.type}\`${what}. */`);
      L.push(`    ${name}(${arg}) { ${fire}; }`);
    }
  }
  L.push(`  };`);
  L.push(`}`);
  return L.join('\n') + '\n';
}
