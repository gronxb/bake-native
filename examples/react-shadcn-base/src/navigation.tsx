import { Text, View } from '@bake-native/react';
import { useState } from 'react';
import { LayoutDashboard, PenTool, Inbox, ChartNoAxesCombined, Blocks, PanelLeft, Layers } from 'lucide-react';
import { Button } from './components/ui/button';
import {
  SidebarProvider,
  Sidebar,
  SidebarContent,
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from './collection/kit';
import { projects, type Project } from './board/projects';
import { Mark } from './board/art';

export const sections = ['Brief', 'Inbox', 'Reports', 'Tools'] as const;
export type Section = (typeof sections)[number];
export type Page = 'Overview' | Section;
const icons = {
  Overview: <LayoutDashboard size={17} />,
  Brief: <PenTool size={17} />,
  Inbox: <Inbox size={17} />,
  Reports: <ChartNoAxesCombined size={17} />,
  Tools: <Blocks size={17} />,
};
const dots = { flower: 'bg-[#fa8a65]', orbit: 'bg-[#9e80eb]', waves: 'bg-[#43abe3]', fruit: 'bg-[#f2b938]' };
type Props = { page: Page; project: Project | null; navigate: (page: Page) => void; open: (project: Project) => void };

function Links({ page, project, navigate, open }: Props) {
  function destination(name: Page) {
    const active = page === name && !project;
    return (
      <Button
        key={name}
        aria-current={active ? 'page' : undefined}
        className="h-10 w-full justify-start gap-3 px-3"
        variant={active ? 'secondary' : 'ghost'}
        onClick={() => navigate(name)}
      >
        {icons[name]}
        {name}
      </Button>
    );
  }
  return (
    <View role="navigation" aria-label="Workspace" className="flex flex-col gap-1">
      {destination('Overview')}
      <Text className="mb-1 mt-5 px-3 text-xs font-medium text-muted-foreground">Studio kit</Text>
      {sections.map(destination)}
      <Text className="mb-1 mt-5 px-3 text-xs font-medium text-muted-foreground">Projects</Text>
      {projects.map((item) => (
        <Button
          key={item.name}
          aria-label={'Open ' + item.name + ' notes'}
          className="h-9 justify-start gap-3 px-4"
          variant={item === project ? 'secondary' : 'ghost'}
          onClick={() => open(item)}
        >
          <View className={'size-2 rounded-full ' + dots[item.art]} />
          {item.name}
        </Button>
      ))}
    </View>
  );
}

export function Rail(props: Props) {
  return (
    <View role="complementary" className="w-56 shrink-0 border-r border-border bg-[#f7f8f6]">
      <SidebarProvider className="h-full min-h-screen">
        <Sidebar collapsible="none" className="h-auto w-full bg-transparent text-foreground">
          <View className="flex flex-row h-16 items-center gap-2 px-5 text-lg font-semibold tracking-tight">
            <Mark small />
            Mosaic Studio
          </View>
          <SidebarContent className="flex flex-1 flex-col gap-6 px-3 py-5">
            <Links {...props} />
          </SidebarContent>
          <View className="mx-4 flex flex-row items-center gap-3 border-t py-5">
            <View className="flex flex-row size-9 items-center justify-center rounded-full bg-[#ffdac6] text-sm font-semibold text-[#854323]">
              MI
            </View>
            <View className="flex flex-col">
              <Text className="text-sm font-medium">Mira</Text>
              <Text className="text-xs text-muted-foreground">Brand designer</Text>
            </View>
          </View>
        </Sidebar>
      </SidebarProvider>
    </View>
  );
}
export function MobileMenu(props: Props) {
  const [visible, setVisible] = useState(false);
  return (
    <View className="flex flex-row items-center gap-2">
      <Sheet open={visible} onOpenChange={setVisible}>
        <SheetTrigger render={<Button size="icon" variant="ghost" aria-label="Open navigation" />}>
          <PanelLeft size={18} />
        </SheetTrigger>
        <SheetContent side="left" className="gap-6 p-5" aria-describedby={undefined}>
          <SheetTitle>Mosaic Studio</SheetTitle>
          <Links
            {...props}
            navigate={(page) => {
              setVisible(false);
              props.navigate(page);
            }}
            open={(item) => {
              setVisible(false);
              props.open(item);
            }}
          />
        </SheetContent>
      </Sheet>
      <Text className="text-base font-semibold tracking-tight">Mosaic</Text>
    </View>
  );
}

export function KitButton({ open }: { open: () => void }) {
  return (
    <Button onClick={open} className="h-9 gap-2 rounded-lg px-3">
      <Layers size={16} />
      Studio kit
    </Button>
  );
}
