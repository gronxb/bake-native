// parity5: stacking (CSS 2.1 Appendix E, as Chromium paints it). z-index among siblings by value
// with a negative one under the in-flow boxes of its stacking context; a z-index menu inside a
// relative wrapper that is not a stacking context, above the later card; the same menu trapped
// in wrappers that are stacking contexts (opacity, transform, isolation, z-index 0), under a later
// z-index 1 box; an in-flow box with opacity painting over the next in-flow box; flex items
// whose z-index beats `order`. Built only into the app-stacking variant
// (tests/e2e/parity5/variants.ts), which shows it first.

export function Stacking() @{
  <view accessibilityRole="main" class="demo stacking-demo">
    <text accessibilityRole="heading" aria-level={2} class="demo-title">Stacking</text>
    <view class="st-row">
      <view class="st-box st-a" testID="st-a">z 3</view>
      <view class="st-box st-b" testID="st-b">z 1</view>
      <view class="st-box st-c" testID="st-c">z 2</view>
      <view class="st-neg" testID="st-neg">z -1 under</view>
      <view class="st-flow" testID="st-flow">In-flow box</view>
    </view>
    <view class="st-wrap">
      <view class="st-menu" testID="st-menu">z 10 menu</view>
    </view>
    <view class="st-card" testID="st-card">Relative card after the wrapper</view>
    <view class="st-traps">
      <view class="st-trap st-op">
        <view class="st-in" testID="st-in-op">z 10, opacity</view>
      </view>
      <view class="st-trap st-tr">
        <view class="st-in" testID="st-in-tr">z 10, transform</view>
      </view>
      <view class="st-trap st-iso">
        <view class="st-in" testID="st-in-iso">z 10, isolation</view>
      </view>
      <view class="st-trap st-z0">
        <view class="st-in" testID="st-in-z0">z 10, z 0</view>
      </view>
      <view class="st-cover" testID="st-cover">z 1 cover</view>
    </view>
    <view class="st-fade" testID="st-fade">Opacity 0.9, painted later</view>
    <view class="st-next" testID="st-next">Next in-flow box</view>
    <view class="st-flex">
      <view class="st-fi st-f1" testID="st-f1">z 2 first</view>
      <view class="st-fi st-f2" testID="st-f2">order -1</view>
      <view class="st-fi st-f3" testID="st-f3">plain</view>
    </view>
    <style>
      .stacking-demo { gap: 12px; }
      .st-row { position: relative; isolation: isolate; width: 300px; height: 140px; font-size: 12px; color: #1d1d1f; background-color: #f2f2f7; }
      .st-box { position: absolute; width: 90px; height: 60px; }
      .st-a { left: 10px; top: 10px; z-index: 3; background-color: #fde2e1; }
      .st-b { left: 40px; top: 30px; z-index: 1; background-color: #e8f0fe; }
      .st-c { left: 70px; top: 50px; z-index: 2; background-color: #d7f5dd; }
      .st-neg { position: absolute; left: 180px; top: 20px; width: 100px; height: 100px; z-index: -1; background-color: #fff3b0; }
      .st-flow { margin: 60px 0 0 150px; width: 100px; height: 40px; background-color: #e5e5ea; }
      .st-wrap { position: relative; width: 300px; height: 30px; font-size: 12px; background-color: #f2f2f7; }
      .st-menu { position: absolute; left: 20px; top: 16px; width: 120px; height: 50px; z-index: 10; background-color: #fde2e1; }
      .st-card { position: relative; width: 300px; height: 50px; font-size: 12px; background-color: #e8f0fe; }
      .st-traps { position: relative; width: 300px; height: 90px; font-size: 11px; }
      .st-trap { display: block; position: absolute; top: 0; width: 70px; height: 30px; background-color: #f2f2f7; }
      .st-op { left: 0; opacity: 0.95; }
      .st-tr { left: 75px; transform: translateX(0px); }
      .st-iso { left: 150px; isolation: isolate; }
      .st-z0 { left: 225px; z-index: 0; }
      .st-in { position: relative; z-index: 10; top: 20px; width: 70px; height: 40px; background-color: #d7f5dd; }
      .st-cover { position: absolute; left: 0; top: 40px; width: 300px; height: 40px; z-index: 1; background-color: #fff3b0; }
      .st-fade { width: 200px; height: 40px; opacity: 0.9; font-size: 12px; background-color: #e5e5ea; }
      .st-next { width: 260px; height: 40px; margin-top: -20px; font-size: 12px; background-color: #e8f0fe; }
      .st-flex { display: flex; flex-direction: row; width: 300px; font-size: 12px; }
      .st-fi { width: 110px; height: 40px; }
      .st-f1 { position: relative; z-index: 2; margin-right: -30px; background-color: #fde2e1; }
      .st-f2 { order: -1; margin-right: -30px; background-color: #d7f5dd; }
      .st-f3 { background-color: #e8f0fe; }
    </style>
  </view>
}
