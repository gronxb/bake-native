import { ChevronRight } from 'lucide-react';
import { Badge } from '../components/ui/badge';
import { ButtonGroup } from '../components/ui/button-group';
import { Card } from '../components/ui/card';
import { Button as Action } from '../components/ui/button';
import { Cover, Mark } from './art';
import { projects, visibleProjects, type Filter, type Project } from './projects';

type Props = {
  filter: Filter;
  selectFilter: (value: Filter) => void;
  shipped: string[];
  open: (project: Project) => void;
};

export function Overview({ filter, selectFilter, shipped, open }: Props) {
  const visible = visibleProjects(filter, shipped);
  return (
    <>
      <Card className="gap-5 bg-[#104f49] p-5 text-white ring-0">
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="mb-1 text-xs font-semibold tracking-widest text-[#b3efb5]">SPRINT 08</p>
            <h1 className="text-3xl font-semibold tracking-tight">Launch week</h1>
            <p role="status" className="mt-2 text-sm text-[#dcf8ed]">
              {shipped.length} of {projects.length} shipped
            </p>
          </div>
          <Mark />
        </div>
        <div aria-hidden="true" className="flex gap-1.5">
          {projects.map(({ name }, index) => (
            <div
              key={name}
              className={`h-2 flex-1 rounded-full ${index < shipped.length ? 'bg-[#b3efb5]' : 'bg-[#39726b]'}`}
            />
          ))}
        </div>
      </Card>
      <section className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold tracking-tight">Projects</h2>
        <ButtonGroup aria-label="Filter projects">
          {(['All', 'In review', 'Shipped'] as const).map((label) => (
            <Action
              key={label}
              aria-pressed={filter === label}
              variant={filter === label ? 'default' : 'outline'}
              className="h-10 px-4"
              onClick={() => selectFilter(label)}
            >
              {label}
            </Action>
          ))}
        </ButtonGroup>
        {visible.map((project) => {
          const done = shipped.includes(project.name);
          return (
            <Card key={project.name} className="flex-row items-center gap-3 p-3">
              <Cover art={project.art} />
              <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
                <Action
                  variant="link"
                  className="h-auto p-0 text-base font-semibold text-foreground"
                  onClick={() => open(project)}
                >
                  {project.name}
                  <ChevronRight size={14} />
                </Action>
                <div className="flex items-center gap-2">
                  <Badge className={done ? 'bg-[#d3f4e5] text-[#116254]' : 'bg-[#ffe6d5] text-[#963920]'}>
                    {done ? 'Shipped' : 'In review'}
                  </Badge>
                  <span className="text-xs text-muted-foreground">{project.format}</span>
                </div>
              </div>
            </Card>
          );
        })}
        {!visible.length && (
          <Card className="p-5 text-muted-foreground">
            {filter === 'Shipped' ? 'Nothing shipped yet.' : 'All projects shipped.'}
          </Card>
        )}
      </section>
    </>
  );
}
