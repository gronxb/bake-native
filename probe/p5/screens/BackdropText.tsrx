// parity5 (app-backdrop-text): text behind a panel that blurs its backdrop, and text on the panel. Only flat
// colors and letters lie behind the panels, so nothing but the letters shows whether a host draws the blur
// (#595). The blurs are small on purpose: they hardly change the ink of a letter. The last panel has the same
// color without a blur. Built only into the app-backdrop-text variant (tests/e2e/parity5/variants.ts), which
// shows it first.

export function BackdropText() @{
  <view accessibilityRole="main" class="demo backdrop-demo">
    <text accessibilityRole="heading" aria-level={2} class="demo-title">Backdrop text</text>
    <view class="bd-tile">
      <text class="bd-behind bd-small">Behind a 2px blur</text>
      <view class="bd-panel bd-white bd-blur-2" testID="bd-white"><text class="bd-on">On the white panel</text></view>
    </view>
    <view class="bd-tile">
      <text class="bd-behind bd-large">Behind 4px</text>
      <view class="bd-panel bd-white bd-blur-4" testID="bd-large"><text class="bd-on">On the white panel</text></view>
    </view>
    <view class="bd-tile">
      <text class="bd-behind bd-small">Behind a dark blur</text>
      <view class="bd-panel bd-black bd-blur-2" testID="bd-black"><text class="bd-on">On the dark panel</text></view>
    </view>
    <view class="bd-tile">
      <text class="bd-behind bd-small">Behind a plain tint</text>
      <view class="bd-panel bd-black" testID="bd-plain"><text class="bd-on">On the tint</text></view>
    </view>
    <style>
      .backdrop-demo { gap: 12px; }
      .bd-tile { position: relative; width: 300px; height: 96px; background-color: #ffffff; }
      .bd-behind { position: absolute; left: 12px; top: 10px; color: #1d1d1f; white-space: nowrap; }
      .bd-small { font-size: 18px; line-height: 26px; }
      .bd-large { font-size: 32px; line-height: 40px; font-weight: 700; }
      .bd-panel { position: absolute; left: 0; top: 0; width: 300px; height: 96px; }
      .bd-white { background-color: rgba(255, 255, 255, 0.4); }
      .bd-black { background-color: rgba(0, 0, 0, 0.1); }
      .bd-blur-2 { backdrop-filter: blur(2px); }
      .bd-blur-4 { backdrop-filter: blur(4px); }
      .bd-on { position: absolute; left: 12px; top: 62px; font-size: 14px; line-height: 20px; color: #1d1d1f; white-space: nowrap; }
    </style>
  </view>
}
