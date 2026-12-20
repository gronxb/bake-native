import { ScrollView, Text, View } from '@bake-native/react';
import { useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import { Button } from './components/ui/button';
import { Brand, Navigation } from './dashboard/navigation';
import { Activity } from './dashboard/activity';
import { ProjectList } from './dashboard/project-list';
import { dashboard, projects, toggle, type Filter } from './dashboard/projects';

export default function App() {
  const [dark, setDark] = useState(false);
  const [filter, select] = useState<Filter>('All');
  const [shipped, setShipped] = useState([projects[1].name, projects[2].name]);
  const { visible, hours } = dashboard(shipped, filter);
  const navigation = <Navigation filter={filter} select={select} />;
  return (
    <ScrollView className="h-screen">
      <View
        className={
          dark
            ? 'dark flex flex-row shrink-0 min-h-screen bg-background text-foreground'
            : 'flex flex-row shrink-0 min-h-screen bg-background text-foreground'
        }
      >
        <View
          accessibilityRole="complementary"
          className="hidden w-60 flex-col gap-10 border-r bg-card px-5 py-8 lg:flex"
        >
          <Brand />
          {navigation}
        </View>
        <View
          accessibilityRole="main"
          className="mx-auto flex w-full min-w-0 max-w-5xl flex-1 flex-col gap-5 px-4 pb-16 pt-5 lg:gap-7 lg:px-10 lg:pt-10"
        >
          <View className="flex flex-row items-center justify-between gap-3">
            <View className="min-w-0 lg:hidden">
              <Brand />
            </View>
            <Text
              accessibilityRole="heading"
              aria-level={1}
              className="hidden text-3xl font-semibold tracking-tight lg:flex"
            >
              Project overview
            </Text>
            <Button variant="outline" onClick={() => setDark(!dark)}>
              {dark ? <Sun size={16} /> : <Moon size={16} />}
              {dark ? 'Light' : 'Dark'}
            </Button>
          </View>
          <View className="flex flex-col gap-4 lg:hidden">
            <Text accessibilityRole="heading" aria-level={1} className="text-2xl font-semibold tracking-tight">
              Project overview
            </Text>
            {navigation}
          </View>
          <Activity hours={hours} total={projects.length} shipped={shipped.length} />
          <ProjectList
            visible={visible}
            shipped={shipped}
            change={(name) => setShipped((current) => toggle(current, name))}
            reset={() => select('All')}
          />
        </View>
      </View>
    </ScrollView>
  );
}
