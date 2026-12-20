import { Text, View } from '@bake-native/react';
import { AFFINITY, CREATURES, RARITY, SET, type Creature, type Rarity, type Technique } from '../../shared/creatures';
import { Glyph, Illustration } from './art';

// A card's printed face, laid out at one design size (FACE_WIDTH × FACE_HEIGHT) and scaled to the
// card as a whole. The layout is this set's own: a light card stock framed in the affinity's
// color, the name on a band over an arched illustration window, HP and affinity on a strip under
// it, two techniques with triangular charge marks, and the weakness, resistance and rarity bars
// along the foot.

export const FACE_WIDTH = 360;
export const FACE_HEIGHT = 502;

function Charges({ n, color }: { n: number; color: string }) {
  return (
    <svg className="charges" width={n * 11} height="12" viewBox={`0 0 ${n * 11} 12`}>
      {Array.from({ length: n }, (_, i) => (
        <path key={i} d={`M${i * 11 + 1} 11 L${i * 11 + 5} 1 L${i * 11 + 9} 11 Z`} fill={color} />
      ))}
    </svg>
  );
}

/** One to three rising bars; a secret rare's are gold. */
export function RarityBars({ rarity }: { rarity: Rarity }) {
  const bars = RARITY[rarity].bars;
  return (
    <svg className="rarity-bars" width="18" height="12" viewBox="0 0 18 12">
      {[0, 1, 2].map((i) => (
        <rect
          key={i}
          x={i * 6}
          y={8 - i * 4}
          width="4"
          height={4 + i * 4}
          rx="1"
          fill={i < bars ? (rarity === 'secret' ? '#d79a12' : '#2a2433') : '#d8cfc0'}
        />
      ))}
    </svg>
  );
}

function TechniqueRow({ t, ink }: { t: Technique; ink: string }) {
  return (
    <View className="tech">
      <View className="tech-head">
        <Charges n={t.cost} color={ink} />
        <Text className="tech-name">{t.name}</Text>
        <Text className="tech-damage">{t.damage}</Text>
      </View>
      {t.text ? <Text className="tech-text">{t.text}</Text> : null}
    </View>
  );
}

export function Face({ c }: { c: Creature }) {
  const a = AFFINITY[c.affinity];
  return (
    <View className="face" style={{ position: 'absolute', borderColor: a.color }}>
      <View className={'face-head ' + c.affinity}>
        <Text className="face-name">{c.name}</Text>
        <Text className="face-kind">{c.kind}</Text>
      </View>
      <View className="window" style={{ borderColor: a.color }}>
        <Illustration c={c} />
      </View>
      <View className="strip" style={{ backgroundColor: a.light }}>
        <Text className="strip-hp">{`HP ${c.hp}`}</Text>
        <View className="strip-affinity">
          <Glyph affinity={c.affinity} size={14} />
          <Text className="strip-label" style={{ color: a.ink }}>
            {a.label}
          </Text>
        </View>
      </View>
      <TechniqueRow t={c.techniques[0]} ink={a.ink} />
      <TechniqueRow t={c.techniques[1]} ink={a.ink} />
      <View className="foot">
        <View className="foot-cell">
          <Text className="foot-label">Weak</Text>
          <Glyph affinity={c.weak} size={12} />
          <Text className="foot-value">×2</Text>
        </View>
        <View className="foot-cell">
          <Text className="foot-label">Resist</Text>
          {c.resist ? (
            <>
              <Glyph affinity={c.resist} size={12} />
              <Text className="foot-value">−20</Text>
            </>
          ) : (
            <Text className="foot-value">—</Text>
          )}
        </View>
        <View className="foot-cell">
          <RarityBars rarity={c.rarity} />
          <Text className="foot-value">{RARITY[c.rarity].label}</Text>
        </View>
      </View>
      <View className="imprint">
        <Text>{SET}</Text>
        <Text>{`${String(c.number).padStart(2, '0')} / ${CREATURES.length}`}</Text>
      </View>
    </View>
  );
}
