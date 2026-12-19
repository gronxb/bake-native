// expect: element-source
// <source> children: native players open the src attribute only (no selection by type / media).
export function App() @{
  <bake-view-video>
    <source src="https://example.com/clip.mp4" type="video/mp4" />
  </bake-view-video>
}
