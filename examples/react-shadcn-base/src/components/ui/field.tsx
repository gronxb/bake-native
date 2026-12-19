import { Text, View } from '@bake-native/react';
import { useMemo } from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from 'cn';

import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';

function FieldSet({ className, ...props }: React.ComponentProps<'fieldset'>) {
  return <View role="group" className={cn('flex flex-col gap-4', className)} children={props.children} />;
}

function FieldLegend({
  className,
  variant = 'legend',
  ...props
}: React.ComponentProps<'legend'> & { variant?: 'legend' | 'label' }) {
  return (
    <Text
      className={cn('mb-1.5 font-medium', variant === 'label' ? 'text-sm' : 'text-base', className)}
      children={props.children}
    />
  );
}

function FieldGroup({ className, ...props }: React.ComponentProps<'div'>) {
  return <View className={cn('flex w-full flex-col gap-5', className)} children={props.children} />;
}

const fieldVariants = cva('flex w-full gap-2', {
  variants: {
    orientation: {
      vertical: 'flex-col',
      horizontal: 'flex-row items-center',
      responsive: 'flex-col md:flex-row md:items-center',
    },
  },
  defaultVariants: {
    orientation: 'vertical',
  },
});

function Field({
  className,
  orientation = 'vertical',
  ...props
}: React.ComponentProps<'div'> & VariantProps<typeof fieldVariants>) {
  return <View role="group" className={cn(fieldVariants({ orientation }), className)} children={props.children} />;
}

function FieldContent({ className, ...props }: React.ComponentProps<'div'>) {
  return <View className={cn('flex flex-1 flex-col gap-0.5 leading-snug', className)} children={props.children} />;
}

function FieldLabel({ className, ...props }: React.ComponentProps<typeof Label>) {
  return (
    <Label data-slot="field-label" className={cn('flex flex-row w-fit gap-2 leading-snug', className)} {...props} />
  );
}

function FieldTitle({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <View
      className={cn('flex flex-row w-fit items-center gap-2 text-sm font-medium', className)}
      children={props.children}
    />
  );
}

function FieldDescription({ className, ...props }: React.ComponentProps<'p'>) {
  return (
    <Text
      className={cn('text-left text-sm leading-normal font-normal text-muted-foreground', className)}
      children={props.children}
    />
  );
}

function FieldSeparator({
  children,
  className,
  ...props
}: React.ComponentProps<'div'> & {
  children?: React.ReactNode;
}) {
  return (
    <View className={cn('relative -my-2 h-5 text-sm', className)}>
      <Separator className="absolute inset-0 top-1/2" />
      {children && (
        <View className="relative mx-auto flex flex-col w-fit bg-background px-2 text-muted-foreground">
          {children}
        </View>
      )}
    </View>
  );
}

function FieldError({
  className,
  children,
  errors,
  ...props
}: React.ComponentProps<'div'> & {
  errors?: Array<{ message?: string } | undefined>;
}) {
  const content = useMemo(() => {
    if (children) {
      return children;
    }

    if (!errors?.length) {
      return null;
    }

    const uniqueErrors = [...new Map(errors.map((error) => [error?.message, error])).values()];

    if (uniqueErrors?.length == 1) {
      return uniqueErrors[0]?.message;
    }

    return (
      <View role="list" className="ml-4 flex list-disc flex-col gap-1">
        {uniqueErrors.map(
          (error, index) =>
            error?.message && (
              <View role="listitem" key={index}>
                {error.message}
              </View>
            ),
        )}
      </View>
    );
  }, [children, errors]);

  if (!content) {
    return null;
  }

  return (
    <View role="alert" className={cn('text-sm font-normal text-destructive', className)}>
      {content}
    </View>
  );
}

export {
  Field,
  FieldLabel,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLegend,
  FieldSeparator,
  FieldSet,
  FieldContent,
  FieldTitle,
};
