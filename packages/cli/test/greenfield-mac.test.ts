import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onTestFinished, test } from 'vitest';
import {
  appModuleSources,
  appModuleSpecs,
  appModules,
  appUnits,
  greenfieldMacFiles,
  writeRegistration,
} from '@bake-native/codegen';

test.runIf(process.platform === 'darwin')(
  'the GPUI registry dispatches to the same Swift member at every index',
  () => {
    const repo = fileURLToPath(new URL('../../../', import.meta.url));
    const root = join(repo, 'tests/registry-modules');
    const out = mkdtempSync(join(tmpdir(), 'bake-swift-registry-'));
    onTestFinished(() => rmSync(out, { recursive: true, force: true }));
    const linked = appModules(root).filter((m) => ['Haptics', 'Network'].includes(m.module));
    const files = greenfieldMacFiles(appUnits('mac', appModuleSources(linked, root, 'mac')), appModuleSpecs(root));
    writeRegistration(out, files);
    const main = join(out, 'main.swift');
    writeFileSync(
      main,
      `
MainActor.assumeIsolated {
  for index in 0...1 {
    let module = registryModule(index)
    print(type(of: module).name)
    for member in module.bakeNativeMembers { print(member.name, member.kind.rawValue) }
  }
}
`,
    );
    const bin = join(out, 'probe');
    const swift = files.filter((f) => f.path.endsWith('.swift')).map((f) => join(out, f.path));
    execFileSync(
      'xcrun',
      ['swiftc', '-DBAKE_GPUI', join(repo, 'native/uikit/Sources/ModuleSpec.swift'), ...swift, main, '-o', bin],
      { stdio: 'pipe' },
    );
    const slots = execFileSync(bin, { encoding: 'utf8' }).trim().split('\n');
    const rust = files.find((f) => f.path === 'gpui/registry.rs')!.text;
    const dispatch = [...rust.matchAll(/swift_module\((\d+), "(\w+)", &\[([^\]]*)\]/g)].flatMap(
      ([, index, name, members], i) => {
        assert.equal(Number(index), i);
        return [name, ...[...members.matchAll(/\("(\w+)", "(\w+)"\)/g)].map(([, key, kind]) => key + ' ' + kind)];
      },
    );
    assert.deepEqual(dispatch, slots);
    assert.ok(slots.includes('supported constant') && slots.includes('onChange event'));
  },
);
