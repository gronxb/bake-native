import { Pressable, Text, View } from '@bake-native/react';
import { type SyntheticEvent, useRef, useState } from 'react';
import bundledClip from './clip.mp4';
import poster from './poster.png';
import '../../src/styles.css';

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'bake-view-video': IntrinsicElements['video'];
    }
  }
}

// The React version of examples/video (src/App.tsrx), on the same stylesheet: the built-in
// video element on every target, the browser's on the web; natively the core lays it out (size,
// poster, object-fit, border-radius) and the platform player plays it. src/clip.mp4 and
// src/poster.png are copies of the Octane app's (bake build copies media from inside the project
// only).
//
// The web build plays `?src=<url>` when given. A native build plays the host's `src` root prop
// when the host passes one, `asset` (that prop or VITE_VIDEO_SOURCE=asset) plays the bundled 12 s
// clip, else VITE_VIDEO_SOURCE when the build set it, else the sample below.
const WEB = import.meta.env.BAKE_TARGET === 'web';
const SAMPLE = 'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.' + (WEB ? 'webm' : 'mp4');
// `src` is the root component's parameter (the host's prop, right after the first commit; the
// first screen is baked without it).
function sourceOf(src: string | undefined) {
  if (WEB) return new URLSearchParams(globalThis.location?.search ?? '').get('src') || SAMPLE;
  return (src ?? import.meta.env.VITE_VIDEO_SOURCE) === 'asset'
    ? bundledClip
    : (src ?? (import.meta.env.VITE_VIDEO_SOURCE || SAMPLE));
}

const FITS = ['contain', 'cover', 'fill'] as const;
type Fit = (typeof FITS)[number];

export default function App({ src = undefined }: { src?: string }) {
  const source = sourceOf(src);
  const player = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);
  const [fit, setFit] = useState<Fit>('contain');
  const [info, setInfo] = useState('loading…');
  const [time, setTime] = useState(0);
  const [log, setLog] = useState<{ id: number; line: string }[]>([]);
  // The media events in the order they arrived (repeated timeupdates once).
  const [events, setEvents] = useState<string[]>([]);
  // timeupdate as JS receives it: how many, and the shortest gap between two.
  const last = useRef(0);
  const [updates, setUpdates] = useState({ n: 0, min: 0 });

  // Each line has its own key: the same text can repeat (play() twice).
  const note = (line: string) => {
    setLog((l) => [...l.slice(-4), { id: (l.at(-1)?.id ?? 0) + 1, line }]);
    console.log('video note ' + line);
  };
  const seen = (type: string) => {
    setEvents((e) => (e.at(-1) === type ? e : [...e.slice(-11), type]));
    console.log('video event ' + type);
  };
  const run = (name: string, p: Promise<void>) =>
    p.then(
      () => note(name + ' ok'),
      (e) => note(name + ' failed: ' + (e.code ?? e.name ?? '') + ' ' + e.message),
    );

  const onLoadedMetadata = (e: SyntheticEvent<HTMLVideoElement>) => {
    const v = e.currentTarget;
    setInfo(v.videoWidth + '×' + v.videoHeight + ', ' + v.duration.toFixed(1) + ' s');
    seen('loadedmetadata');
    console.log(
      'video load ' + JSON.stringify({ duration: v.duration, width: v.videoWidth, height: v.videoHeight }),
    );
  };
  const onPlay = () => {
    setPlaying(true);
    seen('play');
  };
  const onPause = () => {
    setPlaying(false);
    seen('pause');
  };
  const onTimeUpdate = (e: SyntheticEvent<HTMLVideoElement>) => {
    const now = Date.now();
    const gap = last.current ? now - last.current : 0;
    last.current = now;
    setUpdates((u) => ({ n: u.n + 1, min: gap && (!u.min || gap < u.min) ? gap : u.min }));
    setTime(e.currentTarget.currentTime);
    seen('timeupdate');
    console.log(
      'video timeupdate ' + e.currentTarget.currentTime.toFixed(3) + ' ' + e.currentTarget.duration.toFixed(3),
    );
  };
  const onEnded = () => {
    seen('ended');
    note('ended');
    console.log('video end');
  };
  const onError = (e: SyntheticEvent<HTMLVideoElement>) => {
    seen('error');
    note('error ' + (e.currentTarget.error?.code ?? ''));
  };

  return (
    <View className="page">
      <Text role="heading" aria-level={1} className="title">Video</Text>
      {import.meta.env.BAKE_TARGET === 'web' ? (
        <video
          ref={player}
          className="player"
          style={{ objectFit: fit }}
          src={source}
          poster={poster}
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
      ) : (
        <bake-view-video
          ref={player}
          className="player"
          style={{ objectFit: fit }}
          src={source}
          poster={poster}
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
      )}
      <Text role="paragraph" className="info" testID="info">
        {info}
      </Text>
      <Text role="paragraph" className="time" testID="time">
        {time.toFixed(2) + ' s'}
      </Text>
      <Text role="paragraph" className="time" testID="updates">
        {'updates ' + updates.n + ', min gap ' + updates.min + ' ms'}
      </Text>
      <Text role="paragraph" className="time" testID="events">
        {events.join(' ')}
      </Text>
      <View className="row">
        <Pressable className="action"
          testID="toggle"
          onPress={() => (playing ? player.current!.pause() : run('play', player.current!.play()))}
        >
          {playing ? 'Pause' : 'Play'}
        </Pressable>
        <Pressable className="action" testID="play" onPress={() => run('play', player.current!.play())}>
          play()
        </Pressable>
        <Pressable className="action"
          testID="pause"
          onPress={() => {
            player.current!.pause();
            note('pause ok');
          }}
        >
          pause()
        </Pressable>
        <Pressable className="action"
          testID="seek"
          onPress={() => {
            player.current!.currentTime = 1;
            note('seek ok');
          }}
        >
          currentTime = 1
        </Pressable>
      </View>
      <View className="row">
        <Pressable className="action" testID="mute" onPress={() => setMuted(!muted)}>
          {muted ? 'Unmute' : 'Mute'}
        </Pressable>
        <Pressable className="action" testID="fit" onPress={() => setFit(FITS[(FITS.indexOf(fit) + 1) % FITS.length])}>
          {'fit: ' + fit}
        </Pressable>
      </View>
      <View role="list" className="log" testID="log">
        {log.map((entry) => (
          <Text role="listitem" key={entry.id}>{entry.line}</Text>
        ))}
      </View>
    </View>
  );
}
