import { test, onTestFinished } from 'vitest';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { computeHbcIdentity, createMockHost, encodeBaked, STYLE_KEY, TAG_ID, UNIT_POINT } from '../host.js';

const repoRoot = join(import.meta.dirname, '../../../..');
const targetDir = process.env.CARGO_TARGET_DIR || join(repoRoot, 'native/rust/target');
const binPath =
  process.env.BAKE_HEADLESS ??
  join(targetDir, 'debug', process.platform === 'win32' ? 'bake_headless.exe' : 'bake_headless');
// The signal-engine stage supplies the binary it just built. Only standalone runs may lack it.
const headlessTest = test.skipIf(process.env.BAKE_HEADLESS === undefined && !existsSync(binPath));

headlessTest(
  'JS-written binary .baked loads on real Rust bake-core + Hermes via bake-headless with viewsCreatedOnAdopt === 0',
  () => {
    assert.ok(existsSync(binPath), `missing Hermes host: ${binPath}`);
    const bn = createMockHost();
    const rootBox = bn.create(TAG_ID.View);
    bn.style(rootBox, STYLE_KEY.flex, 1, UNIT_POINT);
    const txt = bn.create(TAG_ID.Text);
    bn.style(txt, STYLE_KEY.width, 140, UNIT_POINT);
    bn.style(txt, STYLE_KEY.height, 24, UNIT_POINT);
    bn.text(txt, 'Cross-Checked JS->Rust');
    bn.insert(rootBox, txt, null);
    bn.insert(bn.root(), rootBox, null);

    const dir = mkdtempSync(join(tmpdir(), 'bn2-cross-'));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    const bakedPath = join(dir, 'app.baked');
    const bundlePath = join(dir, 'app.js');
    const bundleSrc = `
    var tree = __bn.takeHydrationTree();
    if (!tree || tree.children.length !== 1) throw new Error('missing baked tree');
    var t = tree.children[0].children[0].h;
    __bn.text(t, 'Cross-Checked JS->Rust');
    __bn.commit();
  `;
    const bundleBytes = new TextEncoder().encode(bundleSrc);
    const hbcId = computeHbcIdentity(bundleBytes);
    writeFileSync(bakedPath, encodeBaked(bn.root(), { refWidth: 390, refHeight: 844, hbcIdentity: hbcId }));
    writeFileSync(bundlePath, bundleBytes);

    const out = execFileSync(binPath, ['--bundle', bundlePath, '--baked', bakedPath], { encoding: 'utf8' });
    const parsed = JSON.parse(out.trim());
    assert.equal(parsed.bakedLoaded, true);
    assert.equal(parsed.viewsBeforeHermes, 2);
    assert.equal(parsed.viewsCreatedOnAdopt, 0, 'JS-encoded .baked must adopt with 0 views created on real Hermes!');
  },
);
