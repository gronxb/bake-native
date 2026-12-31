import { Platform } from '@bake-native/core';
import { View } from './view.tsrx';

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

function TitleBar(props) @{
  <View testID={props.testID} className={props.className} style={[props.style, barStyle()]}>{props.children}</View>
}

function Leading(props) @{
  <View testID={props.testID} className={props.className} style={[props.style, leading]}>{props.children}</View>
}

function Center(props) @{
  <View testID={props.testID} className={props.className} style={[props.style, center]}>{props.children}</View>
}

function Trailing(props) @{
  <View testID={props.testID} className={props.className} style={[props.style, trailing]}>{props.children}</View>
}

export const Window = { TitleBar: Object.assign(TitleBar, { Leading, Center, Trailing }) };
