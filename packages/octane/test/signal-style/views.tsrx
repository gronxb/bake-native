import { createScope } from 'octane/signals';
import { use } from 'octane';
import {
  ActivityIndicator, Chart, CustomView, Image, ImageBackground, KeyboardAvoidingView, KeyboardAwareScrollView,
  KeyboardStickyView, KeyboardToolbar, List, Modal, Pressable, SafeAreaView, ScrollView, Svg, Switch, Text,
  TextInput, TouchableOpacity, View, WebView,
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
