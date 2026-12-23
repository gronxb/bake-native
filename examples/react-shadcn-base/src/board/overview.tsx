import { Text, View } from '@bake-native/react';
import { ChevronRight, CheckCircle2, Clock3 } from 'lucide-react';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { ButtonGroup } from '../components/ui/button-group';
import { Card } from '../components/ui/card';
import { Table, TableHeader, TableRow, TableHead, TableCell, TableBody } from '../components/ui/table';
import { Cover } from './art';
import { visibleProjects, type Filter, type Project } from './projects';
import { HoursSummary, Summary } from './summary';

type Props = {
  filter: Filter;
  selectFilter: (value: Filter) => void;
  shipped: string[];
  open: (project: Project) => void;
  wide: boolean;
  report: () => void;
};
const avatars = { Mira: 'bg-[#ffdac6]', Theo: 'bg-[#dfd3ff]', Lena: 'bg-[#c8e9ff]', Jae: 'bg-[#ffedaa]' };

export function Overview({ filter, selectFilter, shipped, open, wide, report }: Props) {
  const visible = visibleProjects(filter, shipped);
  return (
    <>
      <Summary shipped={shipped.length} report={report} wide={wide} />
      <View className="flex flex-col gap-4">
        <View className={wide ? 'flex flex-row items-center justify-between' : 'flex flex-col gap-2'}>
          <Text
            role="heading"
            className="flex flex-row items-center gap-2 whitespace-pre-wrap text-xl font-semibold tracking-tight"
          >
            Projects{' '}
            <Text className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
              {visible.length}
            </Text>
          </Text>
          <ButtonGroup aria-label="Filter projects">
            {(['All', 'In review', 'Shipped'] as const).map((label) => (
              <Button
                key={label}
                aria-pressed={filter === label}
                variant={filter === label ? 'default' : 'outline'}
                className="h-9 px-4"
                onClick={() => selectFilter(label)}
              >
                {label}
              </Button>
            ))}
          </ButtonGroup>
        </View>
        <Card className="rounded-xl p-0">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted">
                <TableHead className="flex-[2] pl-4 text-xs text-muted-foreground">Project</TableHead>
                {wide && <TableHead className="text-xs text-muted-foreground">Category</TableHead>}
                <TableHead className="text-xs text-muted-foreground">Owner</TableHead>
                <TableHead className="text-xs text-muted-foreground">Status</TableHead>
                {wide && <TableHead className="w-14 flex-none" aria-label="Open project" />}
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((project) => {
                const done = shipped.includes(project.name);
                return (
                  <TableRow key={project.name}>
                    <TableCell className={wide ? 'flex-[2] py-3 pl-4' : 'flex-[2] py-2 pl-4'}>
                      <View className="flex flex-row items-center gap-2">
                        <Cover art={project.art} compact={!wide} />
                        <Button
                          variant="link"
                          className="h-auto flex-col items-start gap-0 p-0 text-sm font-semibold text-foreground"
                          aria-label={project.name}
                          onClick={() => open(project)}
                        >
                          {project.name}
                          {!wide && <Text className="text-xs font-normal text-muted-foreground">{project.format}</Text>}
                        </Button>
                      </View>
                    </TableCell>
                    {wide && <TableCell className="text-muted-foreground">{project.format}</TableCell>}
                    <TableCell>
                      <View className="flex flex-row items-center gap-2">
                        {wide && (
                          <View
                            aria-hidden="true"
                            className={
                              'flex flex-row size-7 items-center justify-center rounded-full text-xs font-semibold ' +
                              avatars[project.owner]
                            }
                          >
                            {project.owner.slice(0, 2).toUpperCase()}
                          </View>
                        )}
                        {project.owner}
                      </View>
                    </TableCell>
                    <TableCell>
                      <Badge
                        className={done ? 'gap-1 bg-[#d3f4e5] text-[#116254]' : 'gap-1 bg-[#ffe6d5] text-[#963920]'}
                      >
                        {wide && (done ? <CheckCircle2 size={12} /> : <Clock3 size={12} />)}
                        {done ? 'Shipped' : 'In review'}
                      </Badge>
                    </TableCell>
                    {wide && (
                      <TableCell className="w-14 flex-none">
                        <Button
                          size="icon"
                          variant="ghost"
                          aria-label={'View ' + project.name}
                          onClick={() => open(project)}
                        >
                          <ChevronRight size={16} />
                        </Button>
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          {!visible.length && (
            <Text className="px-5 pb-5 text-muted-foreground">
              {filter === 'Shipped' ? 'Nothing shipped yet.' : 'All projects shipped.'}
            </Text>
          )}
        </Card>
      </View>
      {!wide && <HoursSummary report={report} />}
    </>
  );
}
