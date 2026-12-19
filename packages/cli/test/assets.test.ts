// The image asset pipeline of `bake build` (assets.ts): formats by bytes, natural sizes
// as the core sniffs them, and the source rewrite (relative <img src> / url() -> asset URLs).
//   pnpm exec vitest run packages/cli/test/assets.test.ts
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import { imageAssets, imageFormat, imageSize, svgSize } from '../src/assets.ts';

const PNG_1x1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

test('formats and natural sizes', () => {
  assert.equal(imageFormat(PNG_1x1), 'png');
  assert.deepEqual(imageSize(PNG_1x1), { width: 1, height: 1 });
  const gif = Buffer.from('GIF89a\x10\x00\x08\x00', 'latin1');
  assert.equal(imageFormat(gif), 'gif');
  assert.deepEqual(imageSize(gif), { width: 16, height: 8 });
  assert.equal(imageFormat(Buffer.from('BM....')), null);
  assert.deepEqual(svgSize('<svg width="40" height="20">'), { width: 40, height: 20 });
  assert.deepEqual(svgSize('<svg viewBox="0 0 100 50">'), { width: 300, height: 150 });
  assert.deepEqual(svgSize('<svg width="60px" viewBox="0 0 100 50">'), { width: 60, height: 30 });
});

test('relative images become hashed assets; other formats and missing files are errors', () => {
  const root = mkdtempSync(join(tmpdir(), 'bake-assets-'));
  try {
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'src/a.png'), PNG_1x1);
    writeFileSync(join(root, 'src/b.bmp'), 'BM');
    const app = join(root, 'src/App.tsrx');
    const code =
      '<Image source="./a.png" />\n<Image source="./b.bmp" />\n<Image source="./gone.png" />\n<Image source="https://x/y.png" />\n<bake-container style="background: url(./a.png)" />\n<bake-text>url(./font.ttf)</bake-text>';
    const native = imageAssets(root, 'windows');
    const out = native.plugin.transform(code, app).code;
    const file = [...native.assets.values()][0].file;
    assert.match(file, /^a\.[0-9a-f]{8}\.png$/);
    assert.ok(out.includes(`<Image source="asset://${file}" />`), out);
    assert.ok(out.includes(`url("asset://${file}")`), out);
    assert.ok(out.includes('https://x/y.png') && out.includes('url(./font.ttf)'), out);
    assert.deepEqual(
      native.errors.map((e) => [e.id, e.line]),
      [
        ['image-format', 2],
        ['image-missing', 3],
      ],
    );
    const hosts = native.plugin.transform('<bake-image src="./a.png"/><bake-view-video poster="./a.png"/>', app);
    assert.equal(hosts.code, `<bake-image src="asset://${file}"/><bake-view-video poster="asset://${file}"/>`);
    const dist = join(root, 'dist');
    const { manifest, files } = native.emit(dist);
    assert.deepEqual(manifest[file], {
      width: 1,
      height: 1,
      format: 'png',
      bytes: PNG_1x1.length,
      sha256: files[`assets/${file}`],
    });
    const web = imageAssets(root, 'web');
    assert.ok(web.plugin.transform('<img src="./a.png" />', app).code.includes(`src="./assets/${file}"`));
    assert.equal(native.plugin.load(join(root, 'src/a.png')), `export default ${JSON.stringify(`asset://${file}`)};`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('url()s of @font-face rules are fonts, not images; network images stay as they are', () => {
  const root = mkdtempSync(join(tmpdir(), 'bake-assets-'));
  try {
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'src/a.png'), PNG_1x1);
    const css = join(root, 'src/styles.css');
    const code =
      '@supports not (-bake-native: true) { @font-face { font-family: W; src: url(https://f.example/w.woff2); } }\n' +
      '@font-face { font-family: B; src: url("./b.png"); }\n.x { background: url(https://x/y.png); }\n.y { background: url(./a.png); }';
    // Android loads network images through its fetch transport like every native target.
    const native = imageAssets(root, 'android');
    const out = native.plugin.transform(code, css).code;
    assert.ok(out.includes('url(https://f.example/w.woff2)') && out.includes('url("./b.png")'), out);
    assert.ok(out.includes('url(https://x/y.png)'), out);
    assert.deepEqual(native.errors, []);
    assert.equal(native.assets.size, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
