import { useLayoutEffect, useState } from 'react';

// The ref of a view has no DOM methods. This app runs on the web only, so it reads the document.
const find = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;

export default function App() {
  const [width, setWidth] = useState(40);
  useLayoutEffect(() => {
    const first = find('lead');
    const after = find('layout-effect');
    const left = first.getBoundingClientRect().left;
    after.dataset.observed = [
      width,
      first.getBoundingClientRect().width,
      after.getBoundingClientRect().left - left,
      first.textContent,
    ].join(',');
  }, [width]);
  return (
    <>
      <pressable role="button" onClick={() => setWidth(104)}>
        <text>Resize</text>
      </pressable>
      <view style={{ flexDirection: 'row', width: 240 }}>
        <view data-testid="lead" style={{ width, flexShrink: 0 }}>
          <text>{width}</text>
        </view>
        <view data-testid="layout-effect" style={{ width: 24, flexShrink: 0 }} />
      </view>
    </>
  );
}
