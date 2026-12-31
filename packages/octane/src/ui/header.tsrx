import { CssHeader } from './css-header.tsrx';
import { NativeHeader } from './native-header.tsrx';

// @bake-native/octane/ui's Header: the screen's header, chrome over your page. Props follow React
// Navigation's native-stack header options:
//
//   import { Header } from '@bake-native/octane/ui';
//   <Header title="Inbox" largeTitle rightItems={[{ id: 'compose', systemImage: 'square.and.pencil' }]}
//     onItemPress={(id) => …} />
//
// On iOS the screen's own navigation bar (BakeNativeViewController's UINavigationController) shows
// it: the system bar, Liquid Glass on iOS 26, a large title that collapses as the page scrolls.
// Render it anywhere in the screen; the last one rendered wins. It takes no space in the page.
// On Android it goes to the Activity's action bar (or the host's Toolbar) when there is one, as
// iOS uses the host's navigation bar, and is the view's own Material top bar otherwise.
// On the web, macOS and Windows it is a sticky header drawn with the same CSS (css-header.tsrx).
//
// The choice is made at module level on BAKE_TARGET: a bundle contains only the header it uses.

const CSS =
  import.meta.env.BAKE_TARGET === 'web' ||
  import.meta.env.BAKE_TARGET === 'mac' ||
  import.meta.env.BAKE_TARGET === 'windows';

/**
 * Props (React Navigation native-stack names):
 * - `title`, `subtitle` (iOS 26, and web, macOS and Windows without `largeTitle`)
 * - `largeTitle`: a large title; iOS collapses it into the bar on scroll
 * - `transparent`: no bar background, the page starts under the bar (`headerTransparent`); set `titleColor`
 *   and `tintColor` with it
 * - `blurEffect`: 'systemMaterial' | 'systemThinMaterial' | 'systemUltraThinMaterial' | 'regular' | 'prominent' …
 * - `backgroundColor`, `tintColor` (buttons), `titleColor`, `shadowVisible` (default true)
 * - `backTitle`: the back button title the next screen shows
 * - `hidden`: no bar
 * - `leftItems`, `rightItems`: `[{ id, title?, systemImage?, badge?, disabled? }]`, `onItemPress(id)`.
 *   `systemImage`: an SF Symbol name from @bake-native/octane/header-icons.json (web, Android, macOS and
 *   Windows draw that table's icon; another name is a build error there)
 */
export const Header = CSS ? CssHeader : NativeHeader;
