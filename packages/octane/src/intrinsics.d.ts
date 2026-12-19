import type {
  ActivityIndicatorProps,
  CustomViewProps,
  ModalProps,
  ScrollViewProps,
  SwitchProps,
  TextInputProps,
} from './components.js';
import type { ListProps } from './list.js';
import type { SliderProps } from './ui/index.js';
import type { ImageProps, TextProps, ViewProps } from './view.js';
import 'octane/jsx-runtime';

// Octane already declares the SVG and HTML spellings. Preserve their host attributes
// and signal bindings while adding the props supported by the primitive aliases.
declare module 'octane/jsx-runtime' {
  namespace Octane {
    interface SVGProps<T> {
      nativeID?: string;
      testID?: string;
      accessibilityLabel?: string;
      onLayout?: T extends SVGViewElement ? ViewProps['onLayout'] : never;
      numberOfLines?: T extends SVGTextElement ? TextProps['numberOfLines'] : never;
      onPress?: T extends SVGTextElement ? TextProps['onPress'] : never;
      source?: T extends SVGImageElement ? ImageProps['source'] : never;
      resizeMode?: T extends SVGImageElement ? ImageProps['resizeMode'] : never;
      value?: T extends SVGSwitchElement ? SwitchProps['value'] : never;
      onValueChange?: T extends SVGSwitchElement ? SwitchProps['onValueChange'] : never;
    }
    interface InputHTMLAttributes<T> {
      testID?: string;
      onChangeText?: TextInputProps['onChangeText'];
      multiline?: boolean;
      secureTextEntry?: boolean;
      editable?: boolean;
    }
    interface WebViewHTMLAttributes<T> {
      uri?: string;
      html?: string;
      baseUrl?: string;
      javaScriptEnabled?: boolean;
      testID?: string;
    }
  }
  namespace JSX {
    interface IntrinsicElements {
      'scroll-view': ScrollViewProps;
      list: ListProps<unknown>;
      slider: SliderProps;
      spinner: ActivityIndicatorProps;
      modal: ModalProps;
      custom: CustomViewProps;
    }
  }
}
