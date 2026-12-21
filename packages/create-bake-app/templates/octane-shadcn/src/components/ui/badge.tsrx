import type { TextProps } from '@bake-native/octane';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '../../lib/utils';

export const badgeVariants = cva(
  'flex flex-row h-5 shrink-0 items-center justify-center gap-1 rounded-full border border-transparent px-2.5 py-0.5 text-xs font-medium whitespace-nowrap',
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground',
        secondary: 'bg-secondary text-secondary-foreground',
        destructive: 'bg-destructive/10 text-destructive dark:bg-destructive/20',
        outline: 'border-border text-foreground',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
);

type BadgeProps = Pick<TextProps, 'class' | 'children'> & VariantProps<typeof badgeVariants>;

export function Badge(props: BadgeProps) @{
  <text data-slot="badge" class={cn(badgeVariants({ variant: props.variant }), props.class)}>
    {props.children}
  </text>
}
