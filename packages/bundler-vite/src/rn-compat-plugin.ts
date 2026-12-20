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
  globalIssues(program: ESTree.Program): { id: string; subject: string; message: string; start: number }[];
  parseSync(file: string, code: string): { program: ESTree.Program | null };
  classifyRnImport(
    source: string,
    names: readonly string[],
    options: Options,
  ): { action: 'pass' } | { action: 'allow-alias'; target: string } | ({ action: 'fail-closed' } & Finding);
  UNSUPPORTED_RN_PACKAGES: Record<string, string>;
  RN_TIER1_EXPORTS: ReadonlySet<string>;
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
  if (dependency.test(file) || !/\.(?:[jt]sx?|[cm][jt]s|tsrx)$/i.test(file) || !/\b(?:import|export)\b/.test(code))
    return { diagnostics, shouldAlias: false };

  const { parseSync, classifyRnImport, UNSUPPORTED_RN_PACKAGES } = loadCompiler();
  const keyboard = /setAvoidanceMode|KeyboardAvoidanceMode/.test(code);
  if (!keyboard && !hasCandidate(code, UNSUPPORTED_RN_PACKAGES)) return { diagnostics, shouldAlias: false };
  const { program } = parseSync(file, code);
  if (keyboard && program) {
    for (const i of loadCompiler().globalIssues(program)) {
      if (i.id === 'keyboard-avoidance-removed')
        diagnostics.push({ code: i.id, source: i.subject, message: i.message, instead: '', start: i.start });
    }
  }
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

const compatId = '\0bake:react-native-compat';
const primitives = ['View', 'Pressable', 'SafeAreaView', 'Text', 'Image'];

function compatModule() {
  const forwarded = [...loadCompiler().RN_TIER1_EXPORTS].filter((name) => !primitives.includes(name));
  return `
    import { createElement } from 'react';
    import { RN_VIEW_COMPAT_DEFAULTS } from '@bake-native/core/host';
    import * as renderer from '@bake-native/react';
    export { ${forwarded.join(', ')} } from '@bake-native/react';

    function prepend(style) {
      return style ? [RN_VIEW_COMPAT_DEFAULTS, style] : RN_VIEW_COMPAT_DEFAULTS;
    }

    function withDefaults(props) {
      const style = props.style;
      return { ...props, style: typeof style === 'function' ? state => prepend(style(state)) : prepend(style) };
    }

    function wrap(Component) {
      function Compat(props) {
        return createElement(Component, withDefaults(props));
      }
      // Native JSX can call either helper directly. Both must resolve the style array.
      if (Component.$$bakeHost) {
        Compat.$$bakeHost = props => Component.$$bakeHost(withDefaults(props));
        if (Component.$$bakeAsWritten) Compat.$$bakeAsWritten = Compat.$$bakeHost;
      }
      return Compat;
    }

    ${primitives.map((name) => `export const ${name} = /* @__PURE__ */ wrap(renderer.${name});`).join('\n')}
  `;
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
      return decision.action === 'allow-alias' ? compatId : null;
    },
    load(id) {
      return options.reactNativeCompat && id === compatId ? compatModule() : null;
    },
    transform(code, id) {
      const [issue] = checkRnCompatImports(code, id, options).diagnostics;
      if (issue) this.error(viteError(issue), issue.start);
      return null;
    },
  };
}
