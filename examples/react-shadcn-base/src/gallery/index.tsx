import { Text, View } from '@bake-native/react';
import { useState, type ReactElement } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, Layers } from 'lucide-react';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Providers } from '../collection/providers';
import { categories, groups, components, title, type Demo, type Group } from './catalog';
import { actions } from './actions';
import { fields } from './fields';
import { navigation } from './navigation';
import { overlays } from './overlays';
import { content } from './content';
import { media } from './media';
import { messages } from './messages';

const demos: Record<Demo, ReactElement> = {
  ...actions,
  ...fields,
  ...navigation,
  ...overlays,
  ...content,
  ...media,
  ...messages,
};
const accents = [
  'bg-[#b3efb5]',
  'bg-[#ffe193]',
  'bg-[#bdacff]',
  'bg-[#ff946e]',
  'bg-[#bfe9f2]',
  'bg-[#ffdfcd]',
  'bg-[#ece5ff]',
];
export function Gallery({ close }: { close: () => void }) {
  const [group, setGroup] = useState<Group>('Actions');
  const [demo, setDemo] = useState<Demo | null>(null);
  const [query, search] = useState('');
  const list: readonly Demo[] = query.trim()
    ? components.filter((id) => title(id).toLowerCase().includes(query.trim().toLowerCase().replaceAll('-', ' ')))
    : groups[group];
  const index = demo ? list.indexOf(demo) : -1;
  return (
    <Providers>
      <View
        role="main"
        className="relative mx-auto flex min-h-screen w-full max-w-2xl flex-col gap-5 px-4 pb-16 pt-5 lg:pt-12"
      >
        <View className="flex flex-row items-center justify-between">
          <Button variant="outline" onClick={() => (demo ? setDemo(null) : close())}>
            <ArrowLeft size={16} />
            {demo ? 'All components' : 'Back to board'}
          </Button>
          <View className="flex flex-row items-center gap-2 text-sm font-medium text-primary">
            <Layers size={16} />
            Base UI
          </View>
        </View>
        {demo ? (
          <>
            <View className="flex flex-row items-center justify-between">
              <Text role="heading" className="text-2xl font-semibold tracking-tight">
                {title(demo)}
              </Text>
              <Text className="text-sm text-muted-foreground">
                {index + 1} of {list.length}
              </Text>
            </View>
            <View className="flex flex-row gap-2">
              <Button variant="outline" disabled={!index} onClick={() => setDemo(list[index - 1])}>
                <ChevronLeft size={16} />
                Previous
              </Button>
              <Button disabled={index === list.length - 1} onClick={() => setDemo(list[index + 1])}>
                Next
                <ChevronRight size={16} />
              </Button>
            </View>
            <View
              key={demo}
              className="flex min-h-48 flex-col justify-center gap-4 rounded-2xl border bg-card p-5 shadow-sm lg:p-8"
            >
              {demos[demo]}
            </View>
          </>
        ) : (
          <>
            <View className="flex flex-row items-center gap-3">
              <Text role="heading" className="text-3xl font-semibold tracking-tight">
                Components
              </Text>
              <View className="rounded-full bg-[#b3efb5] px-3 py-1 text-sm font-semibold">{components.length}</View>
            </View>
            <Input
              aria-label="Find component"
              placeholder="Find a component"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            <View className="flex flex-row flex-wrap gap-2">
              {categories.map((name, i) => (
                <Button
                  key={name}
                  variant="outline"
                  aria-pressed={!query && name === group}
                  className={!query && group === name ? accents[i] : ''}
                  onClick={() => {
                    search('');
                    setGroup(name);
                  }}
                >
                  {name}
                </Button>
              ))}
            </View>
            <View className="flex flex-row flex-wrap gap-2">
              {list.map((id) => (
                <Button
                  key={id}
                  variant="outline"
                  className="h-12 w-[48%] justify-between rounded-xl bg-card px-3 lg:w-[32%]"
                  onClick={() => setDemo(id)}
                >
                  {title(id)}
                  <ChevronRight size={14} />
                </Button>
              ))}
              {!list.length && <Text className="text-base">No components found</Text>}
            </View>
          </>
        )}
      </View>
    </Providers>
  );
}
