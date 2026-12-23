import { Banner, BlockText, Box, HeaderButton, HeadingText, Label } from './bindings.tsrx';
import { headerHeights, headerIcons } from '@bake-native/core/host';
import '@bake-native/core/ui.css';

// @bake-native/octane/ui's CSS header (web, macOS and Windows; ui/header.tsrx picks it). A module
// of its own, free of side effects at build (build-plugins.ts pureModules): iOS and Android render
// the platform navigation bar instead and do not bundle this module, header-icons.json, or ui.css.

const ICONS = headerIcons.icons;
const iconPath = (it) => (it.systemImage ? ICONS?.[it.systemImage]?.path : undefined);
const cls = (...names) => names.filter(Boolean).join(' ');
/** The text of a badge that is drawn. The badge itself is hidden from screen readers, so its button or tab says it. */
const badgeText = (badge) => (badge == null || badge === '' ? undefined : String(badge));

function onActivateKey(e, run) {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    run();
  }
}

export function CssHeader(props) @{
  @if (!props.hidden) {
    <Banner
      class={cls(
        'bake-ui-header',
        props.transparent ? 'bake-ui-header-transparent' : '',
        props.shadowVisible === false || props.transparent ? 'bake-ui-header-no-shadow' : '',
      )}
      style={{
        height: `${props.largeTitle ? headerHeights.large : headerHeights.standard}px`,
        backgroundColor: props.transparent ? undefined : props.backgroundColor,
        color: props.titleColor,
      }}
    >
      @for (const it of props.leftItems ?? []; key it.id) {
        <HeaderButton
          class={cls('bake-ui-header-item', iconPath(it) ? 'bake-ui-header-item-icon' : '', it.disabled ? 'bake-ui-disabled' : '')}
          style={props.tintColor ? { color: props.tintColor } : undefined}
          aria-label={iconPath(it) ? (it.title ?? it.id) : undefined}
          aria-description={badgeText(it.badge)}
          title={iconPath(it) ? it.title : undefined}
          disabled={it.disabled}
          onClick={() => props.onItemPress?.(it.id)}
          onKeyDown={(e) => onActivateKey(e, () => props.onItemPress?.(it.id))}
        >
          @if (iconPath(it)) {
            <svg class="bake-ui-header-item-icon-svg" width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d={iconPath(it)}></path>
            </svg>
          } @else {
            <Label>{it.title ?? it.systemImage ?? it.id}</Label>
          }
          @if (badgeText(it.badge)) {
            <Label class="bake-ui-header-badge" aria-hidden="true">{badgeText(it.badge)}</Label>
          }
        </HeaderButton>
      }
      <Box class="bake-ui-header-title-wrap">
        <HeadingText
          class={cls('bake-ui-header-title', props.largeTitle ? 'bake-ui-header-title-large' : '')}
          aria-level="1"
        >
          {props.title}
        </HeadingText>
        @if (!props.largeTitle && props.subtitle) {
          <BlockText class="bake-ui-header-subtitle">{props.subtitle}</BlockText>
        }
      </Box>
      @for (const it of props.rightItems ?? []; key it.id) {
        <HeaderButton
          class={cls('bake-ui-header-item', iconPath(it) ? 'bake-ui-header-item-icon' : '', it.disabled ? 'bake-ui-disabled' : '')}
          style={props.tintColor ? { color: props.tintColor } : undefined}
          aria-label={iconPath(it) ? (it.title ?? it.id) : undefined}
          aria-description={badgeText(it.badge)}
          title={iconPath(it) ? it.title : undefined}
          disabled={it.disabled}
          onClick={() => props.onItemPress?.(it.id)}
          onKeyDown={(e) => onActivateKey(e, () => props.onItemPress?.(it.id))}
        >
          @if (iconPath(it)) {
            <svg class="bake-ui-header-item-icon-svg" width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d={iconPath(it)}></path>
            </svg>
          } @else {
            <Label>{it.title ?? it.systemImage ?? it.id}</Label>
          }
          @if (badgeText(it.badge)) {
            <Label class="bake-ui-header-badge" aria-hidden="true">{badgeText(it.badge)}</Label>
          }
        </HeaderButton>
      }
    </Banner>
  }
}
