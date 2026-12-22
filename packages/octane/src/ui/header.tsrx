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
// On the web it is a sticky header drawn with CSS.

import { headerIcons as HEADER_ICONS } from '@bake-native/core/host';

const WEB = import.meta.env.BAKE_TARGET === 'web';

// The web has no SF Symbols. An item's `systemImage` is drawn from header-icons.json
// (Material Icons geometry, the table Windows and the build check share); a name not in it is a
// build error, so the title (or the bare name, with `bake-allow header-icon`) is only a fallback.
// Native targets do not bundle the table (the host draws the icon).
const ICONS = WEB ? HEADER_ICONS.icons : null;
const iconPath = (it) => (it.systemImage ? ICONS?.[it.systemImage]?.path : undefined);

/**
 * Props (React Navigation native-stack names):
 * - `title`, `subtitle` (iOS 26)
 * - `largeTitle`: the large title that collapses into the bar on scroll
 * - `transparent`: no bar background, the page starts under the bar (`headerTransparent`)
 * - `blurEffect`: 'systemMaterial' | 'systemThinMaterial' | 'systemUltraThinMaterial' | 'regular' | 'prominent' …
 * - `backgroundColor`, `tintColor` (buttons), `titleColor`, `shadowVisible` (default true)
 * - `backTitle`: the back button title the next screen shows
 * - `hidden`: no bar
 * - `leftItems`, `rightItems`: `[{ id, title?, systemImage?, badge?, disabled? }]`, `onItemPress(id)`.
 *   `systemImage`: an SF Symbol name from @bake-native/octane/header-icons.json (web, Android and Windows
 *   draw that table's icon; another name is a build error there)
 */
export function Header(props) @{
  @if (WEB) {
    @if (!props.hidden) {
      <header class="bake-ui-header" style={{
        position: props.transparent ? 'fixed' : 'sticky', top: '0px', left: '0px', right: '0px', zIndex: 900,
        display: 'flex', alignItems: 'center', gap: '8px', padding: '10px 16px', minHeight: '44px', boxSizing: 'border-box',
        background: props.transparent ? 'transparent' : props.backgroundColor,
        backdropFilter: props.transparent ? 'none' : 'blur(20px)',
        borderBottom: props.shadowVisible === false || props.transparent ? '0' : undefined,
        color: props.titleColor, fontFamily: 'system-ui, -apple-system, sans-serif',
      }}>
        @for (const it of props.leftItems ?? []; key it.id) {
          <button style={{
              font: 'inherit', border: '0', background: 'none', color: props.tintColor ?? '#007aff', cursor: it.disabled ? 'default' : 'pointer',
              position: 'relative', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              minWidth: '32px', height: '32px', padding: iconPath(it) ? '0' : '0 4px', opacity: it.disabled ? 0.4 : 1,
            }}
            aria-label={iconPath(it) ? (it.title ?? it.id) : undefined} title={iconPath(it) ? it.title : undefined}
            disabled={it.disabled} onClick={() => props.onItemPress?.(it.id)}>
            @if (iconPath(it)) {
              <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d={iconPath(it)}></path></svg>
            } @else {
              <span>{it.title ?? it.systemImage ?? it.id}</span>
            }
            @if (it.badge != null && it.badge !== '') {
              <span style={{
                position: 'absolute', top: '-2px', right: '-4px', minWidth: '16px', height: '16px', padding: '0 4px',
                boxSizing: 'border-box', borderRadius: '8px', background: '#ff3b30', color: '#fff', fontSize: '11px', lineHeight: '16px',
              }}>{String(it.badge)}</span>
            }
          </button>        }
        <div style={{ flex: 1, fontSize: props.largeTitle ? '28px' : '17px', fontWeight: props.largeTitle ? 700 : 600, textAlign: props.largeTitle ? 'left' : 'center' }}>
          {props.title}
        </div>
        @for (const it of props.rightItems ?? []; key it.id) {
          <button style={{
              font: 'inherit', border: '0', background: 'none', color: props.tintColor ?? '#007aff', cursor: it.disabled ? 'default' : 'pointer',
              position: 'relative', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              minWidth: '32px', height: '32px', padding: iconPath(it) ? '0' : '0 4px', opacity: it.disabled ? 0.4 : 1,
            }}
            aria-label={iconPath(it) ? (it.title ?? it.id) : undefined} title={iconPath(it) ? it.title : undefined}
            disabled={it.disabled} onClick={() => props.onItemPress?.(it.id)}>
            @if (iconPath(it)) {
              <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d={iconPath(it)}></path></svg>
            } @else {
              <span>{it.title ?? it.systemImage ?? it.id}</span>
            }
            @if (it.badge != null && it.badge !== '') {
              <span style={{
                position: 'absolute', top: '-2px', right: '-4px', minWidth: '16px', height: '16px', padding: '0 4px',
                boxSizing: 'border-box', borderRadius: '8px', background: '#ff3b30', color: '#fff', fontSize: '11px', lineHeight: '16px',
              }}>{String(it.badge)}</span>
            }
          </button>        }
      </header>
    }
  } @else {
    <bake-header
      title={props.title} subtitle={props.subtitle} largeTitle={props.largeTitle ?? false}
      transparent={props.transparent ?? false} blurEffect={props.blurEffect}
      backgroundColor={props.backgroundColor} tintColor={props.tintColor} titleColor={props.titleColor}
      shadowVisible={props.shadowVisible ?? true} backTitle={props.backTitle} hidden={props.hidden ?? false}
      leftItems={props.leftItems ?? []} rightItems={props.rightItems ?? []}
      onItemPress={(e) => props.onItemPress?.(e.id)}
    ></bake-header>
  }
}
