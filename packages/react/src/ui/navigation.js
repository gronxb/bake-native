import { createElement as h, Fragment } from 'react';
import { headerHeights, headerIcons, tabIcon, tabLabel } from '@bake-native/core/host';

const target = typeof __BAKE_TARGET__ === 'undefined' ? undefined : __BAKE_TARGET__;
const web = target === 'web';

function headerItems(items, p) {
  return items?.map((it) => {
    const path = headerIcons.icons[it.systemImage]?.path;
    return h(
      'button',
      {
        key: it.id,
        disabled: it.disabled,
        onClick: () => p.onItemPress?.(it.id),
        'aria-label': path ? (it.title ?? it.id) : undefined,
        title: path ? it.title : undefined,
        style: {
          font: 'inherit',
          border: 0,
          background: 'none',
          color: p.tintColor ?? '#007aff',
          cursor: it.disabled ? 'default' : 'pointer',
          opacity: it.disabled ? 0.4 : 1,
          position: 'relative',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          minWidth: '32px',
          height: '32px',
          padding: path ? 0 : '0 4px',
        },
      },
      path
        ? h(
            'svg',
            { width: 24, height: 24, viewBox: '0 0 24 24', fill: 'currentColor', 'aria-hidden': true },
            h('path', { d: path }),
          )
        : h('span', null, it.title ?? it.systemImage ?? it.id),
      it.badge != null &&
        it.badge !== '' &&
        h(
          'span',
          {
            style: {
              position: 'absolute',
              top: '-2px',
              right: '-4px',
              minWidth: '16px',
              height: '16px',
              padding: '0 4px',
              boxSizing: 'border-box',
              borderRadius: '8px',
              background: '#ff3b30',
              color: '#fff',
              fontSize: '11px',
              lineHeight: '16px',
            },
          },
          String(it.badge),
        ),
    );
  });
}

function WebHeader(p) {
  if (p.hidden) return null;
  return h(
    'header',
    {
      className: 'bake-ui-header',
      style: {
        position: p.transparent ? 'fixed' : 'sticky',
        top: 0,
        left: 0,
        right: 0,
        zIndex: 900,
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        padding: '0 16px',
        height: `${p.largeTitle ? headerHeights.large : headerHeights.standard}px`,
        flexShrink: 0,
        boxSizing: 'border-box',
        background: p.transparent ? 'transparent' : p.backgroundColor,
        backdropFilter: p.transparent ? 'none' : 'blur(20px)',
        borderBottom: p.shadowVisible === false || p.transparent ? '0' : undefined,
        color: p.titleColor,
        fontFamily: 'system-ui, -apple-system, sans-serif',
      },
    },
    headerItems(p.leftItems, p),
    h(
      'div',
      {
        style: {
          flex: 1,
          minWidth: 0,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
          fontSize: p.largeTitle ? '28px' : '17px',
          fontWeight: p.largeTitle ? 700 : 600,
          textAlign: p.largeTitle ? 'left' : 'center',
        },
      },
      p.title,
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
export const Header = web ? WebHeader : NativeHeader;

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
        const icon = tabIcon(t);
        const color = selected ? (p.tintColor ?? '#007aff') : (p.inactiveTintColor ?? '#8e8e93');
        return h(
          web ? 'div' : 'bake-container',
          {
            key: t.id,
            className: 'bake-ui-tab' + (t.disabled ? ' bake-ui-disabled' : ''),
            role: 'tab',
            'aria-selected': String(selected),
            'aria-disabled': String(!!t.disabled),
            'aria-label': tabLabel(t),
            style: { color },
            onClick: !t.disabled && p.onSelect ? () => p.onSelect(t.id, { reselect: selected }) : undefined,
          },
          h(
            'svg',
            { className: 'bake-ui-tab-icon', width: 24, height: 24, viewBox: '0 0 24 24' },
            h('path', { d: (selected ? icon.selectedIconPath : undefined) ?? icon.iconPath ?? '', fill: color }),
          ),
          labeled && h(web ? 'span' : 'bake-text', { className: 'bake-ui-tab-label' }, tabLabel(t)),
          t.badge != null &&
            t.badge !== '' &&
            h(web ? 'span' : 'bake-text', { className: 'bake-ui-badge' }, String(t.badge)),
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
export const TabBar = web || target === 'windows' ? CssTabBar : NativeTabBar;
