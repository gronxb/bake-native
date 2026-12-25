import { classOf, FONT, heightOf, insideClassOf, PAGES, WIDTH, type Row } from './rows.ts';

// Pictures only, not for time. VITE_BENCH_PICTURE=tall|short picks the rows (rows.ts). See README.md.
const rows = PAGES[import.meta.env.VITE_BENCH_PICTURE === 'short' ? 'short' : 'tall'];

function Paragraph(props: { row: Row }) @{
  const [before, inner, after] = props.row.text;

  <>
    <style>
      .text { font-family: Geist; color: #111111; }
      .line14 { line-height: 14px; }
      .line17 { line-height: 17px; }
      .line20 { line-height: 20px; }
      .line21 { line-height: 21px; }
      .size15 { font-size: 15px; }
      .size16 { font-size: 16px; }
      .bold { font-weight: 700; }
      .green { color: #0a5c36; }
      .clamp { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 4; overflow: hidden; }
    </style>
    @if (props.row.inside) {
      <text class={classOf(props.row)} style={{ width: WIDTH + 'px', fontSize: FONT + 'px' }}>
        {before as string}
        <text class={insideClassOf(props.row.inside)}>{inner as string}</text>
        {after as string}
      </text>
    } @else {
      <text class={classOf(props.row)} style={{ width: WIDTH + 'px', fontSize: FONT + 'px' }}>{before as string}</text>
    }
  </>
}

export function App() @{
  <view style={{ background: '#ffffff' }}>
    @for (const r of rows; key r.name) {
      <view style={{ height: heightOf(r) + 'px' }}>
        <Paragraph row={r} />
      </view>
    }
  </view>
}
