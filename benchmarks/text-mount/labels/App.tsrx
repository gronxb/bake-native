import { HEIGHT, LABELS, MARK, styleOf, WIDTH, type Label } from './rows.ts';

// Pictures only, not for time. See README.md.
function Line(props: { label: Label }) @{
  <>
    <style>
      .label { font-family: Geist; color: #111111; line-height: 24px; }
    </style>
    <text class="label" style={styleOf(props.label)}>{props.label.text as string}</text>
  </>
}

export function App() @{
  <view style={{ background: '#ffffff' }}>
    <view style={{ width: WIDTH + 'px', height: MARK.height + 'px', background: MARK.color }} />
    @for (const label of LABELS; key label.name) {
      <view style={{ height: HEIGHT + 'px' }}>
        <Line label={label} />
      </view>
    }
  </view>
}
