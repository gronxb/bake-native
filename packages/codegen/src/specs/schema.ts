import type { ModuleSpec, ModuleSpecParam, ModuleSpecType } from './types.ts';

const isSpaced = (s: string): boolean => s.includes(' ');
/** A string literal type as the hosts write it: 'it\'s'. */
export const quoteTs = (v: string): string => `'${v.replace(/'/g, "\\'")}'`;

/** The TypeScript string of a type, as the hosts write it into native-modules.json. */
export function tsType(spec: ModuleSpec, t: ModuleSpecType): string {
  switch (t.t) {
    case 'string':
    case 'number':
    case 'boolean':
    case 'unknown':
    case 'void':
      return t.t;
    case 'int':
      return 'number';
    case 'nullable':
      return `${tsType(spec, t.of)} | null`;
    case 'array': {
      const e = tsType(spec, t.of);
      return isSpaced(e) ? `(${e})[]` : `${e}[]`;
    }
    case 'map':
      return `Record<string, ${tsType(spec, t.of)}>`;
    case 'enum':
      return spec.enums
        .find((e) => e.name === t.name)!
        .values.map(quoteTs)
        .join(' | ');
    case 'record': {
      const r = spec.records.find((x) => x.name === t.name)!;
      if (!r.fields.length) return 'Record<string, unknown>';
      return `{ ${r.fields.map((f) => `${f.name}${f.optional ? '?' : ''}: ${tsType(spec, f.type)}`).join('; ')} }`;
    }
    case 'union': {
      const u = spec.unions.find((x) => x.name === t.name)!;
      return u.cases
        .map(
          (c) =>
            `{ ${[`${u.tag}: ${quoteTs(c.value)}`, ...c.fields.map((f) => `${f.name}${f.optional ? '?' : ''}: ${tsType(spec, f.type)}`)].join('; ')} }`,
        )
        .join(' | ');
    }
    default:
      throw new Error(`unknown type ${(t as any).t}`);
  }
}

/** A parameter's schema type: optional ones drop their ` | null` (`name?: T`). */
export function paramType(spec: ModuleSpec, p: ModuleSpecParam): string {
  const t = tsType(spec, p.type);
  return p.optional && t.endsWith(' | null') ? t.slice(0, -' | null'.length) : t;
}

/** The module's entry of native-modules.json (`{ name, members }`), as every host writes it. */
export function moduleSchema(spec: ModuleSpec) {
  return {
    name: spec.name,
    members: spec.members.map((m) => ({
      name: m.name,
      kind: m.kind,
      parameters: m.params.map((p) => ({ name: p.name, type: paramType(spec, p), optional: p.optional })),
      returns: tsType(spec, m.returns),
    })),
  };
}

/** A whole native-modules.json (version 1) for `specs`, modules sorted by name. */
export function specsSchema(specs: readonly ModuleSpec[]) {
  return { version: 1, modules: [...specs].sort((a, b) => (a.name < b.name ? -1 : 1)).map(moduleSchema) };
}

/** The `native.<Name>` member types (one interface body), from the schema strings. */
export function dtsMembers(spec: ModuleSpec, indent = '    '): string {
  return spec.members
    .map((m) => {
      const doc = m.doc ? `${indent}/** ${m.doc.replace(/\n/g, ' ')} */\n` : '';
      if (m.kind === 'constant') return `${doc}${indent}readonly ${m.name}: ${tsType(spec, m.returns)};\n`;
      if (m.kind === 'event')
        return `${doc}${indent}${m.name}(listener: (${m.returns.t === 'void' ? '' : `value: ${tsType(spec, m.returns)}`}) => void): () => void;\n`;
      const params = m.params.map((p) => `${p.name}${p.optional ? '?' : ''}: ${paramType(spec, p)}`).join(', ');
      const r = tsType(spec, m.returns);
      return `${doc}${indent}${m.name}(${params}): ${m.kind === 'asyncFunction' ? `Promise<${r}>` : r};\n`;
    })
    .join('');
}
