import { createContext, useContext, useEffect, useState } from 'octane';
import { dir, Platform } from '@bake-native/core';
import { defineCustomView, View } from '@bake-native/octane';
import { arrangementLayout, decodeGeometry, flatGeometry, flatSystem, paneStyle, payload } from './layout.portable';

const Layout = createContext(null);
const System = createContext(null);
export function useArrangementLayout() { return useContext(Layout); }
export function useSystemLayout() { return useContext(System); }

const Native = defineCustomView({
  name: 'ArrangementView', serializePayload: props => props.options, events: ['geometry'],
});
const mobile = Platform.OS === 'ios' || Platform.OS === 'android';
const fill = { position: 'relative', overflow: 'hidden', flex: 1, width: '100%', height: '100%', minWidth: 0, minHeight: 0 };
// In place of the native view, so that the panes are equally deep on every target. It is out of the flow, as
// the panes are: the container's padding and its flex styles change nothing for them.
const cover = { position: 'absolute', left: 0, top: 0, width: '100%', height: '100%' };

function Slots(props) @{
  @if (props.observeOnly) {
    <>{props.children}</>
  } @else {
    <Layout value={props.layout}>{props.children}</Layout>
  }
}
function Container(props) @{
  const [system, setSystem] = useState(flatSystem());
  const [native, setNative] = useState(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const options = payload(props.options);
  const geometry = native ?? flatGeometry(system, options, dir() === 'rtl');
  const layout = arrangementLayout(geometry);
  const ready = (!mobile || !!native) && geometry.system.width > 0 && geometry.system.height > 0;
  useEffect(() => {
    if (ready) props.options.onSystemLayoutChange?.(geometry.system);
  }, [ready, geometry.system]);
  useEffect(() => {
    if (ready && !props.observeOnly) props.options.onArrangementLayoutChange?.(layout);
  }, [ready, layout.axis, layout.hingeSplit, layout.isOverlapping, layout.secondaryVisible]);
  const measure = event => {
    const { width, height } = event.nativeEvent.layout;
    setSystem(old => old.width === width && old.height === height ? old : flatSystem(width, height));
    props.options.onLayout?.(event);
  };
  <View style={[{position:'relative', overflow:'hidden'}, props.options.style ?? fill]} class={props.options.class} testID={props.options.testID} onLayout={measure}>
    <System value={geometry.system}>
      @if (mobile) {
        <Native style={fill} options={{ mounted, ...options, observeOnly: !!props.observeOnly }} onGeometry={event => setNative(decodeGeometry(event))}>
          <Slots layout={layout} observeOnly={props.observeOnly}>
            <Frames value={geometry}>{props.children}</Frames>
          </Slots>
        </Native>
      } @else if (props.observeOnly) {
        <Slots layout={layout} observeOnly={true}>
          <Frames value={geometry}>{props.children}</Frames>
        </Slots>
      } @else {
        <View style={cover}>
          <Slots layout={layout} observeOnly={false}>
            <Frames value={geometry}>{props.children}</Frames>
          </Slots>
        </View>
      }
    </System>
  </View>
}
const Frames = createContext(null);
export function ArrangementView(props) @{
  <Container options={props}>{props.children}</Container>
}
export function Primary(props) @{
  const geometry = useContext(Frames);
  <View style={paneStyle(props.hidden ? null : geometry.primary, true, geometry.system)} aria-hidden={!!props.hidden}
    accessibilityElementsHidden={!!props.hidden} importantForAccessibility={props.hidden ? 'no-hide-descendants' : 'auto'}>{props.children}</View>
}
export function Secondary(props) @{
  const geometry = useContext(Frames);
  const hidden = !!props.hidden || !geometry.secondary;
  <View style={paneStyle(hidden ? null : geometry.secondary, false, geometry.system)} aria-hidden={hidden}
    accessibilityElementsHidden={hidden} importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}>{props.children}</View>
}
ArrangementView.Primary = Primary;
ArrangementView.Secondary = Secondary;

export function SystemLayoutObserver(props) @{
  <Container options={props} observeOnly={true}>{props.children}</Container>
}
