import type { Transform } from './transform.js';
/** The units of the supported CSS subset. A number without a unit is dp (`px` in CSS). */
type LengthUnit =
  | 'px'
  | 'rem'
  | 'em'
  | 'vw'
  | 'vh'
  | 'vmin'
  | 'vmax'
  | 'dvw'
  | 'dvh'
  | 'svw'
  | 'svh'
  | 'lvw'
  | 'lvh'
  | 'cm'
  | 'mm'
  | 'in'
  | 'pt'
  | 'pc';
/** `calc(…)`, `var(…)`, `env(…)` and the other CSS functions, or a keyword that every property takes. */
type AnyValue = `${string}(${string})` | 'inherit' | 'initial' | 'unset';
type Length = number | '0' | `${number}${LengthUnit}` | AnyValue;
type Dimension = Length | `${number}%`;
/** One to four sides or corners: `'8px 16px'`. */
type Box = Dimension | `${string} ${string}`;
type Factor = number | `${number}` | AnyValue;
type Direction = 'row' | 'column' | 'row-reverse' | 'column-reverse';
type Position = 'flex-start' | 'flex-end' | 'start' | 'end' | 'center' | 'normal';
type Alignment = Position | 'self-start' | 'self-end' | 'stretch' | 'baseline';
type Distribution = Position | 'space-between' | 'space-around' | 'space-evenly';

export interface ViewStyle {
  display?: 'flex' | 'none' | 'block' | 'contents' | 'grid' | 'inline-flex' | 'inline-block';
  position?: 'static' | 'relative' | 'absolute' | 'fixed' | 'sticky';
  top?: Dimension | 'auto';
  bottom?: Dimension | 'auto';
  left?: Dimension | 'auto';
  right?: Dimension | 'auto';
  width?: Dimension | 'auto';
  height?: Dimension | 'auto';
  minWidth?: Dimension | 'auto';
  maxWidth?: Dimension | 'none';
  minHeight?: Dimension | 'auto';
  maxHeight?: Dimension | 'none';
  /** `1.5`, `'16 / 9'` or `'auto'`. */
  aspectRatio?: Factor | `${number} / ${number}` | `${number}/${number}` | 'auto';
  /** A number, or a CSS shorthand such as `'1 1 0%'`. */
  flex?: number | Dimension | `${number}` | `${string} ${string}` | 'auto' | 'none';
  flexBasis?: Dimension | 'auto';
  flexGrow?: Factor;
  flexShrink?: Factor;
  flexDirection?: Direction;
  flexWrap?: 'wrap' | 'nowrap' | 'wrap-reverse';
  alignContent?: Distribution | 'stretch';
  alignItems?: Alignment;
  alignSelf?: Alignment | 'auto';
  justifyContent?: Distribution;
  gap?: Box | 'normal';
  rowGap?: Dimension | 'normal';
  columnGap?: Dimension | 'normal';
  padding?: Box;
  paddingHorizontal?: Dimension;
  paddingVertical?: Dimension;
  paddingTop?: Dimension;
  paddingRight?: Dimension;
  paddingBottom?: Dimension;
  paddingLeft?: Dimension;
  margin?: Box | 'auto';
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
  borderWidth?: Length | `${string} ${string}`;
  borderTopWidth?: Length;
  borderRightWidth?: Length;
  borderBottomWidth?: Length;
  borderLeftWidth?: Length;
  borderRadius?: Box;
  borderTopLeftRadius?: Dimension;
  borderTopRightRadius?: Dimension;
  borderBottomRightRadius?: Dimension;
  borderBottomLeftRadius?: Dimension;
  borderStyle?: 'solid' | 'dashed' | 'dotted' | 'none';
  backgroundColor?: string;
  overflow?: 'visible' | 'hidden' | 'clip' | 'scroll' | 'auto';
  pointerEvents?: 'auto' | 'none';
  opacity?: Factor | `${number}%`;
  /** A CSS transform string of translate / scale / rotate functions, or a `transform()` value. */
  transform?: string | Transform;
  zIndex?: Factor | 'auto';
  shadowColor?: string;
  shadowOffset?: { width: number; height: number };
  shadowRadius?: number;
  shadowOpacity?: number;
  elevation?: number;
}

export interface TextStyle extends ViewStyle {
  color?: string;
  fontSize?: Dimension;
  fontFamily?: string;
  /** `'normal'`, `'bold'` or a weight from 1 to 1000. */
  fontWeight?: 'normal' | 'bold' | Factor;
  fontStyle?: 'normal' | 'italic';
  letterSpacing?: Dimension | 'normal';
  /** A number is dp. Text without a unit, such as `'1.5'`, is a multiple of the font size. */
  lineHeight?: Dimension | `${number}` | 'normal';
  textAlign?: 'auto' | 'left' | 'center' | 'right' | 'justify' | 'start' | 'end';
  textDecorationLine?: 'none' | 'underline' | 'line-through' | 'underline line-through';
  textTransform?: 'none' | 'uppercase' | 'lowercase' | 'capitalize';
}

export type StyleProp<T> = T | false | '' | 0 | null | undefined | readonly StyleProp<T>[];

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
  /** A side (0 top, 1 right, 2 bottom, 3 left) of a margin or padding value of one to four sides. */
  boxSide: (value: unknown, side: number) => unknown;
};
