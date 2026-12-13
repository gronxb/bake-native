import { Linking, Share } from '@bake-native/react';
import { toast } from './messages';
import { useEffect, useRef, type ReactNode } from 'react';
import { panel, type Part } from './parts';
import { Close, Content, Open, Popup, useLayer } from './layer';
export const Menubar = panel('flex items-center rounded-lg border p-0.5');
export const MenubarMenu = Popup,
  MenubarTrigger = Open,
  DropdownMenu = Popup,
  DropdownMenuTrigger = Open,
  ContextMenu = Popup;
export function Menu({ children }: Part) {
  return (
    <Content className="gap-1 p-3">
      <div role="menu" className="flex flex-col gap-1">
        {children}
      </div>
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
    <button
      role="menuitem"
      className="rounded-lg px-3 py-3 text-left active:bg-secondary"
      onClick={() => {
        layer.set(false);
        onClick();
      }}
    >
      {children}
    </button>
  );
}
export const MenubarItem = Item,
  DropdownMenuItem = Item,
  ContextMenuItem = Item;
export function ContextMenuTrigger({ children, className }: Part) {
  const { set } = useLayer();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stop = () => clearTimeout(timer.current);
  useEffect(() => stop, []);
  return (
    <div
      className={className}
      onClick={() => set(true)}
      onPointerDown={() => {
        stop();
        timer.current = setTimeout(() => set(true), 500);
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onPointerMove={stop}
    >
      {children}
    </div>
  );
}
export const HoverCard = Popup;
export function HoverCardTrigger({ children, className }: Part & { href: string }) {
  return <Open className={className}>{children}</Open>;
}
export function HoverCardContent({ children }: Part) {
  return (
    <Content>
      <p>{children}</p>
      <Close className="border">Done</Close>
    </Content>
  );
}
export const NavigationMenu = panel('flex'),
  NavigationMenuList = panel('flex gap-4'),
  NavigationMenuItem = panel('flex');
export function NavigationMenuLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <button
      onClick={async () => {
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
    </button>
  );
}
