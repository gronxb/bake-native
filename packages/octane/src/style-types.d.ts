import type { JSX } from 'octane/jsx-runtime';
import type { SignalHandle } from 'octane/signals';
import type { StyleProp } from '@bake-native/core';

type CssStyle = JSX.IntrinsicElements['div']['style'];

/** A style object in which each property is a value or a signal of one. */
type SignalStyle<T> = { [Name in keyof T]: T[Name] | SignalHandle<T[Name] | null | undefined> } & {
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
