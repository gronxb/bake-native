import { Tabs, TabsList, TabsTrigger, TabsContent } from './kit';
import { Providers } from './providers';
import {
  Breadcrumb,
  BreadcrumbList,
  BreadcrumbItem,
  BreadcrumbSeparator,
  BreadcrumbPage,
} from '../components/ui/breadcrumb';
import { Button } from '../components/ui/button';
import { Preferences } from './preferences';
import { Inbox } from './inbox';
import { Reports } from './reports';
import { Tools } from './tools';
import './styles';

export default function Collection({ close }: { close: () => void }) {
  return (
    <Providers>
      <Breadcrumb>
        <BreadcrumbList>
          <BreadcrumbItem>
            <Button variant="link" className="px-0" onClick={close}>
              Back to board
            </Button>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem>
            <BreadcrumbPage>Studio kit</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>
      <Tabs defaultValue="Brief" className="gap-4">
        <TabsList className="w-full bg-[#dfebe6]">
          {['Brief', 'Inbox', 'Reports', 'Tools'].map((name) => (
            <TabsTrigger key={name} value={name}>
              {name}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="Brief">
          <Preferences />
        </TabsContent>
        <TabsContent value="Inbox">
          <Inbox />
        </TabsContent>
        <TabsContent value="Reports">
          <Reports />
        </TabsContent>
        <TabsContent value="Tools">
          <Tools />
        </TabsContent>
      </Tabs>
    </Providers>
  );
}
