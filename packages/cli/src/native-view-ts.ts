// View specs in TypeScript (`<Name>.native.ts`, docs/design/native-views.md "The spec in
// TypeScript"), the format module specs use: one exported interface that extends `NativeView`
// is the view, other exported interfaces are payload records and exported string unions enums.
//
//   import type { NativeView } from '@bake-native/core';
//   export type Preload = 'auto' | 'metadata' | 'none';
//   export interface Progress { currentTime: number; duration: number }
//   /**
//    * The platform player behind <video>.
//    * @role group
//    * @size 300 150 reports        (`@size css`: no natural size)
//    * @element video              (internal: the built-in element it plays for)
//    */
//   export interface Video extends NativeView {
//     /** The media URL. */
//     source?: string;                       // a prop (unset: the host's default)
//     /** @default 'auto' */
//     preload?: Preload;                     // a prop with a default
//     /** @throttle 250 */
//     onTimeUpdate(event: Progress): void;   // an event (onX, at most one record payload)
//     onPlay(): void;
//     seek(seconds: number): Promise<void>;  // a command
//   }
//
// It is read into the JSON spec's shape and checked by parseViewSpec, so both formats give the
// same view, the same validation and the same signature.
import { parseSync } from '@bake-native/compiler';
import { readDoc, specImportProblem, type ModuleDoc } from './native-specs.ts';
import { ViewSpecError, VIEW_SPEC_FORMAT, parseViewSpec, type ViewSpec } from './native-views.ts';

/** The JSON spec object (the `.view.json` shape) of a TypeScript view spec. Throws ViewSpecError. */
export function viewSpecJson(text: string, file = '<spec>'): Record<string, any> {
  const { program, comments, errors } = parseSync(file.endsWith('.ts') ? file : `${file}.ts`, text, {
    lang: 'ts',
  }) as any;
  const lineOf = (pos: number): number => text.slice(0, pos).split('\n').length;
  function fail(node: any, message: string): never {
    throw new ViewSpecError('view-spec', `${file}:${node ? lineOf(node.start) : 1}`, message);
  }
  if (errors?.length) fail(null, `not valid TypeScript: ${errors[0].message}`);
  const docs: any = comments.filter((c: any) => c.type === 'Block' && c.value.startsWith('*'));
  const docOf = (node: any): ModuleDoc => {
    const c = docs.findLast(
      (d: any) => d.end <= node.start && /^\s*$/.test(text.slice(d.end, node.start).replace(/export\s*$/, '')),
    );
    return c ? readDoc(c.value) : { text: '', tags: [] };
  };
  const src = (node: any): string => text.slice(node.start, node.end);
  const typeText = (t: any): string => {
    if (t.type === 'TSTypeLiteral')
      return `{ ${t.members.map((m: any) => `${m.key.name}: ${typeText(m.typeAnnotation.typeAnnotation)}`).join('; ')} }`;
    if (t.type === 'TSUnionType') return t.types.map(typeText).join(' | ');
    return src(t).replace(/\s+/g, ' ').replace(/"/g, "'");
  };
  const json: Record<string, any> = { format: VIEW_SPEC_FORMAT, kind: 'view' };
  const types: Record<string, string> = {};
  let view: any = null;
  for (const stmt of program.body) {
    if (stmt.type === 'ImportDeclaration') {
      const problem = specImportProblem(stmt.source.value);
      if (problem) fail(stmt, problem);
      continue;
    }
    if (stmt.type !== 'ExportNamedDeclaration' || !stmt.declaration)
      fail(stmt, 'a view spec holds only exported interfaces and string unions');
    const d = stmt.declaration;
    if (d.type === 'TSTypeAliasDeclaration') {
      types[d.id.name] = typeText(d.typeAnnotation);
      continue;
    }
    if (d.type !== 'TSInterfaceDeclaration') fail(stmt, 'a view spec holds only exported interfaces and string unions');
    const base: string[] = d.extends?.map((h: any) => src(h.expression)) ?? [];
    if (base.includes('NativeView')) {
      if (view) fail(d, `one view per spec (${view.id.name} and ${d.id.name} both extend NativeView)`);
      view = { ...d, doc: docOf(stmt) };
      continue;
    }
    if (base.length) fail(d, `${d.id.name}: a payload record extends nothing`);
    types[d.id.name] =
      `{ ${d.body.body.map((m: any) => `${m.key.name}: ${typeText(m.typeAnnotation.typeAnnotation)}`).join('; ')} }`;
  }
  if (!view) fail(null, 'no exported interface extends NativeView (the view)');
  json.name = view.id.name;
  const tag = (name: string): string | undefined => view.doc.tags.find((t: any) => t.tag === name)?.text.trim();
  if (tag('element')) json.element = tag('element');
  if (view.doc.text) json.doc = view.doc.text;
  if (tag('role')) json.role = tag('role');
  const size = tag('size') ?? 'css';
  if (size === 'css') json.size = 'css';
  else {
    const m = /^(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)(\s+reports)?$/.exec(size);
    if (!m) fail(view, `@size ${size}: write "@size <width> <height>" (CSS px), optionally "reports", or "@size css"`);
    json.size = { natural: [Number(m[1]), Number(m[2])], ...(m[3] ? { reports: true } : {}) };
  }
  const interactiveTag = view.doc.tags.find((t: any) => t.tag === 'interactive');
  if (interactiveTag !== undefined) {
    const val = interactiveTag.text.trim();
    if (val === '' || val === 'true') json.interactive = true;
    else if (val !== 'false') fail(view, `@interactive ${val}: write "@interactive" (no value, or true/false)`);
  }
  const permissionTags = view.doc.tags.filter((t: any) => t.tag === 'permission');
  if (permissionTags.length) {
    const perms: string[] = [];
    for (const pt of permissionTags) {
      const val = pt.text.trim();
      if (!val) fail(view, '@permission needs a permission name (e.g. "@permission camera")');
      perms.push(val);
    }
    json.permissions = [...new Set(perms)].sort();
  }
  if (Object.keys(types).length) json.types = types;
  const props: Record<string, any> = {};
  const events: Record<string, any> = {};
  const commands: Record<string, any> = {};
  for (const m of view.body.body) {
    const doc = docOf(m);
    const name: string = m.key?.name;
    const docText = doc.text ? { doc: doc.text } : {};
    const tagOf = (t: string): string | undefined => doc.tags.find((x) => x.tag === t)?.text.trim();
    if (m.type === 'TSPropertySignature') {
      if (!m.optional) fail(m, `${name}: a prop is optional (${name}?: T): a view element may leave it out`);
      const p: Record<string, any> = { type: typeText(m.typeAnnotation.typeAnnotation) };
      const def = tagOf('default');
      if (def !== undefined) {
        try {
          p.default = JSON.parse(def.replace(/^'(.*)'$/, '"$1"'));
        } catch {
          fail(m, `${name}: @default ${def} is not a JSON value (a string in quotes)`);
        }
      }
      props[name] = { ...p, ...docText };
      continue;
    }
    if (m.type !== 'TSMethodSignature')
      fail(m, 'a view holds props (x?: T), events (onX(event: T): void) and commands (f(...): Promise<T>)');
    const ret = m.returnType?.typeAnnotation;
    const params = m.params.map((p: any) => ({
      name: p.name,
      type: p.typeAnnotation
        ? typeText(p.typeAnnotation.typeAnnotation)
        : fail(p, `${name}: parameter ${p.name} needs a type`),
    }));
    if (ret?.type === 'TSTypeReference' && src(ret.typeName) === 'Promise') {
      const inner = ret.typeArguments?.params?.[0] ?? ret.typeParameters?.params?.[0];
      commands[name] = { parameters: params, returns: inner ? typeText(inner) : 'void', ...docText };
      continue;
    }
    if (/^on[A-Z]/.test(name) && ret && src(ret) === 'void') {
      if (params.length > 1) fail(m, `${name}: an event has at most one parameter, its payload record`);
      const throttle = tagOf('throttle');
      events[name] = {
        ...(params.length ? { payload: params[0].type } : {}),
        ...(throttle ? { throttleMs: Number(throttle) } : {}),
        ...docText,
      };
      continue;
    }
    fail(m, `${name}: a command returns a Promise (${name}(...): Promise<void>); an event is onX(event: T): void`);
  }
  json.props = props;
  if (Object.keys(events).length) json.events = events;
  if (Object.keys(commands).length) json.commands = commands;
  return json;
}

/** A TypeScript view spec, parsed and checked as parseViewSpec does a JSON one. */
export function parseViewSpecTs(text: string, file = '<spec>'): ViewSpec {
  return parseViewSpec(viewSpecJson(text, file), file);
}

/** The TypeScript spec of a JSON spec object (the migration of a `.view.json`). */
export function viewSpecTs(json: Record<string, any>): string {
  const doc = (text: string | undefined, tags: string[] = [], indent = ''): string => {
    const lines = [...(text ? text.split('\n') : []), ...tags];
    if (!lines.length) return '';
    if (lines.length === 1 && !tags.length) return `${indent}/** ${lines[0]} */\n`;
    return `${indent}/**\n${lines.map((l) => `${indent} *${l ? ` ${l}` : ''}`).join('\n')}\n${indent} */\n`;
  };
  const out = ["import type { NativeView } from '@bake-native/core';\n"];
  for (const [alias, t] of Object.entries<string>(json.types ?? {})) {
    out.push(
      t.trim().startsWith('{') ? `\nexport interface ${alias} ${t.trim()}\n` : `\nexport type ${alias} = ${t};\n`,
    );
  }
  const size =
    json.size === 'css'
      ? 'css'
      : `${json.size.natural[0]} ${json.size.natural[1]}${json.size.reports ? ' reports' : ''}`;
  const tags = [
    ...(json.role ? [`@role ${json.role}`] : []),
    `@size ${size}`,
    ...(json.element ? [`@element ${json.element}`] : []),
    ...(json.interactive ? ['@interactive'] : []),
    ...(Array.isArray(json.permissions) ? json.permissions.map((p: string) => `@permission ${p}`) : []),
  ];
  out.push(`\n${doc(json.doc, tags)}export interface ${json.name} extends NativeView {\n`);
  for (const [name, p] of Object.entries<any>(json.props ?? {})) {
    out.push(
      doc(
        p.doc,
        p.default !== undefined
          ? [`@default ${typeof p.default === 'string' ? `'${p.default}'` : JSON.stringify(p.default)}`]
          : [],
        '  ',
      ),
    );
    out.push(`  ${name}?: ${p.type};\n`);
  }
  for (const [name, e] of Object.entries<any>(json.events ?? {})) {
    out.push(doc(e.doc, e.throttleMs ? [`@throttle ${e.throttleMs}`] : [], '  '));
    out.push(`  ${name}(${e.payload ? `event: ${e.payload}` : ''}): void;\n`);
  }
  for (const [name, c] of Object.entries<any>(json.commands ?? {})) {
    out.push(doc(c.doc, [], '  '));
    out.push(
      `  ${name}(${(c.parameters ?? []).map((p: any) => `${p.name}: ${p.type}`).join(', ')}): Promise<${c.returns ?? 'void'}>;\n`,
    );
  }
  out.push('}\n');
  return out.join('');
}
