// What the `ref` of a TextInput, a ScrollView and a Touchable takes, for each renderer: `tsconfig.<renderer>.json` says what `renderer` is.
// `../types.test.ts` compares the errors of `tsc` with the `expect-error` lines.
import {
  ScrollView,
  TextInput,
  TouchableHighlight,
  TouchableOpacity,
  type ScrollViewHandle,
  type TextInputHandle,
} from 'renderer';

declare const field: { current: TextInputHandle | null };
declare const scroller: { current: ScrollViewHandle | null };
declare const number: { current: number | null };

export const taken = [
  <TextInput ref={field} />,
  <TextInput ref={field} multiline />,
  <TextInput ref={(handle) => handle?.focus()} />,
  <TextInput ref={(handle) => handle?.blur()} />,
  <ScrollView ref={scroller} />,
  <ScrollView ref={(handle) => handle?.scrollToEnd({ animated: false })} />,
];

export const refused = [
  <TextInput ref={number} />, // expect-error
  <TextInput ref={(handle) => handle?.setOpacity(1)} />, // expect-error
  <ScrollView ref={(handle) => handle?.setOpacity(1)} />, // expect-error
  <TouchableOpacity ref={() => {}} />, // expect-error
  <TouchableHighlight ref={() => {}} />, // expect-error
];
