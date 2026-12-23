// The app's own views a web build shows: each needs a web implementation or a portable fallback.
import { readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { appViewImplementation, appViewIssue, appViewModules } from '@bake-native/codegen';
import { refineLine, viewUses, type BundleChunk } from '@bake-native/compiler';
import type { BuildFinding } from './build-checks.ts';

/** The source file of an offset, from the comment with its path that the bundler puts before each of `modules`. */
export function moduleSource(code: string, modules: readonly string[]): (offset: number) => string {
  const files = modules.map((id) => id.replaceAll('\\', '/').replace(/\?.*$/, ''));
  const starts: { start: number; file: string }[] = [];
  for (const m of code.matchAll(/^\/\/(?:#region)? (\S.*)$/gm)) {
    const path = m[1]!.trim().replace(/^(?:\.\.?\/)+/, '');
    const file = files.find((f) => f === path || f.endsWith(`/${path}`));
    if (file) starts.push({ start: m.index, file });
  }
  return (offset) => starts.filter((s) => s.start <= offset).at(-1)?.file ?? '';
}

/**
 * Collects chunks before minification renames `defineCustomView` and the components, then reports the
 * shown views without an implementation at their first use in each source file.
 */
export function webViewChecks(root: string, parseAst: (code: string) => any) {
  const views = appViewModules(root).filter((view) => !appViewImplementation(view, 'web'));
  const names = new Set(views.map((view) => view.module));
  const chunks = new Map<string, BundleChunk>();
  return {
    renderChunk(code: string, chunk: { fileName: string; moduleIds: string[] }) {
      if (!views.length) return;
      chunks.set(chunk.fileName, {
        file: chunk.fileName,
        code,
        program: parseAst(code),
        sourceOf: moduleSource(code, chunk.moduleIds),
      });
    },
    findings(): BuildFinding[] {
      const found = new Map<string, BuildFinding>();
      for (const { view, chunk, start } of viewUses([...chunks.values()], names)) {
        const abs = resolve(chunk.sourceOf(start));
        const inRoot = relative(root, abs);
        const file = (isAbsolute(inRoot) || inRoot.startsWith('..') ? abs : inRoot).replaceAll('\\', '/');
        if (found.has(`${view}:${file}`)) continue;
        const issue = appViewIssue(
          views.find((v) => v.module === view)!,
          'web',
        );
        const line = refineLine(readSource(abs), 1, { id: 'element-view', tag: view, nth: 0 });
        found.set(`${view}:${file}`, { file, line, column: 1, ...issue });
      }
      return [...found.values()];
    },
  };
}

const readSource = (file: string): string | null => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
};
