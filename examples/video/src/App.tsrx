import { Pressable, Text, View } from '@bake-native/octane';
import { useRef, useState } from 'octane';
import bundledClip from './clip.mp4';

// The built-in video element on every target: the browser's on the web; natively the core lays
// it out (size, poster, object-fit, border-radius) and the platform player plays it (Media
// Foundation on Windows, MediaPlayer on Android, AVPlayer on iOS and macOS).
//
// The web build plays `?src=<url>` when given (the e2e test serves a local clip). A native build
// plays the host's `src` root prop when the host passes one (iOS / macOS e2e: `-BakeVideoSrc`),
// `asset` (that prop or VITE_VIDEO_SOURCE=asset: the Android e2e) plays the bundled 12 s clip
// (./clip.mp4, a bundle asset: asset://clip.<hash>.mp4),
// else VITE_VIDEO_SOURCE when the build set it (the Windows and Android e2e tests:
// tests/e2e/video/clip.mp4; a relative path is read next to the bundle), else the sample below
// (WebM on the web; MP4 natively, which every host's player reads).
const WEB = import.meta.env.BAKE_TARGET === 'web';
const SAMPLE = 'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.' + (WEB ? 'webm' : 'mp4');
// An empty `src` (tests/e2e/flicker) loads nothing: the box keeps the poster the first screen drew.
// `src` is the root component's parameter (the host's prop, right after the first commit; the
// first screen is baked without it).
function sourceOf(src) {
  if (WEB) return new URLSearchParams(globalThis.location?.search ?? '').get('src') || SAMPLE;
  return (src ?? import.meta.env.VITE_VIDEO_SOURCE) === 'asset' ? bundledClip : src ?? (import.meta.env.VITE_VIDEO_SOURCE || SAMPLE);
}

const FITS = ['contain', 'cover', 'fill'];

export function App({ src = undefined }) @{
  const source = sourceOf(src);
  const player = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);
  const [fit, setFit] = useState('contain');
  const [info, setInfo] = useState('loading…');
  const [time, setTime] = useState(0);
  const [log, setLog] = useState([]);
  // The media events in the order they arrived (repeated timeupdates once): the e2e tests read it.
  const [events, setEvents] = useState([]);
  // timeupdate as JS receives it: how many, and the shortest gap between two (at most one per
  // 250 ms natively; the e2e tests read this line on every target).
  const last = useRef(0);
  const [updates, setUpdates] = useState({ n: 0, min: 0 });

  // Each line has its own key: the same text can repeat (play() twice).
  const note = (line) => { setLog((l) => [...l.slice(-4), { id: (l.at(-1)?.id ?? 0) + 1, line }]); console.log('video note ' + line); };
  const seen = (type) => { setEvents((e) => (e.at(-1) === type ? e : [...e.slice(-11), type])); console.log('video event ' + type); };
  const run = (name, p) => p.then(() => note(name + ' ok'), (e) => note(name + ' failed: ' + (e.code ?? e.name ?? '') + ' ' + e.message));

  const onLoadedMetadata = (e) => {
    const v = e.target;
    setInfo(v.videoWidth + '×' + v.videoHeight + ', ' + v.duration.toFixed(1) + ' s');
    seen('loadedmetadata');
    console.log('video load ' + JSON.stringify({ duration: v.duration, width: v.videoWidth, height: v.videoHeight }));
  };
  const onPlay = () => { setPlaying(true); seen('play'); };
  const onPause = () => { setPlaying(false); seen('pause'); };
  const onTimeUpdate = (e) => {
    const now = Date.now();
    const gap = last.current ? now - last.current : 0;
    last.current = now;
    setUpdates((u) => ({ n: u.n + 1, min: gap && (!u.min || gap < u.min) ? gap : u.min }));
    setTime(e.target.currentTime);
    seen('timeupdate');
    console.log('video timeupdate ' + e.target.currentTime.toFixed(3) + ' ' + e.target.duration.toFixed(3));
  };
  const onEnded = () => { seen('ended'); note('ended'); console.log('video end'); };
  const onError = (e) => { seen('error'); note('error ' + (e.target.error?.code ?? '')); };

  <View class="page">
    <Text accessibilityRole="heading" aria-level={1} class="title">{'Video'}</Text>
    @if (WEB) {
      <video
        ref={player}
        class="player"
        style={{ objectFit: fit }}
        src={source}
        poster="./poster.png"
        muted={muted}
        playsInline
        preload="auto"
        aria-label="Sample video"
        data-testid="video"
        onLoadedMetadata={onLoadedMetadata}
        onPlay={onPlay}
        onPause={onPause}
        onTimeUpdate={onTimeUpdate}
        onEnded={onEnded}
        onError={onError}
      />
    } @else {
      <bake-view-video
        ref={player}
        class="player"
        style={{ objectFit: fit }}
        src={source}
        poster="./poster.png"
        muted={muted}
        playsInline
        preload="auto"
        aria-label="Sample video"
        data-testid="video"
        onLoadedMetadata={onLoadedMetadata}
        onPlay={onPlay}
        onPause={onPause}
        onTimeUpdate={onTimeUpdate}
        onEnded={onEnded}
        onError={onError}
      />
    }
    <Text accessibilityRole="paragraph" class="info" testID="info">{info}</Text>
    <Text accessibilityRole="paragraph" class="time" testID="time">{time.toFixed(2) + ' s'}</Text>
    <Text accessibilityRole="paragraph" class="time" testID="updates">{'updates ' + updates.n + ', min gap ' + updates.min + ' ms'}</Text>
    <Text accessibilityRole="paragraph" class="time" testID="events">{events.join(' ')}</Text>
    <View class="row">
      <Pressable class="action" testID="toggle" onPress={() => (playing ? player.current.pause() : run('play', player.current.play()))}>{playing ? 'Pause' : 'Play'}</Pressable>
      <Pressable class="action" testID="play" onPress={() => run('play', player.current.play())}>{'play()'}</Pressable>
      <Pressable class="action" testID="pause" onPress={() => { player.current.pause(); note('pause ok'); }}>{'pause()'}</Pressable>
      <Pressable class="action" testID="seek" onPress={() => { player.current.currentTime = 1; note('seek ok'); }}>{'currentTime = 1'}</Pressable>
    </View>
    <View class="row">
      <Pressable class="action" testID="mute" onPress={() => setMuted(!muted)}>{muted ? 'Unmute' : 'Mute'}</Pressable>
      <Pressable class="action" testID="fit" onPress={() => setFit(FITS[(FITS.indexOf(fit) + 1) % FITS.length])}>{'fit: ' + fit}</Pressable>
    </View>
    <View accessibilityRole="list" class="log" testID="log">
      @for (const entry of log; key entry.id) {
        <Text accessibilityRole="listitem">{entry.line}</Text>
      }
    </View>
  </View>
}
