type CSSProperties = Record<string, string | number | undefined>;
type Children = unknown;
import type { FocusedTextField, KeyboardPhaseHandlers } from '@bake-native/core';
import type { JSX } from 'octane/jsx-runtime';

/** onStart / onMove / onEnd of each keyboard show and hide; every show and hide runs onStart then onEnd. */
export function useKeyboardHandler(handlers: KeyboardPhaseHandlers, deps?: readonly unknown[]): void;
/** The keyboard's height and show progress (0 hidden … 1 shown), each animation frame. */
export function useKeyboardAnimation(): { readonly height: number; readonly progress: number };
export interface FocusedInputLayout {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
/** The focused text field and its box in the viewport (null when none has focus). */
export function useFocusedInput(): {
  readonly target: FocusedTextField | null;
  readonly layout: FocusedInputLayout | null;
};
/** Calls `onChangeText` on each edit of whichever text field has focus. */
export function useFocusedInputHandler(
  handlers: { onChangeText?(event: { readonly text: string; readonly target: FocusedTextField }): void },
  deps?: readonly unknown[],
): void;

export interface KeyboardAwareScrollViewProps {
  /** Gap (px) kept between the focused field's bottom and the keyboard's top. Default 0. */
  bottomOffset?: number;
  /** Extra bottom space (px) added to the content while the keyboard shows. Default 0. */
  extraKeyboardSpace?: number;
  /** Keep the scroll position when the keyboard hides instead of scrolling back. Default false. */
  disableScrollOnKeyboardHide?: boolean;
  enabled?: boolean;
  style?: CSSProperties;
  class?: string;
  className?: string;
  contentContainerStyle?: CSSProperties;
  contentContainerClass?: string;
  contentContainerClassName?: string;
  testID?: string;
  children?: Children;
}
/** A vertical scroll view that keeps the focused text field inside it above the keyboard. */
export function KeyboardAwareScrollView(props: KeyboardAwareScrollViewProps): JSX.Element;

export interface KeyboardToolbarProps {
  /** Shown between the arrows and Done. */
  content?: Children;
  showArrows?: boolean;
  doneText?: string;
  /** Run before focus moves; call event.preventDefault() to keep it. */
  onNextCallback?(event: { preventDefault(): void }): void;
  onPrevCallback?(event: { preventDefault(): void }): void;
  onDoneCallback?(event: { preventDefault(): void }): void;
  enabled?: boolean;
  /** `opened`: px the bar sits lower than the keyboard's top while it shows. */
  offset?: { opened?: number };
  style?: CSSProperties;
  class?: string;
  className?: string;
  /** Test id of the bar; its buttons get `<testID>-previous-field`, `-next-field`, `-done`. */
  testID?: string;
}
/** A bar on top of the keyboard while it shows: previous / next field and Done. */
export function KeyboardToolbar(props: KeyboardToolbarProps): JSX.Element;
