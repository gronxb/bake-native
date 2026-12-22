import { Text } from '@bake-native/react';
import { useState } from 'react';
import { Button } from '../components/ui/button';
import { Table, TableHeader, TableHead, TableBody, TableRow, TableCell } from '../components/ui/table';
import { HoursChart } from '../collection/hours-chart';
import { weeks } from '../collection/hours';
function Hours({ chart = false }: { chart?: boolean }) {
  const [week, set] = useState(0);
  const rows = weeks[week];
  return (
    <>
      <Text className="text-base">
        Week {week + 1} total: {rows.reduce((sum, row) => sum + row.hours, 0)} hours
      </Text>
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
export const media = {
  table: <Hours />,
  chart: <Hours chart />,
};
