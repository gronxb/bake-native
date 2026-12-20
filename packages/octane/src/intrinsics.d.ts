import type {
  ActivityIndicatorProps,
  CustomViewProps,
  ModalProps,
  PressableProps,
  ScrollViewProps,
  SwitchProps,
  TextInputProps,
} from './components.js';
import type { WebViewProps } from './index.js';
import type { ListProps } from './list.js';
import type { SliderProps } from './ui/index.js';
import type { ImageProps, TextProps, ViewProps } from './view.js';
import type { JSX as Host } from 'octane/jsx-runtime';

// Octane's DOM runtime already binds text, image, view and switch to SVG.
// Use a separate type-only JSX environment so those names have one meaning.
export namespace JSX {
  type Element = Host.Element;
  type ElementType = Host.ElementType;
  type ElementChildrenAttribute = Host.ElementChildrenAttribute;
  type IntrinsicAttributes = Host.IntrinsicAttributes;
  type IntrinsicClassAttributes<T> = Host.IntrinsicClassAttributes<T>;
  interface IntrinsicElements {
    view: ViewProps;
    text: TextProps;
    pressable: PressableProps;
    image: ImageProps;
    'scroll-view': ScrollViewProps;
    list: ListProps<unknown>;
    input: TextInputProps;
    switch: SwitchProps;
    slider: SliderProps;
    spinner: ActivityIndicatorProps;
    modal: ModalProps;
    webview: WebViewProps;
    custom: CustomViewProps;
    svg: Host.IntrinsicElements['svg'];
    'svg-text': Host.IntrinsicElements['text'];
    g: Host.IntrinsicElements['g'];
    path: Host.IntrinsicElements['path'];
    rect: Host.IntrinsicElements['rect'];
    circle: Host.IntrinsicElements['circle'];
    ellipse: Host.IntrinsicElements['ellipse'];
    line: Host.IntrinsicElements['line'];
    polyline: Host.IntrinsicElements['polyline'];
    polygon: Host.IntrinsicElements['polygon'];
    defs: Host.IntrinsicElements['defs'];
    symbol: Host.IntrinsicElements['symbol'];
    use: Host.IntrinsicElements['use'];
    linearGradient: Host.IntrinsicElements['linearGradient'];
    radialGradient: Host.IntrinsicElements['radialGradient'];
    stop: Host.IntrinsicElements['stop'];
    clipPath: Host.IntrinsicElements['clipPath'];
    mask: Host.IntrinsicElements['mask'];
    tspan: Host.IntrinsicElements['tspan'];
    title: Host.IntrinsicElements['title'];
    desc: Host.IntrinsicElements['desc'];
  }
}
