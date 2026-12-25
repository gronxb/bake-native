// The web implementations of an app's modules: native/<name>/*.web.ts register themselves with
// registerWebModule. The generated web entry loads them before the app.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { appModules, parseModuleSpec, webSpec } from '@bake-native/codegen';
import { realpathOr } from './build-checks.ts';

export interface WebModule {
  /** The file as the entry in .bake imports it. */
  path: string;
  /** What to write there: a spec's glue, which checks the arguments of its calls as the hosts do. */
  code?: string;
}

/** The files that the web entry imports before the app, in order. */
export function webModules(root: string): WebModule[] {
  return appModules(root).flatMap((m: any) => {
    if (m.kind === 'view') return [];
    const impls: WebModule[] = m.files
      .filter((f: any) => f.role === 'impl' && f.platforms.includes('web'))
      .map((f: any) => ({ path: `../native/${m.name}/${f.path}` }));
    const spec = m.files.find((f: any) => f.role === 'spec');
    if (!impls.length || !spec) return impls;
    const source = `native/${m.name}/${spec.path}`;
    const parsed = parseModuleSpec(readFileSync(join(m.dir, spec.path), 'utf8'), source);
    return [{ path: `./native/web/${parsed.name}Spec.js`, code: webSpec(parsed, { source }) }, ...impls];
  });
}

/** Whether a module of the bundler is one of `modules`. */
export function isWebModule(modules: Pick<WebModule, 'path'>[], gen: string): (id: string) => boolean {
  const name = (file: string) => realpathOr(file).replaceAll('\\', '/');
  const files = new Set(modules.map((m) => name(join(gen, m.path))));
  return (id) => files.has(id.split('?')[0].replaceAll('\\', '/'));
}
