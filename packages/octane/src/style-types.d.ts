import type { JSX } from 'octane/jsx-runtime';
import type { SignalHandle } from 'octane/signals';
import type { StyleProp, Transform } from '@bake-native/core';

type CssStyle = JSX.IntrinsicElements['div']['style'];

/** A value or a signal of it. */
type Live<V> = V | SignalHandle<V | null | undefined>;

/** One step of a transform. A number is `px` for a translation and degrees for an angle. */
export type TransformStep = {
  readonly [Name in 'translateX' | 'translateY' | 'scale' | 'scaleX' | 'scaleY' | 'rotate' | 'skewX' | 'skewY']?: Live<
    number | string
  >;
};

/** A `transform()` with a signal in it. `style` takes it; `ref.setTransform` takes numbers only. */
export interface SignalTransform {
  readonly __signal: true;
  translate(x: Live<number>, y?: Live<number>): this;
  scale(x: Live<number>, y?: Live<number>): this;
  rotate(deg: Live<number>): this;
}

/** A `transform()` value that also takes a signal for each number. */
export interface OctaneTransform extends Transform {
  translate(x: number, y?: number): this;
  translate(x: Live<number>, y?: Live<number>): SignalTransform;
  scale(x: number, y?: number): this;
  scale(x: Live<number>, y?: Live<number>): SignalTransform;
  rotate(deg: number): this;
  rotate(deg: Live<number>): SignalTransform;
}

/** The values that can hold a signal in a part of them. */
type PartOf<Name> = Name extends 'transform'
  ? SignalTransform | readonly TransformStep[]
  : Name extends 'shadowOffset'
    ? { readonly width: Live<number>; readonly height: Live<number> }
    : never;

/** A style object in which each property is a value or a signal of one. */
type SignalStyle<T> = { [Name in keyof T]: Live<T[Name]> | PartOf<Name> } & {
  [name: `--${string}`]:
    | string
    | number
    | boolean
    | null
    | undefined
    | SignalHandle<string | number | null | undefined>;
};

type StyleEntry<T> = StyleProp<T> | SignalStyle<T> | SignalHandle<StyleProp<T>> | readonly StyleEntry<T>[];

/** The `style` of a built-in view: a style, a signal of one, or an array of those. A property can be a signal too. */
export type OctaneStyle<T> = StyleEntry<T> | CssStyle;
