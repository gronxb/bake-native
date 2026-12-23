import { headerHeights, headerIcons } from '@bake-native/core/host';
import '@bake-native/core/ui.css';

// @bake-native/octane/ui's CSS header (web; ui/header.tsrx picks it). A module of its own, free of side
// effects at build (build-plugins.ts pureModules): a native bundle does not contain it or ui.css.

// Constant, so a native build compiles no HTML element from this module.
const WEB = import.meta.env.BAKE_TARGET === 'web';

// The web has no SF Symbols. An item's `systemImage` is drawn from header-icons.json
// (Material Icons geometry, the table Windows and the build check share); a name not in it is a
// build error, so the title (or the bare name, with `bake-allow header-icon`) is only a fallback.
const iconPath = (it) => (it.systemImage ? headerIcons.icons[it.systemImage]?.path : undefined);

/** A sticky header, as high as the one the desktop hosts draw. Same props as NativeHeader. */
export function CssHeader(props) @{
  @if (WEB) {
    @if (!props.hidden) {
      <header class="bake-ui-header" style={{
        position: props.transparent ? 'fixed' : 'sticky', top: '0px', left: '0px', right: '0px', zIndex: 900,
        display: 'flex', alignItems: 'center', gap: '8px', padding: '0 16px', height: `${props.largeTitle ? headerHeights.large : headerHeights.standard}px`,
        flexShrink: 0, boxSizing: 'border-box',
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
        <div style={{
          flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: props.largeTitle ? '28px' : '17px', fontWeight: props.largeTitle ? 700 : 600, textAlign: props.largeTitle ? 'left' : 'center' }}>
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
  }
}
