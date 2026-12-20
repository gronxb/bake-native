import { TextInput, type TextStyle } from '@bake-native/react';
import * as React from 'react';
import { cn } from 'cn';

function Textarea({
  className,
  disabled,
  value,
  defaultValue,
  onChange,
  ref,
  ...props
}: React.ComponentProps<'textarea'>) {
  return (
    <TextInput
      multiline
      editable={!disabled}
      ref={ref}
      value={value == null ? undefined : String(value)}
      defaultValue={defaultValue == null ? undefined : String(defaultValue)}
      placeholder={props.placeholder}
      maxLength={props.maxLength}
      autoFocus={props.autoFocus}
      readOnly={props.readOnly}
      onChange={onChange && ((event) => onChange(event as React.ChangeEvent<HTMLTextAreaElement>))}
      nativeID={props.id}
      style={props.style as TextStyle}
      aria-label={props['aria-label']}
      aria-describedby={props['aria-describedby']}
      aria-invalid={props['aria-invalid']}
      onKeyDown={props.onKeyDown && ((e) => props.onKeyDown?.(e as React.KeyboardEvent<HTMLTextAreaElement>))}
      onFocus={props.onFocus && ((e) => props.onFocus?.(e as React.FocusEvent<HTMLTextAreaElement>))}
      onBlur={props.onBlur && ((e) => props.onBlur?.(e as React.FocusEvent<HTMLTextAreaElement>))}
      className={cn(
        'flex min-h-16 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-base transition-colors outline-none placeholder:text-muted-foreground focus:border-ring focus:ring-3 focus:ring-ring/50 disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 md:text-sm',
        (props['aria-invalid'] === true || props['aria-invalid'] === 'true') && 'border-destructive',
        className,
      )}
    />
  );
}

export { Textarea };
