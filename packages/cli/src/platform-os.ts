// `Platform.OS` is one value per build target. Writing it into the app's modules lets a comparison
// remove the other targets' code, as one with import.meta.env.BAKE_TARGET does.
import { patternNames, walkAst } from '@bake-native/compiler';

const PACKAGE = /^@bake-native\/(?:core|react|octane)$/;

/** Platform.OS of a target: the macOS target is named `mac`. */
export const platformOs = (target: string): string => (target === 'mac' ? 'macos' : target);

/**
 * `code` with every `Platform.OS` of a BakeNative import replaced by its value, or null when nothing
 * changes. The text keeps its length, so positions and source maps stay valid; an alias too short for
 * the value keeps its runtime read, and so does a name the module declares again.
 */
export function inlinePlatformOs(code: string, os: string, parseAst: (code: string) => any): string | null {
  if (!code.includes('.OS') || !code.includes('@bake-native/')) return null;
  const program = parseAst(code);
  const locals = new Set<string>();
  for (const node of program.body)
    if (node.type === 'ImportDeclaration' && PACKAGE.test(node.source.value))
      for (const s of node.specifiers)
        if (s.type === 'ImportSpecifier' && (s.imported.name ?? s.imported.value) === 'Platform')
          locals.add(s.local.name);
  if (!locals.size) return null;
  const reads: any[] = [];
  walkAst(program, (n, parent) => {
    const params = n.type === 'CatchClause' ? (n.param ? [n.param] : []) : (n.params ?? []);
    const declared = n.type === 'VariableDeclarator' ? [n.id] : params;
    for (const pattern of declared) for (const name of patternNames(pattern)) locals.delete(name);
    if (/^(?:Function|Class)/.test(n.type) && n.id) locals.delete(n.id.name);
    if (n.type !== 'MemberExpression' || n.computed || n.property.name !== 'OS' || n.object.type !== 'Identifier')
      return;
    const written =
      (parent?.type === 'AssignmentExpression' && parent.left === n) ||
      parent?.type === 'UpdateExpression' ||
      (parent?.type === 'UnaryExpression' && parent.operator === 'delete');
    if (!written) reads.push(n);
  });
  const value = JSON.stringify(os);
  let out = '';
  let at = 0;
  for (const n of reads) {
    const text = code.slice(n.start, n.end);
    if (!locals.has(n.object.name) || value.length > text.length || text.includes('\n')) continue;
    out += code.slice(at, n.start) + value.padEnd(text.length);
    at = n.end;
  }
  return at ? out + code.slice(at) : null;
}

/** Runs after the renderer's compiler, on the JavaScript it emits. */
export function platformOsPlugin(target: string, parseAst: (code: string) => any) {
  return {
    name: 'bake-platform-os',
    enforce: 'post' as const,
    transform: {
      order: 'post' as const,
      filter: { code: /\.OS\b/ },
      handler(code: string) {
        const inlined = inlinePlatformOs(code, platformOs(target), parseAst);
        return inlined === null ? null : { code: inlined, map: null };
      },
    },
  };
}
