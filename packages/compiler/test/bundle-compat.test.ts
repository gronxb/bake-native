import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import {
  appModuleNames,
  BATCH_CONTRACT,
  batchRequires,
  bundleRequires,
  check,
  checkUses,
  cssProperties,
  defaultRuntimeRange,
  fnv1a64,
  frameworkBundleVersions,
  memberLine,
  memberSignatures,
  missingNativeModules,
  missingNativeModulesMessage,
  parseVersion,
  releaseCheck,
  REQUIRES_FORMAT,
  RUNTIME_PROVIDES,
  satisfies,
} from '../src/bundle-compat.ts';

describe('bundle-compat', () => {
  test('hashes, versions, ranges, and Apple bundle versions', () => {
    assert.equal(fnv1a64('').length, 16);
    assert.notEqual(fnv1a64('a'), fnv1a64('b'));
    assert.deepEqual(parseVersion('1.2.3-beta.1'), [1, 2, 3]);
    assert.throws(() => parseVersion('nope'));
    assert.equal(defaultRuntimeRange('0.7.2'), '>=0.7.2 <0.8.0');
    assert.equal(defaultRuntimeRange('2.1.0'), '>=2.1.0 <3.0.0');
    assert.deepEqual(frameworkBundleVersions('0.7.2-rc.1'), {
      CFBundleShortVersionString: '0.7.2',
      CFBundleVersion: '1.7.2',
    });
    assert.equal(satisfies('0.7.2', '>=0.7.0 <0.8.0'), true);
    assert.equal(satisfies('0.8.0', '>=0.7.0 <0.8.0'), false);
    assert.equal(satisfies('1.0.0', '=1.0.0'), true);
    assert.throws(() => satisfies('1.0.0', ''));
    assert.throws(() => satisfies('1.0.0', 'invalid'));
  });

  test('computes member signatures and checks native module uses', () => {
    const schema = {
      modules: [
        {
          name: 'Platform',
          members: [{ name: 'os', kind: 'sync', parameters: [], returns: 'string' }],
        },
        {
          name: 'Camera',
          members: [
            {
              name: 'capture',
              kind: 'async',
              parameters: [{ name: 'quality', type: 'number', optional: true }],
              returns: 'string',
            },
          ],
        },
      ],
    };
    assert.equal(memberLine('Camera', schema.modules[1].members[0]), 'Camera.capture:async(number?)->string');
    const sigs = memberSignatures(schema);
    assert.deepEqual(Object.keys(sigs), ['Camera.capture']);

    const ok = checkUses([{ module: 'Camera', member: 'capture', file: 'a.ts', line: 1 }], {
      schema,
      packageName: 'demo',
    });
    assert.deepEqual(ok.errors, []);
    assert.deepEqual(ok.native, sigs);

    const bad = checkUses(
      [
        { module: 'Camera', member: 'missing', file: 'a.ts', line: 2 },
        { module: 'Unknown', member: 'go', file: 'a.ts', line: 3 },
      ],
      { schema, packageName: 'demo', requires: [] },
    );
    assert.equal(bad.errors.length, 2);
  });

  test('filters app modules, reports missing modules, and parses CSS properties', () => {
    assert.deepEqual(appModuleNames(['Platform', 'Clipboard', 'Billing', 'Auth', 'Auth']), ['Auth', 'Billing']);
    assert.deepEqual(missingNativeModules(['Billing', 'Auth'], ['Auth']), ['Billing']);
    assert.match(missingNativeModulesMessage(['Billing'], ['Auth']), /native\.Billing/);
    assert.deepEqual(
      [...cssProperties('/* color: red; */ .a { Color: "border: 1px"; --var: 1; padding-top: 4px; }')].sort(),
      ['color', 'padding-top'],
    );
  });

  test('evaluates bundleRequires, check, and releaseCheck compatibility', () => {
    const req = bundleRequires({
      events: ['press', 'nonexistent-event'],
      style: ['display', 'nonexistent-prop'],
      globals: ['crypto'],
      modules: ['Clipboard'],
      views: { Camera: '0123456789abcdef' },
      permissions: ['camera'],
      packageId: 'com.demo.app',
      runtime: defaultRuntimeRange(RUNTIME_PROVIDES.runtime),
    });
    assert.equal(req.format, REQUIRES_FORMAT);
    assert.deepEqual(req.batch, batchRequires(BATCH_CONTRACT));

    const manifest = {
      hostProtocol: RUNTIME_PROVIDES.hostProtocol,
      batchDigest: RUNTIME_PROVIDES.batch.digest,
      hermesBytecode: 96,
      requires: req,
    };
    const pkg = {
      provides: {
        runtime: RUNTIME_PROVIDES,
        hermesBytecode: 96,
        package: 'com.demo.app',
        modules: ['Clipboard'],
        views: { Camera: '0123456789abcdef' },
        permissions: ['camera'],
      },
    };
    assert.deepEqual(check(manifest, RUNTIME_PROVIDES, pkg.provides), { ok: true, reasons: [] });
    assert.deepEqual(releaseCheck(manifest, pkg), { ok: true, reasons: [] });

    const mismatch = releaseCheck(
      { ...manifest, hermesBytecode: 95 },
      { provides: { ...pkg.provides, permissions: [], views: {} } },
    );
    assert.equal(mismatch.ok, false);
    assert.ok(mismatch.reasons.some((r) => r.includes('Hermes bytecode')));
    assert.ok(mismatch.reasons.some((r) => r.includes('permission `camera`')));
    assert.ok(mismatch.reasons.some((r) => r.includes('view `Camera`')));
  });
});
