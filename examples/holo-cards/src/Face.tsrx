import { Text, View } from '@bake-native/octane';
import { AFFINITY, CREATURES, RARITY, SET, type Creature, type Rarity, type Technique } from '../shared/creatures';
import { Glyph, Illustration } from './Art.tsrx';

const AFFINITY_CLASS = {
  ember: 'face-head ember',
  tide: 'face-head tide',
  grove: 'face-head grove',
  volt: 'face-head volt',
  umbra: 'face-head umbra',
  prism: 'face-head prism',
};

// A card's printed face, laid out at one design size (360 × 502) and scaled to the
// card as a whole. The layout is this set's own: a light card stock framed in the affinity's
// color, the name on a band over an arched illustration window, HP and affinity on a strip under
// it, two techniques with triangular charge marks, and the weakness, resistance and rarity bars
// along the foot.

export const FACE_WIDTH = 360;

function Charges({ n, color }: { n: number; color: string }) @{
  <svg class="charges" width={n * 11} height="12" viewBox={`0 0 ${n * 11} 12`}>
    <path d={Array.from({ length: n }, (_, i) => `M${i * 11 + 1} 11 L${i * 11 + 5} 1 L${i * 11 + 9} 11 Z`).join(' ')} fill={color} />
  </svg>
}

/** One to three rising bars; a secret rare's are gold. */
function RarityBars({ rarity }: { rarity: Rarity }) @{
  const bars = RARITY[rarity].bars;
  const ink = rarity === 'secret' ? '#d79a12' : '#2a2433';
  <svg class="rarity-bars" width="18" height="12" viewBox="0 0 18 12">
    <rect x="0" y="8" width="4" height="4" rx="1" fill={bars > 0 ? ink : '#d8cfc0'} />
    <rect x="6" y="4" width="4" height="8" rx="1" fill={bars > 1 ? ink : '#d8cfc0'} />
    <rect x="12" y="0" width="4" height="12" rx="1" fill={bars > 2 ? ink : '#d8cfc0'} />
  </svg>
}

function TechniqueRow({ t, ink }: { t: Technique; ink: string }) @{
  <View class="tech">
    <View class="tech-head">
      <Charges n={t.cost} color={ink} />
      <Text class="tech-name">{t.name}</Text>
      <Text class="tech-damage">{t.damage}</Text>
    </View>
    @if (t.text) { <Text class="tech-text">{t.text}</Text> }
  </View>
}

export function Face({ c }: { c: Creature }) @{
  const a = AFFINITY[c.affinity];
  <View class="face" style={{ position: 'absolute', borderColor: a.color }}>
    <View class={AFFINITY_CLASS[c.affinity]}>
      <Text class="face-name">{c.name}</Text>
      <Text class="face-kind">{c.kind}</Text>
    </View>
    <View class="window" style={{ borderColor: a.color }}>
      <Illustration c={c} />
    </View>
    <View class="strip" style={{ backgroundColor: a.light }}>
      <Text class="strip-hp">{`HP ${c.hp}`}</Text>
      <View class="strip-affinity"><Glyph affinity={c.affinity} size={14} /><Text class="strip-label" style={{ color: a.ink }}>{a.label}</Text></View>
    </View>
    <TechniqueRow t={c.techniques[0]} ink={a.ink} />
    <TechniqueRow t={c.techniques[1]} ink={a.ink} />
    <View class="foot">
      <View class="foot-cell"><Text class="foot-label">Weak</Text><Glyph affinity={c.weak} size={12} /><Text class="foot-value">×2</Text></View>
      <View class="foot-cell"><Text class="foot-label">Resist</Text>
        @if (c.resist) { <><Glyph affinity={c.resist} size={12} /><Text class="foot-value">−20</Text></> }
        @else { <Text class="foot-value">—</Text> }
      </View>
      <View class="foot-cell"><RarityBars rarity={c.rarity} /><Text class="foot-value">{RARITY[c.rarity].label}</Text></View>
    </View>
    <View class="imprint"><Text>{SET}</Text><Text>{`${String(c.number).padStart(2, '0')} / ${CREATURES.length}`}</Text></View>
  </View>
}
