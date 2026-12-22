// parity5: engine differences the Norrow promo app found against Chromium.
// - `<pressable>` labels: how flex and grid buttons place their label in the content box by
//   `justify-content`, `align-items` (`place-items` on a grid), and `text-align`. Use `flex`,
//   `inline-flex`, or `grid` with explicit alignment instead of `block` / `inline-block` (HTML
//   `<button>` vertically centers non-flex/non-grid layouts on the web).
// - `<svg>` descendants with a class-set `color`: each shape's `currentColor` is its own `color`
//   (a `<g>`'s inherited by its children, an element's own class beating its parent's), per
//   color scheme.
// Built only into the app-engine variant (tests/e2e/parity5/variants.ts), which shows it first.

export function Engine() @{
  <view accessibilityRole="main" class="demo engine-demo">
    <text accessibilityRole="heading" aria-level={2} class="demo-title">Engine</text>
    <view class="buttons">
      <pressable class="b vcenter">Block</pressable>
      <pressable class="b vcenter left">Left</pressable>
      <pressable class="b flex center">Centered</pressable>
      <pressable class="b flex">Flex start</pressable>
      <pressable class="b flex end">Flex end</pressable>
      <pressable class="b flex between">Between</pressable>
      <pressable class="b column">Column</pressable>
      <pressable class="b grid">Grid</pressable>
      <pressable class="b vcenter narrow">Two line label</pressable>
      <pressable class="b flex center narrow">Two line flex</pressable>
    </view>
    <svg class="art" width="320" height="96" viewBox="0 0 320 96" fill="none" aria-hidden="true">
      <g class="streets" stroke="currentColor" stroke-width="10" stroke-linecap="round">
        <path d="M0 24h320" />
        <path d="M0 72h320" />
        <path class="lane" d="M160 0v96" />
      </g>
      <rect class="pin" x="20" y="34" width="28" height="28" rx="4" fill="currentColor" />
      <circle cx="120" cy="48" r="14" fill="currentColor" />
      <circle class="pin" color="#000000" cx="220" cy="48" r="14" fill="currentColor" />
      <circle cx="290" cy="48" r="14" color="#7a2ee6" fill="currentColor" />
    </svg>
    <style>
      .engine-demo { gap: 12px; }
      .buttons { display: grid; grid-template-columns: 150px 150px; gap: 8px; }
      .b { display: inline-flex; flex-direction: column; line-height: normal; text-align: center; width: 150px; height: 56px; padding: 4px 10px; font-size: 15px; color: #1d1d1f; background-color: #e8f0fe;
        border: 1px solid #1d1d1f; border-radius: 0; }
      .vcenter { align-items: stretch; justify-content: center; }
      .left { text-align: left; }
      .flex { display: flex; flex-direction: row; }
      .center { justify-content: center; align-items: center; }
      .end { justify-content: flex-end; align-items: flex-end; }
      .between { justify-content: space-between; align-items: center; }
      .column { display: flex; flex-direction: column; justify-content: center; text-align: right; }
      .grid { display: grid; place-items: center; }
      .narrow { width: 90px; height: 72px; }
      .art { color: #1d1d1f; background-color: #f2f2f7; }
      .streets { color: #c62828; }
      .lane { color: #2e7d32; }
      .pin { color: #1565c0; }
      @media (prefers-color-scheme: dark) { .streets { color: #ef9a9a; } .pin { color: #90caf9; } }
    </style>
  </view>
}
