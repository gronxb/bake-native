import type { JSX as ReactJSX, JSXElementConstructor, Attributes } from 'react';
import type {
  ActivityIndicatorProps,
  CustomViewProps,
  ImageProps,
  ListProps,
  ModalProps,
  PressableProps,
  ScrollViewProps,
  SliderProps,
  SwitchProps,
  TextInputProps,
  TextProps,
  ViewProps,
  WebViewProps,
} from './index.js';

type Primitives = {
  view: ViewProps;
  text: TextProps;
  pressable: PressableProps;
  image: ImageProps;
  'scroll-view': ScrollViewProps;
  list: ListProps<unknown>;
  input: TextInputProps & { type?: 'text' };
  switch: SwitchProps;
  slider: SliderProps;
  spinner: ActivityIndicatorProps;
  modal: ModalProps;
  webview: WebViewProps;
  custom: CustomViewProps;
};
type SvgElements = Pick<
  ReactJSX.IntrinsicElements,
  | 'svg'
  | 'g'
  | 'path'
  | 'rect'
  | 'circle'
  | 'ellipse'
  | 'line'
  | 'polyline'
  | 'polygon'
  | 'defs'
  | 'symbol'
  | 'use'
  | 'linearGradient'
  | 'radialGradient'
  | 'stop'
  | 'clipPath'
  | 'mask'
  | 'tspan'
  | 'title'
  | 'desc'
>;

export namespace JSX {
  type Element = ReactJSX.Element;
  type ElementType = keyof IntrinsicElements | JSXElementConstructor<any>;
  type ElementClass = ReactJSX.ElementClass;
  type ElementAttributesProperty = ReactJSX.ElementAttributesProperty;
  type ElementChildrenAttribute = ReactJSX.ElementChildrenAttribute;
  type LibraryManagedAttributes<C, P> = ReactJSX.LibraryManagedAttributes<C, P>;
  type IntrinsicAttributes = ReactJSX.IntrinsicAttributes;
  type IntrinsicClassAttributes<T> = ReactJSX.IntrinsicClassAttributes<T>;
  type IntrinsicElements = { [K in keyof Primitives]: Primitives[K] & Attributes } & SvgElements & {
      'svg-text': ReactJSX.IntrinsicElements['text'];
    };
}
