// expect: (none)
// target: android
// The built-in <bake-view-video> on android: the core lays it out and the host's player (linked through
// requires.views.Video, the internal player spec) plays it, so the bundle builds. No network
// poster: Android has no image fetch transport yet (image-remote).
export function App() @{
  <bake-view-video src="https://example.com/clip.mp4" autoplay muted loop playsInline preload="metadata" style={{ width: '320px', objectFit: 'cover' }} onLoadedMetadata={() => {}} onTimeUpdate={() => {}} onEnded={() => {}} />
}
