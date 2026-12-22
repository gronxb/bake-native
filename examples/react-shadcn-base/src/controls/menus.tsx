import { Pressable, Text, View } from '@bake-native/react';
import { Linking, Share } from '@bake-native/react';
import { toast } from './messages';
import { type ReactNode } from 'react';
import { panel, type Part } from './parts';
import { Close, Content, Open, Popup, useLayer } from './layer';
export const Menubar = panel('flex flex-row items-center rounded-lg border p-0.5');
export const MenubarMenu = Popup,
  MenubarTrigger = Open,
  DropdownMenu = Popup,
  DropdownMenuTrigger = Open,
  ContextMenu = Popup;
export function Menu({ children }: Part) {
  return (
    <Content className="gap-1 p-3">
      <View role="menu" className="flex flex-col gap-1">
        {children}
      </View>
      <Close className="border">Cancel</Close>
    </Content>
  );
}
export const MenubarContent = Menu,
  DropdownMenuContent = Menu,
  ContextMenuContent = Menu;
export function Item({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  const layer = useLayer();
  return (
    <Pressable
      role="menuitem"
      className="rounded-lg px-3 py-3 text-left active:bg-secondary"
      onPress={() => {
        layer.set(false);
        onClick();
      }}
    >
      {children}
    </Pressable>
  );
}
export const MenubarItem = Item,
  DropdownMenuItem = Item,
  ContextMenuItem = Item;
export function ContextMenuTrigger({ children, className }: Part) {
  const { set } = useLayer();
  return (
    <Pressable className={className} onPress={() => set(true)} onLongPress={() => set(true)}>
      {children}
    </Pressable>
  );
}
export const HoverCard = Popup;
export function HoverCardTrigger({ children, className }: Part & { href: string }) {
  return <Open className={className}>{children}</Open>;
}
export function HoverCardContent({ children }: Part) {
  return (
    <Content>
      <Text>{children}</Text>
      <Close className="border">Done</Close>
    </Content>
  );
}
export const NavigationMenu = panel('flex flex-row'),
  NavigationMenuList = panel('flex flex-row gap-4'),
  NavigationMenuItem = panel('flex flex-row');
export function NavigationMenuLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Pressable
      accessibilityRole="link"
      onPress={async () => {
        try {
          if (import.meta.env.BAKE_TARGET === 'android') await Share.share({ message: href });
          else await Linking.openURL(href);
        } catch {
          toast.add({ title: 'Open in browser', description: href });
        }
      }}
      className="py-2 font-medium text-primary"
    >
      {children}
    </Pressable>
  );
}
