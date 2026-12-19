import { createRequire } from 'node:module';
import type { ESTree, Plugin } from 'vite';

type Options = { reactNativeCompat: boolean };
type Finding = {
  code: string;
  message: string;
  instead: string;
  rejectedSymbols?: string[];
};
type Diagnostic = Finding & { source: string; start: number };

// Only the CLI depends on the compiler. Keep the adapter build independent of its build output.
interface Compiler {
  parseSync(file: string, code: string): { program: ESTree.Program | null };
  classifyRnImport(
    source: string,
    names: readonly string[],
    options: Options,
  ): { action: 'pass' } | { action: 'allow-alias'; target: string } | ({ action: 'fail-closed' } & Finding);
  UNSUPPORTED_RN_PACKAGES: Record<string, string>;
}

let compiler: Compiler | undefined;
function loadCompiler(): Compiler {
  return (compiler ??= createRequire(import.meta.resolve('bake-native/package.json'))('@bake-native/compiler'));
}

const dependency = /(?:^|[\\/])node_modules[\\/]/;

function hasCandidate(code: string, excluded: Compiler['UNSUPPORTED_RN_PACKAGES']) {
  // Escaped module specifiers need the parser to recover the actual package name.
  return (
    code.includes('react-native') ||
    code.includes('\\') ||
    Object.keys(excluded).some((name) => code.includes(name.replace(/\*$/, '')))
  );
}

/** Inspect original names before Vite can erase unused bindings or resolve aliases. */
export function checkRnCompatImports(code: string, id: string, options: Options) {
  const diagnostics: Diagnostic[] = [];
  const file = id.split(/[?#]/, 1)[0];
  if (dependency.test(file) || !/\.(?:[jt]sx?|mjs)$/i.test(file) || !/\b(?:import|export)\b/.test(code))
    return { diagnostics, shouldAlias: false };

  const { parseSync, classifyRnImport, UNSUPPORTED_RN_PACKAGES } = loadCompiler();
  if (!hasCandidate(code, UNSUPPORTED_RN_PACKAGES)) return { diagnostics, shouldAlias: false };
  const { program } = parseSync(file, code);
  let alias = false;
  for (const stmt of program?.body ?? []) {
    const names: string[] = [];
    if (stmt.type === 'ImportDeclaration') {
      if (stmt.importKind === 'type') continue;
      for (const spec of stmt.specifiers) {
        if (spec.type === 'ImportDefaultSpecifier') names.push('default');
        else if (spec.type === 'ImportNamespaceSpecifier') names.push('*');
        else if (spec.importKind !== 'type')
          names.push(spec.imported.type === 'Identifier' ? spec.imported.name : spec.imported.value);
      }
    } else if (stmt.type === 'ExportNamedDeclaration' || stmt.type === 'ExportAllDeclaration') {
      if (stmt.exportKind === 'type') continue;
      if (stmt.type === 'ExportAllDeclaration') names.push('*');
      else {
        for (const spec of stmt.specifiers) {
          if (spec.exportKind !== 'type')
            names.push(spec.local.type === 'Identifier' ? spec.local.name : spec.local.value);
        }
      }
    } else continue;

    if (!stmt.source) continue;
    const source = stmt.source.value;
    const decision = classifyRnImport(source, names, options);
    if (decision.action === 'allow-alias') alias = true;
    if (decision.action === 'fail-closed') {
      const { action, ...issue } = decision;
      diagnostics.push({ ...issue, source, start: stmt.source.start });
    }
  }
  return { diagnostics, shouldAlias: alias && !diagnostics.length };
}

function viteError(issue: Finding) {
  return { code: issue.code, message: `[${issue.code}] ${issue.message} ${issue.instead}` };
}

export function rnCompatPlugin({ reactNativeCompat = false }: Partial<Options> = {}): Plugin {
  const options = { reactNativeCompat: reactNativeCompat === true };
  return {
    name: 'bake-rn-compat',
    enforce: 'pre',
    async resolveId(source, importer) {
      if (importer && dependency.test(importer)) return null;
      const decision = loadCompiler().classifyRnImport(source, [], options);
      if (decision.action === 'fail-closed') this.error(viteError(decision));
      if (decision.action !== 'allow-alias') return null;
      const resolved = await this.resolve(decision.target, importer, { skipSelf: true });
      if (!resolved) this.error(`Cannot resolve ${decision.target} for react-native. Install ${decision.target}.`);
      return resolved;
    },
    transform(code, id) {
      const [issue] = checkRnCompatImports(code, id, options).diagnostics;
      if (issue) this.error(viteError(issue), issue.start);
      return null;
    },
  };
}
