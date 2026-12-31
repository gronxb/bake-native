import type { Ref } from 'octane';
import type { JSX } from 'octane/jsx-runtime';
import type { SafeAreaEdge, StyleProp, TextStyle, ViewRef, ViewStyle } from '@bake-native/core';
import type { PressEvent } from './components.js';

export type { SafeAreaEdge };

type AccessibilityRole =
  | 'none'
  | 'presentation'
  | 'button'
  | 'header'
  | 'heading'
  | 'image'
  | 'img'
  | 'link'
  | 'text'
  | 'alert'
  | 'alertdialog'
  | 'dialog'
  | 'status'
  | 'log'
  | 'tooltip'
  | 'checkbox'
  | 'combobox'
  | 'listbox'
  | 'option'
  | 'list'
  | 'listitem'
  | 'menu'
  | 'menuitem'
  | 'menuitemcheckbox'
  | 'menuitemradio'
  | 'progressbar'
  | 'meter'
  | 'radio'
  | 'radiogroup'
  | 'search'
  | 'searchbox'
  | 'spinbutton'
  | 'switch'
  | 'tab'
  | 'tablist'
  | 'tabpanel'
  | 'toolbar'
  | 'adjustable'
  | 'slider'
  | 'textbox'
  | 'navigation'
  | 'main'
  | 'banner'
  | 'contentinfo'
  | 'region'
  | 'complementary'
  | 'form'
  | 'article'
  | 'separator'
  | 'group'
  | 'table'
  | 'grid'
  | 'row'
  | 'cell'
  | 'gridcell'
  | 'columnheader'
  | 'paragraph'
  | 'figure'
  | 'note';

export interface AccessibilityValue {
  min?: number;
  max?: number;
  now?: number;
  text?: string;
}

export interface LayoutRectangle {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface LayoutChangeEvent {
  readonly type: 'layout';
  readonly nativeEvent: { readonly layout: LayoutRectangle; readonly target: number | null };
}

interface KeyboardEventLike {
  readonly key?: string;
  readonly code?: string;
  readonly shiftKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly altKey?: boolean;
  readonly metaKey?: boolean;
  readonly isComposing?: boolean;
  readonly repeat?: boolean;
  readonly defaultPrevented?: boolean;
  preventDefault?: () => void;
  stopPropagation?: () => void;
}

type OctaneStyle<T> = StyleProp<T> | JSX.IntrinsicElements['div']['style'];

interface StandardProps extends Pick<
  JSX.IntrinsicElements['div'],
  | 'onPointerDown'
  | 'onPointerMove'
  | 'onPointerUp'
  | 'onPointerCancel'
  | 'onPointerEnter'
  | 'onPointerLeave'
  | 'onAnimationStart'
  | 'onAnimationEnd'
  | 'onTransitionEnd'
  | 'onScroll'
  | 'onWheel'
  | 'onFocus'
  | 'onBlur'
  | 'onClick'
> {
  id?: string;
  tabIndex?: number;
  onKeyDown?: (event: KeyboardEventLike) => void;
  onKeyUp?: (event: KeyboardEventLike) => void;
  [key: `aria-${string}`]: string | number | boolean | undefined;
  [key: `data-${string}`]: string | number | boolean | null | undefined;
}

export interface TextProps extends StandardProps {
  /** The element's `ViewRef`: `setTransform`, `setOpacity`, and `measureInWindow`. */
  ref?: Ref<ViewRef>;
  children?: JSX.IntrinsicElements['div']['children'];
  class?: string;
  className?: string;
  style?: OctaneStyle<TextStyle>;
  numberOfLines?: number;
  onPress?: (event: PressEvent) => void;
  nativeID?: string;
  testID?: string;
  accessible?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  accessibilityRole?: AccessibilityRole;
  accessibilityState?: {
    busy?: boolean;
    checked?: boolean | 'mixed';
    disabled?: boolean;
    expanded?: boolean;
    selected?: boolean;
  };
  accessibilityValue?: AccessibilityValue;
  accessibilityLiveRegion?: 'none' | 'polite' | 'assertive';
  accessibilityElementsHidden?: boolean;
  importantForAccessibility?: 'auto' | 'yes' | 'no' | 'no-hide-descendants';
  role?: string;
  /** Hides the view and its subtree from VoiceOver, TalkBack and other assistive technology, as on a `div`. */
  'aria-hidden'?: boolean | 'true' | 'false';
  /** Takes the element out of the page, as in HTML. A `display` of the app wins over it. */
  hidden?: boolean | '' | 'hidden';
  'aria-label'?: string;
  'aria-describedby'?: string;
  'aria-description'?: string;
  'aria-disabled'?: boolean | 'true' | 'false';
  'aria-checked'?: boolean | 'true' | 'false' | 'mixed';
  'aria-pressed'?: boolean | 'true' | 'false' | 'mixed';
  'aria-expanded'?: boolean | 'true' | 'false';
  'aria-selected'?: boolean | 'true' | 'false';
  'aria-current'?: boolean | 'true' | 'false' | 'page' | 'step' | 'location' | 'date' | 'time';
  'aria-busy'?: boolean | 'true' | 'false';
  'aria-invalid'?: boolean | 'true' | 'false' | 'grammar' | 'spelling';
  'aria-required'?: boolean | 'true' | 'false';
  'aria-haspopup'?: boolean | 'false' | 'true' | 'menu' | 'listbox' | 'tree' | 'grid' | 'dialog';
  'aria-live'?: 'off' | 'none' | 'polite' | 'assertive';
  'aria-modal'?: boolean | 'true' | 'false';
  'aria-level'?: number;
  'aria-valuemin'?: number;
  'aria-valuemax'?: number;
  'aria-valuenow'?: number;
  'aria-valuetext'?: string;
}

export interface ViewProps extends Omit<TextProps, 'style' | 'numberOfLines' | 'onPress'> {
  style?: OctaneStyle<ViewStyle>;
  /** The view's `ViewRef`: `setTransform`, `setOpacity`, and `measureInWindow`. */
  ref?: Ref<ViewRef>;
  onLayout?: (event: LayoutChangeEvent) => void;
}

export function View(props: ViewProps): JSX.Element;
export interface SafeAreaViewProps extends ViewProps {
  /** Physical edges to pad. Defaults to all four. */
  edges?: readonly SafeAreaEdge[];
}
export function SafeAreaView(props: SafeAreaViewProps): JSX.Element;
export function Text(props: TextProps): JSX.Element;

/** The event of `onLoad` and `onError` of an `<Image>`. As in HTML, the size of the file belongs to the image. */
export interface ImageLoadEvent {
  readonly type: 'load' | 'error';
  /** The size of the file in CSS px. It is 0 when the image failed or its size is not known. */
  readonly target: { readonly naturalWidth: number; readonly naturalHeight: number };
}

export interface ImageProps extends Omit<TextProps, 'children' | 'style' | 'numberOfLines' | 'ref'> {
  style?: Exclude<OctaneStyle<ViewStyle>, string>;
  source?: string | { uri: string } | null;
  resizeMode?: 'cover' | 'contain' | 'stretch' | 'center';
  alt?: string;
  onLoad?: (event: ImageLoadEvent) => void;
  onError?: (event: ImageLoadEvent) => void;
}
export function Image(props: ImageProps): JSX.Element;
