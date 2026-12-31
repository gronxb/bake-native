// The launch screen's files of a standalone app: `app.splash` of bake.config.ts as an asset catalog (iOS) and as
// resources (Android). A dark variant only adds files and entries: without one the output is the same as before.

interface SplashLook {
  image?: { bytes: Buffer };
  /** Opaque #RRGGBB. */
  backgroundColor: string;
}

export interface Splash extends SplashLook {
  /** What the system shows in dark mode: complete, so a field the app left out has its light value here. */
  dark?: SplashLook;
}

/** Each file's path below `native-app/`, with its content. */
type Files = Record<string, string | Buffer>;

const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';

const CATALOG = 'BakeNativeBrand.xcassets';
const info = { author: 'xcode', version: 1 };
const DARK = { appearances: [{ appearance: 'luminosity', value: 'dark' }] };

/** The catalog's color set and image set, and `UILaunchScreen` of Info.plist, which names them. */
export function iosSplash(splash: Splash): { files: Files; launch: Record<string, string> } {
  const { dark } = splash;
  const color = (hex: string) => {
    const channel = (offset: number) => (parseInt(hex.slice(offset, offset + 2), 16) / 255).toFixed(6);
    const components = { red: channel(1), green: channel(3), blue: channel(5), alpha: '1.000' };
    return { idiom: 'universal', color: { 'color-space': 'srgb', components } };
  };
  const launch: Record<string, string> = { UIColorName: 'BakeNativeLaunchBackground' };
  const files: Files = {
    [`${CATALOG}/BakeNativeLaunchBackground.colorset/Contents.json`]: json({
      colors: [color(splash.backgroundColor), ...(dark ? [{ ...DARK, ...color(dark.backgroundColor) }] : [])],
      info,
    }),
  };
  const darkImage = dark?.image === splash.image ? undefined : dark?.image;
  if (splash.image || darkImage) {
    launch.UIImageName = 'BakeNativeLaunchImage';
    const set = `${CATALOG}/BakeNativeLaunchImage.imageset`;
    const image = (filename?: string) => ({ filename, idiom: 'universal', scale: '3x' });
    files[`${set}/Contents.json`] = json({
      images: [image(splash.image && 'launch.png'), ...(darkImage ? [{ ...DARK, ...image('launch-dark.png') }] : [])],
      info,
    });
    if (splash.image) files[`${set}/launch.png`] = splash.image.bytes;
    if (darkImage) files[`${set}/launch-dark.png`] = darkImage.bytes;
  }
  return { files, launch };
}

const THEME = 'BakeNativeLaunchTheme';
const BASE = '<item name="android:windowActionBar">false</item><item name="android:windowNoTitle">true</item>';
const resources = (content: string) => `<resources>${content}</resources>\n`;
const theme = (items: string) => `<style name="${THEME}" parent="@style/Theme.App">${BASE}${items}</style>`;
const color = (hex: string) => `<color name="bakenative_launch_background">${hex}</color>`;

/** Android 12 and later: the system's own splash screen, set up by the theme. */
const systemSplash = (hex: string, image?: string) =>
  resources(
    theme(
      `<item name="android:windowSplashScreenBackground">${hex}</item>${image ? `<item name="android:windowSplashScreenAnimatedIcon">@drawable/${image}</item>` : ''}`,
    ),
  );

/** Before Android 12: the window's background, a color with the image in the middle. */
const launchWindow = (image?: string) =>
  `<layer-list xmlns:android="http://schemas.android.com/apk/res/android"><item android:drawable="@color/bakenative_launch_background"/>${image ? `<item android:gravity="center" android:width="144dp" android:height="144dp" android:drawable="@drawable/${image}"/>` : ''}</layer-list>\n`;

export const ANDROID_LAUNCH_THEME = `@style/${THEME}`;

export function androidSplash({ image, backgroundColor, dark }: Splash): Files {
  const name = image && 'bakenative_launch';
  const files: Files = {
    'res/values/bakenative-launch.xml': resources(
      theme('<item name="android:windowBackground">@drawable/bakenative_launch_window</item>') + color(backgroundColor),
    ),
    'res/drawable/bakenative_launch_window.xml': launchWindow(name),
    'res/values-v31/bakenative-launch.xml': systemSplash(backgroundColor, name),
  };
  if (image) files['res/drawable-nodpi/bakenative_launch.png'] = image.bytes;
  if (!dark) return files;
  // Its own name in the folder for every configuration: a resource that only a `night` folder has is an error in
  // Android's lint (MissingDefaultResource), which a release build runs.
  const ownImage = dark.image !== image;
  const darkName = ownImage ? 'bakenative_launch_dark' : name;
  files['res/values-night/bakenative-launch.xml'] = resources(color(dark.backgroundColor));
  // `night` ranks above the version, so Android 12 needs the whole theme here again.
  files['res/values-night-v31/bakenative-launch.xml'] = systemSplash(dark.backgroundColor, darkName);
  if (ownImage && dark.image) {
    files['res/drawable-nodpi/bakenative_launch_dark.png'] = dark.image.bytes;
    files['res/drawable-night/bakenative_launch_window.xml'] = launchWindow(darkName);
  }
  return files;
}
