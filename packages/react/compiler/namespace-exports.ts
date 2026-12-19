// A named import is a namespace only if an ESM export chain proves it. Follow the
// bundler's resolved ids so aliases, package entry points and relative paths agree.
type Ref = { source: string; name: string };
type Export = Ref | 'component' | 'unknown';
const nameOf = (node: any) => node?.name ?? node?.value;

export function exportsOf(program: any, isComponent: (value: any) => boolean) {
  const locals = new Map<string, Export>();
  const explicit = new Map<string, Export>();
  const stars: string[] = [];
  const component = (value: any): Export => (isComponent(value) ? 'component' : 'unknown');
  for (const stmt of program.body) {
    const declaration = stmt.type === 'ExportNamedDeclaration' ? stmt.declaration : stmt;
    if (stmt.type === 'ImportDeclaration' && stmt.importKind !== 'type') {
      for (const spec of stmt.specifiers) {
        if (spec.importKind === 'type') continue;
        locals.set(spec.local.name, {
          source: stmt.source.value,
          name: spec.type === 'ImportNamespaceSpecifier' ? '*' : (nameOf(spec.imported) ?? 'default'),
        });
      }
    } else if (declaration?.type === 'VariableDeclaration') {
      for (const item of declaration.declarations) {
        if (item.id.type !== 'Identifier') continue;
        const value = declaration.kind === 'const' ? component(item.init) : 'unknown';
        locals.set(item.id.name, value);
        if (stmt.declaration) explicit.set(item.id.name, value);
      }
    } else if (declaration?.type === 'ClassDeclaration' || declaration?.type === 'FunctionDeclaration') {
      locals.set(declaration.id.name, 'component');
      if (stmt.declaration) explicit.set(declaration.id.name, 'component');
    }
  }
  for (const stmt of program.body) {
    if (stmt.exportKind === 'type') continue;
    if (stmt.type === 'ExportAllDeclaration') {
      if (stmt.exported) explicit.set(nameOf(stmt.exported), { source: stmt.source.value, name: '*' });
      else stars.push(stmt.source.value);
    } else if (stmt.type === 'ExportNamedDeclaration') {
      for (const spec of stmt.specifiers) {
        if (spec.exportKind === 'type') continue;
        const name = nameOf(spec.local);
        explicit.set(
          nameOf(spec.exported),
          stmt.source ? { source: stmt.source.value, name } : (locals.get(name) ?? 'unknown'),
        );
      }
    } else if (stmt.type === 'ExportDefaultDeclaration') {
      const decl = stmt.declaration;
      explicit.set('default', decl.type === 'Identifier' ? (locals.get(decl.name) ?? 'unknown') : component(decl));
    }
  }
  return { explicit, stars };
}

type Origin = { file: string; source: string; name: string };
export function namespaceLookup(
  resolve: (source: string, importer: string) => Promise<string | undefined>,
  load: (file: string) => ReturnType<typeof exportsOf> | undefined,
) {
  const modules = new Map<string, ReturnType<typeof exportsOf>>();
  const resolutions = new Map<string, Promise<string | undefined>>();
  const target = (source: string, importer: string) => {
    const key = JSON.stringify([source, importer]);
    if (!resolutions.has(key)) resolutions.set(key, resolve(source, importer));
    return resolutions.get(key)!;
  };
  async function origin(file: string | undefined, name: string, seen: Set<string>): Promise<Origin | undefined> {
    if (!file) return;
    const key = JSON.stringify([file, name]);
    if (seen.has(key)) return;
    const next = new Set(seen).add(key);
    if (!modules.has(file)) {
      const record = load(file);
      if (!record) return;
      modules.set(file, record);
    }
    const { explicit, stars } = modules.get(file)!;
    const value = explicit.get(name);
    if (value === 'unknown') return;
    if (value === 'component') return { file, source: file, name };
    if (value) {
      const id = await target(value.source, file);
      if (!id) return;
      return value.name === '*' ? { file: id, ...value } : origin(id, value.name, next);
    }
    if (name === 'default') return;
    let result: Origin | undefined;
    for (const source of stars) {
      const candidate = await origin(await target(source, file), name, next);
      if (!candidate) continue;
      if (result && (result.file !== candidate.file || result.name !== candidate.name)) return;
      result = candidate;
    }
    return result;
  }
  return async (file: string, source: string, name: string, member: string) => {
    const ns = await origin(await target(source, file), name, new Set());
    if (ns?.name !== '*') return;
    const item = await origin(ns.file, member, new Set());
    if (item && item.name !== '*') return { module: ns.source, name: member };
  };
}
