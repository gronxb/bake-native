import headerIcons from './header-icons.json' with { type: 'json' };
import { tabIcon } from './tab-icons.js';

// Only macOS tabs also draw the header's icon names: the table is 9 KB, and every other bundle drops it.
const HEADER_NAMES =
  typeof __BAKE_TARGET__ !== 'undefined' && __BAKE_TARGET__ === 'mac' ? headerIcons.icons : undefined;

/**
 * The 24x24 SVG path the CSS tab bar draws for a tab: its own, one of `TAB_ICONS`, or on macOS a
 * header icon. '' without one.
 */
export function tabIconPath(tab, selected) {
  const icon = tabIcon(tab);
  const drawn = (path, name) => path || HEADER_NAMES?.[name]?.path;
  const own = selected ? drawn(icon.selectedIconPath, icon.selectedSystemImage) : undefined;
  return own || drawn(icon.iconPath, icon.systemImage) || '';
}
