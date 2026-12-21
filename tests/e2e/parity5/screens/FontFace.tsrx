// parity5 (font-face): text in the app's @font-face faces (declared in src/styles.css by
// tests/e2e/parity5/variants.ts, bundled by bake build, registered by the host before the first
// frame). Two static weights of one family matched by weight (CSS Fonts 4), a variable face at
// several weights, unicode-range segments (digits from the bold face) and a family the app does
// not declare falling through to a declared one, and a family with only a regular face asked for
// bold italic under `font-synthesis: none` (the parity rule on `*`): the regular face as it is,
// no synthetic bold or oblique. The parity face rule on `*` is !important, so
// each family here is too (a class outranks `*`).

export function FontFace() @{
  <view accessibilityRole="main" class="demo ff-demo">
    <text accessibilityRole="heading" aria-level={2} class="demo-title ff-bold">Font face</text>
    <text class="ff-sample ff-regular">Regular 400: Sphinx of black quartz, judge my vow 0123456789.</text>
    <text class="ff-sample ff-semi">Weight 500 takes the 400 face, 600 the 700 face.</text>
    <text class="ff-sample ff-heavy">Weight 600 draws with the bold face.</text>
    <text class="ff-sample ff-var ff-w300">Variable 300: The quick brown fox jumps over the lazy dog.</text>
    <text class="ff-sample ff-var ff-w550">Variable 550: The quick brown fox jumps over the lazy dog.</text>
    <text class="ff-sample ff-var ff-w800">Variable 800: The quick brown fox jumps over the lazy dog.</text>
    <text class="ff-sample ff-mixed">Mixed: order 1234 of 5678 items, 90% done.</text>
    <text class="ff-sample ff-fallthrough">Not declared, then Bake Face: Waffle lift 2,345.</text>
    <text class="ff-sample ff-solo">Solo bold italic, no synthesis: Sphinx of black quartz.</text>
    <style>
      .ff-demo { padding: 16px; }
      .ff-sample { margin: 0 0 10px; font-size: 17px; line-height: normal; }
      .ff-bold { font-family: "Bake Face" !important; font-weight: 700; font-size: 24px; }
      .ff-regular { font-family: "Bake Face" !important; font-weight: 400; }
      .ff-semi { font-family: "Bake Face" !important; font-weight: 500; }
      .ff-heavy { font-family: "Bake Face" !important; font-weight: 600; }
      .ff-var { font-family: "Bake Face Var" !important; }
      .ff-w300 { font-weight: 300; }
      .ff-w550 { font-weight: 550; }
      .ff-w800 { font-weight: 800; font-size: 20px; }
      .ff-mixed { font-family: "Bake Face Mixed" !important; }
      .ff-fallthrough { font-family: "Not Declared", "Bake Face" !important; }
      .ff-solo { font-family: "Bake Face Solo" !important; font-weight: 700; font-style: italic; }
    </style>
  </view>
}
