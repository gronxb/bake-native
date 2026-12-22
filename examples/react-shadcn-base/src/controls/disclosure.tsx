import { Pressable, View } from '@bake-native/react';
import { cn } from 'cn';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { Trigger, type TriggerProps, type Part } from './parts';
const State = createContext<{ open: boolean; toggle: () => void } | null>(null);
export function Collapsible({
  children,
  open: controlled,
  defaultOpen = false,
  onOpenChange,
  className,
}: Part & { open?: boolean; defaultOpen?: boolean; onOpenChange?: (value: boolean) => void }) {
  const [internal, setOpen] = useState(defaultOpen);
  const open = controlled ?? internal;
  const toggle = () => {
    setOpen(!open);
    onOpenChange?.(!open);
  };
  return (
    <State.Provider value={{ open, toggle }}>
      <View className={cn('flex flex-col gap-2', className)}>{children}</View>
    </State.Provider>
  );
}
export function CollapsibleTrigger(props: TriggerProps) {
  return <Trigger {...props} onClick={useContext(State)!.toggle} />;
}
export function CollapsibleContent(props: Part) {
  return useContext(State)!.open ? <View children={props.children} className={props.className} /> : null;
}
export function Accordion({ children }: { children: ReactNode }) {
  return <View className="flex flex-col gap-1">{children}</View>;
}
export function AccordionItem({ children }: { children: ReactNode; value: string }) {
  return <Collapsible>{children}</Collapsible>;
}
export function AccordionTrigger({ children }: TriggerProps) {
  const { open, toggle } = useContext(State)!;
  return (
    <Pressable aria-expanded={open} className="h-10 justify-center border-t text-left font-medium" onPress={toggle}>
      {children}
    </Pressable>
  );
}
export const AccordionContent = CollapsibleContent;
