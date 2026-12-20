import { Text, View } from '@bake-native/react';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import type { projects } from './projects';

export function ProjectList({
  visible,
  shipped,
  change,
  reset,
}: {
  visible: typeof projects;
  shipped: string[];
  change: (name: string) => void;
  reset: () => void;
}) {
  return (
    <Card className="gap-0 rounded-2xl py-0">
      <View className="flex flex-row items-center justify-between p-5">
        <Text accessibilityRole="heading" aria-level={2} className="text-lg font-semibold">
          Projects
        </Text>
        <Badge variant="secondary">{visible.length} shown</Badge>
      </View>
      {visible.length === 0 ? (
        <View className="flex flex-col items-center gap-4 border-t p-6">
          <Text>No matching projects</Text>
          <Button variant="outline" onClick={reset}>
            View all
          </Button>
        </View>
      ) : (
        <View accessibilityRole="table" accessibilityLabel="Projects">
          <View accessibilityRole="row" className="flex flex-row items-center bg-muted text-muted-foreground">
            <Text accessibilityRole="columnheader" className="flex-1 px-4 py-3 text-xs font-medium">
              Project
            </Text>
            <Text accessibilityRole="columnheader" className="w-28 py-3 text-xs font-medium max-sm:hidden">
              Team
            </Text>
            <Text accessibilityRole="columnheader" className="w-28 py-3 text-xs font-medium max-sm:hidden">
              Status
            </Text>
            <Text accessibilityRole="columnheader" className="w-28 px-4 py-3 text-right text-xs font-medium">
              Action
            </Text>
          </View>
          {visible.map((project) => {
            const done = shipped.includes(project.name);
            const status = done ? 'Shipped' : 'In review';
            return (
              <View key={project.name} accessibilityRole="row" className="flex flex-row items-center border-t">
                <View accessibilityRole="cell" className="min-w-0 flex-1 flex-row items-center gap-3 p-4">
                  <View className={'size-9 shrink-0 items-center justify-center rounded-xl ' + project.swatch}>
                    <Text className="text-xs font-semibold text-[#30261f]">{project.initials}</Text>
                  </View>
                  <View className="min-w-0 gap-1">
                    <Text className="font-medium">{project.name}</Text>
                    <Text className="text-xs text-muted-foreground sm:hidden">{status}</Text>
                  </View>
                </View>
                <Text accessibilityRole="cell" className="w-28 text-muted-foreground max-sm:hidden">
                  {project.team}
                </Text>
                <View accessibilityRole="cell" className="w-28 items-start max-sm:hidden">
                  <Badge className={done ? 'bg-[#c3f3dc] text-[#135741]' : 'bg-[#ffe2cd] text-[#803e1e]'}>
                    {status}
                  </Badge>
                </View>
                <View accessibilityRole="cell" className="w-28 p-4">
                  <Button
                    className="w-20"
                    aria-label={(done ? 'Reopen ' : 'Ship ') + project.name}
                    variant={done ? 'outline' : 'default'}
                    onClick={() => change(project.name)}
                  >
                    {done ? 'Reopen' : 'Ship'}
                  </Button>
                </View>
              </View>
            );
          })}
        </View>
      )}
    </Card>
  );
}
