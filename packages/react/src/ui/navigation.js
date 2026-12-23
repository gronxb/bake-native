import { createElement as h, Fragment } from 'react';
import { headerHeights, headerIcons, tabIcon, tabIconPath, tabLabel } from '@bake-native/core/host';

const target = typeof __BAKE_TARGET__ === 'undefined' ? undefined : __BAKE_TARGET__;
const web = target === 'web';
const css = web || target === 'mac' || target === 'windows';
const cls = (...names) => names.filter(Boolean).join(' ');
/** The text of a badge that is drawn. The badge itself is hidden from screen readers, so its button or tab says it. */
const badgeText = (badge) => (badge == null || badge === '' ? undefined : String(badge));

function activateOnKey(handler) {
  return (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      handler();
    }
  };
}

function headerItems(items, p) {
  return items?.map((it) => {
    const path = headerIcons.icons[it.systemImage]?.path;
    const press = !it.disabled && p.onItemPress ? () => p.onItemPress(it.id) : undefined;
    const className = cls('bake-ui-header-item', path && 'bake-ui-header-item-icon', it.disabled && 'bake-ui-disabled');
    const style = p.tintColor ? { color: p.tintColor } : undefined;
    const label = path ? (it.title ?? it.id) : undefined;
    const badge = badgeText(it.badge);
    const props = web
      ? {
          key: it.id,
          type: 'button',
          className,
          disabled: it.disabled,
          style,
          'aria-label': label,
          'aria-description': badge,
          title: path ? it.title : undefined,
          onClick: press,
        }
      : {
          key: it.id,
          className,
          role: 'button',
          tabIndex: it.disabled ? -1 : 0,
          'aria-disabled': String(!!it.disabled),
          'aria-label': label,
          'aria-description': badge,
          style,
          onClick: press,
          onKeyDown: press ? activateOnKey(press) : undefined,
        };
    return h(
      web ? 'button' : 'bake-container',
      props,
      path
        ? h(
            'svg',
            {
              className: 'bake-ui-header-item-icon-svg',
              width: 24,
              height: 24,
              viewBox: '0 0 24 24',
              fill: 'currentColor',
              'aria-hidden': 'true',
            },
            h('path', { d: path }),
          )
        : h(web ? 'span' : 'bake-text', null, it.title ?? it.systemImage ?? it.id),
      badge && h(web ? 'span' : 'bake-text', { className: 'bake-ui-header-badge', 'aria-hidden': 'true' }, badge),
    );
  });
}

function CssHeader(p) {
  if (p.hidden) return null;
  const headerStyle = {
    height: `${p.largeTitle ? headerHeights.large : headerHeights.standard}px`,
    backgroundColor: p.transparent ? undefined : p.backgroundColor,
    color: p.titleColor,
  };
  return h(
    web ? 'header' : 'bake-container',
    {
      className: cls(
        'bake-ui-header',
        p.transparent && 'bake-ui-header-transparent',
        (p.shadowVisible === false || p.transparent) && 'bake-ui-header-no-shadow',
      ),
      role: 'banner',
      style: headerStyle,
    },
    headerItems(p.leftItems, p),
    h(
      web ? 'div' : 'bake-container',
      { className: 'bake-ui-header-title-wrap' },
      h(
        web ? 'div' : 'bake-text',
        {
          className: cls('bake-ui-header-title', p.largeTitle && 'bake-ui-header-title-large'),
          role: 'heading',
          'aria-level': 1,
        },
        p.title,
      ),
      !p.largeTitle && p.subtitle
        ? h(web ? 'div' : 'bake-text', { className: 'bake-ui-header-subtitle' }, p.subtitle)
        : null,
    ),
    headerItems(p.rightItems, p),
  );
}

function NativeHeader({
  onItemPress,
  largeTitle = false,
  transparent = false,
  shadowVisible = true,
  hidden = false,
  leftItems = [],
  rightItems = [],
  ...props
}) {
  return h('bake-header', {
    ...props,
    largeTitle,
    transparent,
    shadowVisible,
    hidden,
    leftItems,
    rightItems,
    onItemPress: onItemPress && ((e) => onItemPress(e.id)),
  });
}
export const Header = css ? CssHeader : NativeHeader;

function CssTabBar(p) {
  if (p.hidden) return null;
  const labeled = p.labeled !== false;
  const suffix = labeled ? '' : ' bake-ui-unlabeled';
  return h(
    Fragment,
    null,
    h(web ? 'div' : 'bake-container', { className: 'bake-ui-tabbar-space' + suffix }),
    h(
      web ? 'nav' : 'bake-container',
      { className: 'bake-ui-tabbar' + suffix, role: 'tablist', style: { backgroundColor: p.backgroundColor } },
      (p.tabs ?? []).map((t) => {
        const selected = t.id === p.selected;
        const color = selected ? (p.tintColor ?? '#007aff') : (p.inactiveTintColor ?? '#8e8e93');
        const badge = badgeText(t.badge);
        const select = !t.disabled && p.onSelect ? () => p.onSelect(t.id, { reselect: selected }) : undefined;
        return h(
          web ? 'div' : 'bake-container',
          {
            key: t.id,
            className: 'bake-ui-tab' + (t.disabled ? ' bake-ui-disabled' : ''),
            role: 'tab',
            tabIndex: t.disabled ? -1 : 0,
            'aria-selected': String(selected),
            'aria-disabled': String(!!t.disabled),
            'aria-label': tabLabel(t),
            'aria-description': badge,
            style: { color },
            onClick: select,
            onKeyDown: select ? activateOnKey(select) : undefined,
          },
          h(
            'svg',
            { className: 'bake-ui-tab-icon', width: 24, height: 24, viewBox: '0 0 24 24', 'aria-hidden': 'true' },
            h('path', { d: tabIconPath(t, selected), fill: color }),
          ),
          labeled && h(web ? 'span' : 'bake-text', { className: 'bake-ui-tab-label' }, tabLabel(t)),
          badge && h(web ? 'span' : 'bake-text', { className: 'bake-ui-badge', 'aria-hidden': 'true' }, badge),
        );
      }),
    ),
  );
}

function NativeTabBar({ tabs = [], onSelect, selected, labeled = true, hidden = false, ...props }) {
  return h('bake-tabbar', {
    ...props,
    selected,
    labeled,
    hidden,
    items: tabs.map((t) => ({
      id: t.id,
      title: tabLabel(t),
      badge: t.badge == null ? undefined : String(t.badge),
      disabled: t.disabled ?? false,
      ...tabIcon(t),
    })),
    onTabSelect: onSelect && ((e) => onSelect(e.id, { reselect: selected === e.id })),
  });
}
export const TabBar = css ? CssTabBar : NativeTabBar;
