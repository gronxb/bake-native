import { TextInput, type TextInputProps } from '@bake-native/react';
import { cn } from 'cn';

export type InputProps = Omit<TextInputProps, 'onChange'> & {
  id?: string;
  onChange?: (event: { target: { value: string } }) => void;
};

export function Input({ className, id, onChange, ...props }: InputProps) {
  return (
    <TextInput
      nativeID={id}
      className={cn(
        'h-9 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base focus:border-ring disabled:opacity-50',
        (props['aria-invalid'] === true || props['aria-invalid'] === 'true') && 'border-destructive',
        className,
      )}
      onChangeText={onChange && ((value) => onChange({ target: { value } }))}
      aria-label={props['aria-label']}
      value={props.value}
      placeholder={props.placeholder}
      onFocus={props.onFocus}
      maxLength={props.maxLength}
      onKeyDown={props.onKeyDown}
      multiline={props.multiline}
    />
  );
}
