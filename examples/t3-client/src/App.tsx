import './index.css';
import { useEffect, useState } from 'react';

export default function App() {
  const [value, setValue] = useState('starting');
  useEffect(() => {
    import('./connection/start.ts')
      .then(({ start }) => start())
      .then(
        (count) => setValue(`started ${count}`),
        (error: unknown) => setValue(`failed ${String(error)}`),
      );
  }, []);
  return (
    <view className="flex-1 bg-white p-8">
      <text>{value}</text>
    </view>
  );
}
