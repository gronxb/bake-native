import { useEffect, useState } from 'octane';

// The first screen is the first render with its defaults: the title's parameter default and one
// placeholder row. The real rows come from an effect right after the first commit: that update
// moves the footer down two rows, which the core measures (settle shift); the first commit
// itself moves nothing (first commit shift 0).
export function App({ title = 'Your orders' }) @{
  const [rows, setRows] = useState(['Loading…']);
  useEffect(() => setRows(['Coffee beans, 1 kg', 'Oat milk, 6 pack', 'Paper filters']), []);

  <>
    <style>
      .page { display: flex; flex-direction: column; gap: 8px; padding: 24px 16px; font-family: system-ui; }
      .title { font-size: 28px; font-weight: 700; }
      .row { height: 44px; padding: 0 12px; border: 1px solid #ddd; border-radius: 10px; font-size: 17px; line-height: 44px; }
      .footer { color: #555; font-size: 15px; }
    </style>
    <view accessibilityRole="main" class="page" testID="page">
      <text accessibilityRole="heading" class="title" testID="title">{title}</text>
      @for (const r of rows; key r) {
        <text class="row" testID="row">{r}</text>
      }
      <text class="footer" testID="footer">{'Delivered weekly'}</text>
    </view>
  </>
}
