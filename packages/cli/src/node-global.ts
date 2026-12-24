// `global`, Node's name for the global object. A native build reads it as `globalThis` (nativeDefines), which
// packages such as lodash need. App code also runs in a browser, where `global` does not exist and throws, so
// there a read that `typeof global` does not guard is an error (#700). Found in the modules, before the define
// replaces the name.
import { relative } from 'node:path';
import { decodeMappings, freeReferences, isVendorPath, lineStartsOf, originalPosition } from '@bake-native/compiler';
import { realpathOr, type BuildFinding } from './build-checks.ts';

/** The offsets where `program` reads the global `global` and would throw without it. */
export function nodeGlobalReads(program: any): number[] {
  return freeReferences(program)
    .filter((ref: any) => ref.name === 'global' && !ref.member && !ref.guarded)
    .map((ref: any) => ref.node.start);
}

export function nodeGlobalPlugin(root: string) {
  const realRoot = realpathOr(root);
  const findings = new Map<string, BuildFinding[]>();
  const plugin = {
    name: 'bake-node-global',
    enforce: 'post' as const,
    transform: {
      filter: { code: /\bglobal\b/ },
      handler(this: any, code: string, id: string) {
        findings.delete(id);
        const path = id.split('?')[0];
        if (path.startsWith('\0') || !/\.[cm]?[jt]sx?$|\.tsrx$/.test(path)) return null;
        const file = relative(realRoot, realpathOr(path)).replaceAll('\\', '/');
        // Packages, linked ones too, and generated files are not the app's to change.
        if (isVendorPath(file) || /^(?:\.\.|\.bake)\//.test(file)) return null;
        const reads = nodeGlobalReads(this.parse(code));
        if (!reads.length) return null;
        const map = this.getCombinedSourcemap();
        const decoded = decodeMappings(map);
        const starts = lineStartsOf(code);
        findings.set(
          id,
          reads.map((offset) => {
            const at = originalPosition(map, decoded, starts, offset);
            return {
              file,
              line: at?.line ?? 1,
              column: (at?.column ?? 0) + 1,
              id: 'global-global',
              subject: 'global',
              message:
                'the global `global` is not supported in app code: a browser does not have it, so the web build throws. Instead: globalThis (global-global).',
            };
          }),
        );
        return null;
      },
    },
  };
  /** The findings in modules that are part of the bundle. */
  const survivingErrors = (chunks: any[]): BuildFinding[] =>
    findings.size ? [...new Set(chunks.flatMap((c) => c.moduleIds ?? []))].flatMap((id) => findings.get(id) ?? []) : [];
  return { plugin, survivingErrors };
}
