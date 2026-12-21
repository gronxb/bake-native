import type { PressableProps } from '@bake-native/octane';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../../lib/utils';

export const buttonVariants = cva(
  'flex flex-row shrink-0 items-center justify-center rounded-lg border border-transparent text-sm font-medium whitespace-nowrap transition-all outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50',
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground hover:bg-primary/80',
        outline:
          'border-border bg-background hover:bg-muted hover:text-foreground dark:border-input dark:bg-input/30 dark:hover:bg-input/50',
        secondary: 'bg-secondary text-secondary-foreground hover:bg-secondary/80',
        ghost: 'hover:bg-muted hover:text-foreground dark:hover:bg-muted/50',
        destructive:
          'bg-destructive/10 text-destructive hover:bg-destructive/20 dark:bg-destructive/20 dark:hover:bg-destructive/30',
        link: 'text-primary underline-offset-4 hover:underline',
      },
      size: {
        default: 'h-9 gap-1.5 px-3.5',
        sm: 'h-8 gap-1 rounded-md px-2.5 text-xs',
        lg: 'h-10 gap-2 px-5',
        icon: 'size-9',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

type ButtonProps = Pick<PressableProps, 'class' | 'children' | 'disabled'> & {
  'aria-label'?: string;
  onClick?: () => void;
} & VariantProps<typeof buttonVariants>;

export function Button(props: ButtonProps) @{
  <pressable
    accessibilityRole="button"
    data-slot="button"
    disabled={props.disabled}
    accessibilityLabel={props['aria-label']}
    class={cn(buttonVariants({ variant: props.variant, size: props.size }), props.class)}
    onPress={props.onClick}
  >
    {props.children}
  </pressable>
}
