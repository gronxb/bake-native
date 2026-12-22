import { Text, View } from '@bake-native/react';
import { useState } from 'react';
import { Button } from '../components/ui/button';
import {
  Dialog,
  DialogTitle,
  DialogDescription,
  DialogContent,
  DialogTrigger,
  DialogClose,
  AlertDialog,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
  Drawer,
  DrawerTrigger,
  DrawerTitle,
  DrawerDescription,
  DrawerContent,
  DrawerClose,
  DrawerHeader,
  Sheet,
  SheetTitle,
  SheetHeader,
  SheetDescription,
  SheetContent,
  SheetTrigger,
  SheetClose,
  Popover,
  PopoverContent,
  PopoverTrigger,
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  ContextMenuItem,
  Menubar,
  MenubarMenu,
  MenubarTrigger,
  MenubarContent,
  MenubarItem,
  HoverCard,
  HoverCardTrigger,
  HoverCardContent,
  toast,
} from '../collection/kit';
import { ReadToggle } from '../collection/tooltip';
function Archive() {
  const [open, set] = useState(false);
  const [done, archive] = useState(false);
  return (
    <>
      <Button onClick={() => set(true)} disabled={done}>
        {done ? 'Archived' : 'Archive file'}
      </Button>
      <AlertDialog open={open} onOpenChange={set}>
        <AlertDialogContent>
          <AlertDialogTitle>Move to archive?</AlertDialogTitle>
          <AlertDialogDescription>You can restore this file later.</AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                archive(true);
                set(false);
              }}
            >
              Confirm
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
function Menu({ kind }: { kind: 'dropdown' | 'context' | 'bar' }) {
  const [copies, set] = useState(0);
  const copy = () => set(copies + 1);
  return (
    <>
      {kind === 'dropdown' ? (
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button />}>Actions</DropdownMenuTrigger>
          <DropdownMenuContent>
            <DropdownMenuItem onClick={copy}>Duplicate</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : kind === 'bar' ? (
        <Menubar>
          <MenubarMenu>
            <MenubarTrigger>File</MenubarTrigger>
            <MenubarContent>
              <MenubarItem onClick={copy}>Duplicate</MenubarItem>
            </MenubarContent>
          </MenubarMenu>
        </Menubar>
      ) : (
        <ContextMenu>
          <ContextMenuTrigger className="rounded-xl bg-[#ffdfcd] p-5">
            {import.meta.env.BAKE_TARGET === 'web' ? 'Right-click to duplicate' : 'Hold to duplicate'}
          </ContextMenuTrigger>
          <ContextMenuContent>
            <ContextMenuItem onClick={copy}>Duplicate</ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
      )}
      <Text className="text-base">Copies: {copies}</Text>
    </>
  );
}
export const overlays = {
  dialog: (
    <Dialog>
      <DialogTrigger render={<Button />}>Show details</DialogTrigger>
      <DialogContent>
        <DialogTitle>File details</DialogTitle>
        <DialogDescription>Palette preview, 12 KB</DialogDescription>
        <DialogClose render={<Button />}>Got it</DialogClose>
      </DialogContent>
    </Dialog>
  ),
  'alert-dialog': <Archive />,
  drawer: (
    <Drawer>
      <DrawerTrigger render={<Button />}>Open queue</DrawerTrigger>
      <DrawerContent>
        <DrawerHeader>
          <DrawerTitle>Review queue</DrawerTitle>
          <DrawerDescription>Two files are pending</DrawerDescription>
        </DrawerHeader>
        <DrawerClose render={<Button className="m-4" />}>Close queue</DrawerClose>
      </DrawerContent>
    </Drawer>
  ),
  sheet: (
    <Sheet>
      <SheetTrigger render={<Button />}>Browse files</SheetTrigger>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>File library</SheetTitle>
          <SheetDescription>3 design assets</SheetDescription>
        </SheetHeader>
        <SheetClose render={<Button />}>Back to preview</SheetClose>
      </SheetContent>
    </Sheet>
  ),
  popover: (
    <Popover>
      <PopoverTrigger render={<Button />}>Storage</PopoverTrigger>
      <PopoverContent>12 GB free</PopoverContent>
    </Popover>
  ),
  'dropdown-menu': <Menu kind="dropdown" />,
  'context-menu': <Menu kind="context" />,
  menubar: <Menu kind="bar" />,
  'hover-card': (
    <HoverCard>
      <HoverCardTrigger href="#mira" className="text-primary underline">
        Mira Lee
      </HoverCardTrigger>
      <HoverCardContent>Brand designer at Mosaic</HoverCardContent>
    </HoverCard>
  ),
  tooltip: (
    <View className="flex flex-row justify-center">
      <ReadToggle />
    </View>
  ),
  toast: (
    <Button onClick={() => toast.add({ title: 'Export ready', description: 'Palette saved', type: 'success' })}>
      Export palette
    </Button>
  ),
};
