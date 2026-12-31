import { Platform } from '@bake-native/core';
import { createElement } from 'react';
import { View } from './primitives.js';

// The host owns the caption buttons. Their physical side stays fixed in RTL.
const row = { flexDirection: 'row', alignItems: 'center' };
const bar = { ...row, height: 34, flexShrink: 0, overflow: 'hidden' };
const macBar = { ...bar, paddingLeft: 76 };
const windowsBar = { ...bar, paddingRight: 138 };
const leading = { ...row, flexShrink: 0 };
const center = { ...row, flex: 1, minWidth: 0, justifyContent: 'center', overflow: 'hidden' };
const trailing = { ...row, flexShrink: 0, marginLeft: 'auto' };

function barStyle() {
  const os = Platform.OS;
  return os === 'macos' ? macBar : os === 'windows' ? windowsBar : bar;
}

function section({ testID, className, style, children }, layout) {
  return createElement(View, { testID, className, style: [style, layout] }, children);
}

function TitleBar(props) {
  return section(props, barStyle());
}

function Leading(props) {
  return section(props, leading);
}

function Center(props) {
  return section(props, center);
}

function Trailing(props) {
  return section(props, trailing);
}

export const Window = { TitleBar: Object.assign(TitleBar, { Leading, Center, Trailing }) };
