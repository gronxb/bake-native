import { useState } from 'react';
import { Button } from '../components/ui/button';
import { Table, TableHeader, TableHead, TableBody, TableRow, TableCell } from '../components/ui/table';
import { Carousel, CarouselContent, CarouselItem, CarouselPrevious, CarouselNext } from '../components/ui/carousel';
import { Calendar } from '../components/ui/calendar';
import { ResizablePanelGroup, ResizablePanel, ResizableHandle } from '../components/ui/resizable';
import { Command, CommandInput, CommandList, CommandItem, CommandEmpty } from '../components/ui/command';
import { HoursChart } from '../collection/hours-chart';
import { weeks } from '../collection/hours';
function Hours({ chart = false }: { chart?: boolean }) {
  const [week, set] = useState(0);
  const rows = weeks[week];
  return (
    <>
      <p>
        Week {week + 1} total: {rows.reduce((sum, row) => sum + row.hours, 0)} hours
      </p>
      {chart ? (
        <HoursChart data={rows} />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Day</TableHead>
              <TableHead>Hours</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.day}>
                <TableCell>{row.day}</TableCell>
                <TableCell>{row.hours}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <Button onClick={() => set(1 - week)}>Change week</Button>
    </>
  );
}
function PickDate() {
  const [date, set] = useState<Date | undefined>(new Date(2026, 11, 14, 12));
  return (
    <>
      <Calendar mode="single" defaultMonth={date} selected={date} onSelect={set} />
      <p>{date ? date.getFullYear() + ' / ' + (date.getMonth() + 1) + ' / ' + date.getDate() : 'No date'}</p>
    </>
  );
}
function Search() {
  const [chosen, set] = useState('None');
  return (
    <>
      <Command>
        <CommandInput placeholder="Find color" />
        <CommandList>
          <CommandEmpty>No results</CommandEmpty>
          {['Coral', 'Mint', 'Lilac'].map((v) => (
            <CommandItem key={v} onSelect={() => set(v)}>
              {v}
            </CommandItem>
          ))}
        </CommandList>
      </Command>
      <p>Picked: {chosen}</p>
    </>
  );
}
export const media = {
  table: <Hours />,
  chart: <Hours chart />,
  calendar: <PickDate />,
  command: <Search />,
  carousel: (
    <Carousel className="mx-10">
      <CarouselContent>
        {['Coral', 'Mint', 'Lilac'].map((v, i) => (
          <CarouselItem key={v}>
            <div className={'rounded-xl p-8 text-center ' + ['bg-[#ff946e]', 'bg-[#b3efb5]', 'bg-[#bdacff]'][i]}>
              {v}
            </div>
          </CarouselItem>
        ))}
      </CarouselContent>
      <CarouselPrevious />
      <CarouselNext />
    </Carousel>
  ),
  resizable: (
    <ResizablePanelGroup orientation="horizontal" className="min-h-32 rounded-xl">
      <ResizablePanel className="bg-[#ffe193] p-4">Sun</ResizablePanel>
      <ResizableHandle withHandle />
      <ResizablePanel className="bg-[#bfe9f2] p-4">Sky</ResizablePanel>
    </ResizablePanelGroup>
  ),
};
