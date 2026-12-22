import { KeyboardAvoidingView, Modal, Pressable, View } from '@bake-native/react';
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
    <Modal visible transparent aria-label={label} onRequestClose={() => layer.set(false)}>
      <KeyboardAvoidingView className="flex-1 items-center justify-center bg-black/30">
        <View
          className={cn(
            'max-h-[90vh] w-[90%] max-w-sm flex-col gap-3 overflow-y-auto rounded-2xl border bg-card p-5 text-foreground shadow-xl',
            className,
          )}
        >
          {children}
        </View>
      </KeyboardAvoidingView>
    </Modal>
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
  AlertDialogFooter = panel('flex flex-row justify-end gap-3');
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
    <Modal visible transparent onRequestClose={() => layer.set(false)}>
      <View className="flex-1 justify-end bg-black/30">
        <View className="w-full rounded-t-2xl bg-card p-5 pb-[calc(env(safe-area-inset-bottom)+1.25rem)]">
          {children}
        </View>
      </View>
    </Modal>
  );
}
export function SheetContent({ children, side = 'right' }: Part & { side?: 'left' | 'right' }) {
  const layer = useLayer();
  if (!layer.open) return null;
  const content = (
    <View className="flex flex-col gap-4">
      {children}
      <Close className="border">{side === 'left' ? 'Close menu' : 'Close library'}</Close>
    </View>
  );
  const className = cn(
    'absolute inset-y-0 m-0 h-full w-4/5 overflow-y-auto bg-card p-5 pt-[calc(env(safe-area-inset-top)+1.25rem)] pb-[calc(env(safe-area-inset-bottom)+1.25rem)]',
    side === 'left' ? 'left-0 right-auto' : 'right-0 left-auto',
  );
  return (
    <Modal visible transparent onRequestClose={() => layer.set(false)}>
      <View className="relative flex-1 bg-black/30">
        <Pressable accessibilityLabel="Dismiss" className="absolute inset-0" onPress={() => layer.set(false)} />
        <View className={className}>{content}</View>
      </View>
    </Modal>
  );
}
export const SidebarProvider = panel('flex flex-col'),
  SidebarContent = panel('flex flex-col gap-1 p-2'),
  ScrollArea = panel('overflow-y-auto');
export function Sidebar({ children, className }: Part & { collapsible: string }) {
  return (
    <View role="complementary" className={cn('flex flex-col rounded-xl bg-muted', className)}>
      {children}
    </View>
  );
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
