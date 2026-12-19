import { useEffect, useState } from 'octane';
import { createScope } from 'octane/signals';
import { Pressable, Text, View, transform } from '@bake-native/octane';
import { animate, makeBall, move, steps } from './motion.js';

// VITE_BAKE_VIEW_REF=1 builds the ref variant: the frame loop moves each ball's View through its
// ref instead of setting a signal.
const REFS = import.meta.env.VITE_BAKE_VIEW_REF === '1';
const INITIAL_COUNT = Number(globalThis.__bakeInitialProps?.ballCount) || Number(import.meta.env.VITE_BAKE_BALLS_COUNT) || 100;

function field$() {
  const scope = createScope({ scopeKey: 'bouncing-balls' });
  const model = { width: 360, height: 640, balls: [], scope, rate$: scope.signal$(null, '—') };
  resize(model, INITIAL_COUNT);
  return model;
}

function resize(model, count) {
  model.balls = model.balls.slice(0, count);
  while (model.balls.length < count) {
    const ball = makeBall(model.balls.length);
    const position = transform().translate(ball.startX * (model.width - ball.size), ball.startY * (model.height - ball.size));
    model.balls.push(REFS ? { ...ball, start: position, view: { current: null } }
      : { ...ball, pose$: model.scope.signal$(null, position) });
  }
}

const translate = REFS
  ? (ball, x, y) => ball.view.current?.setTransform(x, y)
  : (ball, x, y) => ball.pose$.set(transform().translate(x, y));

function useField() {
  const [model] = useState(field$);
  const [count, setCount] = useState(INITIAL_COUNT);
  const stage = ({ nativeEvent: { layout } }) => { model.width = layout.width; model.height = layout.height; };
  useEffect(() => {
    // Optional timing modes: VITE_BAKE_TIMER=1 writes from a
    // 7 ms interval (every phase of the refresh interval); VITE_BAKE_MIXED=1 also commits a text
    // change every frame.
    const timer = import.meta.env.VITE_BAKE_TIMER === '1';
    const mixed = import.meta.env.VITE_BAKE_MIXED === '1';
    // VITE_BAKE_SETFIRST=1: the state change before the ref writes (its batch is issued first).
    const setFirst = import.meta.env.VITE_BAKE_SETFIRST === '1';
    const t0 = performance.now();
    const id = timer ? setInterval(() => {
      const t = (performance.now() - t0) / 1000;
      if (mixed && setFirst) model.rate$.set(String(Math.floor(t * 1000)));
      move(model.balls, model.width, model.height, t, translate);
      if (mixed && !setFirst) model.rate$.set(String(Math.floor(t * 1000)));
    }, 7) : 0;
    const stop = timer ? () => clearInterval(id) : animate(t => {
      if (mixed && setFirst) model.rate$.set(String(Math.floor(t * 1000)));
      move(model.balls, model.width, model.height, t, translate);
      if (mixed && !setFirst) model.rate$.set(String(Math.floor(t * 1000)));
    }, fps => { if (!mixed) model.rate$.set(String(fps)); });
    return () => { stop(); model.scope.dispose(); };
  }, []);
  const change = delta => {
    const next = Math.max(0, model.balls.length + delta);
    resize(model, next);
    setCount(next);
  };
  return { model, count, stage, change };
}

function NativeApp() @{
  const { model, count, stage, change } = useField();
  <View class="field">
    <View class="stage" onLayout={stage}>
      @for (const ball of model.balls; key ball.id) {
        <View class="ball" style={{ width: ball.size, height: ball.size, borderRadius: ball.size / 2, backgroundColor: ball.color, transform: ball.pose$ }} />
      }
      <Text class="rate">{model.rate$} rAF/s</Text>
    </View>
    <View class="controls">
      <Pressable class="action" onPress={() => change(steps[0])}>−100</Pressable>
      <Pressable class="action" onPress={() => change(steps[1])}>−10</Pressable>
      <Text class="count" testID="ball-count">{count}</Text>
      <Pressable class="action" onPress={() => change(steps[2])}>+10</Pressable>
      <Pressable class="action" onPress={() => change(steps[3])}>+100</Pressable>
    </View>
  </View>
}

// The style declares where a ball starts. Every later position is a write through its ref, which
// takes no render and no commit.
function RefApp() @{
  const { model, count, stage, change } = useField();
  // Bench: VITE_BAKE_NORECT=1 drops the layout listener (timer output then commits on the
  // core's commit worker).
  const norect = import.meta.env.VITE_BAKE_NORECT === '1';
  <View class="field">
    <View class="stage" onLayout={norect ? undefined : stage}>
      @for (const ball of model.balls; key ball.id) {
        <View class="ball" ref={ball.view} style={{ width: ball.size, height: ball.size, borderRadius: ball.size / 2, backgroundColor: ball.color, transform: ball.start }} />
      }
      <Text class="rate">{model.rate$} rAF/s</Text>
    </View>
    <View class="controls">
      <Pressable class="action" onPress={() => change(steps[0])}>−100</Pressable>
      <Pressable class="action" onPress={() => change(steps[1])}>−10</Pressable>
      <Text class="count" testID="ball-count">{count}</Text>
      <Pressable class="action" onPress={() => change(steps[2])}>+10</Pressable>
      <Pressable class="action" onPress={() => change(steps[3])}>+100</Pressable>
    </View>
  </View>
}

export const App = REFS ? RefApp : NativeApp;
