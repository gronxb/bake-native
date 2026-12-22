import { Text, View } from '@bake-native/react';
import { useState } from 'react';
import { Button } from '../components/ui/button';
import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
  Avatar,
  AvatarFallback,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '../collection/kit';
import { Alert, AlertTitle, AlertDescription } from '../components/ui/alert';
import { Badge } from '../components/ui/badge';
import { Card, CardTitle, CardDescription } from '../components/ui/card';
import { AspectRatio } from '../components/ui/aspect-ratio';
import { Empty, EmptyHeader, EmptyTitle } from '../components/ui/empty';
import { Item, ItemContent, ItemTitle, ItemDescription } from '../components/ui/item';
import { Separator } from '../components/ui/separator';
import { Kbd } from '../components/ui/kbd';
import { Skeleton } from '../components/ui/skeleton';
import { Spinner } from '../components/ui/spinner';
function Loading({ skeleton = false }: { skeleton?: boolean }) {
  const [loading, set] = useState(true);
  return (
    <>
      {loading ? skeleton ? <Skeleton className="h-14 w-full" /> : <Spinner /> : <Text className="text-base">Preview ready</Text>}
      <Button variant="outline" onClick={() => set(!loading)}>
        {loading ? 'Finish loading' : 'Load again'}
      </Button>
    </>
  );
}
function Ratio() {
  const [wide, set] = useState(true);
  return (
    <>
      <AspectRatio ratio={wide ? 2 : 1}>
        <View className="flex flex-row h-full items-center justify-center rounded-xl bg-[#bfe9f2]">
          {wide ? 'Landscape' : 'Square'}
        </View>
      </AspectRatio>
      <Button onClick={() => set(!wide)}>Resize image</Button>
    </>
  );
}
export const content = {
  accordion: (
    <Accordion>
      {['Billing', 'Privacy'].map((v, i) => (
        <AccordionItem value={v} key={v}>
          <AccordionTrigger>{v}</AccordionTrigger>
          <AccordionContent>{i ? 'Only members can see files' : 'Invoices arrive monthly'}</AccordionContent>
        </AccordionItem>
      ))}
    </Accordion>
  ),
  collapsible: (
    <Collapsible>
      <CollapsibleTrigger render={<Button />}>Versions</CollapsibleTrigger>
      <CollapsibleContent>Revision three</CollapsibleContent>
    </Collapsible>
  ),
  alert: (
    <Alert>
      <AlertTitle>Sync offline</AlertTitle>
      <AlertDescription>Reconnect to save edits.</AlertDescription>
    </Alert>
  ),
  avatar: (
    <View className="flex flex-row gap-2">
      {['MI', 'TE', 'JA'].map((v, i) => (
        <Avatar key={v}>
          <AvatarFallback className={['bg-[#bdacff]', 'bg-[#ffe193]', 'bg-[#b3efb5]'][i]}>{v}</AvatarFallback>
        </Avatar>
      ))}
    </View>
  ),
  badge: (
    <View className="flex flex-row gap-2">
      <Badge>Approved</Badge>
      <Badge variant="secondary">In review</Badge>
      <Badge variant="outline">Draft</Badge>
    </View>
  ),
  card: (
    <Card className="bg-[#ece5ff] p-5">
      <CardTitle>Mosaic Plus</CardTitle>
      <CardDescription>Five seats remaining</CardDescription>
    </Card>
  ),
  'aspect-ratio': <Ratio />,
  empty: (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>No pending files</EmptyTitle>
      </EmptyHeader>
    </Empty>
  ),
  item: (
    <Item className="bg-[#ffdfcd]">
      <ItemContent>
        <ItemTitle>Bloom identity</ItemTitle>
        <ItemDescription>Updated by Mira</ItemDescription>
      </ItemContent>
    </Item>
  ),
  separator: (
    <>
      <Text className="text-base">Design</Text>
      <Separator />
      <Text className="text-base">Engineering</Text>
    </>
  ),
  kbd: (
    <View className="flex flex-row items-center gap-2">
      <Kbd>Ctrl</Kbd>
      <Kbd>K</Kbd>Quick search
    </View>
  ),
  skeleton: <Loading skeleton />,
  spinner: <Loading />,
};
