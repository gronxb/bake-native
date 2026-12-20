import { Overlay as Layer } from '@bake-native/octane';

// Both triggers stay on the page. The anchored panels escape the clipping context.
export function Overlay() @{
  <main class="demo overlay-demo">
    <h2 class="demo-title">Top layer</h2>
    <div class="ov-clip">
      <div class="ov-trigger" data-testid="ov-trigger">Menu trigger</div>
    </div>
    <div class="ov-high" data-testid="ov-high">z-index 9999</div>
    <div class="ov-page" data-testid="ov-page">Page content under the backdrop</div>
    <div class="ov-bottom" data-testid="ov-bottom">Fixed trigger</div>
    <Layer visible>
      <div class="ov-menu" data-testid="ov-menu">
        <div class="ov-item">Anchored below its trigger</div>
        <div class="ov-item">Out of the clip, above z 9999</div>
      </div>
      <div class="ov-flip" data-testid="ov-flip">Flipped above, as wide as the trigger</div>
    </Layer>
    <Layer visible backdropColor="rgba(0, 0, 0, 0.2)">
      <div class="ov-center" data-testid="ov-center">Centered popover</div>
    </Layer>
    <style>
      .overlay-demo { gap: 12px; }
      .ov-clip { position: relative; z-index: 1; overflow: hidden; transform: translateX(0px); width: 300px; height: 44px; background-color: #f2f2f7; }
      .ov-trigger { anchor-name: --ov-menu; margin: 6px 0 0 16px; width: 120px; height: 32px; font-size: 13px; background-color: #e8f0fe; }
      .ov-menu { position: fixed; inset: auto; margin: 0; padding: 4px; border: 1px solid #c7c7cc; position-anchor: --ov-menu;
        top: calc(anchor(bottom) + 4px); left: anchor(left); width: 200px; font-size: 12px; color: #1d1d1f; background-color: #ffffff; }
      .ov-item { height: 28px; }
      .ov-high { position: relative; z-index: 9999; width: 160px; height: 60px; margin-left: 120px; font-size: 12px; color: #1d1d1f; background-color: #fde2e1; }
      .ov-page { width: 300px; height: 60px; font-size: 12px; color: #1d1d1f; background-color: #d7f5dd; }
      .ov-bottom { anchor-name: --ov-flip; position: fixed; left: 24px; bottom: 16px; width: 180px; height: 36px; font-size: 12px; color: #1d1d1f; background-color: #fff3b0; }
      .ov-flip { position: fixed; inset: auto; margin: 0; padding: 0; border: 0; position-anchor: --ov-flip; top: calc(anchor(bottom) + 6px); left: anchor(left);
        width: anchor-size(width); height: 48px; position-try-fallbacks: flip-block; font-size: 12px; color: #1d1d1f; background-color: #e5e5ea; }
      .ov-center { position: absolute; inset: 0; margin: auto; width: fit-content; height: fit-content; border: solid; padding: 4px; background-color: white; color: black; font-size: 14px; }
    </style>
  </main>
}
