import { Image } from '@bake-native/octane';

// The page of `image-load-cases.ts` in core.
export function App({ report }) @{
  <Image accessibilityLabel="image" source="https://a.test/a.png" onLoad={report} onError={report} />
}
