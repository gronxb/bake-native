// Read by `tsc` in keyboard-event-types.test.ts, as an app that imports the public entry.
import { createElement } from 'react';
import { Keyboard, Modal, TextInput, View } from '@bake-native/react';
import type { KeyboardEvent, KeyboardEventLike, ModalProps, TextInputProps } from '@bake-native/react';
import type * as Octane from '../../octane/src/index.js';

const onKeyDown = (event: KeyboardEventLike) => {
  const key: string | undefined = event.key;
  if (key === 'Escape' && !event.isComposing) event.preventDefault?.();
};
export const field = createElement(TextInput, { onKeyDown });
export const modal = createElement(Modal, { visible: true, onKeyDown });
export const view = createElement(View, { onKeyDown, onKeyUp: onKeyDown });

// The type is the one of the props, in both directions.
export const fromField: (event: KeyboardEventLike) => void = {} as NonNullable<TextInputProps['onKeyDown']>;
export const fromModal: (event: KeyboardEventLike) => void = {} as NonNullable<ModalProps['onKeyDown']>;

// Octane has the same type under the same name.
const onOctaneKeyDown = (event: Octane.KeyboardEventLike) => onKeyDown(event);
export const octaneField: Octane.TextInputProps = { onKeyDown: onOctaneKeyDown };
export const octaneModal: Octane.ModalProps = { onKeyDown: onOctaneKeyDown };

// The software keyboard keeps its own event.
const onShow = (event: KeyboardEvent) => event.endCoordinates.height;
Keyboard.addListener('keyboardDidShow', onShow);

// @ts-expect-error -- a key press has no keyboard frame
export const showOnField: TextInputProps = { onKeyDown: onShow };
// @ts-expect-error -- a key press has no keyboard frame
export const showOnModal: ModalProps = { onKeyDown: onShow };
// @ts-expect-error -- a key press has no keyboard frame
export const showOnOctaneField: Octane.TextInputProps = { onKeyDown: onShow };
// @ts-expect-error -- a handler takes the event, not the name of the key
export const keyName: TextInputProps = { onKeyDown: (key: string) => key };
// @ts-expect-error -- the keyboard that opens is no key press
Keyboard.addListener('keyboardDidShow', onKeyDown);
// @ts-expect-error -- a key press is no software keyboard event
export const asSoftware: KeyboardEvent = {} as KeyboardEventLike;
