// parity5 (css-c1): the core side of CSS c1. A truncated title (`text-overflow:
// ellipsis`), a two-line `-webkit-line-clamp`, `word-break` / `overflow-wrap` (Korean keep-all is in the bake-text corpus: the parity face has no Hangul),
// `aspect-ratio` tiles, `::before` / `::after` (strings, attr(), empty boxes) and a
// `pointer-events: none` overlay. Built only into the css-c1 variant
// (tests/e2e/parity5/variants.ts), which shows it first.

export function CssC1() @{
  <view accessibilityRole="main" class="demo c1-demo">
    <text accessibilityRole="heading" aria-level={2} class="demo-title">CSS c1</text>
    <view class="c1-title">A product name that is far too long for its card</view>
    <text class="c1-clamp">Two lines of a description that keeps going well past the second line, so the clamp cuts it and ends it with an ellipsis.</text>
    <view class="c1-words">
      <text class="c1-all">supercalifragilisticexpialidocious octapusjs.dev/docs/guides</text>
      <text class="c1-any">averyveryverylongwordwithoutanyspaces in a box</text>
      <text class="c1-keep">keep-all keeps these words whole, as normal does for Latin</text>
    </view>
    <view class="c1-tiles">
      <view class="c1-tile wide"></view>
      <view class="c1-tile square"></view>
      <view class="c1-tile tall"></view>
    </view>
    <view role="list" class="c1-list">
      <view role="listitem" class="c1-item" data-n="1">First</view>
      <view role="listitem" class="c1-item done" data-n="2">Second</view>
    </view>
    <view class="c1-stage">
      <view class="c1-under">Under</view>
      <view class="c1-over"></view>
    </view>
    <style>
      .c1-demo { gap: 10px; }
      .c1-title { display: block; width: 200px; font-size: 15px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; background-color: #eef2ff; }
      .c1-clamp { width: 220px; margin: 0; font-size: 13px; line-height: 18px; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; background-color: #f5f5f7; }
      .c1-words { display: flex; flex-direction: column; gap: 4px; }
      .c1-words > * { margin: 0; width: 120px; font-size: 13px; line-height: 18px; background-color: #fff7e0; }
      .c1-all { word-break: break-all; }
      .c1-any { overflow-wrap: anywhere; }
      .c1-keep { word-break: keep-all; }
      .c1-tiles { display: flex; flex-direction: row; gap: 6px; align-items: flex-start; width: 300px; }
      .c1-tile { background-color: #c7d2fe; }
      .wide { width: 120px; aspect-ratio: 16 / 9; }
      .square { flex: 1; aspect-ratio: 1; }
      .tall { height: 60px; aspect-ratio: 1 / 2; }
      .c1-list { margin: 0; padding: 0; width: 240px; }
      .c1-item { display: block; font-size: 14px; line-height: 20px; }
      @supports (-bake-native: true) { .c1-item { display: flex; flex-direction: row; } }
      .c1-item::before { content: attr(data-n) ". "; color: #6366f1; }
      .c1-item.done::after { content: " (done)"; color: #16a34a; }
      .c1-list::after { content: ""; display: block; height: 6px; background-color: #6366f1; }
      .c1-stage { position: relative; width: 200px; height: 40px; }
      .c1-under { display: block; height: 40px; background-color: #fde68a; font-size: 13px; }
      .c1-over { position: absolute; top: 0; left: 0; width: 200px; height: 40px; pointer-events: none; }
    </style>
  </view>
}
