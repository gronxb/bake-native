import { NativeHeader } from './native-header.tsrx';
import { CssHeader } from './css-header.tsrx';

// @bake-native/octane/ui's Header: the platform navigation bar (native-header.tsrx) on iOS and
// Android, and one shared CSS header (css-header.tsrx) on web, macOS and Windows so all three draw
// the exact same CSS definition.
// The choice is made at module level on BAKE_TARGET: desktop bundles drop NativeHeader and its
// <bake-header>, and mobile bundles drop CssHeader, header-icons.json and ui.css.

const CSS =
  import.meta.env.BAKE_TARGET === 'web' ||
  import.meta.env.BAKE_TARGET === 'mac' ||
  import.meta.env.BAKE_TARGET === 'windows';

export const Header = CSS ? CssHeader : NativeHeader;
