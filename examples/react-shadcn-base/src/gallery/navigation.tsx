import { Text, View } from '@bake-native/react';
import { useState } from 'react';
import { Button } from '../components/ui/button';
import {
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
  SidebarProvider,
  Sidebar,
  SidebarContent,
  ScrollArea,
  NavigationMenu,
  NavigationMenuList,
  NavigationMenuItem,
  NavigationMenuLink,
} from '../collection/kit';
import { Pagination, PaginationContent, PaginationItem, PaginationLink } from '../components/ui/pagination';
import { DirectionProvider, useDirection } from '../components/ui/direction';
import {
  Breadcrumb,
  BreadcrumbList,
  BreadcrumbItem,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '../components/ui/breadcrumb';
function Sections() {
  const [value, set] = useState('Queue');
  return (
    <Tabs value={value} onValueChange={(v) => set(String(v))}>
      <TabsList className="bg-muted">
        {['Queue', 'History'].map((v) => (
          <TabsTrigger key={v} value={v}>
            {v}
          </TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value="Queue">Three pending</TabsContent>
      <TabsContent value="History">Two completed</TabsContent>
    </Tabs>
  );
}
function Pages() {
  const [page, set] = useState(1);
  return (
    <>
      <Text className="text-base">Page {page} of 3</Text>
      <Pagination>
        <PaginationContent>
          {[1, 2, 3].map((i) => (
            <PaginationItem key={i}>
              <PaginationLink
                href="#page"
                aria-label={'Page ' + i}
                isActive={page === i}
                onClick={(e) => {
                  if (import.meta.env.BAKE_TARGET === 'web') e.preventDefault();
                  set(i);
                }}
              >
                {i}
              </PaginationLink>
            </PaginationItem>
          ))}
        </PaginationContent>
      </Pagination>
    </>
  );
}
function Crumbs() {
  const [root, set] = useState(false);
  return root ? (
    <Button onClick={() => set(false)}>Browse assets</Button>
  ) : (
    <Breadcrumb>
      <BreadcrumbList>
        <BreadcrumbItem>
          <Button variant="link" onClick={() => set(true)}>
            Home
          </Button>
        </BreadcrumbItem>
        <BreadcrumbSeparator />
        <BreadcrumbItem>
          <BreadcrumbPage>Assets</BreadcrumbPage>
        </BreadcrumbItem>
      </BreadcrumbList>
    </Breadcrumb>
  );
}
function ReadingOrder() {
  const rtl = useDirection() === 'rtl';
  return (
    <View className={rtl ? 'flex flex-row-reverse justify-between' : 'flex flex-row justify-between'}>
      <Text className="text-base">Start</Text>
      <Text className="text-base">{rtl ? 'Right to left' : 'Left to right'}</Text>
      <Text className="text-base">End</Text>
    </View>
  );
}
function Direction() {
  const [rtl, set] = useState(false);
  return (
    <DirectionProvider direction={rtl ? 'rtl' : 'ltr'}>
      <ReadingOrder />
      <Button onClick={() => set(!rtl)}>Reverse direction</Button>
    </DirectionProvider>
  );
}
function Rail() {
  const [folder, set] = useState('Assets');
  return (
    <>
      <SidebarProvider className="min-h-0">
        <Sidebar collapsible="none">
          <SidebarContent>
            {['Assets', 'Archive'].map((v) => (
              <Button variant={folder === v ? 'default' : 'ghost'} key={v} onClick={() => set(v)}>
                {v}
              </Button>
            ))}
          </SidebarContent>
        </Sidebar>
      </SidebarProvider>
      <Text className="text-base">Viewing {folder}</Text>
    </>
  );
}
export const navigation = {
  tabs: <Sections />,
  pagination: <Pages />,
  breadcrumb: <Crumbs />,
  direction: <Direction />,
  sidebar: <Rail />,
  'navigation-menu': (
    <NavigationMenu>
      <NavigationMenuList>
        {['https://ui.shadcn.com/', 'https://base-ui.com/'].map((href, i) => (
          <NavigationMenuItem key={href}>
            <NavigationMenuLink href={href}>{i ? 'Base UI docs' : 'shadcn docs'}</NavigationMenuLink>
          </NavigationMenuItem>
        ))}
      </NavigationMenuList>
    </NavigationMenu>
  ),
  'scroll-area': (
    <ScrollArea className="h-48 rounded-lg border">
      {Array.from({ length: 20 }, (_, i) => (
        <Text className="border-b p-3 text-base" key={i}>
          Revision {i + 1}
        </Text>
      ))}
    </ScrollArea>
  ),
};
