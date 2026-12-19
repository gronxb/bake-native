import { createContext, useContext, useState, type ReactNode } from 'react';
import { cn } from 'cn';
import { panel, Trigger, type TriggerProps, type Part } from './parts';

const Layer = createContext<{ open: boolean; set: (next: boolean) => void } | null>(null);
export function useLayer() {
  const layer = useContext(Layer);
  if (!layer) throw new Error('Expected a popup');
  return layer;
}
export function Popup({
  open,
  onOpenChange,
  children,
}: {
  open?: boolean;
  onOpenChange?: (next: boolean) => void;
  children: ReactNode;
}) {
  const [visible, setVisible] = useState(false);
  return <Layer.Provider value={{ open: open ?? visible, set: onOpenChange ?? setVisible }}>{children}</Layer.Provider>;
}
export function Open(props: TriggerProps) {
  const layer = useLayer();
  return <Trigger {...props} onClick={() => layer.set(true)} />;
}
export function Close({ onClick, ...props }: TriggerProps) {
  const layer = useLayer();
  return (
    <Trigger
      {...props}
      onClick={() => {
        layer.set(false);
        onClick?.();
      }}
    />
  );
}
export function Content({ children, className, 'aria-label': label }: Part) {
  const layer = useLayer();
  if (!layer.open) return null;
  return (
    <dialog
      open
      aria-label={label}
      onClose={() => layer.set(false)}
      className="absolute inset-0 m-auto max-h-[90vh] w-[90%] max-w-sm overflow-y-auto rounded-2xl border bg-card p-0 text-foreground shadow-xl"
    >
      <div className={cn('flex flex-col gap-3 p-5', className)}>{children}</div>
    </dialog>
  );
}
export const Title = panel('text-lg font-semibold'),
  Description = panel('text-sm text-muted-foreground'),
  Header = panel('flex flex-col gap-1');
export function DialogContent({ showCloseButton, children, ...props }: Part & { showCloseButton?: boolean }) {
  return (
    <Content {...props}>
      {children}
      {showCloseButton && <Close>Close</Close>}
    </Content>
  );
}
export const Dialog = Popup,
  DialogHeader = Header,
  DialogTrigger = Open,
  DialogTitle = Title,
  DialogDescription = Description,
  DialogClose = Close;
export const AlertDialog = Popup,
  AlertDialogContent = Content,
  AlertDialogTitle = Title,
  AlertDialogDescription = Description,
  AlertDialogFooter = panel('flex justify-end gap-3');
export function AlertDialogCancel({ children }: Part) {
  return <Close className="border">{children}</Close>;
}
export { Button as AlertDialogAction } from '../components/ui/button';
export const Drawer = Popup,
  DrawerTrigger = Open,
  DrawerHeader = Header,
  DrawerTitle = Title,
  DrawerDescription = Description,
  DrawerClose = Close;
export const Sheet = Popup,
  SheetTrigger = Open,
  SheetHeader = Header,
  SheetTitle = Title,
  SheetDescription = Description,
  SheetClose = Close;
export function DrawerContent({ children }: Part) {
  const layer = useLayer();
  if (!layer.open) return null;
  return (
    <dialog
      open
      className="absolute inset-x-0 bottom-0 top-auto m-0 w-full rounded-t-2xl bg-card p-5"
      onClose={() => layer.set(false)}
    >
      {children}
    </dialog>
  );
}
export function SheetContent({ children, side = 'right' }: Part & { side?: 'left' | 'right' }) {
  const layer = useLayer();
  if (!layer.open) return null;
  const content = (
    <div className="flex flex-col gap-4">
      {children}
      <Close className="border">{side === 'left' ? 'Close menu' : 'Close library'}</Close>
    </div>
  );
  const className = cn(
    'absolute inset-y-0 m-0 h-full w-4/5 overflow-y-auto bg-card p-5',
    side === 'left' ? 'left-0 right-auto' : 'right-0 left-auto',
  );
  if (import.meta.env.BAKE_TARGET === 'windows' || import.meta.env.BAKE_TARGET === 'mac') {
    return (
      <div
        className="absolute inset-0 z-50 bg-black/30"
        role="dialog"
        aria-modal="true"
        onClick={(e) => {
          if (e.target === e.currentTarget) layer.set(false);
        }}
      >
        <div className={className}>{content}</div>
      </div>
    );
  }
  return (
    <dialog open className={className} onClose={() => layer.set(false)}>
      {content}
    </dialog>
  );
}
export const SidebarProvider = panel('flex flex-col'),
  SidebarContent = panel('flex flex-col gap-1 p-2'),
  ScrollArea = panel('overflow-y-auto');
export function Sidebar({ children, className }: Part & { collapsible: string }) {
  return <aside className={cn('flex flex-col rounded-xl bg-muted', className)}>{children}</aside>;
}
export const Popover = Popup,
  PopoverTrigger = Open;
export function PopoverContent({ children }: Part) {
  return (
    <Content className="p-3">
      {children}
      <Close className="border">Done</Close>
    </Content>
  );
}
