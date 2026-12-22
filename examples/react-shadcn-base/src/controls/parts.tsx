import { Pressable, View } from '@bake-native/react';
import { cn } from 'cn';
import { cloneElement, type ReactElement, type ReactNode, type ComponentProps } from 'react';

export type Part = ComponentProps<'div'>;
export function panel(classes: string) {
  return function Panel({ children, className, ...props }: Part) {
    return (
      <View className={cn(classes, className)} nativeID={props.id} aria-label={props['aria-label']}>
        {children}
      </View>
    );
  };
}
export type TriggerProps = {
  children?: ReactNode;
  render?: ReactElement<ComponentProps<'button'>>;
  className?: string;
  onClick?: () => void;
};
export function Trigger({ children, render, className, onClick }: TriggerProps) {
  if (render) return cloneElement(render, { onClick, className: cn(render.props.className, className) }, children);
  return (
    <Pressable className={cn('h-9 items-center justify-center rounded-lg px-3 text-sm font-medium', className)} onPress={onClick}>
      {children}
    </Pressable>
  );
}
