// Post-tree-shaking virtual marker stubs for unsupported `react-dom` subpaths and named exports.
// Separated from compiler.ts so stub generation, dead-branch filtering, and marker matching can
// be unit-tested in isolation without spinning up Vite/Rolldown.
import { existsSync, readFileSync } from 'node:fs';
import { relative } from 'node:path';
// @ts-ignore -- bake-native/compiler is built into packages/cli/dist/compiler.js without .d.ts
import { REACT_DOM_UNSUPPORTED_SUBPATHS, reactDomImportIssues, reactDomSubpathIssue } from 'bake-native/compiler';

export const REACT_DOM_STUB_PREFIX = '\0bake-react-dom-unsupported:';

interface ReactDomStub {
  baseDom: boolean;
  defaultMarker?: string;
  named: Map<string, string>;
}

interface PendingReactDomFinding {
  marker: string;
  finding: {
    file: string;
    line: number;
    column: number;
    id: string;
    subject: string;
    message: string;
  };
}

function lineColAt(file: string, source: string, offset: number) {
  const before = source.slice(0, Math.max(0, offset));
  const lines = before.split('\n');
  return { file, line: lines.length, column: lines[lines.length - 1].length + 1 };
}

/** Extract non-type named imports from `import { a, b as c } from '<specifier>'`. */
export function extractNamedImports(source: string, specifier: string): string[] {
  const out: string[] = [];
  const esc = specifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`import\\s+(?!type\\b)\\{([^}]*)\\}\\s*from\\s*['"]${esc}['"]`, 'g');
  for (const m of source.matchAll(re)) {
    for (const part of m[1].split(',')) {
      const cleaned = part.trim();
      if (!cleaned || /^type\s+/.test(cleaned)) continue;
      const name = /^([A-Za-z_$][\w$]*)/.exec(cleaned)?.[1];
      if (name && name !== 'default') out.push(name);
    }
  }
  return out;
}

export function createReactDomStubs(opts: {
  root: string;
  adapter: string;
  isInternal: (normalizedPath: string) => boolean;
  readSource?: (cleanPath: string) => string;
}) {
  const { root, adapter, isInternal } = opts;
  const readSource = opts.readSource ?? ((p: string) => (existsSync(p) ? readFileSync(p, 'utf8') : ''));

  const stubs = new Map<string, ReactDomStub>();
  const pending: PendingReactDomFinding[] = [];
  const vidByKey = new Map<string, string>();
  let seq = 0;

  /** Resolve unsupported `react-dom/*` subpaths into per-(importer, specifier) side-effect-free stubs. */
  const resolveSubpath = (id: string, importer: string): string | undefined => {
    if (!REACT_DOM_UNSUPPORTED_SUBPATHS.has(id)) return undefined;
    const normImporter = importer.replaceAll('\\', '/');
    if (isInternal(normImporter)) return undefined;
    const cleanImporter = importer.split('?')[0];
    const rel = relative(root, cleanImporter).replaceAll('\\', '/');
    const key = `${rel}\0${id}`;
    let vid = vidByKey.get(key);
    if (!vid) {
      const n = ++seq;
      vid = `${REACT_DOM_STUB_PREFIX}${n}:${id}`;
      vidByKey.set(key, vid);
      const marker = `__bakeReactDomStub_${n}`;
      const source = readSource(cleanImporter);
      const named = new Map<string, string>();
      for (const name of extractNamedImports(source, id)) named.set(name, marker);
      stubs.set(vid, { baseDom: false, defaultMarker: marker, named });
      const issues = reactDomImportIssues(source, rel).filter((i: any) => i.subject === id);
      if (issues.length) {
        for (const issue of issues) {
          pending.push({
            marker,
            finding: {
              file: rel,
              line: issue.line,
              column: issue.column,
              id: issue.id,
              subject: issue.subject,
              message: issue.message,
            },
          });
        }
      } else {
        const offset = Math.max(0, source.indexOf(id));
        pending.push({
          marker,
          finding: { ...lineColAt(rel, source, offset), ...reactDomSubpathIssue(id) },
        });
      }
    }
    return vid;
  };

  /** Resolve unsupported named imports from `react-dom` (e.g. `findDOMNode`, `render`) into per-export stubs. */
  const resolveRootNamed = (importer: string): string | undefined => {
    const normImporter = importer.replaceAll('\\', '/');
    if (isInternal(normImporter)) return undefined;
    const cleanImporter = importer.split('?')[0];
    const source = readSource(cleanImporter);
    const rel = relative(root, cleanImporter).replaceAll('\\', '/');
    const bad = reactDomImportIssues(source, rel).filter((i: any) => i.subject.startsWith('react-dom:'));
    if (!bad.length) return undefined;
    const key = `${rel}\0react-dom`;
    let vid = vidByKey.get(key);
    if (!vid) {
      const n = ++seq;
      vid = `${REACT_DOM_STUB_PREFIX}${n}:react-dom`;
      vidByKey.set(key, vid);
      const named = new Map<string, string>();
      for (const i of bad) {
        const name = i.subject.slice('react-dom:'.length);
        const marker = `__bakeReactDomStub_${n}_${name.replace(/[^A-Za-z0-9_$]/g, '_')}`;
        named.set(name, marker);
        pending.push({
          marker,
          finding: {
            file: rel,
            line: i.line,
            column: i.column,
            id: i.id,
            subject: i.subject,
            message: i.message,
          },
        });
      }
      stubs.set(vid, { baseDom: true, named });
    }
    return vid;
  };

  const load = (id: string) => {
    if (!id.startsWith(REACT_DOM_STUB_PREFIX)) return undefined;
    const stub = stubs.get(id);
    if (!stub) return undefined;
    const lines: string[] = [];
    if (stub.baseDom) {
      lines.push(
        `export * from ${JSON.stringify(`${adapter}/dom.js`)};`,
        `export { default } from ${JSON.stringify(`${adapter}/dom.js`)};`,
      );
      for (const [name, marker] of stub.named) {
        lines.push(`export const ${name} = globalThis.${marker};`);
      }
    } else {
      lines.push(`const __s = globalThis.${stub.defaultMarker};`, 'export default __s;');
      for (const name of stub.named.keys()) {
        lines.push(`export const ${name} = __s;`);
      }
    }
    return {
      code: lines.join('\n') + '\n',
      map: null,
      moduleSideEffects: false,
    };
  };

  const survivingFindings = (chunks: { code?: string }[]) =>
    pending
      .filter((entry) => chunks.some((c) => typeof c.code === 'string' && c.code.includes(entry.marker)))
      .map((entry) => entry.finding);

  return { resolveSubpath, resolveRootNamed, load, survivingFindings };
}
