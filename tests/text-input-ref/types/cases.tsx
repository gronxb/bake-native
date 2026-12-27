// What the `ref` of a TextInput takes, for each renderer: `tsconfig.<renderer>.json` says what `renderer` is.
// `../types.test.ts` compares the errors of `tsc` with the `expect-error` lines.
import { TextInput, type TextInputHandle } from 'renderer';

declare const field: { current: TextInputHandle | null };
declare const number: { current: number | null };

export const taken = [
  <TextInput ref={field} />,
  <TextInput ref={field} multiline />,
  <TextInput ref={(handle) => handle?.focus()} />,
  <TextInput ref={(handle) => handle?.blur()} />,
];

export const refused = [
  <TextInput ref={number} />, // expect-error
  <TextInput ref={(handle) => handle?.setOpacity(1)} />, // expect-error
];
