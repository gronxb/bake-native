import { HEIGHT, MARK, WIDTH, WORDS, type Word } from './rows.ts';

// Pictures only, not for time. See README.md.
function Line(props: { word: Word }) @{
  const [before, inner, after] = props.word.parts;

  <>
    <style>
      .word { font-size: 44px; line-height: 72px; color: #111111; }
      .serif { font-family: serif; }
      .inside { color: #d00000; }
    </style>
    @if (inner) {
      <text class={props.word.serif ? 'word serif' : 'word'}>
        {before as string}
        <text class="inside">{inner as string}</text>
        {after as string}
      </text>
    } @else {
      <text class={props.word.serif ? 'word serif' : 'word'}>{before as string}</text>
    }
  </>
}

export function App() @{
  <view style={{ background: '#ffffff' }}>
    <view style={{ width: WIDTH + 'px', height: MARK.height + 'px', background: MARK.color }} />
    @for (const word of WORDS; key word.name) {
      <view style={{ height: HEIGHT + 'px' }}>
        <Line word={word} />
      </view>
    }
  </view>
}
