import { Image, View } from '@bake-native/octane';
import { AFFINITY, type Affinity, type Creature } from '../shared/creatures';
import { GLYPH_PATHS } from '../shared/glyphs';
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

const AFFINITY_CLASS = {
  ember: 'window-art illus ember',
  tide: 'window-art illus tide',
  grove: 'window-art illus grove',
  volt: 'window-art illus volt',
  umbra: 'window-art illus umbra',
  prism: 'window-art illus prism',
};

const ART: Record<string, string> = { helix, vesper, tidal, kilnmouse, brinelet, lichenmoth, coilsnail, duskray, quillbloom, glimmerkoi, voltigrue, pyraxis };

export function Glyph({ affinity, size = 16 }: { affinity: Affinity; size?: number }) @{
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke={AFFINITY[affinity].ink}
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d={GLYPH_PATHS[affinity].join(' ')} />
  </svg>
}

export function Illustration({ c }: { c: Creature }) @{
  const a = AFFINITY[c.affinity];
  const print = c.id === 'helix' || c.id === 'vesper' || c.id === 'tidal';
  <View class={AFFINITY_CLASS[c.affinity]}>
    <Image class={print ? 'illus-print' : 'illus-art'} source={ART[c.id]} alt="" />
  </View>
}
