// expect: css-inline-white-space

export function App() @{
  <>
    <bake-text class="keep">Label <bake-text class="wrap">value that wraps</bake-text> <bake-text class="badge">3</bake-text></bake-text>
    <style>.keep { white-space: nowrap; } .wrap { white-space: normal; } .badge { display: inline-block; }</style>
  </>
}
