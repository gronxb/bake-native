import { Image } from '@bake-native/octane';
import { PHOTOS } from './photos.js';

/** A product's photo, filling its tile (global `.photo`: cover, clipped by the tile's radius). */
export function Photo({ art, alt }: { art: string; alt?: string }) @{
  <Image class="photo" source={PHOTOS[art]} alt={alt ?? ''} />
}
