import { Card, CardTitle } from '../components/ui/card';
import { Menubar, MenubarMenu, MenubarTrigger, MenubarContent, MenubarItem } from '../components/ui/menubar';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '../components/ui/dropdown-menu';
import { Button } from '../components/ui/button';
import { ContextMenu, ContextMenuTrigger, ContextMenuContent, ContextMenuItem } from '../components/ui/context-menu';
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogClose,
} from '../components/ui/dialog';
import { Command, CommandInput, CommandList, CommandEmpty, CommandItem } from '../components/ui/command';
import { Kbd } from '../components/ui/kbd';
import { Popover, PopoverTrigger, PopoverContent } from '../components/ui/popover';
import { Calendar } from '../components/ui/calendar';
import {
  Drawer,
  DrawerTrigger,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  DrawerDescription,
  DrawerClose,
} from '../components/ui/drawer';
import { Empty, EmptyHeader, EmptyTitle } from '../components/ui/empty';
import {
  Sheet,
  SheetTrigger,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetClose,
} from '../components/ui/sheet';
import { SidebarProvider, Sidebar, SidebarContent } from '../components/ui/sidebar';
import { ScrollArea } from '../components/ui/scroll-area';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from '../components/ui/alert-dialog';
import { ToggleGroup, ToggleGroupItem } from '../components/ui/toggle-group';
import { Spinner } from '../components/ui/spinner';
import { Skeleton } from '../components/ui/skeleton';
import { HoverCard, HoverCardTrigger, HoverCardContent } from '../components/ui/hover-card';
import {
  NavigationMenu,
  NavigationMenuList,
  NavigationMenuItem,
  NavigationMenuLink,
} from '../components/ui/navigation-menu';
import { useState } from 'react';
import { projects } from '../board/projects';
import { toast } from '../components/ui/toast';

export function Tools() {
  const [chosen, choose] = useState('Bloom identity');
  const [date, setDate] = useState<Date | undefined>(new Date(2026, 11, 14));
  const [reset, setReset] = useState(false);
  const [preview, setPreview] = useState<string[]>(['Ready']);
  const duplicate = () => choose(chosen + ' copy');
  return (
    <div className="space-y-4">
      <Card className="gap-4 p-4">
        <CardTitle className="text-xl">Workspace</CardTitle>
        <div className="flex flex-wrap gap-2">
          <Menubar>
            <MenubarMenu>
              <MenubarTrigger>File</MenubarTrigger>
              <MenubarContent>
                <MenubarItem onClick={duplicate}>Duplicate</MenubarItem>
                <MenubarItem onClick={() => setReset(true)}>Reset</MenubarItem>
              </MenubarContent>
            </MenubarMenu>
            <MenubarMenu>
              <MenubarTrigger>Open</MenubarTrigger>
              <MenubarContent>
                {projects.map((p) => (
                  <MenubarItem key={p.name} onClick={() => choose(p.name)}>
                    {p.name}
                  </MenubarItem>
                ))}
              </MenubarContent>
            </MenubarMenu>
          </Menubar>
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="outline" />}>Export</DropdownMenuTrigger>
            <DropdownMenuContent>
              {['PDF', 'SVG'].map((format) => (
                <DropdownMenuItem
                  key={format}
                  onClick={() => toast.add({ title: format + ' preview queued', description: chosen })}
                >
                  {format}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <ContextMenu>
          <ContextMenuTrigger className="rounded-xl bg-[#ffdfcd] p-5">
            <p className="text-lg font-semibold">{chosen}</p>
            <p>Right-click for actions</p>
          </ContextMenuTrigger>
          <ContextMenuContent>
            <ContextMenuItem onClick={duplicate}>Duplicate</ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
        <div className="flex flex-wrap gap-2">
          <Dialog>
            <DialogTrigger render={<Button />}>Find project</DialogTrigger>
            <DialogContent>
              <DialogTitle>Projects</DialogTitle>
              <DialogDescription>Choose the active project.</DialogDescription>
              <Command>
                <CommandInput placeholder="Search projects" />
                <CommandList>
                  <CommandEmpty>No matches</CommandEmpty>
                  {projects.map((p) => (
                    <CommandItem key={p.name} onSelect={() => choose(p.name)}>
                      {p.name}
                      {chosen === p.name && <Kbd>Active</Kbd>}
                    </CommandItem>
                  ))}
                </CommandList>
              </Command>
              <DialogClose render={<Button />}>Done</DialogClose>
            </DialogContent>
          </Dialog>
          <Popover>
            <PopoverTrigger render={<Button variant="outline" />}>
              Due {date ? date.getDate() + ' ' + date.toLocaleString('en', { month: 'short' }) : 'date'}
            </PopoverTrigger>
            <PopoverContent className="w-auto p-0">
              <Calendar mode="single" defaultMonth={date} selected={date} onSelect={setDate} />
            </PopoverContent>
          </Popover>
          <Drawer>
            <DrawerTrigger render={<Button variant="outline" />}>Queue</DrawerTrigger>
            <DrawerContent>
              <DrawerHeader>
                <DrawerTitle>Review queue</DrawerTitle>
                <DrawerDescription>Files waiting for approval</DrawerDescription>
              </DrawerHeader>
              <Empty>
                <EmptyHeader>
                  <EmptyTitle>No pending files</EmptyTitle>
                </EmptyHeader>
              </Empty>
              <DrawerClose render={<Button className="m-4" />}>Close queue</DrawerClose>
            </DrawerContent>
          </Drawer>
          <Sheet>
            <SheetTrigger render={<Button variant="outline" />}>Library</SheetTrigger>
            <SheetContent>
              <SheetHeader>
                <SheetTitle>Project library</SheetTitle>
                <SheetDescription>Select a project</SheetDescription>
              </SheetHeader>
              <SidebarProvider className="min-h-0">
                <Sidebar collapsible="none">
                  <SidebarContent>
                    <ScrollArea className="h-60">
                      {projects.map((p) => (
                        <SheetClose
                          key={p.name}
                          render={<Button className="w-full justify-start" variant="ghost" />}
                          onClick={() => choose(p.name)}
                        >
                          {p.name}
                        </SheetClose>
                      ))}
                    </ScrollArea>
                  </SidebarContent>
                </Sidebar>
              </SidebarProvider>
            </SheetContent>
          </Sheet>
          <AlertDialog open={reset} onOpenChange={setReset}>
            <AlertDialogContent>
              <AlertDialogTitle>Reset workspace?</AlertDialogTitle>
              <AlertDialogDescription>Return to the first project and original deadline.</AlertDialogDescription>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  onClick={() => {
                    choose(projects[0].name);
                    setDate(new Date(2026, 11, 14));
                    setReset(false);
                  }}
                >
                  Reset
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </Card>
      <Card className="p-4">
        <CardTitle>Preview state</CardTitle>
        <ToggleGroup
          variant="outline"
          value={preview}
          onValueChange={(next) => {
            if (next.length) setPreview(next);
          }}
        >
          {['Ready', 'Loading'].map((value) => (
            <ToggleGroupItem key={value} value={value}>
              {value}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        {preview.includes('Loading') ? (
          <div className="flex items-center gap-2">
            <Spinner />
            <Skeleton className="h-10 flex-1" />
          </div>
        ) : (
          <HoverCard>
            <HoverCardTrigger className="text-primary underline" href="#references">
              Design references
            </HoverCardTrigger>
            <HoverCardContent>Browse the libraries behind this workspace.</HoverCardContent>
          </HoverCard>
        )}
        <NavigationMenu id="references">
          <NavigationMenuList>
            <NavigationMenuItem>
              <NavigationMenuLink href="https://ui.shadcn.com/">shadcn/ui</NavigationMenuLink>
            </NavigationMenuItem>
            <NavigationMenuItem>
              <NavigationMenuLink href="https://base-ui.com/">Base UI</NavigationMenuLink>
            </NavigationMenuItem>
          </NavigationMenuList>
        </NavigationMenu>
      </Card>
    </div>
  );
}
