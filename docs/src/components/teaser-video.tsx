// Keep the demos muted and looping. Gesture recordings have controls for replay.

const videos = {
  gallery: {
    src: '/videos/gallery-zoom-ios.mp4',
    poster: '/images/gallery-zoom-ios.jpg',
    label: 'Opening photos from a three-by-three grid and returning with the iOS zoom transition',
    portrait: true,
  },
  galleryAndroid: {
    src: '/videos/gallery-zoom-android.mp4',
    poster: '/images/gallery-zoom-android.jpg',
    label: 'Opening photos from a three-by-three grid and returning with the Android shared-element zoom transition',
    portrait: true,
  },
  transitionsPresetsIos: {
    src: '/videos/transitions-presets-ios.mp4',
    poster: '/images/transitions-ios-presets.jpg',
    label: 'Built-in native stack transition presets playing on iOS',
    portrait: true,
  },
  transitionsPresetsAndroid: {
    src: '/videos/transitions-presets-android.mp4',
    poster: '/images/transitions-android-presets.jpg',
    label: 'Built-in native stack transition presets playing on Android',
    portrait: true,
  },
  transitionsReplaceIos: {
    src: '/videos/transitions-replace-ios.mp4',
    poster: '/images/transitions-replace-ios.jpg',
    label: 'Single-transition router.replace with push and pop animations on iOS',
    portrait: true,
  },
  transitionsReplaceAndroid: {
    src: '/videos/transitions-replace-android.mp4',
    poster: '/images/transitions-replace-android.jpg',
    label: 'Single-transition router.replace with push and pop animations on Android',
    portrait: true,
  },
  indexed: {
    src: '/videos/norrow-iphone12-indexed-bakenative-expo.mp4',
    poster: '/videos/norrow-iphone12-indexed-bakenative-expo-poster.jpg',
    label:
      'BakeNative and Expo cold-starting Norrow from the iPhone Home Screen with heavy startup JavaScript: a 10 MiB catalog and a search index',
    portrait: false,
  },
  brownfield: {
    src: '/videos/norrow-iphone12-brownfield-indexed-bakenative-expo.mp4',
    poster: '/videos/norrow-iphone12-brownfield-indexed-bakenative-expo-poster.jpg',
    label:
      'BakeNative and Expo opening Norrow from the same row in an existing app with heavy startup JavaScript: a 10 MiB catalog and a search index',
    portrait: false,
  },
  platforms: {
    src: '/videos/bakenative-every-platform.mp4',
    poster: '/videos/bakenative-every-platform-poster.jpg',
    label: 'The same BakeNative app on macOS, Windows, the web, iOS and Android',
    portrait: false,
  },
} as const;

export function TeaserVideo({ video, caption }: { video: keyof typeof videos; caption?: string }) {
  const { src, poster, label, portrait } = videos[video];
  return (
    <figure className="not-prose my-6">
      <video
        src={src}
        poster={poster}
        width={portrait ? undefined : 1920}
        height={portrait ? undefined : 1080}
        controls={portrait}
        autoPlay
        muted
        loop
        playsInline
        disablePictureInPicture
        disableRemotePlayback
        preload="auto"
        aria-label={label}
        className={`block w-full h-auto rounded-xl border bg-black select-none ${portrait ? 'mx-auto max-w-xs' : 'pointer-events-none'}`}
        style={portrait ? undefined : { aspectRatio: '16 / 9' }}
      />
      {caption ? (
        <figcaption className="mt-2 text-center text-sm text-fd-muted-foreground">{caption}</figcaption>
      ) : null}
    </figure>
  );
}
