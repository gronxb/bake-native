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
      <div className="flex items-center justify-between p-5">
        <h2 className="text-lg font-semibold">Projects</h2>
        <Badge variant="secondary">{visible.length} shown</Badge>
      </div>
      {visible.length === 0 ? (
        <div className="flex flex-col items-center gap-4 border-t p-6">
          <p>No matching projects</p>
          <Button variant="outline" onClick={reset}>
            View all
          </Button>
        </div>
      ) : (
        <table className="w-full">
          <thead className="bg-muted text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-4 py-3 font-medium">Project</th>
              <th className="max-sm:hidden py-3 font-medium">Team</th>
              <th className="max-sm:hidden py-3 font-medium">Status</th>
              <th className="px-4 py-3 text-right font-medium">Action</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((project) => {
              const done = shipped.includes(project.name);
              return (
                <tr key={project.name} className="border-t">
                  <td className="p-4">
                    <div className="flex items-center gap-3">
                      <span
                        className={
                          'flex size-9 shrink-0 items-center justify-center rounded-xl text-xs font-semibold text-[#30261f] ' +
                          project.swatch
                        }
                      >
                        {project.initials}
                      </span>
                      <div className="flex flex-col gap-1">
                        <span className="font-medium">{project.name}</span>
                        <span className="text-xs text-muted-foreground sm:hidden">
                          {done ? 'Shipped' : 'In review'}
                        </span>
                      </div>
                    </div>
                  </td>
                  <td className="max-sm:hidden text-muted-foreground">{project.team}</td>
                  <td className="max-sm:hidden">
                    <Badge className={done ? 'bg-[#c3f3dc] text-[#135741]' : 'bg-[#ffe2cd] text-[#803e1e]'}>
                      {done ? 'Shipped' : 'In review'}
                    </Badge>
                  </td>
                  <td className="p-4 text-right">
                    <Button
                      className="w-20"
                      aria-label={(done ? 'Reopen ' : 'Ship ') + project.name}
                      variant={done ? 'outline' : 'default'}
                      onClick={() => change(project.name)}
                    >
                      {done ? 'Reopen' : 'Ship'}
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Card>
  );
}
