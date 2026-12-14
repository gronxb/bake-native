import { q, specHeader, type ModuleSpec, type ModuleSpecField, type ModuleSpecType } from './types.ts';

/** A type as the web runtime's descriptor (native-args.js): records by their variable. */
function webType(t: ModuleSpecType): string {
  switch (t.t) {
    case 'string':
      return '"s"';
    case 'number':
      return '"n"';
    case 'int':
      return '"i"';
    case 'boolean':
      return '"b"';
    case 'unknown':
      return '"u"';
    case 'nullable':
      return `{ o: ${webType(t.of)} }`;
    case 'array':
      return `{ a: ${webType(t.of)} }`;
    case 'map':
      return `{ m: ${webType(t.of)} }`;
    case 'void':
      return 'undefined';
    default:
      return t.name;
  }
}

/**
 * `<Name>Spec.js`: the web glue. Calls of the module's web implementation (registerWebModule)
 * check their arguments against the spec first, with the hosts' E_ARGUMENT messages; only the
 * types this spec uses are written.
 */
export function webSpec(spec: ModuleSpec, { source = `${spec.name}.native.ts` }: { source?: string } = {}): string {
  // Only the records and enums a parameter reaches (a return type is not checked).
  const used = new Set<string>();
  const reach = (t: ModuleSpecType): void => {
    if ('of' in t) return reach(t.of);
    if ((t.t !== 'record' && t.t !== 'enum' && t.t !== 'union') || used.has(t.name)) return;
    used.add(t.name);
    if (t.t === 'record') for (const f of spec.records.find((r) => r.name === t.name)!.fields) reach(f.type);
    if (t.t === 'union')
      for (const c of spec.unions.find((u) => u.name === t.name)!.cases) for (const f of c.fields) reach(f.type);
  };
  for (const m of spec.members) for (const p of m.params) reach(p.type);
  const enums = spec.enums.filter((e) => used.has(e.name));
  const records = spec.records.filter((r) => used.has(r.name));
  const unions = spec.unions.filter((u) => used.has(u.name));
  const L: string[] = [specHeader('//', source)];
  L.push(`import { webSpec } from '@bake-native/core';\n`);
  if (used.size) L.push('\n');
  for (const e of enums) L.push(`const ${e.name} = { e: [${e.values.map(q).join(', ')}] };\n`);
  // Records may refer to each other: declared first, fields after.
  for (const r of records) L.push(`const ${r.name} = { r: ${q(r.name)} };\n`);
  for (const u of unions) L.push(`const ${u.name} = { u: ${q(u.name)}, k: ${q(u.tag)} };\n`);
  const webFields = (fields: ModuleSpecField[]) =>
    `[${fields.map((f) => `[${q(f.name)}, ${webType(f.type)}${f.optional ? ', 1' : ''}]`).join(', ')}]`;
  for (const r of records) L.push(`${r.name}.f = ${webFields(r.fields)};\n`);
  for (const u of unions)
    L.push(`${u.name}.c = [${u.cases.map((c) => `[${q(c.value)}, ${webFields(c.fields)}]`).join(', ')}];\n`);
  L.push(`\nwebSpec(${q(spec.name)}, {\n`);
  for (const m of spec.members) {
    if (m.kind === 'constant') continue;
    L.push(
      `  ${m.name}: [${[m.kind === 'asyncFunction' ? 1 : 0, ...m.params.map((p) => webType(p.type))].join(', ')}],\n`,
    );
  }
  L.push('});\n');
  return L.join('');
}
