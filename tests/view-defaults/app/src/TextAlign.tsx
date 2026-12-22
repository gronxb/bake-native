/** @jsxImportSource @bake-native/react */
import { Pressable, Text, TextInput, View } from '@bake-native/react';
import { useState } from 'react';

// Every cell is a 160px box of one color with a line of text in it: the left column is
// `direction: ltr`, the right one `rtl`. tests/e2e/support/text-align reads the cells back from a
// screenshot by their order, so rows and columns here and `GROUPS` there must agree.
// Each sample has a long and a short word of two scripts. The long word is on the left only in a
// left-to-right line, so the ink also shows which direction ordered the words.
const LATIN = 'Alignment שם';
const HEBREW = 'יישורטקסט ab';
const LATIN_WRAP = 'Alignment alignment alignment שם';
const HEBREW_WRAP = 'יישורטקסט יישורטקסט יישורטקסט ab';

const DIRS = ['ltr', 'rtl'] as const;
const ALIGNS = ['start', 'end', 'left', 'right', 'center'] as const;
const INLINE_ALIGNS = ['auto', 'left', 'right', 'center'] as const;
const GROUPS = ['line', 'wrap', 'box', 'value', 'placeholder', 'style', 'change'] as const;
type Group = (typeof GROUPS)[number];
type Dir = (typeof DIRS)[number];
const flip = (dir: Dir): Dir => (dir === 'ltr' ? 'rtl' : 'ltr');

function Rows({ group }: { group: Group }) {
  if (group === 'style') {
    return INLINE_ALIGNS.map((align) => (
      <View key={align} className="ta-row">
        {DIRS.map((dir) => (
          <Text key={dir} className={`ta-cell ta-${dir}`} style={{ textAlign: align }}>
            {LATIN}
          </Text>
        ))}
      </View>
    ));
  }
  return ['latin', 'hebrew'].flatMap((script) =>
    ALIGNS.map((align) => (
      <View key={script + align} className="ta-row">
        {DIRS.map((dir) => {
          const className = `ta-cell ta-${dir} ta-${align}`;
          const latin = script === 'latin';
          const sample = latin ? LATIN : HEBREW;
          if (group === 'value') {
            return <TextInput key={dir} className={className} defaultValue={sample} />;
          }
          if (group === 'placeholder') {
            return <TextInput key={dir} className={className} placeholder={sample} placeholderTextColor="#111827" />;
          }
          if (group === 'wrap') {
            return (
              <Text key={dir} className={`${className} ta-wrap`}>
                {latin ? LATIN_WRAP : HEBREW_WRAP}
              </Text>
            );
          }
          if (group === 'box') {
            const [long, short] = sample.split(' ');
            return (
              <Text key={dir} className={className}>
                {long} <Text className="ta-dot" /> {short}
              </Text>
            );
          }
          return (
            <Text key={dir} className={className}>
              {sample}
            </Text>
          );
        })}
      </View>
    )),
  );
}

/** Rows where one property changes at run time, then rows that inherit from the other direction. */
function Changes({ changed }: { changed: boolean }) {
  return (
    <>
      {(['text', 'field'] as const).map((kind) =>
        ['direction', 'start-end', 'left-right'].map((what) => (
          <View key={kind + what} className="ta-row">
            {DIRS.map((dir) => {
              const cellDir = what === 'direction' && changed ? flip(dir) : dir;
              const [from, to] = what === 'direction' ? ['start', 'start'] : what.split('-');
              const className = `ta-cell ta-${cellDir} ta-${changed ? to : from}`;
              return kind === 'text' ? (
                <Text key={dir} className={className}>
                  {LATIN}
                </Text>
              ) : (
                <TextInput key={dir} className={className} defaultValue={LATIN} />
              );
            })}
          </View>
        )),
      )}
      {['start', 'end', 'match-parent'].map((align) => (
        <View key={align} className="ta-row">
          {DIRS.map((dir) => (
            <View key={dir} className={`ta-${flip(dir)} ta-${align === 'match-parent' ? 'start' : align}`}>
              <Text className={`ta-cell ta-${dir}${align === 'match-parent' ? ' ta-match-parent' : ''}`}>{LATIN}</Text>
            </View>
          ))}
        </View>
      ))}
    </>
  );
}

export function TextAlign() {
  const [group, setGroup] = useState<Group>('line');
  const [changed, setChanged] = useState(false);
  return (
    <View className="page" testID="view-defaults-page">
      <View className="fade-row">
        {GROUPS.map((name) => (
          <Pressable
            key={name}
            className="sample-action"
            accessibilityLabel={`Show ${name}`}
            onPress={() => {
              setGroup(name);
            }}
          >
            <Text>{name}</Text>
          </Pressable>
        ))}
        <Pressable
          className="sample-action"
          accessibilityLabel="Apply change"
          onPress={() => {
            setChanged(true);
          }}
        >
          <Text>apply</Text>
        </Pressable>
      </View>
      <Text testID="ta-status">{`ta:${group}${changed ? ':changed' : ''}`}</Text>
      <View className="ta-grid" key={group}>
        {group === 'change' ? <Changes changed={changed} /> : <Rows group={group} />}
      </View>
    </View>
  );
}
