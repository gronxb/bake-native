// Every app CI bundles: the Brownfield catalog, and what is found under examples/ and benchmarks/apps/.
// The second part is found, not listed, so a new example or benchmark app is never left out.
import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { load } from '../examples/brownfield-catalog.ts';
import { catalogExamples } from '../tests/e2e/prepare/plan.ts';

export const REPO = resolve(import.meta.dirname, '..');
const ROOTS = ['examples', 'benchmarks/apps'];

/** An app that must still fail, with the text of its error. When it builds, the check fails until the entry is gone. */
export const KNOWN_FAILURES: Readonly<Record<string, { readonly error: string; readonly issue: string }>> = {
  'benchmarks/apps/bake-native/coinlist-octane': { error: 'the property `flags` is not supported', issue: '#562' },
  'examples/native-view': { error: 'unsupported element tag "bake-swatch"', issue: '#559' },
};

/** The directories of `files` with an app entry. */
export function appDirectories(files: readonly string[]): string[] {
  const dirs = files.flatMap((file) => /^(.+)\/src\/App\.tsr?x$/.exec(file.replaceAll('\\', '/'))?.[1] ?? []);
  return [...new Set(dirs)].sort();
}

function sourceFiles(root: string, dir: string): string[] {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    if (/^(node_modules|dist|build|\..*)$/.test(entry.name)) return [];
    const path = `${dir}/${entry.name}`;
    return entry.isDirectory() ? sourceFiles(root, path) : [path];
  });
}

/** Catalog examples first, then every other app under examples/ and benchmarks/apps/. */
export function bundledApps(root = REPO): string[] {
  const found = appDirectories(ROOTS.flatMap((dir) => sourceFiles(root, dir)));
  return [...new Set([...catalogExamples(load().rows), ...found])];
}

export interface GeneratedApp {
  name: string;
  generate(outDir: string): void;
}

/** The benchmark apps a script writes: each `generate…Bake…` export of a benchmarks/apps/<name>/generate.ts. */
export async function generatedApps(root = REPO): Promise<GeneratedApp[]> {
  const files = sourceFiles(root, 'benchmarks/apps').filter((file) => file.endsWith('/generate.ts'));
  const modules = await Promise.all(files.map((file) => import(pathToFileURL(join(root, file)).href)));
  return modules.flatMap((module) =>
    Object.keys(module)
      .filter((name) => /^generate.*Bake/.test(name))
      .map((name) => ({ name, generate: module[name] })),
  );
}

/** The messages in the output of `bake check --json`, each once. Output that is no report stays as it is. */
export function reportErrors(stdout: string): string {
  let report: { diagnostics?: string[]; targets?: Record<string, { ok?: boolean; diagnostics?: string[] }> };
  try {
    report = JSON.parse(stdout);
  } catch {
    return stdout;
  }
  const failed = Object.values(report.targets ?? {}).filter((target) => !target.ok);
  return [...new Set([...(report.diagnostics ?? []), ...failed.flatMap((target) => target.diagnostics ?? [])])].join(
    '\n',
  );
}

/** What is wrong with a build, or null. `error` is its output when it failed. */
export function buildProblem(app: string, error: string | null, known = KNOWN_FAILURES): string | null {
  const expected = known[app];
  if (!expected) return error;
  if (error === null) return `builds now. Remove it from KNOWN_FAILURES in tools/example-apps.ts (${expected.issue})`;
  return error.includes(expected.error) ? null : error;
}
