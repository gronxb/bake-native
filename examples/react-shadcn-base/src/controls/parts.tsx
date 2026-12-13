import { cn } from 'cn';
import { cloneElement, type ReactElement, type ReactNode, type ComponentProps } from 'react';

export type Part = ComponentProps<'div'>;
export function panel(classes: string) {
  return function Panel({ children, className, ...props }: Part) {
    return (
      <div className={cn(classes, className)} {...props}>
        {children}
      </div>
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
    <button type="button" className={cn('h-9 rounded-lg px-3 text-sm font-medium', className)} onClick={onClick}>
      {children}
    </button>
  );
}
