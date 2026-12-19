import { cn } from 'cn';
import { Input, type InputProps } from './input.native';

export function Textarea({ className, ...props }: InputProps) {
  return <Input multiline className={cn('min-h-16 py-2', className)} {...props} />;
}
