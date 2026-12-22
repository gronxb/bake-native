import type { TextInputHandle, TextInputProps } from '@bake-native/octane';

const objectRef: { current: TextInputHandle | null } = { current: null };
export const objectProps: TextInputProps = { ref: objectRef };
export const callbackProps: TextInputProps = {
  ref: (field) => {
    field?.focus();
    field?.blur();
  },
};
