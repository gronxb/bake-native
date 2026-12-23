import { Box, Label, TabList } from './bindings.tsrx';
import { tabIconPath, tabLabel } from '@bake-native/core/host';
import '@bake-native/core/ui.css';

// @bake-native/octane/ui's CSS tab bar (web, macOS and Windows; ui/tab-bar.tsrx picks it). A module
// of its own, free of side effects at build (build-plugins.ts pureModules): iOS and Android render
// the platform bar instead and do not contain it or ui.css.

const cls = (...names) => names.filter(Boolean).join(' ');
/** The text of a badge that is drawn. The badge itself is hidden from screen readers, so its button or tab says it. */
const badgeText = (badge) => (badge == null || badge === '' ? undefined : String(badge));

/**
 * The CSS tab bar: fixed to the bottom of the root viewport, with a spacer of its height at its
 * place in the page so the page's end stays above it. Same props and callbacks as NativeTabBar.
 */
export function CssTabBar(props) @{
  const tabs = props.tabs ?? [];
  const labeled = props.labeled !== false;
  const tint = props.tintColor ?? '#007aff';
  const idle = props.inactiveTintColor ?? '#8e8e93';
  @if (!props.hidden) {
    <>
    <Box class={cls('bake-ui-tabbar-space', labeled ? '' : 'bake-ui-unlabeled')}></Box>
    <TabList class={cls('bake-ui-tabbar', labeled ? '' : 'bake-ui-unlabeled')} role="tablist" style={{ backgroundColor: props.backgroundColor }}>
      @for (const t of tabs; key t.id) {
        <Box
          class={cls('bake-ui-tab', t.disabled ? 'bake-ui-disabled' : '')}
          role="tab"
          tabindex={t.disabled ? -1 : 0}
          aria-selected={t.id === props.selected ? 'true' : 'false'}
          aria-disabled={t.disabled ? 'true' : 'false'}
          aria-label={tabLabel(t)}
          aria-description={badgeText(t.badge)}
          style={{ color: t.id === props.selected ? tint : idle }}
          onClick={() => {
            if (!t.disabled) props.onSelect?.(t.id, { reselect: t.id === props.selected });
          }}
          onKeyDown={(e) => {
            if (!t.disabled && (e.key === 'Enter' || e.key === ' ')) {
              e.preventDefault();
              props.onSelect?.(t.id, { reselect: t.id === props.selected });
            }
          }}
        >
          <svg class="bake-ui-tab-icon" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
            <path
              d={tabIconPath(t, t.id === props.selected)}
              fill={t.id === props.selected ? tint : idle}
            ></path>
          </svg>
          {/* bake-allow aot-template-program -- labels are on or off for the whole bar, so every row of one bar has one shape */}
          @if (labeled) {
            <Label class="bake-ui-tab-label">{tabLabel(t)}</Label>
          }
          @if (badgeText(t.badge)) {
            <Label class="bake-ui-badge" aria-hidden="true">{badgeText(t.badge)}</Label>
          }
        </Box>
      }
    </TabList>
    </>
  }
}
