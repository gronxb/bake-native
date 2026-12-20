// expect: (none)
// target: windows
// The built-in <bake-view-video> on windows: the core lays it out and the host's player (linked through
// requires.views.Video, the internal player spec) plays it, so the bundle builds.
export function App() @{
  <bake-view-video src="https://example.com/clip.mp4" poster="https://example.com/poster.png" autoplay muted loop playsInline preload="metadata" style={{ width: '320px', objectFit: 'cover' }} onLoadedMetadata={() => {}} onTimeUpdate={() => {}} onEnded={() => {}} />
}
