// Small apps that call built-in native modules, built with the real CLI, for the tests of `bake release check`.
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { buildDesktopPackageManifest } from '../src/desktop-updates.ts';
import { packageManifest, resolveAppPackageConfig } from '../src/package.ts';
import { bake, repo } from './native-link-support.ts';

export type NativeTarget = 'ios' | 'android' | 'mac' | 'windows';
export const TARGETS: NativeTarget[] = ['ios', 'android', 'mac', 'windows'];
type Members = Record<string, string[]>;

/** An app whose button runs `body`; `imports` are more names of `@bake-native/react`. */
export const app = (imports: string, body: string, head = ''): string =>
  `import { View, Text, ${imports} } from '@bake-native/react';\n${head}` +
  `export default function App() {\n  return <View onClick={() => {\n${body}\n}}><Text>x</Text></View>;\n}\n`;

export interface Built {
  manifest: any;
  warnings: string[];
}

/**
 * Builds an app, one process for each target at the same time: most of a build waits for other programs. Each has its
 * own copy of the app, because Windows does not replace a file in `.bake` that another process reads. `files`: by path,
 * `src/App.tsx` among them.
 */
export async function build(
  targets: readonly NativeTarget[],
  files: Record<string, string>,
): Promise<Record<NativeTarget, Built>> {
  // Every process has to end before the test does.
  const builds = await Promise.allSettled(targets.map((target) => buildOne(target, files)));
  return Object.fromEntries(
    builds.map((result, i) => {
      if (result.status === 'rejected') throw result.reason;
      return [targets[i], result.value];
    }),
  ) as Record<NativeTarget, Built>;
}

async function buildOne(target: NativeTarget, files: Record<string, string>): Promise<Built> {
  const root = mkdtempSync(join(tmpdir(), 'bake-update-members-'));
  try {
    mkdirSync(join(root, 'node_modules/@bake-native'), { recursive: true });
    const linked = ['react', 'react-dom', '@bake-native/react', '@bake-native/core', '@bake-native/compiler'];
    for (const name of linked) {
      const from = [join(repo, 'node_modules', name), join(repo, 'packages', name.split('/').at(-1)!)].find(existsSync);
      if (from) symlinkSync(from, join(root, 'node_modules', name), 'junction');
    }
    const all = {
      'package.json': '{"name":"probe","private":true,"type":"module"}',
      ...files,
    };
    for (const [path, text] of Object.entries(all)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
    const args = [bake, 'build', '--root', root, '--target', target, '--json'];
    const report = await new Promise<string>((done, fail) =>
      execFile(process.execPath, args, { cwd: repo, maxBuffer: 1 << 26 }, (error, stdout, stderr) =>
        error ? fail(new Error(stdout + stderr)) : done(stdout),
      ),
    );
    const manifest = JSON.parse(readFileSync(join(root, 'dist', target, 'manifest.json'), 'utf8'));
    return { manifest, warnings: JSON.parse(report).targets[target].warnings ?? [] };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/**
 * What an app package for `target` says about itself. `members`: those of its binary; `null`: a package from 0.13.0,
 * which does not list them; left out: the ones that this toolchain writes.
 */
export function packageFor(target: NativeTarget, members?: Members | null): any {
  const bundle = { hermesBytecode: 1, requires: {} } as any;
  const pkg: any =
    target === 'mac' || target === 'windows'
      ? buildDesktopPackageManifest({
          id: 'probe',
          name: 'Probe',
          version: '1.0.0',
          target,
          arch: 'arm64',
          bundleManifest: bundle,
        })
      : packageManifest(resolveAppPackageConfig('/no-such-app', new Set(), { appId: 'probe', name: 'Probe' }), bundle, {
          target,
        });
  if (members === null) delete pkg.provides.moduleMembers;
  else if (members) pkg.provides.moduleMembers = members;
  return pkg;
}
