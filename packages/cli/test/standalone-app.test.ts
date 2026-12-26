import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { expect, onTestFinished, test } from 'vitest';
import { standaloneApp, writeMobileApp } from '../cli/standalone-app.ts';
import type { BakeConfig } from '../src/config.ts';
import { resolvePermissions } from '@bake-native/codegen';

test('standalone Android manifest follows configured permissions when added and removed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-android-permissions-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const app = standaloneApp({ appId: 'org.example.test' }, dir, (message) => assert.fail(message))!;
  const android = app.resolveTarget('android');
  const read = () => readFileSync(join(dir, 'AndroidManifest.xml'), 'utf8');
  const permissions = resolvePermissions({ shared: { camera: 'Scan a receipt' }, targets: ['android'] });
  writeMobileApp(dir, 'android', android, permissions);
  assert.match(read(), /android\.permission\.CAMERA/);
  assert.match(read(), /android\.hardware\.camera/);
  assert.doesNotMatch(read(), /<application/);
  writeMobileApp(dir, 'android', android);
  assert.doesNotMatch(read(), /<uses-(permission|feature)/);
});

/** A PNG header; `mark` tells two images apart. */
const png = (mark: number) => {
  const bytes = Buffer.alloc(40);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]).copy(bytes);
  bytes.write('IHDR', 12, 'ascii');
  bytes.writeUInt32BE(8, 16);
  bytes.writeUInt32BE(8, 20);
  bytes[39] = mark;
  return bytes;
};
const LIGHT = 1;
const DARK = 2;
const IOS = 3;

type Splash = NonNullable<NonNullable<BakeConfig['app']>['splash']>;

/** What the build writes for a target: each file's path with its text, or the mark of its image. `existing` files
 *  are in the output folder before. */
function written(
  target: 'ios' | 'android',
  splash: Splash | undefined,
  overrides: Partial<BakeConfig['app']> = {},
  existing: string[] = [],
) {
  const root = mkdtempSync(join(tmpdir(), 'bake-splash-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  for (const [name, mark] of Object.entries({ light: LIGHT, dark: DARK, ios: IOS }))
    writeFileSync(join(root, `${name}.png`), png(mark));
  const app = standaloneApp({ appId: 'org.example.test', splash, ...overrides }, root, (message) => {
    throw new Error(message);
  })!;
  const out = join(root, 'out');
  for (const path of existing) {
    mkdirSync(dirname(join(out, path)), { recursive: true });
    writeFileSync(join(out, path), 'mine');
  }
  writeMobileApp(out, target, app.resolveTarget(target));
  return Object.fromEntries(
    readdirSync(out, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => {
        const file = join(entry.parentPath, entry.name);
        const bytes = readFileSync(file);
        return [relative(out, file).replaceAll('\\', '/'), file.endsWith('.png') ? bytes[39] : bytes.toString()];
      })
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );
}

const without = (files: Record<string, unknown>, other: Record<string, unknown>) =>
  Object.keys(files).filter((path) => !(path in other));
const catalog = (files: Record<string, unknown>, set: string) =>
  JSON.parse(String(files[`BakeNativeBrand.xcassets/${set}/Contents.json`]));
const DARK_APPEARANCE = [{ appearance: 'luminosity', value: 'dark' }];
const light: Splash = { image: './light.png', backgroundColor: '#FFFFFF' };

test('a launch screen without a dark variant writes the files it always wrote', () => {
  for (const target of ['ios', 'android'] as const) {
    expect(written(target, light)).toMatchSnapshot(target);
    expect(written(target, { backgroundColor: '#155EEF' })).toMatchSnapshot(`${target}, color only`);
    expect(written(target, undefined)).toMatchSnapshot(`${target}, no splash`);
  }
});

test('an empty dark variant changes nothing', () => {
  for (const target of ['ios', 'android'] as const)
    assert.deepEqual(written(target, { ...light, dark: {} }), written(target, light));
});

test('a dark color is added beside the light one, and the logo stays', () => {
  const splash: Splash = { ...light, dark: { backgroundColor: '#000000' } };

  const ios = written('ios', splash);
  assert.deepEqual(without(ios, written('ios', light)), []);
  const { colors } = catalog(ios, 'BakeNativeLaunchBackground.colorset');
  assert.deepEqual(
    colors.map((c: any) => [c.appearances, c.color.components.red, c.color.components.alpha]),
    [
      [undefined, '1.000000', '1.000'],
      [DARK_APPEARANCE, '0.000000', '1.000'],
    ],
  );
  assert.equal(catalog(ios, 'BakeNativeLaunchImage.imageset').images.length, 1);

  const android = written('android', splash);
  const before = written('android', light);
  assert.deepEqual(without(android, before), [
    'res/values-night-v31/bakenative-launch.xml',
    'res/values-night/bakenative-launch.xml',
  ]);
  for (const path of Object.keys(before)) assert.equal(android[path], before[path], path);
  assert.equal(
    android['res/values-night/bakenative-launch.xml'],
    '<resources><color name="bakenative_launch_background">#000000</color></resources>\n',
  );
});

test('the Android 12 theme for dark mode has every item of the light one, only the color differs', () => {
  // `night` ranks above the version: without its own copy, Android 12 would lose the splash attributes.
  const files = written('android', { ...light, dark: { backgroundColor: '#0A0B0C' } });
  const day = String(files['res/values-v31/bakenative-launch.xml']);
  const night = String(files['res/values-night-v31/bakenative-launch.xml']);
  assert.match(day, /windowSplashScreenBackground">#FFFFFF</);
  assert.equal(night, day.replace('#FFFFFF', '#0A0B0C'));
});

test('a dark image is used on both platforms, with and without a light one', () => {
  for (const splash of [
    { ...light, dark: { image: './dark.png', backgroundColor: '#000000' } },
    { backgroundColor: '#FFFFFF', dark: { image: './dark.png' } },
  ] as Splash[]) {
    const ios = written('ios', splash);
    const images = catalog(ios, 'BakeNativeLaunchImage.imageset').images;
    const entry = images.find((image: any) => image.appearances);
    assert.deepEqual(entry.appearances, DARK_APPEARANCE);
    assert.equal(entry.scale, '3x');
    assert.equal(ios[`BakeNativeBrand.xcassets/BakeNativeLaunchImage.imageset/${entry.filename}`], DARK);
    const any = images.filter((image: any) => !image.appearances);
    assert.equal(any.length, 1);
    assert.equal(any[0].filename, splash.image && 'launch.png');
    assert.match(String(ios['settings.yml']), /"UIImageName": "BakeNativeLaunchImage"/);

    const android = written('android', splash);
    // In the folder for every configuration, which Android's lint asks for.
    assert.equal(android['res/drawable-nodpi/bakenative_launch_dark.png'], DARK);
    for (const path of [
      'res/drawable-night/bakenative_launch_window.xml',
      'res/values-night-v31/bakenative-launch.xml',
    ])
      assert.match(String(android[path]), /@drawable\/bakenative_launch_dark\b/, path);
    for (const path of ['res/drawable/bakenative_launch_window.xml', 'res/values-v31/bakenative-launch.xml'])
      assert.equal(
        /@drawable\/bakenative_launch"|@drawable\/bakenative_launch</.test(String(android[path])),
        Boolean(splash.image),
      );
  }
});

test('a dark field that a target leaves out comes from the shared dark one, then from its own light one', () => {
  const splash: Splash = { ...light, dark: { backgroundColor: '#111111' } };
  // Its own light image and color: the shared dark color still counts, and the logo is its own.
  const own = written('ios', splash, { ios: { splash: { image: './ios.png', backgroundColor: '#EEEEEE' } } });
  assert.equal(own['BakeNativeBrand.xcassets/BakeNativeLaunchImage.imageset/launch.png'], IOS);
  assert.equal(catalog(own, 'BakeNativeLaunchImage.imageset').images.length, 1);
  assert.deepEqual(
    catalog(own, 'BakeNativeLaunchBackground.colorset').colors.map((c: any) => c.color.components.red),
    [(0xee / 255).toFixed(6), (0x11 / 255).toFixed(6)],
  );
  // Its own dark image: the color comes from the shared dark one.
  const image = written('android', splash, { android: { splash: { dark: { image: './dark.png' } } } });
  assert.match(String(image['res/values-night-v31/bakenative-launch.xml']), /#111111.*bakenative_launch_dark/);
  // No dark color anywhere: the target's own light color stays.
  const color = written('android', light, {
    android: { splash: { backgroundColor: '#DCEBFF', dark: { image: './dark.png' } } },
  });
  assert.match(String(color['res/values-night-v31/bakenative-launch.xml']), /#DCEBFF.*bakenative_launch_dark/);
});

test('files that already have these names are replaced, and nothing else is', () => {
  const splash: Splash = { ...light, dark: { image: './dark.png', backgroundColor: '#000000' } };
  for (const [target, other] of [
    ['ios', 'BakeNativeBrand.xcassets/Mine.colorset/Contents.json'],
    ['android', 'res/values-night/mine.xml'],
  ] as const) {
    const fresh = written(target, splash);
    assert.deepEqual(written(target, splash, {}, [...Object.keys(fresh), other]), { ...fresh, [other]: 'mine' });
  }
});

test('a dark variant is checked as the light one is', () => {
  const refused = (dark: any, message: RegExp, overrides = {}) =>
    assert.throws(() => written('ios', { ...light, dark }, overrides), message);
  for (const color of ['black', '#000', '#00000080', 'rgb(0,0,0)'])
    refused({ backgroundColor: color }, /^Error: app\.splash\.dark\.backgroundColor must be an opaque #RRGGBB color$/);
  refused({ image: './none.png' }, /app\.splash\.dark\.image: cannot read \.\/none\.png/);
  refused({ color: '#000000' }, /unknown key app\.splash\.dark\.color/);
  refused({ dark: {} }, /unknown key app\.splash\.dark\.dark/);
  refused('#000000', /app\.splash\.dark must be an object/);
  refused({}, /app\.ios\.splash\.dark\.backgroundColor must be an opaque #RRGGBB color/, {
    ios: { splash: { dark: { backgroundColor: 'black' } } },
  });
});
