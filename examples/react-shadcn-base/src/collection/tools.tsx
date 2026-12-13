import {
  Menubar,
  MenubarMenu,
  MenubarTrigger,
  MenubarContent,
  MenubarItem,
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  ContextMenuItem,
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogClose,
  Popover,
  PopoverTrigger,
  PopoverContent,
  Drawer,
  DrawerTrigger,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  DrawerDescription,
  DrawerClose,
  Sheet,
  SheetTrigger,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetClose,
  SidebarProvider,
  Sidebar,
  SidebarContent,
  ScrollArea,
  AlertDialog,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
  ToggleGroup,
  ToggleGroupItem,
  HoverCard,
  HoverCardTrigger,
  HoverCardContent,
  NavigationMenu,
  NavigationMenuList,
  NavigationMenuItem,
  NavigationMenuLink,
  toast,
} from './kit';
import { Card, CardTitle } from '../components/ui/card';
import { Button } from '../components/ui/button';
import { Command, CommandInput, CommandList, CommandEmpty, CommandItem } from '../components/ui/command';
import { Kbd } from '../components/ui/kbd';
import { Calendar } from '../components/ui/calendar';
import { Empty, EmptyHeader, EmptyTitle } from '../components/ui/empty';
import { Spinner } from '../components/ui/spinner';
import { Skeleton } from '../components/ui/skeleton';
import { useState } from 'react';
import { projects } from '../board/projects';

export function Tools() {
  const [chosen, choose] = useState('Bloom identity');
  const [date, setDate] = useState<Date | undefined>(new Date(2026, 11, 14, 12));
  const [reset, setReset] = useState(false);
  const [preview, setPreview] = useState<string[]>(['Ready']);
  const duplicate = () => choose(chosen + ' copy');
  return (
    <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:gap-6">
      <Card className="w-full min-w-0 lg:flex-1 gap-4 p-4">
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
            <p>{import.meta.env.BAKE_TARGET === 'web' ? 'Right-click for actions' : 'Touch and hold for actions'}</p>
          </ContextMenuTrigger>
          <ContextMenuContent>
            <ContextMenuItem onClick={duplicate}>Duplicate</ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
        <div className="flex flex-wrap gap-2">
          <Dialog>
            <DialogTrigger render={<Button />}>Find project</DialogTrigger>
            <DialogContent aria-label="Projects">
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
              Due{' '}
              {date
                ? date.getDate() +
                  ' ' +
                  ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][date.getMonth()]
                : 'date'}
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
                    setDate(new Date(2026, 11, 14, 12));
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
      <Card className="w-full min-w-0 lg:flex-1 p-4">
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
