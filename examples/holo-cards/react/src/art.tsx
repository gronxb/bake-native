import { Image, View } from '@bake-native/react';
import { AFFINITY, type Affinity, type Creature } from '../../shared/creatures';
import { GLYPH_PATHS } from '../../shared/glyphs';
import helix from './cards/helix.jpg';
import vesper from './cards/vesper.jpg';
import tidal from './cards/tidal.jpg';
import kilnmouse from './cards/kilnmouse.svg';
import brinelet from './cards/brinelet.svg';
import lichenmoth from './cards/lichenmoth.svg';
import coilsnail from './cards/coilsnail.svg';
import duskray from './cards/duskray.svg';
import quillbloom from './cards/quillbloom.svg';
import glimmerkoi from './cards/glimmerkoi.svg';
import voltigrue from './cards/voltigrue.svg';
import pyraxis from './cards/pyraxis.svg';

const ART: Record<string, string> = {
  helix,
  vesper,
  tidal,
  kilnmouse,
  brinelet,
  lichenmoth,
  coilsnail,
  duskray,
  quillbloom,
  glimmerkoi,
  voltigrue,
  pyraxis,
};
export function Glyph({ affinity, size = 16 }: { affinity: Affinity; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke={AFFINITY[affinity].ink}
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {GLYPH_PATHS[affinity].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

export function Illustration({ c }: { c: Creature }) {
  const print = c.id === 'helix' || c.id === 'vesper' || c.id === 'tidal';
  return (
    <View className={'window-art illus ' + c.affinity}>
      <Image className={print ? 'illus-print' : 'illus-art'} source={ART[c.id]} alt="" />
    </View>
  );
}
