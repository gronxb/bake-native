import { useEffect, useState } from 'octane';
import { dir, locale, Text, View } from '@bake-native/octane';

// Which language and direction does a native app really show? (#693, README.md)
// The first screen has the title, the two boxes and "not started". After start the last line says
// what JavaScript gets and on which side box 1 really is, as the layout reports it.
const TITLE = { en: 'Your orders', ko: '주문 내역', ar: 'طلباتك' };

export function App() @{
  const [started, setStarted] = useState(false);
  const [one, setOne] = useState(null);
  const [two, setTwo] = useState(null);
  useEffect(() => setStarted(true), []);
  const side = one === null || two === null ? 'not measured' : one < two ? 'left to right' : 'right to left';

  <>
    <style>
      .page { gap: 16px; padding: 120px 20px 20px; background: #ffffff; }
      .title { font-size: 32px; color: #111111; }
      .boxes { flex-direction: row; gap: 12px; }
      .one { width: 90px; height: 60px; background: #ffd400; }
      .two { width: 90px; height: 60px; background: #7cc4ff; }
      .digit { font-size: 32px; color: #111111; }
      .line { font-size: 18px; color: #111111; }
    </style>
    <View class="page">
      <Text class="title" testID="title">{TITLE[locale()]}</Text>
      <View class="boxes">
        <View class="one" onLayout={(e) => setOne(e.nativeEvent.layout.x)}><Text class="digit">1</Text></View>
        <View class="two" onLayout={(e) => setTwo(e.nativeEvent.layout.x)}><Text class="digit">2</Text></View>
      </View>
      <Text class="line" testID="state">{started ? 'started: locale ' + locale() + ', dir ' + dir() : 'not started'}</Text>
      <Text class="line" testID="side">{started ? 'laid out ' + side : ' '}</Text>
    </View>
  </>
}
