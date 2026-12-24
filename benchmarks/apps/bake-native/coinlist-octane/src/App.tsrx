import { useEffect, useLayoutEffect, useRef } from 'octane';
import { createScope } from 'octane/signals';
import { Chart, List, Text, View } from '@bake-native/octane';
import { COINS, QUOTES, formatChange, formatPrice } from '../../coinlist-shared/quotes.js';

const ROOT_STYLE = Object.freeze({
  display: 'flex',
  flexDirection: 'column',
  width: '100%',
  height: '100vh',
  backgroundColor: '#ffffff',
});
const LIST_STYLE = Object.freeze({ flex: 1 });
// VITE_BAKE_COIN_ROW=clip: each row has a see-through border and cuts its children.
const CLIP_ROW =
  import.meta.env.VITE_BAKE_COIN_ROW === 'clip'
    ? { borderWidth: '1px', borderStyle: 'solid', borderColor: 'rgba(0, 0, 0, 0.1)', overflow: 'hidden' }
    : {};
const ROW_STYLE = Object.freeze({
  display: 'flex',
  flexDirection: 'row',
  alignItems: 'center',
  height: '64px',
  paddingLeft: '16px',
  paddingRight: '16px',
  gap: '12px',
  backgroundColor: '#ffffff',
  ...CLIP_ROW,
});
const AVATAR_TEXT = Object.freeze({
  color: '#ffffff',
  fontSize: '15px',
  fontWeight: '600',
  width: '32px',
  height: '20px',
  textAlign: 'center',
  margin: '0px',
});
const NAMES_STYLE = Object.freeze({ flex: 1, minWidth: '0px' });
const NAME_TEXT = Object.freeze({
  color: '#000000',
  fontSize: '16px',
  fontWeight: '600',
  width: '100%',
  height: '20px',
  margin: '0px',
});
const TICKER_TEXT = Object.freeze({
  color: '#8e8e93',
  fontSize: '13px',
  marginTop: '2px',
  marginBottom: '0px',
  width: '100%',
  height: '16px',
});
const SPARK_STYLE = Object.freeze({ width: '96px', height: '32px', flexShrink: 0 });
const RIGHT_STYLE = Object.freeze({
  width: '104px',
  flexShrink: 0,
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-end',
  gap: '4px',
});
const PRICE_UP = Object.freeze({
  color: '#16a34a',
  fontSize: '16px',
  fontWeight: '600',
  width: '104px',
  height: '20px',
  textAlign: 'right',
  margin: '0px',
});
const PRICE_DOWN = Object.freeze({
  color: '#dc2626',
  fontSize: '16px',
  fontWeight: '600',
  width: '104px',
  height: '20px',
  textAlign: 'right',
  margin: '0px',
});
const PRICE_FLAT = Object.freeze({
  color: '#000000',
  fontSize: '16px',
  fontWeight: '600',
  width: '104px',
  height: '20px',
  textAlign: 'right',
  margin: '0px',
});
const BADGE_UP = Object.freeze({
  color: '#ffffff',
  backgroundColor: '#16a34a',
  fontSize: '12px',
  fontWeight: '600',
  width: '68px',
  height: '18px',
  borderRadius: '4px',
  textAlign: 'center',
  margin: '0px',
});
const BADGE_DOWN = Object.freeze({
  color: '#ffffff',
  backgroundColor: '#dc2626',
  fontSize: '12px',
  fontWeight: '600',
  width: '68px',
  height: '18px',
  borderRadius: '4px',
  textAlign: 'center',
  margin: '0px',
});
const DIVIDER_STYLE = Object.freeze({
  position: 'absolute',
  left: '0px',
  right: '0px',
  bottom: '0px',
  height: '0.5px',
  backgroundColor: '#e5e5ea',
});

function CoinSlot(props) @{
  const stateRef = useRef(null);
  if (!stateRef.current) {
    const init = COINS[props.initialIndex];
    const up = init.change24h >= 0;
    const scope = createScope({ scopeKey: 'coin-slot' });
    stateRef.current = {
      scope,
      id: init.id,
      unsub: null,
      avatarStyle$: scope.signal$(null, init.avatarStyle),
      letter$: scope.signal$(null, init.ticker[0]),
      name$: scope.signal$(null, init.name),
      ticker$: scope.signal$(null, init.ticker),
      points$: scope.signal$(null, init.points),
      lineColor$: scope.signal$(null, up ? '#16a34a' : '#dc2626'),
      priceStyle$: scope.signal$(null, init.flash > 0 ? PRICE_UP : init.flash < 0 ? PRICE_DOWN : PRICE_FLAT),
      priceText$: scope.signal$(null, formatPrice(init.price)),
      badgeStyle$: scope.signal$(null, up ? BADGE_UP : BADGE_DOWN),
      changeText$: scope.signal$(null, formatChange(init.change24h)),
    };
  }
  const s = stateRef.current;

  useLayoutEffect(() => {
    const syncLive = () => {
      const coin = QUOTES.get(s.id);
      const up = coin.change24h >= 0;
      s.scope.batch(() => {
        s.lineColor$.set(up ? '#16a34a' : '#dc2626');
        s.points$.set(coin.points);
        s.priceStyle$.set(coin.flash > 0 ? PRICE_UP : coin.flash < 0 ? PRICE_DOWN : PRICE_FLAT);
        s.priceText$.set(formatPrice(coin.price));
        s.badgeStyle$.set(up ? BADGE_UP : BADGE_DOWN);
        s.changeText$.set(formatChange(coin.change24h));
      });
    };
    const bindIndex = (idx) => {
      const coin = COINS[idx];
      if (!coin || coin.id === s.id) return;
      if (s.unsub) s.unsub();
      s.id = coin.id;
      const up = coin.change24h >= 0;
      s.scope.batch(() => {
        s.avatarStyle$.set(coin.avatarStyle);
        s.letter$.set(coin.ticker[0]);
        s.name$.set(coin.name);
        s.ticker$.set(coin.ticker);
        s.lineColor$.set(up ? '#16a34a' : '#dc2626');
        s.points$.set(coin.points);
        s.priceStyle$.set(coin.flash > 0 ? PRICE_UP : coin.flash < 0 ? PRICE_DOWN : PRICE_FLAT);
        s.priceText$.set(formatPrice(coin.price));
        s.badgeStyle$.set(up ? BADGE_UP : BADGE_DOWN);
        s.changeText$.set(formatChange(coin.change24h));
      });
      s.unsub = QUOTES.subscribe(s.id, syncLive);
    };
    s.unsub = QUOTES.subscribe(s.id, syncLive);
    const unreg = props.register(bindIndex);
    return () => {
      unreg();
      if (s.unsub) {
        s.unsub();
        s.unsub = null;
      }
      s.scope.dispose();
    };
  }, []);

  <View style={ROW_STYLE}>
    <View style={s.avatarStyle$}>
      <Text style={AVATAR_TEXT}>{s.letter$}</Text>
    </View>
    <View style={NAMES_STYLE}>
      <Text style={NAME_TEXT}>{s.name$}</Text>
      <Text style={TICKER_TEXT}>{s.ticker$}</Text>
    </View>
    <Chart points={s.points$} lineColor={s.lineColor$} style={SPARK_STYLE} />
    <View style={RIGHT_STYLE}>
      <Text style={s.priceStyle$}>{s.priceText$}</Text>
      <Text style={s.badgeStyle$}>{s.changeText$}</Text>
    </View>
    <View style={DIVIDER_STYLE}></View>
  </View>
}

function CoinRow(props) @{
  const id = props.id;
  const coin = QUOTES.get(id);
  const up = coin.change24h >= 0;
  const lineColor = up ? '#16a34a' : '#dc2626';
  const priceStyle = coin.flash > 0 ? PRICE_UP : coin.flash < 0 ? PRICE_DOWN : PRICE_FLAT;

  <View style={ROW_STYLE}>
    <View style={coin.avatarStyle}>
      <Text style={AVATAR_TEXT}>{coin.ticker[0] as string}</Text>
    </View>
    <View style={NAMES_STYLE}>
      <Text style={NAME_TEXT}>{coin.name as string}</Text>
      <Text style={TICKER_TEXT}>{coin.ticker as string}</Text>
    </View>
    <Chart points={coin.points} lineColor={lineColor} style={SPARK_STYLE} />
    <View style={RIGHT_STYLE}>
      <Text style={priceStyle}>{formatPrice(coin.price)}</Text>
      <Text style={up ? BADGE_UP : BADGE_DOWN}>{formatChange(coin.change24h)}</Text>
    </View>
    <View style={DIVIDER_STYLE}></View>
  </View>
}

export function App() @{
  useEffect(() => QUOTES.start(), []);

  <View style={ROOT_STYLE}>
    <List
      style={LIST_STYLE}
      data={COINS}
      itemHeight={64}
      initialCount={24}
      renderItem={({ item: c }) => <CoinRow id={c.id} />}
      renderSlot={(initialIndex, register) => <CoinSlot initialIndex={initialIndex} register={register} />}
    />
  </View>
}
