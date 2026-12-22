import { createScope } from 'octane/signals';
import { use } from 'octane';
import {
  ActivityIndicator, Chart, CustomView, Image, ImageBackground, KeyboardAvoidingView, KeyboardAwareScrollView,
  KeyboardStickyView, KeyboardToolbar, List, Modal, Pressable, SafeAreaView, ScrollView, Svg, Switch, Text,
  TextInput, TouchableOpacity, transform, View, WebView,
} from '@bake-native/octane';
import { Button, Column } from '@bake-native/octane/ui';

// Every way an app can put a signal in `style`, on the public tags and components.
const scope = createScope({ scopeKey: 'signal-style' });
export const style$ = scope.signal$(null, null);
export const opacity$ = scope.signal$(null, null);
export const size$ = scope.signal$(null, null);
export const FIRST = { backgroundColor: '#ff0000', opacity: 0.5 };
export const NEXT = { backgroundColor: '#0000ff', opacity: 0.25 };
export const seen = { renders: 0, refs: [] };
export function reset() {
  style$.set(FIRST);
  opacity$.set(0.5);
  size$.set(10);
  seen.renders = 0;
  seen.refs = [];
}
reset();

// One signal per property, for the shorthand families (family-sequence.ts).
export const parts = Object.fromEntries([
  'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h',
].map((key) => [key, scope.signal$(null, null)]));
/** Writes a step: each property from its own signal, or all of them from `style$`. */
export function step(names, values) {
  names.forEach((name, i) => parts['abcdefgh'[i]].set(values[name]));
  style$.set(Object.fromEntries(names.map((name) => [name, values[name]])));
}
const plainOf = (names, values) => Object.fromEntries(names.filter((name) => values[name] !== null).map((name) => [name, values[name]]));
const boundOf = (names) => Object.fromEntries(names.map((name, i) => [name, parts['abcdefgh'[i]]]));

const oneOf = (names, values, live) => Object.fromEntries(names.map((name, i) => [name, name === live ? parts['abcdefgh'[i]] : values[name]]));

const base = { width: 10, backgroundColor: '#00ff00' };
const after = { height: 7 };
const ref = (view) => { seen.refs.push(view !== null); };

function WholeView() @{ seen.renders++; <View testID="t" style={style$} /> }
function WholeText() @{ seen.renders++; <Text testID="t" style={style$}>x</Text> }
function WholeViewTag() @{ seen.renders++; <view testID="t" style={style$} /> }
function WholeTextTag() @{ seen.renders++; <text testID="t" style={style$}>x</text> }
function WholeViewWithRef() @{ seen.renders++; <View testID="t" ref={ref} style={style$} /> }
function WholeViewWithOnLayout() @{ seen.renders++; <View testID="t" onLayout={() => {}} style={style$} /> }
function WholeTextWithNumberOfLines() @{ seen.renders++; <Text testID="t" numberOfLines={2} style={style$}>x</Text> }
function WholeSafeAreaView() @{ seen.renders++; <SafeAreaView testID="t" style={style$} /> }
function WholePressable() @{ seen.renders++; <Pressable testID="t" style={style$} /> }
function WholePressableWithRef() @{ seen.renders++; <Pressable testID="t" ref={ref} style={() => style$} /> }
function WholeTouchableOpacity() @{ seen.renders++; <TouchableOpacity testID="t" style={style$} /> }
function WholeScrollView() @{ seen.renders++; <ScrollView testID="t" style={style$} /> }
function WholeTextInput() @{ seen.renders++; <TextInput testID="t" style={style$} /> }
function WholeMultilineTextInput() @{ seen.renders++; <TextInput testID="t" multiline style={style$} /> }
function WholeSwitch() @{ seen.renders++; <Switch testID="t" style={style$} /> }
function WholeActivityIndicator() @{ seen.renders++; <ActivityIndicator testID="t" style={style$} /> }
function WholeImage() @{ seen.renders++; <Image testID="t" resizeMode="cover" style={style$} /> }
function WholeImageBackground() @{ seen.renders++; <ImageBackground testID="t" style={style$} /> }
function WholeModal() @{ seen.renders++; <Modal testID="t" visible style={style$} /> }
function WholeCustomView() @{ seen.renders++; <CustomView testID="t" style={style$} /> }
function WholeChart() @{ seen.renders++; <Chart testID="t" points={[1, 2]} style={style$} /> }
function WholeKeyboardAvoidingView() @{ seen.renders++; <KeyboardAvoidingView testID="t" style={style$} /> }
function WholeKeyboardStickyView() @{ seen.renders++; <KeyboardStickyView testID="t" style={style$} /> }
function WholeArray() @{ seen.renders++; <View testID="t" style={[base, style$, after]} /> }
function WholeArrayOnViewTag() @{ seen.renders++; <view testID="t" style={[base, [style$], after]} /> }
export const whole = {
  View: WholeView,
  Text: WholeText,
  view: WholeViewTag,
  text: WholeTextTag,
  'View with ref': WholeViewWithRef,
  'View with onLayout': WholeViewWithOnLayout,
  'Text with numberOfLines': WholeTextWithNumberOfLines,
  SafeAreaView: WholeSafeAreaView,
  Pressable: WholePressable,
  'Pressable with ref': WholePressableWithRef,
  TouchableOpacity: WholeTouchableOpacity,
  ScrollView: WholeScrollView,
  TextInput: WholeTextInput,
  'multiline TextInput': WholeMultilineTextInput,
  Switch: WholeSwitch,
  ActivityIndicator: WholeActivityIndicator,
  Image: WholeImage,
  ImageBackground: WholeImageBackground,
  Modal: WholeModal,
  CustomView: WholeCustomView,
  Chart: WholeChart,
  KeyboardAvoidingView: WholeKeyboardAvoidingView,
  KeyboardStickyView: WholeKeyboardStickyView,
  array: WholeArray,
  'array on view': WholeArrayOnViewTag,
};

function OneObjectOnView() @{ seen.renders++; <View testID="t" style={{ width: 10, opacity: opacity$ }} /> }
function OneObjectOnViewTag() @{ seen.renders++; <view testID="t" style={{ width: 10, opacity: opacity$ }} /> }
function OneViewWithOnLayout() @{ seen.renders++; <View testID="t" onLayout={() => {}} style={{ width: 10, opacity: opacity$ }} /> }
function OneBesideAnRNName() @{ seen.renders++; <View testID="t" style={{ width: 10, flex: 1, opacity: opacity$ }} /> }
function OneInAnArray() @{ seen.renders++; <Text testID="t" style={[{ width: 10 }, { opacity: opacity$ }]}>x</Text> }
export const one = {
  'object on View': OneObjectOnView,
  'object on view': OneObjectOnViewTag,
  'View with onLayout': OneViewWithOnLayout,
  'beside an RN name': OneBesideAnRNName,
  'in an array': OneInAnArray,
};

export function Converted() @{
  <View testID="t" style={{ fontSize: size$, flex: size$, paddingHorizontal: size$, paddingLeft: 3, marginTop: 1 }} />
}
export function CustomProperty() @{ <View testID="t" onLayout={() => {}} style={{ '--w': size$, width: 5 }} /> }
export function SafePadding() @{ <SafeAreaView testID="t" edges={['top']} style={{ paddingTop: size$ }} /> }
export function ModalOrder() @{ <Modal testID="t" visible style={{ zIndex: size$ }} /> }
export function Mixed() @{ <View testID="t" style={[{ opacity: opacity$ }, style$]} /> }
export function Switching(props) @{ <View testID="t" style={props.live ? style$ : { width: 10, opacity: 0.5 }} /> }
export function Rerender(props) @{ <View testID="t" ref={ref} data-n={String(props.n)} style={[base, style$, after]} /> }
export function TextRefs(props) @{ <Text testID="t" ref={ref} data-n={String(props.n)} style={[base, style$, after]}>x</Text> }
let release;
let waiting = null;
export function suspend() { waiting = new Promise((resolve) => { release = resolve; }); }
export function resume() { waiting = null; release(); }
function Waits(props) @{ if (waiting !== null) use(waiting); <Text>{String(props.n)}</Text> }
// The signal's element is a child of the boundary, so Suspense hides it by its own `display`.
export function Suspended(props) @{
  <View testID="root">
    @try {
      <>
        <View testID="t" style={props.array ? [base, style$] : style$} />
        <Waits n={props.n} />
      </>
    } @pending { <Text>wait</Text> }
  </View>
}
export function SvgStyle() @{ <Svg data-testid="t" style={{ opacity: opacity$ }} /> }
export function ListStyle() @{
  <List style={style$} data={[1]} itemHeight={20} renderItem={() => <Text>row</Text>} />
}
export function WebFrame() @{ <WebView testID="t" html="x" style={style$} /> }
export function Gone(props) @{
  <View testID="root">@if (props.shown) { <View testID="t" style={style$} /> }</View>
}

function RefusedKeyboardAwareScrollView() @{ <KeyboardAwareScrollView style={style$} /> }
function RefusedKeyboardAwareScrollViewContent() @{ <KeyboardAwareScrollView contentContainerStyle={{ opacity: opacity$ }} /> }
function RefusedColumn() @{ <Column style={style$} /> }
function RefusedButton() @{ <Button label="x" style={{ opacity: opacity$ }} /> }
export const refused = {
  Column: RefusedColumn,
  Button: RefusedButton,
  KeyboardAwareScrollView: RefusedKeyboardAwareScrollView,
  KeyboardAwareScrollViewContent: RefusedKeyboardAwareScrollViewContent,
};
// Each property has its signal; or the whole style is one signal.
function FamilyEach(props) @{ <View testID="t" style={boundOf(props.names)} /> }
function FamilyWhole(props) @{ <View testID="t" style={style$} /> }
// One property has a signal and the others change with a render, which makes a new binding.
const partOf = (names, values) =>
  Object.fromEntries(names.map((name, i) => [name, i === 0 ? parts.a : values[name]]));
function FamilyRender(props) @{ <View testID="t" style={[partOf(props.names, props.values)]} /> }
// Every second step has a plain style.
function FamilySwitch(props) @{
  <View testID="t" style={props.step % 2 ? plainOf(props.names, props.values) : [partOf(props.names, props.values)]} />
}
// One property from its signal beside plain ones.
function FamilyOne(props) @{ <View testID="t" style={oneOf(props.names, props.values, props.live)} /> }
export const family = { one: FamilyOne, each: FamilyEach, whole: FamilyWhole, render: FamilyRender, switch: FamilySwitch };
export function Fresh(props) @{ <View testID="fresh" style={plainOf(props.names, props.values)} /> }
function InlineRadius() @{ <View testID="t" style={{ borderRadius: opacity$, borderTopLeftRadius: 0 }} /> }
function InlineRadiusTag() @{ <view testID="t" style={{ borderRadius: opacity$, borderTopLeftRadius: 0 }} /> }
export const inline = { View: InlineRadius, view: InlineRadiusTag };
// A signal in a part of a value: a step of a transform, or an offset.
const steps = [{ translateX: size$ }, { scale: 2 }];
function PartView() @{ seen.renders++; <View testID="t" style={{ transform: [{ translateX: size$ }, { scale: 2 }] }} /> }
function PartViewTag() @{ seen.renders++; <view testID="t" style={{ transform: [{ translateX: size$ }, { scale: 2 }] }} /> }
function PartInArray() @{ seen.renders++; <Text testID="t" style={[base, { transform: steps }]}>x</Text> }
function PartImage() @{ seen.renders++; <Image testID="t" style={{ transform: steps }} /> }
function PartBuilder() @{ seen.renders++; <View testID="t" style={{ transform: transform().translate(size$).scale(2) }} /> }
function PartBuilderTag() @{ seen.renders++; <view testID="t" style={{ transform: transform().translate(size$).scale(2) }} /> }
const moved = transform().translate(size$).scale(2);
function PartVariable() @{ seen.renders++; <View testID="t" style={{ transform: steps }} /> }
function PartVariableTag() @{ seen.renders++; <view testID="t" style={{ transform: steps }} /> }
function PartBuilderVariable() @{ seen.renders++; <view testID="t" style={{ transform: moved }} /> }
export const part = {
  variable: PartVariable, 'variable on view': PartVariableTag, 'builder in a variable': PartBuilderVariable, View: PartView, view: PartViewTag, array: PartInArray, Image: PartImage, builder: PartBuilder, 'builder on view': PartBuilderTag,
};
function OffsetView() @{ <View testID="t" style={{ shadowColor: '#000000', shadowOffset: { width: size$, height: 1 } }} /> }
export { OffsetView as Offset };
function PlainSteps() @{ <View testID="t" style={{ transform: [{ translateX: 10 }, { translateY: '50%' }, { rotate: '45deg' }, { scale: 2 }] }} /> }
function PlainStepsTag() @{ <view testID="t" style={{ transform: [{ translateX: 10 }, { translateY: '50%' }, { rotate: '45deg' }, { scale: 2 }] }} /> }
export const plainSteps = { View: PlainSteps, view: PlainStepsTag };
function EitherView(props) @{ <View testID="t" style={{ opacity: props.on ? opacity$ : 1 }} /> }
export { EitherView as Either };
// A signal in a text gives "[object Object]", which no target can draw.
function InText() @{ <View testID="t" style={{ width: `${size$}px` }} /> }
function InTextTag() @{ <view testID="t" style={{ transform: `translateX(${size$}px)` }} /> }
function InTextArray() @{ <View testID="t" style={[base, { width: `${size$}px` }]} /> }
export const text = { View: InText, view: InTextTag, array: InTextArray };
