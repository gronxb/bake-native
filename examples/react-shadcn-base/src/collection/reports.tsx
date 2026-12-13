import { Progress, ProgressLabel, Collapsible, CollapsibleTrigger, CollapsibleContent } from './kit';
import { Card, CardTitle } from '../components/ui/card';
import { Button } from '../components/ui/button';
import { Table, TableHeader, TableRow, TableHead, TableBody, TableCell } from '../components/ui/table';
import { Pagination, PaginationContent, PaginationItem, PaginationLink } from '../components/ui/pagination';
import { Carousel, CarouselContent, CarouselItem, CarouselPrevious, CarouselNext } from '../components/ui/carousel';
import { AspectRatio } from '../components/ui/aspect-ratio';
import { ResizablePanelGroup, ResizablePanel, ResizableHandle } from '../components/ui/resizable';
import { useState } from 'react';
import { HoursChart } from './hours-chart';
import { weeks } from './hours';
export function Reports() {
  const [week, setWeek] = useState(0);
  const data = weeks[week];
  const total = data.reduce((sum, d) => sum + d.hours, 0);
  return (
    <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:gap-6">
      <Card className="w-full min-w-0 lg:flex-1 p-5">
        <CardTitle className="text-xl">Studio hours</CardTitle>
        <Progress value={total} max={40}>
          <ProgressLabel>
            Week {week + 1} &middot; {total} of 40 hours
          </ProgressLabel>
        </Progress>
        <HoursChart data={data} />
        <Collapsible>
          <CollapsibleTrigger render={<Button variant="outline" />}>Daily breakdown</CollapsibleTrigger>
          <CollapsibleContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Day</TableHead>
                  <TableHead>Hours</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.map((row) => (
                  <TableRow key={row.day}>
                    <TableCell>{row.day}</TableCell>
                    <TableCell>{row.hours}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CollapsibleContent>
        </Collapsible>
        <Pagination>
          <PaginationContent>
            {weeks.map((_, i) => (
              <PaginationItem key={i}>
                <PaginationLink
                  href="#hours"
                  aria-label={'Week ' + (i + 1)}
                  isActive={i === week}
                  onClick={(e) => {
                    e.preventDefault();
                    setWeek(i);
                  }}
                >
                  {i + 1}
                </PaginationLink>
              </PaginationItem>
            ))}
          </PaginationContent>
        </Pagination>
      </Card>
      <Card className="w-full min-w-0 lg:flex-1 p-5">
        <CardTitle>Color studies</CardTitle>
        <Carousel className="mx-10">
          <CarouselContent>
            {['bg-[#ff946e]', 'bg-[#b3efb5]', 'bg-[#bdacff]'].map((color, i) => (
              <CarouselItem key={color}>
                <AspectRatio ratio={2}>
                  <div className={'flex h-full items-center justify-center rounded-xl text-lg font-semibold ' + color}>
                    {['Coral', 'Mint', 'Lilac'][i]}
                  </div>
                </AspectRatio>
              </CarouselItem>
            ))}
          </CarouselContent>
          <CarouselPrevious />
          <CarouselNext />
        </Carousel>
        <ResizablePanelGroup orientation="horizontal" className="min-h-20 rounded-xl">
          <ResizablePanel className="bg-[#ffe193] p-4">Sun</ResizablePanel>
          <ResizableHandle withHandle />
          <ResizablePanel className="bg-[#bfe9f2] p-4">Sky</ResizablePanel>
        </ResizablePanelGroup>
      </Card>
    </div>
  );
}
