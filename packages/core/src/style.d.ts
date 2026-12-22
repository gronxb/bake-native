import type { Transform } from './transform.js';
type Dimension = number | `${number}%`;
type Direction = 'row' | 'column' | 'row-reverse' | 'column-reverse';
type Alignment = 'flex-start' | 'flex-end' | 'center' | 'stretch' | 'baseline';
type Distribution = 'flex-start' | 'flex-end' | 'center' | 'space-between' | 'space-around' | 'space-evenly';

export interface ViewStyle {
  display?: 'flex' | 'none';
  position?: 'relative' | 'absolute';
  /** The four sides at once. */
  inset?: Dimension;
  top?: Dimension;
  bottom?: Dimension;
  left?: Dimension;
  right?: Dimension;
  width?: Dimension | 'auto';
  height?: Dimension | 'auto';
  minWidth?: Dimension;
  maxWidth?: Dimension;
  minHeight?: Dimension;
  maxHeight?: Dimension;
  aspectRatio?: number;
  flex?: number;
  flexBasis?: Dimension | 'auto';
  flexGrow?: number;
  flexShrink?: number;
  flexDirection?: Direction;
  flexWrap?: 'wrap' | 'nowrap' | 'wrap-reverse';
  alignContent?: Distribution | 'stretch';
  alignItems?: Alignment;
  alignSelf?: Alignment | 'auto';
  justifyContent?: Distribution;
  gap?: number;
  rowGap?: number;
  columnGap?: number;
  padding?: Dimension;
  paddingHorizontal?: Dimension;
  paddingVertical?: Dimension;
  paddingTop?: Dimension;
  paddingRight?: Dimension;
  paddingBottom?: Dimension;
  paddingLeft?: Dimension;
  margin?: Dimension | 'auto';
  marginHorizontal?: Dimension | 'auto';
  marginVertical?: Dimension | 'auto';
  marginTop?: Dimension | 'auto';
  marginRight?: Dimension | 'auto';
  marginBottom?: Dimension | 'auto';
  marginLeft?: Dimension | 'auto';
  borderColor?: string;
  borderTopColor?: string;
  borderRightColor?: string;
  borderBottomColor?: string;
  borderLeftColor?: string;
  borderWidth?: number;
  borderTopWidth?: number;
  borderRightWidth?: number;
  borderBottomWidth?: number;
  borderLeftWidth?: number;
  borderRadius?: number;
  borderTopLeftRadius?: number;
  borderTopRightRadius?: number;
  borderBottomRightRadius?: number;
  borderBottomLeftRadius?: number;
  borderStyle?: 'solid' | 'dashed' | 'dotted';
  backgroundColor?: string;
  overflow?: 'visible' | 'hidden' | 'scroll';
  overflowX?: 'visible' | 'hidden' | 'scroll';
  overflowY?: 'visible' | 'hidden' | 'scroll';
  pointerEvents?: 'auto' | 'none';
  opacity?: number;
  /** A CSS transform string of translate / scale / rotate functions, or a `transform()` value. */
  transform?: string | Transform;
  zIndex?: number;
  shadowColor?: string;
  shadowOffset?: { width: number; height: number };
  shadowRadius?: number;
  shadowOpacity?: number;
  elevation?: number;
}

type FontWeight = 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900;

export interface TextStyle extends ViewStyle {
  color?: string;
  fontSize?: number;
  fontFamily?: string;
  fontWeight?: 'normal' | 'bold' | FontWeight | `${FontWeight}`;
  fontStyle?: 'normal' | 'italic';
  letterSpacing?: number;
  lineHeight?: number;
  textAlign?: 'auto' | 'left' | 'center' | 'right' | 'justify';
  textDecorationLine?: 'none' | 'underline' | 'line-through' | 'underline line-through';
  textTransform?: 'none' | 'uppercase' | 'lowercase' | 'capitalize';
  whiteSpace?: 'normal' | 'nowrap' | 'pre' | 'pre-wrap' | 'pre-line';
}

type CustomProperties = { [name: `--${string}`]: string | number | boolean | null | undefined };
export type StyleProp<T> = T | (T & CustomProperties) | false | '' | 0 | null | undefined | readonly StyleProp<T>[];

export interface StyleSheetStatic {
  create<Styles extends Record<string, TextStyle>>(styles: Styles & Record<string, TextStyle>): Styles;
  flatten<T extends TextStyle>(style: T): T;
  flatten(style: readonly StyleProp<TextStyle>[]): TextStyle;
  flatten(style: StyleProp<TextStyle>): TextStyle | undefined;
  compose<A extends TextStyle, B extends TextStyle>(first: StyleProp<A>, second: StyleProp<B>): StyleProp<A | B>;
  readonly hairlineWidth: number;
  readonly absoluteFill: Readonly<{
    position: 'absolute';
    left: 0;
    right: 0;
    top: 0;
    bottom: 0;
  }>;
  readonly absoluteFillObject: Readonly<{
    position: 'absolute';
    left: 0;
    right: 0;
    top: 0;
    bottom: 0;
  }>;
}

export const ABSOLUTE_FILL_OBJECT: StyleSheetStatic['absoluteFillObject'];
export function validateStyleProperty(key: string, value: unknown, component?: string): void;
export function passesThrough(component: string, name: string): boolean;
export function createStyleEngine(checked: boolean): {
  StyleSheet: StyleSheetStatic;
  styleKind: (name: string, defaults?: Record<string, unknown>) => unknown;
  hostStyle: (kind: unknown, style: unknown) => Record<string, unknown> | undefined;
  validateStyleProperty: typeof validateStyleProperty;
  passesThrough: typeof passesThrough;
  flatten: StyleSheetStatic['flatten'];
};
