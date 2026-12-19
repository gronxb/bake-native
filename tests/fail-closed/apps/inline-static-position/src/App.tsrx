// expect: css-inline-static-position

export function App() @{
  <>
    <bake-text class="row">Label <bake-text class="badge">3</bake-text><bake-text class="pin">x</bake-text></bake-text>
    <style>.row { position: relative; } .badge { display: inline-block; } .pin { position: absolute; top: 0; }</style>
  </>
}
