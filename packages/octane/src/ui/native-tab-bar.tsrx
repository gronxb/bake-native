import { tabIcon, tabLabel } from '@bake-native/core/host';

// The platform tab bar behind @bake-native/octane/ui's TabBar on iOS and Android (ui/tab-bar.tsrx;
// internal, not exported from the package). A module of its own, marked free of side effects at
// build (build.ts PURE_MODULES): an app that does not render a tab bar does not bundle it.


/**
 * The screen's native tab bar: chrome outside the page, like `Header`. Render the selected
 * tab's page next to it; the page fills the screen above the bar and scrolls under a floating
 * bar (iOS 26 Liquid Glass) with the bar's inset. The bar is part of the first screen (baked
 * before JS) and switching tabs keeps each tab's scroll position.
 *
 *   <TabBar
 *     tabs={[{ id: 'home', title: 'Home', icon: 'home' }, { id: 'inbox', title: 'Inbox', icon: 'inbox', badge: 3 }]}
 *     selected={tab} onSelect={(id) => setTab(id)} />
 *
 * Controlled: tapping a tab calls `onSelect(id, { reselect })`; the bar shows the tab you render
 * as `selected` (bar and page switch in the same frame). Props (React Navigation bottom tabs /
 * react-native-bottom-tabs names):
 * - `tabs`: `[{ id, title?, label?, icon?, systemImage?, badge?, disabled? }]`. The tab shows
 *   `label` (React Navigation's `tabBarLabel`), else `title`. `icon`: a `TAB_ICONS` name or
 *   `{ sf, sfSelected?, path, pathSelected? }` (SF Symbol; Material 24x24 SVG path); or
 *   `systemImage`: an SF Symbol name (Android draws the table's path for it; web, macOS and Windows also
 *   draw the header's names)
 * - `selected`, `onSelect(id, { reselect })`
 * - `tintColor` (`tabBarActiveTintColor`), `inactiveTintColor`, `backgroundColor`
 * - `labeled` (default true), `hidden`
 * - `minimizeBehavior`: 'automatic' | 'never' | 'onScrollDown' | 'onScrollUp' (iOS 26)
 *
 * iOS: UITabBarController's bar. Android: a Material 3 navigation bar. The host keeps each tab's scroll position. Web, macOS
 * and Windows use the CSS bar (css-tab-bar.tsrx) instead.
 */
export function NativeTabBar(props) @{
  const tabs = props.tabs ?? [];
  const pick = (id) => props.onSelect?.(id, { reselect: id === props.selected });
  <bake-tabbar
    items={tabs.map((t) => ({ id: t.id, title: tabLabel(t), badge: t.badge == null ? undefined : String(t.badge), disabled: t.disabled ?? false, ...tabIcon(t) }))}
    selected={props.selected} tintColor={props.tintColor} inactiveTintColor={props.inactiveTintColor}
    backgroundColor={props.backgroundColor} labeled={props.labeled ?? true} hidden={props.hidden ?? false}
    minimizeBehavior={props.minimizeBehavior}
    onTabSelect={(e) => pick(e.id)}
  ></bake-tabbar>
}
