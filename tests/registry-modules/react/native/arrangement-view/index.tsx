import { Children, createContext, isValidElement, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { dir, Platform } from '@bake-native/core';
import { defineCustomView, View, type ViewProps } from '@bake-native/react';
import { arrangementLayout, decodeGeometry, flatGeometry, flatSystem, paneStyle, payload } from './layout.portable';
import type { ArrangementGeometry } from './ArrangementView.native';
import type { ArrangementLayout, ArrangementViewProps, Geometry, SystemLayout } from './types';

export type * from './types';
type Props = ArrangementViewProps & ViewProps;
const Layout = createContext<ArrangementLayout | null>(null);
const System = createContext<SystemLayout | null>(null);
export function useArrangementLayout() { return useContext(Layout); }
export function useSystemLayout() { return useContext(System); }

const Native = defineCustomView<ViewProps & {
  options: ReturnType<typeof payload> & { observeOnly: boolean; mounted: boolean };
  onGeometry: (event: ArrangementGeometry) => void;
}>({
  name: 'ArrangementView', serializePayload: props => props.options, events: ['geometry'],
});

type SlotProps = { children?: ReactNode; overlayStyle?: ViewProps['style']; hidden?: boolean };
export function Primary({ children }: SlotProps) { return <>{children}</>; }
export function Secondary({ children }: SlotProps) { return <>{children}</>; }

function Pane({ style, children, hidden = false }: ViewProps & { hidden?: boolean }) {
  return <View style={style} aria-hidden={hidden} accessibilityElementsHidden={hidden}
    importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}>{children}</View>;
}

function Container({ observeOnly = false, children, style, className, testID, nativeID, onLayout,
  onSystemLayoutChange, onArrangementLayoutChange, ...options }: Props & { observeOnly?: boolean }) {
  const [system, setSystem] = useState(() => flatSystem());
  const [native, setNative] = useState<Geometry | null>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const mobile = Platform.OS === 'ios' || Platform.OS === 'android';
  const geometry = native ?? flatGeometry(system, options, dir() === 'rtl');
  const { axis, secondaryVisible, isOverlapping, hingeSplit } = arrangementLayout(geometry);
  const layout = useMemo(() => ({ axis, secondaryVisible, isOverlapping, hingeSplit }),
    [axis, secondaryVisible, isOverlapping, hingeSplit]);
  const ready = (!mobile || !!native) && geometry.system.width > 0 && geometry.system.height > 0;
  useEffect(() => { if (ready) onSystemLayoutChange?.(geometry.system); }, [ready, geometry.system]);
  useEffect(() => { if (ready && !observeOnly) onArrangementLayoutChange?.(layout); }, [ready, layout]);

  let primary: ReactNode = null;
  let secondary: ReactNode = null;
  const a: SlotProps = {};
  const b: SlotProps = {};
  if (!observeOnly) Children.forEach(children, child => {
    if (!isValidElement<SlotProps>(child)) return;
    if (child.type === Primary) { primary = child; Object.assign(a, child.props); }
    if (child.type === Secondary) { secondary = child; Object.assign(b, child.props); }
  });
  const slots = observeOnly ? children : <>
    <Pane hidden={a.hidden} style={[paneStyle(a.hidden ? null : geometry.primary, true, geometry.system), isOverlapping && !a.hidden ? a.overlayStyle : null]}>{primary}</Pane>
    <Pane style={[paneStyle(b.hidden ? null : geometry.secondary, false, geometry.system), isOverlapping && !b.hidden ? b.overlayStyle : null]} hidden={!secondaryVisible || b.hidden}>{secondary}</Pane>
  </>;
  const content = mobile ?
    <Native style={fill} options={{ mounted, ...payload(options), observeOnly }}
      onGeometry={event => setNative(decodeGeometry(event))}>{slots}</Native> :
    observeOnly ? slots : <View style={cover}>{slots}</View>;
  return <View style={[{position:'relative', overflow:'hidden'}, style ?? fill]} nativeID={nativeID} className={className} testID={testID}
    onLayout={event => {
      const { width, height } = event.nativeEvent.layout;
      setSystem(old => width === old.width && height === old.height ? old : flatSystem(width, height));
      onLayout?.(event);
    }}>
    <System.Provider value={geometry.system}>
      {observeOnly ? content : <Layout.Provider value={layout}>{content}</Layout.Provider>}
    </System.Provider>
  </View>;
}
const fill = { position: 'relative', overflow: 'hidden', flex: 1, width: '100%', height: '100%', minWidth: 0, minHeight: 0 } as const;
// In place of the native view, so that the panes are equally deep on every target. It is out of the flow, as
// the panes are: the container's padding and its flex styles change nothing for them.
const cover = { position: 'absolute', left: 0, top: 0, width: '100%', height: '100%' } as const;
export const ArrangementView = Object.assign((props: Props) => <Container {...props} />, { Primary, Secondary });
export function SystemLayoutObserver(props: ViewProps & Pick<Props,'onSystemLayoutChange'>) {
  return <Container {...props} observeOnly />;
}
