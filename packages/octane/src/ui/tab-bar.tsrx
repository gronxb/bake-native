import { NativeTabBar } from './native-tab-bar.tsrx';
import { CssTabBar } from './css-tab-bar.tsrx';

// @bake-native/octane/ui's TabBar: the platform bar (native-tab-bar.tsrx) on iOS and Android, and
// one shared CSS bar (css-tab-bar.tsrx) on web, macOS and Windows so all three draw the same CSS
// definition.
// The choice is made at module level on BAKE_TARGET: desktop bundles drop NativeTabBar and its
// <bake-tabbar>, and mobile bundles drop CssTabBar and ui.css.

const CSS =
  import.meta.env.BAKE_TARGET === 'web' ||
  import.meta.env.BAKE_TARGET === 'mac' ||
  import.meta.env.BAKE_TARGET === 'windows';

export const TabBar = CSS ? CssTabBar : NativeTabBar;
