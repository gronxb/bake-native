import { Overlay as Layer } from '@bake-native/octane';

// A native overlay owns a viewport-sized surface. On web the fixed panel
// itself can escape overflow and is the box positioned against the anchor.
function Panel(props) @{
  @if (import.meta.env.BAKE_TARGET === 'web') {
    <>{props.children}</>
  } @else {
    <Layer visible backdropColor={props.backdropColor}>
      {props.children}
    </Layer>
  }
}

// Both triggers stay on the page. The anchored panels escape the clipping context.
export function Overlay() @{
  <view accessibilityRole="main" class="demo overlay-demo">
    <text accessibilityRole="heading" aria-level={2} class="demo-title">Top layer</text>
    <view class="ov-clip">
      <view class="ov-trigger" testID="ov-trigger">Menu trigger</view>
      <Panel>
        <view class="ov-menu" testID="ov-menu">
          <view class="ov-item">Anchored below its trigger</view>
          <view class="ov-item">Out of the clip, above z 9999</view>
        </view>
      </Panel>
    </view>
    <view class="ov-high" testID="ov-high">z-index 9999</view>
    <view class="ov-page" testID="ov-page">Page content under the backdrop</view>
    <view class="ov-bottom" testID="ov-bottom">Fixed trigger</view>
    <view class="ov-flip" testID="ov-flip">Flipped above, as wide as the trigger</view>
    <Panel backdropColor="rgba(0, 0, 0, 0.2)">
      <view class="ov-center" testID="ov-center">Centered popover</view>
    </Panel>
    <style>
      .overlay-demo { gap: 12px; }
      .ov-clip { position: relative; overflow: hidden; width: 300px; height: 44px; background-color: #f2f2f7; }
      .ov-trigger { anchor-name: --ov-menu; margin: 6px 0 0 16px; width: 120px; height: 32px; font-size: 13px; background-color: #e8f0fe; }
      .ov-menu { z-index: 10000; position: fixed; inset: auto; margin: 0; padding: 4px; border: 1px solid #c7c7cc; position-anchor: --ov-menu;
        top: calc(anchor(bottom) + 4px); left: anchor(left); width: 200px; font-size: 12px; color: #1d1d1f; background-color: #ffffff; }
      .ov-item { height: 28px; }
      .ov-high { position: relative; z-index: 9999; width: 160px; height: 60px; margin-left: 120px; font-size: 12px; color: #1d1d1f; background-color: #fde2e1; }
      .ov-page { width: 300px; height: 60px; font-size: 12px; color: #1d1d1f; background-color: #d7f5dd; }
      .ov-bottom { anchor-name: --ov-flip; position: fixed; left: 24px; bottom: 16px; width: 180px; height: 36px; font-size: 12px; color: #1d1d1f; background-color: #fff3b0; }
      .ov-flip { z-index: 10000; position: fixed; inset: auto; margin: 0; padding: 0; border: 0; position-anchor: --ov-flip; top: calc(anchor(bottom) + 6px); left: anchor(left);
        width: anchor-size(width); height: 48px; position-try-fallbacks: flip-block; font-size: 12px; color: #1d1d1f; background-color: #e5e5ea; }
      .ov-center { z-index: 10001; position: fixed; inset: 0; margin: auto; width: fit-content; height: fit-content; border: solid; padding: 0.25em; background-color: Canvas; color: CanvasText; font-size: 14px; }
      @supports not (-bake-native: true) {
        .ov-center { box-shadow: 0 0 0 100vmax rgba(0, 0, 0, 0.2); }
      }
      @supports (-bake-native: true) {
        .ov-clip { z-index: 1; transform: translateX(0px); }
      }
    </style>
  </view>
}
