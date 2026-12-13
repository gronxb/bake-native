import type { ComponentProps } from 'react';
import { cn } from 'cn';

export function Input({ className, ...props }: ComponentProps<'input'>) {
  return (
    <input
      data-slot="input"
      className={cn(
        'h-9 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base focus-visible:border-ring',
        className,
      )}
      {...props}
    />
  );
}
