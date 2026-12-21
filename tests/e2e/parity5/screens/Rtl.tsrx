// parity5: right-to-left layout and text. The whole screen has `direction: rtl`: flex rows (row and
// row-reverse, wrap, space-between), grid columns and spans, start / end / center text,
// inline-logical margins, padding, borders and insets, an ltr island, mixed bidi
// paragraphs (Hebrew with Latin, numbers, an inline-block and a bold run), Arabic joining and a
// scroll container that overflows on the left (it starts at its right end).
// Built only into the app-rtl variant (tests/e2e/parity5/variants.ts), which shows it first.
// Hebrew and Arabic letters come from the parity RTL faces (fonts/build_rtl.py), everything
// else from Bake Parity Sans (the face list and the root's gap are in the variant's global CSS:
// a component's scoped <style> does not reach its own root element).

export function Rtl() @{
  <view accessibilityRole="main" class="demo rtl-demo" style={{ direction: 'rtl' }}>
    <text accessibilityRole="heading" aria-level={2} class="demo-title">פריסה מימין לשמאל</text>
    <view class="rtl-row">
      <text class="chip">אחד</text>
      <text class="chip wide">שניים</text>
      <text class="chip">3</text>
    </view>
    <view class="rtl-row reverse">
      <text class="chip">אחד</text>
      <text class="chip wide">שניים</text>
      <text class="chip">3</text>
    </view>
    <view class="rtl-row between">
      <text class="chip">start</text>
      <text class="chip">end</text>
    </view>
    <view class="rtl-grid">
      <view class="cell">1</view>
      <view class="cell">2</view>
      <view class="cell">3</view>
      <view class="cell span">4 + 5</view>
      <view class="cell">6</view>
    </view>
    <text class="para">שלום עולם, זוהי פסקה ארוכה שנשברת על פני כמה שורות בתוך כרטיס צר.</text>
    <text class="para end">טקסט מיושר לסוף</text>
    <text class="para center">טקסט ממורכז</text>
    <view class="logical">
      <text class="badge">חדש</text>
      <text class="para">שוליים ומרווח לוגיים</text>
    </view>
    <view class="dirs">
      <text class="dir-chip">ימין</text>
      <text class="dir-chip ltr">left</text>
    </view>
    <view class="island">
      <text class="chip">one</text>
      <text class="chip">two</text>
    </view>
    <text class="para mixed">גרסה <text class="bold">BakeNative 0.1</text> יצאה ב-2026 עם <text class="pill">RTL</text> ו-120 תיקונים.</text>
    <text class="para arabic">مرحبا بالعالم، هذه فقرة عربية قصيرة.</text>
    <view class="strip">
      <text class="tile">1</text>
      <text class="tile">2</text>
      <text class="tile">3</text>
      <text class="tile">4</text>
    </view>
    <style>
      .rtl-row { display: flex; flex-direction: row; gap: 8px; width: 300px; padding-inline-start: 12px; background-color: #f2f2f7; }
      .reverse { flex-direction: row-reverse; }
      .between { justify-content: space-between; }
      .chip { padding: 2px 8px; border-radius: 6px; background-color: #d1e3ff; font-size: 14px; line-height: 20px; }
      .wide { min-width: 70px; }
      .rtl-grid { display: grid; grid-template-columns: 60px 80px 1fr; gap: 6px; width: 280px; }
      .cell { background-color: #e5e5ea; font-size: 13px; line-height: 24px; padding-inline-start: 4px; }
      .span { grid-column: span 2; }
      .para { margin: 0; width: 240px; font-size: 16px; line-height: 22px; color: #1d1d1f; }
      .end { text-align: end; }
      .center { text-align: center; }
      .logical { position: relative; width: 260px; margin-inline-start: 20px; padding-inline: 16px 4px;
        border-inline-start: 4px solid #0a84ff; background-color: #f9f9fb; }
      .badge { position: absolute; top: 2px; inset-inline-end: 4px; padding: 0 6px; font-size: 11px; line-height: 16px;
        background-color: #ffd60a; }
      .dirs { display: flex; flex-direction: row; gap: 6px; }
      .dir-chip { padding: 0 6px; font-size: 13px; line-height: 20px; }
      .dir-chip { background-color: #ffcfcf; }
      .dir-chip.ltr { direction: ltr; background-color: #cfeccf; }
      .island { direction: ltr; display: flex; flex-direction: row; gap: 6px; width: 200px; background-color: #f2f2f7; }
      .bold { font-weight: 700; }
      .mixed { width: 260px; }
      .pill { display: inline-block; padding: 0 5px; border: 1px solid #8a8a8e; border-radius: 6px; font-size: 12px; line-height: 16px; }
      .arabic { width: 200px; font-size: 18px; line-height: 28px; }
      .strip { display: flex; flex-direction: row; gap: 8px; width: 240px; overflow-x: auto; padding-inline: 6px; background-color: #f2f2f7; }
      .tile { flex: none; width: 90px; font-size: 14px; line-height: 40px; text-align: center; background-color: #d1e3ff; }
    </style>
  </view>
}
