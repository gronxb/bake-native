import headerIcons from './header-icons.json' with { type: 'json' };
import { tabIcon } from './tab-icons.js';

// A module of its own: only the CSS tab bar (web, macOS and Windows) draws the header's icons too,
// so a bundle for iOS or Android does not carry that table.
const drawn = (path, name) => path || headerIcons.icons[name]?.path;

/** The 24x24 SVG path the CSS tab bar draws for a tab: its own, one of `TAB_ICONS`, or a header icon. */
export function tabIconPath(tab, selected) {
  const icon = tabIcon(tab);
  const own = selected ? drawn(icon.selectedIconPath, icon.selectedSystemImage) : undefined;
  return own || drawn(icon.iconPath, icon.systemImage) || '';
}
