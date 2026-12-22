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
      <view className="flex flex-row items-center justify-between p-5">
        <text accessibilityRole="heading" aria-level={2} className="text-lg font-semibold">
          Projects
        </text>
        <Badge variant="secondary">{visible.length} shown</Badge>
      </view>
      {visible.length === 0 ? (
        <view className="flex flex-col items-center gap-4 border-t p-6">
          <text>No matching projects</text>
          <Button variant="outline" onClick={reset}>
            View all
          </Button>
        </view>
      ) : (
        <view accessibilityRole="table" accessibilityLabel="Projects">
          <view accessibilityRole="row" className="flex flex-row items-center bg-muted text-muted-foreground">
            <text accessibilityRole="columnheader" className="flex-1 px-4 py-3 text-xs font-medium">
              Project
            </text>
            <text accessibilityRole="columnheader" className="w-28 py-3 text-xs font-medium max-sm:hidden">
              Team
            </text>
            <text accessibilityRole="columnheader" className="w-28 py-3 text-xs font-medium max-sm:hidden">
              Status
            </text>
            <text accessibilityRole="columnheader" className="w-28 px-4 py-3 text-right text-xs font-medium">
              Action
            </text>
          </view>
          {visible.map((project) => {
            const done = shipped.includes(project.name);
            const status = done ? 'Shipped' : 'In review';
            return (
              <view key={project.name} accessibilityRole="row" className="flex flex-row items-center border-t">
                <view accessibilityRole="cell" className="min-w-0 flex-1 flex-row items-center gap-3 p-4">
                  <view className={'size-9 shrink-0 flex-row items-center justify-center rounded-xl ' + project.swatch}>
                    <text className="text-xs font-semibold text-[#30261f]">{project.initials}</text>
                  </view>
                  <view className="min-w-0 gap-1">
                    <text className="font-medium">{project.name}</text>
                    <text className="text-xs text-muted-foreground sm:hidden">{status}</text>
                  </view>
                </view>
                <text accessibilityRole="cell" className="w-28 text-muted-foreground max-sm:hidden">
                  {project.team}
                </text>
                <view accessibilityRole="cell" className="w-28 items-start max-sm:hidden">
                  <Badge className={done ? 'bg-[#c3f3dc] text-[#135741]' : 'bg-[#ffe2cd] text-[#803e1e]'}>
                    {status}
                  </Badge>
                </view>
                <view accessibilityRole="cell" className="w-28 p-4">
                  <Button
                    className="w-20"
                    aria-label={(done ? 'Reopen ' : 'Ship ') + project.name}
                    variant={done ? 'outline' : 'default'}
                    onClick={() => change(project.name)}
                  >
                    {done ? 'Reopen' : 'Ship'}
                  </Button>
                </view>
              </view>
            );
          })}
        </view>
      )}
    </Card>
  );
}
