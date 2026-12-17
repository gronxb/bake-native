import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import type { BakeConfig } from '../src/config.js';
import { renderAndroidPermissionsManifest, type ResolvedPermissions } from '@bake-native/codegen';
import { buildXcodeGenGreenfieldDeps, readGreenfieldAppleDeps } from '../src/ios-greenfield-deps.js';

type Target = 'ios' | 'android';

const APP_ID = /^[a-zA-Z][a-zA-Z0-9_-]*(\.[a-zA-Z][a-zA-Z0-9_-]*)+$/;
const ANDROID_ID = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/;
const APPLE_ID = /^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+$/;
const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export function standaloneApp(value: unknown, root: string, fail: (what: string) => never) {
  if (value === undefined) return undefined;

  function fields(value: unknown, name: string, allowed: string[]) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) fail(`${name} must be an object`);
    const entries = Object.entries(value);
    for (const [key] of entries) if (!allowed.includes(key)) fail(`unknown key ${name}.${key}`);
    return new Map<string, unknown>(entries);
  }
  function optionalString(value: unknown, name: string, pattern: RegExp, expected: string) {
    if (value === undefined) return undefined;
    if (typeof value !== 'string' || !pattern.test(value)) fail(`${name} must be ${expected}`);
    return value;
  }
  function image(value: unknown, name: string) {
    const file = optionalString(value, name, /\.png$/i, 'a relative PNG path');
    if (file === undefined) return undefined;
    if (isAbsolute(file) || /^[a-z]:[/\\]/i.test(file)) fail(`${name} must be relative to bake.config.ts`);
    let bytes: Buffer;
    try {
      bytes = readFileSync(resolve(root, file));
    } catch {
      return fail(`${name}: cannot read ${file}; give the path to a PNG file relative to bake.config.ts`);
    }
    if (bytes.length < 33 || !bytes.subarray(0, 8).equals(PNG) || bytes.toString('ascii', 12, 16) !== 'IHDR')
      fail(`${name}: ${file} is not a PNG`);
    const width = bytes.readUInt32BE(16),
      height = bytes.readUInt32BE(20);
    if (width === 0 || height === 0) fail(`${name}: ${file} has invalid PNG dimensions`);
    return { bytes, width, height };
  }
  function settings(entries: Map<string, unknown>, name: string) {
    const s = entries.get('splash');
    const splash = s === undefined ? undefined : fields(s, `${name}.splash`, ['image', 'backgroundColor']);
    return {
      appId: optionalString(entries.get('appId'), `${name}.appId`, APP_ID, 'a reverse-DNS ID, such as com.example.app'),
      icon: image(entries.get('icon'), `${name}.icon`),
      splash: splash && {
        image: image(splash.get('image'), `${name}.splash.image`),
        backgroundColor: optionalString(
          splash.get('backgroundColor'),
          `${name}.splash.backgroundColor`,
          /^#[\da-f]{6}$/i,
          'an opaque #RRGGBB color',
        ),
      },
    };
  }

  const all = fields(value, 'app', [
    'name',
    'publisher',
    'copyright',
    'appId',
    'icon',
    'splash',
    'ios',
    'android',
    'mac',
    'windows',
    'desktop',
  ]);
  const name = optionalString(
    all.get('name'),
    'app.name',
    /^(?!\s*$)[^\u0000-\u001f$]+$/,
    'a non-empty single-line name without $',
  );
  const publisher = optionalString(
    all.get('publisher'),
    'app.publisher',
    /^(?!\s*$)[^\u0000-\u001f"`$]{1,128}$/,
    'a non-empty single-line publisher (up to 128 characters, without ", ` or $)',
  );
  const copyright = optionalString(
    all.get('copyright'),
    'app.copyright',
    /^(?!\s*$)[^\u0000-\u001f"`$]{1,128}$/,
    'a non-empty single-line copyright (up to 128 characters, without ", ` or $)',
  );
  const common = settings(all, 'app');
  const forTarget = (target: Target, extra: string[] = []) => {
    const override = all.get(target);
    return override === undefined
      ? new Map<string, unknown>()
      : fields(override, `app.${target}`, ['appId', 'icon', 'splash', ...extra]);
  };
  const ios = settings(forTarget('ios'), 'app.ios');
  const androidFields = forTarget('android', ['adaptiveIcon']);
  const android = settings(androidFields, 'app.android');
  const adaptive = androidFields.get('adaptiveIcon');
  const adaptiveIcon =
    adaptive === undefined
      ? undefined
      : (() => {
          const value = fields(adaptive, 'app.android.adaptiveIcon', ['foregroundImage', 'backgroundColor']);
          const foreground = image(value.get('foregroundImage'), 'app.android.adaptiveIcon.foregroundImage');
          const backgroundColor = optionalString(
            value.get('backgroundColor'),
            'app.android.adaptiveIcon.backgroundColor',
            /^#[\da-f]{6}$/i,
            'an opaque #RRGGBB color',
          );
          if (!foreground || !backgroundColor)
            fail('app.android.adaptiveIcon requires foregroundImage and backgroundColor');
          return { foreground, backgroundColor };
        })();
  function resolveTarget(target: Target) {
    const local = target === 'ios' ? ios : android;
    const appId = local.appId ?? common.appId;
    const pattern = target === 'ios' ? APPLE_ID : ANDROID_ID;
    if (!appId || !pattern.test(appId))
      fail(`set app.appId or app.${target}.appId to a reverse-DNS identifier valid on ${target}`);
    const icon = local.icon ?? common.icon;
    if (target === 'ios' && icon && (icon.width !== 1024 || icon.height !== 1024))
      fail('app.ios.icon must be a 1024×1024 PNG');
    const splash =
      local.splash || common.splash
        ? {
            image: local.splash?.image ?? common.splash?.image,
            backgroundColor: local.splash?.backgroundColor ?? common.splash?.backgroundColor ?? '#ffffff',
          }
        : undefined;
    return { appId, name, icon, splash, adaptiveIcon: target === 'android' ? adaptiveIcon : undefined };
  }
  const desktop = all.get('desktop');
  const shell = desktop === undefined ? new Map<string, unknown>() : fields(desktop, 'app.desktop', ['window', 'tray']);
  const windowFields = shell.has('window')
    ? fields(shell.get('window'), 'app.desktop.window', ['startVisible', 'titleBar', 'showInTaskbar', 'alwaysOnTop'])
    : new Map<string, unknown>();
  function bool(key: string, fallback: boolean) {
    const setting = windowFields.get(key);
    if (setting === undefined) return fallback;
    if (typeof setting !== 'boolean') fail(`app.desktop.window.${key} must be a boolean`);
    return setting;
  }
  const titleBar = windowFields.has('titleBar') ? windowFields.get('titleBar') : 'system';
  if (titleBar !== 'system' && titleBar !== 'hidden') fail('app.desktop.window.titleBar must be system or hidden');
  const window = {
    startVisible: bool('startVisible', true),
    titleBar,
    showInTaskbar: bool('showInTaskbar', true),
    alwaysOnTop: bool('alwaysOnTop', false),
  };
  const trayFields = shell.has('tray') ? fields(shell.get('tray'), 'app.desktop.tray', ['click', 'menu']) : undefined;
  const click = trayFields?.has('click') ? trayFields.get('click') : 'menu';
  if (click !== 'menu' && click !== 'toggle') fail('app.desktop.tray.click must be menu or toggle');
  type Tray = NonNullable<NonNullable<NonNullable<BakeConfig['app']>['desktop']>['tray']>;
  const actions: NonNullable<Tray['menu']> = [
    { label: 'Show', action: 'show' },
    { label: 'Hide', action: 'hide' },
    { label: 'Quit', action: 'quit' },
  ];
  const items = trayFields?.get('menu');
  const menu =
    items === undefined
      ? actions
      : (() => {
          if (!Array.isArray(items) || !items.length) fail('app.desktop.tray.menu must be a non-empty array');
          return items.map((item: unknown, index: number): NonNullable<Tray['menu']>[number] => {
            const path = `app.desktop.tray.menu[${index}]`;
            const entry = fields(item, path, ['label', 'action', 'id']);
            const label = optionalString(
              entry.get('label'),
              `${path}.label`,
              /^(?!\s*$)[^\u0000-\u001f]+$/,
              'a non-empty single-line label',
            );
            const action = entry.get('action');
            if (label === undefined) fail(`${path}.label is required`);
            if (action === 'app') {
              const id = optionalString(entry.get('id'), `${path}.id`, /^[a-z][a-z0-9-]*$/, 'a lowercase action ID');
              if (id === undefined) fail(`${path}.id is required for an app action`);
              return { label, action, id };
            }
            if (entry.has('id')) fail(`${path}.id is only used for app actions`);
            if (action !== 'show' && action !== 'hide' && action !== 'toggle' && action !== 'quit')
              fail(`${path}.action must be show, hide, toggle, quit or app`);
            return { label, action };
          });
        })();
  if (
    (trayFields && click === 'menu' && !menu.some(({ action }) => action === 'show' || action === 'toggle')) ||
    (!trayFields && (!window.startVisible || !window.showInTaskbar))
  )
    fail(
      'app.desktop requires a tray with a show or toggle action when the window cannot be restored from the system shell',
    );

  const desktopTarget = (target: 'mac' | 'windows') => {
    const key = `app.${target}`;
    const raw = all.get(target);
    if (raw !== undefined && raw !== null && typeof raw === 'object' && !Array.isArray(raw)) {
      const targetKeys =
        target === 'mac'
          ? ['dmg', 'minimumSystemVersion', 'resources', 'signing', 'notarize', 'updates']
          : ['nsis', 'msix', 'resources', 'signing', 'updates'];
      for (const wrong of targetKeys) {
        if (Object.hasOwn(raw, wrong)) {
          fail(`${key}.${wrong} belongs in targets: { target: '${target}', ${wrong}: ... }`);
        }
      }
    }
    const entries = all.has(target) ? fields(raw, key, ['appId', 'icon']) : new Map<string, unknown>();
    const ext = target === 'mac' ? 'icns' : 'ico';
    const file = optionalString(
      entries.get('icon'),
      `${key}.icon`,
      new RegExp(`\\.${ext}$`, 'i'),
      `a relative .${ext} path`,
    );
    let icon: Buffer | undefined;
    if (file !== undefined) {
      if (isAbsolute(file) || /^[a-z]:/i.test(file)) fail(`${key}.icon must be relative to bake.config.ts`);
      try {
        icon = readFileSync(resolve(root, file));
      } catch {
        fail(`${key}.icon: cannot read ${file}`);
      }
      if (
        target === 'mac'
          ? icon.length < 8 || icon.toString('ascii', 0, 4) !== 'icns' || icon.readUInt32BE(4) !== icon.length
          : icon.length < 22 || icon.readUInt32LE(0) !== 0x00010000 || !icon.readUInt16LE(4)
      )
        fail(`${key}.icon: ${file} is not a valid .${ext} icon`);
    }
    const appId = optionalString(entries.get('appId'), `${key}.appId`, APP_ID, 'a reverse-DNS ID') ?? common.appId;
    return { appId, icon };
  };
  const mac = desktopTarget('mac');
  const windows = desktopTarget('windows');
  function resolveDesktop(target: 'mac' | 'windows') {
    const { appId, icon } = target === 'mac' ? mac : windows;
    if (!appId || (target === 'mac' ? !APPLE_ID.test(appId) : appId.length > 128))
      fail(`set app.appId or app.${target}.appId to a reverse-DNS identifier valid on ${target}`);
    return { appId, name, publisher, copyright, icon, window, tray: trayFields && { click, menu } };
  }
  return { resolveTarget, resolveDesktop };
}

type Resolved = ReturnType<NonNullable<ReturnType<typeof standaloneApp>>['resolveTarget']>;
const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';

export function writeMobileApp(
  dir: string,
  target: Target,
  app: Resolved,
  permissions?: ResolvedPermissions,
  root?: string,
) {
  const put = (path: string, data: string | Buffer) => {
    const file = join(dir, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, data);
  };

  if (target === 'ios') {
    const settings: Record<string, string> = {};
    if (app.appId) settings.PRODUCT_BUNDLE_IDENTIFIER = app.appId;
    if (app.name) settings.BAKENATIVE_DISPLAY_NAME = app.name;
    const catalog = 'BakeNativeBrand.xcassets';
    const info = { author: 'xcode', version: 1 };
    const launch: Record<string, string> = {};
    if (app.icon) {
      settings.ASSETCATALOG_COMPILER_APPICON_NAME = 'BakeNativeAppIcon';
      put(
        `${catalog}/BakeNativeAppIcon.appiconset/Contents.json`,
        json({
          images: [{ filename: 'icon.png', idiom: 'universal', platform: 'ios', size: '1024x1024' }],
          info,
        }),
      );
      put(`${catalog}/BakeNativeAppIcon.appiconset/icon.png`, app.icon.bytes);
    }
    if (app.splash) {
      launch.UIColorName = 'BakeNativeLaunchBackground';
      const { backgroundColor } = app.splash;
      const channel = (offset: number) => (parseInt(backgroundColor.slice(offset, offset + 2), 16) / 255).toFixed(6);
      const components = { red: channel(1), green: channel(3), blue: channel(5), alpha: '1.000' };
      put(
        `${catalog}/BakeNativeLaunchBackground.colorset/Contents.json`,
        json({
          colors: [{ idiom: 'universal', color: { 'color-space': 'srgb', components } }],
          info,
        }),
      );
      if (app.splash.image) {
        launch.UIImageName = 'BakeNativeLaunchImage';
        put(
          `${catalog}/BakeNativeLaunchImage.imageset/Contents.json`,
          json({ images: [{ filename: 'launch.png', idiom: 'universal', scale: '3x' }], info }),
        );
        put(`${catalog}/BakeNativeLaunchImage.imageset/launch.png`, app.splash.image.bytes);
      }
    }
    if (app.icon || app.splash) put(`${catalog}/Contents.json`, json({ info }));
    const greenfield = root ? buildXcodeGenGreenfieldDeps(root, readGreenfieldAppleDeps(root)) : null;
    const hasPackages = greenfield != null && Object.keys(greenfield.packages).length > 0;
    const hasDeps = greenfield != null && greenfield.dependencies.length > 0;
    put(
      'settings.yml',
      json({
        ...(hasPackages ? { packages: greenfield.packages } : {}),
        targetTemplates: {
          BakeNativeBranding: {
            settings: { base: settings },
            info: { properties: { UILaunchScreen: launch, ...(permissions?.iosInfoPlist ?? {}) } },
            ...(hasDeps ? { dependencies: greenfield.dependencies } : {}),
          },
        },
      }),
    );
    return;
  }

  // The standalone activity uses the runtime directly, without a generated Gradle library.
  put(
    'AndroidManifest.xml',
    renderAndroidPermissionsManifest(permissions?.androidUsesPermissions ?? [], permissions?.androidUsesFeatures),
  );
  const properties = new Map<string, string>();
  if (app.appId) properties.set('appId', app.appId);
  if (app.name) properties.set('name', app.name);
  if (app.icon) {
    put('res/mipmap-nodpi/bakenative_icon.png', app.icon.bytes);
    properties.set('icon', '@mipmap/bakenative_icon');
  }
  if (app.adaptiveIcon) {
    put('res/drawable-nodpi/bakenative_icon_foreground.png', app.adaptiveIcon.foreground.bytes);
    put(
      'res/values/bakenative-icon.xml',
      `<resources><color name="bakenative_icon_background">${app.adaptiveIcon.backgroundColor}</color></resources>\n`,
    );
    put(
      'res/mipmap-anydpi-v26/bakenative_adaptive.xml',
      '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android"><background android:drawable="@color/bakenative_icon_background"/><foreground android:drawable="@drawable/bakenative_icon_foreground"/></adaptive-icon>\n',
    );
    properties.set('icon', '@mipmap/bakenative_adaptive');
  }
  if (app.splash) {
    properties.set('theme', '@style/BakeNativeLaunchTheme');
    const base = '<item name="android:windowActionBar">false</item><item name="android:windowNoTitle">true</item>';
    const image = app.splash.image;
    if (image) put('res/drawable-nodpi/bakenative_launch.png', image.bytes);
    put(
      'res/values/bakenative-launch.xml',
      `<resources><style name="BakeNativeLaunchTheme" parent="@style/Theme.App">${base}<item name="android:windowBackground">@drawable/bakenative_launch_window</item></style><color name="bakenative_launch_background">${app.splash.backgroundColor}</color></resources>\n`,
    );
    put(
      'res/drawable/bakenative_launch_window.xml',
      `<layer-list xmlns:android="http://schemas.android.com/apk/res/android"><item android:drawable="@color/bakenative_launch_background"/>${image ? '<item android:gravity="center" android:width="144dp" android:height="144dp" android:drawable="@drawable/bakenative_launch"/>' : ''}</layer-list>\n`,
    );
    put(
      'res/values-v31/bakenative-launch.xml',
      `<resources><style name="BakeNativeLaunchTheme" parent="@style/Theme.App">${base}<item name="android:windowSplashScreenBackground">${app.splash.backgroundColor}</item>${image ? '<item name="android:windowSplashScreenAnimatedIcon">@drawable/bakenative_launch</item>' : ''}</style></resources>\n`,
    );
  }
  put('app.properties', [...properties].map(([key, value]) => `${key}=${value.replaceAll('\\', '\\\\')}\n`).join(''));
}
