import { Text } from '@bake-native/octane';
import { cva } from 'class-variance-authority';
import { cn } from '@octanejs/shadcn/cn';

// @octanejs/shadcn Badge (radix base), cva strings verbatim except `w-fit` (fit-content is not a
// native width; a badge in a flex row or grid cell is already as wide as its content). No asChild.
export const badgeVariants = cva(
  'group/badge flex flex-row h-5 shrink-0 items-center justify-center gap-1 overflow-hidden rounded-4xl border border-transparent px-2 py-0.5 text-xs font-medium whitespace-nowrap transition-all focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&>[viewBox]]:pointer-events-none [&>[viewBox]]:size-3!',
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground [a]:hover:bg-primary/80',
        secondary: 'bg-secondary text-secondary-foreground [a]:hover:bg-secondary/80',
        destructive: 'bg-destructive/10 text-destructive focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:focus-visible:ring-destructive/40 [a]:hover:bg-destructive/20',
        outline: 'border-border text-foreground [a]:hover:bg-muted [a]:hover:text-muted-foreground',
      },
    },
    defaultVariants: { variant: 'default' },
  },
);

export function Badge(props) @{
  <Text class={cn(badgeVariants({ variant: props.variant }), props.class)}>
    {props.children}
  </Text>
}
